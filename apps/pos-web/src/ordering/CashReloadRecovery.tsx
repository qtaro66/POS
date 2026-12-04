import { useState } from 'react'
import type { OrderingReadClient } from './readController.ts'
import { validateCashCommandArguments, parseCashSaleResult, isCashSaleRejection, isCashIdentifier } from '../api/cashSaleContracts.ts'

type Send = NonNullable<OrderingReadClient['cashStep']>
type CashArgs = Parameters<Send>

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
  async function submit(...args: CashArgs) {
    validateCashCommandArguments(args)
    if (args[0] !== 'complete-cash-sale') return send(...args)
    const existing = pending()
    if (existing && JSON.stringify(existing) !== JSON.stringify(args)) {
      throw new Error('Recover the existing cash request first')
    }
    storage.setItem(key, JSON.stringify(args))
    const result = await send(...args)
    try {
      if ('status' in result && result.status === 200) parseCashSaleResult(result.body, args, owner)
      else if ('status' in result && result.status === 409 && !isCashSaleRejection(result.body)) return { reason: 'protocol' as const }
    } catch { return { reason: 'protocol' as const } }
    if ('status' in result && (result.status === 200 || result.status === 409) && storage.getItem(key) === JSON.stringify(args)) storage.removeItem(key)
    return result
  }
  return { pending, submit }
}

export function CashReloadRecovery({ recovery, refresh }: {
  recovery: ReturnType<typeof cashRecovery>
  refresh: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  let pending
  try { pending = recovery.pending() } catch {
    return <p role="alert">อ่านคำขอรับเงินค้างไม่ได้</p>
  }
  if (!pending && !message) return null

  async function recover(args: CashArgs) {
    setBusy(true)
    try {
      const result = await recovery.submit(...args)
      if ('status' in result && result.status === 200) {
        const receipt = result.body as { receiptNumber: string; changeAmount: number }
        setMessage('ใบเสร็จทดสอบ ' + receipt.receiptNumber + ' · เงินทอน ' + receipt.changeAmount)
        refresh()
      } else {
        setMessage('ยังยืนยันผลไม่ได้ ตรวจสอบสถานะก่อนทำรายการใหม่')
      }
    } catch {
      setMessage('ยังยืนยันผลไม่ได้ ตรวจสอบสถานะก่อนทำรายการใหม่')
    } finally {
      setBusy(false)
    }
  }

  return <section aria-label="กู้ผลรับเงิน">
    {pending && <button disabled={busy} onClick={() => { void recover(pending) }}>กู้ผลรับเงินจากคำขอเดิม</button>}
    {message && <p role="status">{message}</p>}
  </section>
}
