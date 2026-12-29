import { DraftPriceRejected, type DraftPriceReceipt } from '../api/draftPriceContracts.ts'
import type { createOrderingClient } from '../api/orderingClient.ts'
import { boundedRead } from '../shell/systemReadDeadline.ts'
import { samePriceBasket, type BasketRecord, type BasketScope, type createBasketStore } from './basketStore.ts'
import { readBoundPriceReceipt } from './draftPriceBasket.ts'

type Request = { kind: 'lookup' } | { kind: 'authorize'; pin: string }
export type DraftPriceResolution = { readonly basket: BasketRecord } & (
  | { readonly receipt: DraftPriceReceipt }
  | { readonly receipt: null; readonly invalidate: boolean }
)
type Outcome = { kind: 'confirmed'; value: DraftPriceResolution }
  | { kind: 'absent' | 'changed' | 'unknown' | 'InvalidPin' | 'PermissionDenied' }

/** The editor owns the lifetime of this operation. Only reads have a deadline. */
export function createDraftPriceRecovery(
  client: ReturnType<typeof createOrderingClient>, store: ReturnType<typeof createBasketStore>, scope: BasketScope,
) {
  const read = (signal: AbortSignal) => boundedRead(signal, () => store.load(scope))

  async function request(basket: BasketRecord, action: Request, signal: AbortSignal): Promise<Outcome> {
    const intent = basket.pendingPrice
    if (!intent || signal.aborted) return { kind: 'changed' }
    let receipt: DraftPriceReceipt
    if (action.kind === 'lookup') {
      const observed = await boundedRead(signal, child => client.readDraftPrice(intent, child))
      signal.throwIfAborted()
      if (observed.kind === 'notFound') {
        const saved = await read(signal).catch(() => null)
        return { kind: samePriceBasket(saved, basket) ? 'absent' : 'changed' }
      }
      receipt = observed.value
    } else {
      // Recheck both the first reservation and a retry after the approver has entered a fresh PIN.
      const saved = await read(signal).catch(() => null)
      signal.throwIfAborted()
      if (!samePriceBasket(saved, basket)) return { kind: 'changed' }
      try { receipt = await client.authorizeDraftPrice(intent, action.pin, signal) }
      catch (cause) {
        if (!(cause instanceof DraftPriceRejected)) return { kind: 'unknown' }
        if (!cause.definitive) return { kind: cause.code === 'InvalidPin' || cause.code === 'PermissionDenied' ? cause.code : 'unknown' }
        const invalidate = ['InvalidDraftPriceTarget', 'DraftPriceAuthorizationChanged', 'DraftPriceAlreadyConsumed'].includes(cause.code)
        return { kind: 'confirmed', value: { basket, receipt: null, invalidate } }
      }
    }
    // Verify the previous price before declaring the approval confirmed.
    const bound = readBoundPriceReceipt(basket, receipt)
    return { kind: 'confirmed', value: { basket, receipt: bound.receipt } }
  }

  async function finish(value: DraftPriceResolution, signal: AbortSignal, retry: boolean) {
    const { basket } = value
    const id = basket.pendingPrice!.commandRequestId
    if (retry) {
      const current = await read(signal)
      signal.throwIfAborted()
      if (current?.pendingPrice?.commandRequestId !== id) return { kind: 'replaced', basket: current } as const
      if (!samePriceBasket(current, basket)) return { kind: 'conflict' } as const
    }
    signal.throwIfAborted()
    // The transaction compares the full basket again in case a second tab won after the reread.
    try {
      const saved = value.receipt === null
        ? await store.rejectPrice(scope, basket, id, value.invalidate)
        : await store.applyPrice(scope, basket, value.receipt)
      return { kind: 'saved', basket: saved } as const
    } catch (failure) {
      // A second tab may win after the reread but before this transaction checks
      // its saved row. Classify that race without treating a storage fault as a conflict.
      const current = await read(signal).catch(() => undefined)
      signal.throwIfAborted()
      if (current !== undefined) {
        if (current?.pendingPrice?.commandRequestId !== id) return { kind: 'replaced', basket: current } as const
        if (!samePriceBasket(current, basket)) return { kind: 'conflict' } as const
      }
      throw failure
    }
  }

  return { request, finish }
}
