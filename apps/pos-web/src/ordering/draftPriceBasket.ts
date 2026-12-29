import { parseDraftPriceReceipt, validateDraftPriceCommand, type DraftPriceCommand, type DraftPriceReceipt } from '../api/draftPriceContracts.ts'
import { isNoticeCopyCommandId } from '../api/noticeReprintContracts.ts'
import type { OrderLine } from '../api/orderingContracts.ts'
import type { BasketScope, BasketRecord } from './basketStore.ts'

export interface DraftPriceLine { readonly draftLineId: string; readonly receipt: DraftPriceReceipt | null; readonly invalid?: true }
export function readDraftPrices(value: unknown, scope: BasketScope, lines: readonly OrderLine[]): readonly (DraftPriceLine | null)[] {
  if (!Array.isArray(value) || value.length !== lines.length) throw new Error('Invalid draft price associations.')
  const seen = new Set<string>()
  return Object.freeze(value.map((entry: unknown, index) => {
    if (entry === null) return null
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || !('draftLineId' in entry) || !isNoticeCopyCommandId(entry.draftLineId) || !('receipt' in entry) || Object.keys(entry).some(key => !['draftLineId', 'receipt', 'invalid'].includes(key)) || 'invalid' in entry && entry.invalid !== true || seen.has(entry.draftLineId)) throw new Error('Invalid draft price association.')
    seen.add(entry.draftLineId)
    let receipt: DraftPriceReceipt | null = null
    if (entry.receipt !== null) {
      if (!entry.receipt || typeof entry.receipt !== 'object' || !('command' in entry.receipt)) throw new Error('Invalid draft price receipt.')
      const command = validateDraftPriceCommand(entry.receipt.command)
      receipt = parseDraftPriceReceipt(entry.receipt, scope, command)
      if (command.draftLineId !== entry.draftLineId || command.tableSessionId !== scope.tableSessionId || command.sellableItemId !== lines[index].sellableItemId) throw new Error('Foreign draft price association.')
    }
    return Object.freeze({ draftLineId: entry.draftLineId, receipt, ...('invalid' in entry ? { invalid: true as const } : {}) })
  }))
}
export function bindPendingPrice(command: DraftPriceCommand, basket: Pick<BasketRecord, 'tableSessionId' | 'draftPrices' | 'lines'>): number {
  const index = basket.draftPrices?.findIndex(entry => entry?.draftLineId === command.draftLineId) ?? -1
  if (index < 0 || command.tableSessionId !== basket.tableSessionId || command.sellableItemId !== basket.lines[index].sellableItemId || command.previousAuthorizationId !== (basket.draftPrices![index]?.receipt?.command.commandRequestId ?? null)) throw new Error('Pending price target changed.')
  return index
}
export function readBoundPriceReceipt(basket: BasketRecord, value: unknown) {
  const command = basket.pendingPrice
  if (!command) throw new Error('Missing draft price command.')
  const index = bindPendingPrice(command, basket)
  const receipt = parseDraftPriceReceipt(value, basket, command)
  const previous = basket.draftPrices![index]?.receipt
  if (previous && (previous.masterUnitPrice !== receipt.masterUnitPrice || previous.effectiveUnitPrice !== receipt.previousUnitPrice)) {
    throw new Error('Contradictory price chain.')
  }
  return { index, receipt }
}

export function basketWireLines(basket: Pick<BasketRecord, 'lines' | 'draftPrices' | 'pendingPrice'>): readonly OrderLine[] {
  if (basket.pendingPrice || basket.draftPrices?.some(entry => entry?.invalid)) throw new Error('Unresolved draft price.')
  return basket.lines.map((line, index) => {
    const receipt = basket.draftPrices?.[index]?.receipt
    return { ...line, ...(receipt ? { priceAuthorizationId: receipt.command.commandRequestId } : {}) }
  })
}
