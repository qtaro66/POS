import type { OrderingReadClient } from './readController.ts'
import { validateCashCommandArguments, parseCashSaleResult, isCashSaleRejection, isCashIdentifier } from '../api/cashSaleContracts.ts'

type Send = NonNullable<OrderingReadClient['cashStep']>
type CashArgs = Parameters<Send>

export class CashDispatchBlocked extends Error {}

export function cashRecovery(storage: Storage, identity: readonly string[], send: Send) {
  if (identity.length !== 4 || typeof identity[0] !== 'string' || !identity[0].trim() || !identity.slice(1).every(isCashIdentifier)) throw new Error('Invalid cash recovery scope')
  const key = 'pos-pending-cash:' + JSON.stringify(identity)
  const owner = { deviceId: identity[2], employeeId: identity[3] }
  function pending(): CashArgs | undefined {
    const raw = storage.getItem(key)
    if (raw === null) return undefined
    const args: unknown = JSON.parse(raw)
    validateCashCommandArguments(args)
    if (args[0] !== 'complete-cash-sale') throw new Error('Invalid stored cash request')
    return args as CashArgs
  }
  let sending = false
  async function dispatch(args: CashArgs, retry: boolean) {
    validateCashCommandArguments(args)
    if (args[0] !== 'complete-cash-sale') {
      if (retry) throw new Error('Expected a cash settlement.')
      return send(...args)
    }
    const original = JSON.stringify(args)
    try {
      if (sending) throw new Error('A cash submission is already in progress.')
      const existing = pending()
      if (existing ? JSON.stringify(existing) !== original : retry) throw new Error('Cash recovery request changed.')
      // Never recreate a retired request or overwrite a replacement from a stale button.
      if (!existing) {
        storage.setItem(key, original)
        if (storage.getItem(key) !== original) throw new Error('Cash request was not saved.')
      }
    } catch (cause) {
      throw new CashDispatchBlocked('Cash request could not be reserved.', { cause })
    }
    sending = true
    try {
      const result = await send(...args)
      try {
        if ('status' in result && result.status === 200) parseCashSaleResult(result.body, args, owner)
        else if ('status' in result && result.status === 409 && !isCashSaleRejection(result.body)) return { reason: 'protocol' as const }
      } catch { return { reason: 'protocol' as const } }
      if ('status' in result && (result.status === 200 || result.status === 409) && storage.getItem(key) === original) storage.removeItem(key)
      return result
    } finally { sending = false }
  }
  return {
    pending,
    submit: (...args: CashArgs) => dispatch(args, false),
    retry: (...args: CashArgs) => dispatch(args, true),
  }
}
