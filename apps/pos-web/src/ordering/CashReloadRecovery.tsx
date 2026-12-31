import { useEffect, useRef, useState } from 'react'
import { isCashSaleRejection, type CashCommandArguments } from '../api/cashSaleContracts.ts'
import type { CashCompleted } from './cashCompletion.ts'
import { CashDispatchBlocked, type cashRecovery } from './cashRecovery.ts'

const money = new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export function CashRequestSummary({ args }: { args: CashCommandArguments }) {
  return <section className="transfer-review" aria-label="ตรวจสอบคำขอรับเงินสดเดิม" style={{ overflowWrap: 'anywhere' }}>
    <strong>เงินสดตามคำขอเดิม {money.format(args[5]!)} บาท</strong>
    <p>บิล {args[1]} · รุ่น {args[2]}</p>
    <p>คำขอ {args[3]}</p>
    <p>การกู้ผลจะส่งคำขอเดิมด้วยยอดเดิม โปรดตรวจสอบก่อนส่งซ้ำ</p>
  </section>
}

type Props = { recovery: ReturnType<typeof cashRecovery>; refresh: () => void; onCompleted?: CashCompleted }

export function CashReloadRecovery(props: Props) {
  const [owner, setOwner] = useState({ recovery: props.recovery, revision: 0 })
  if (owner.recovery !== props.recovery) setOwner({ recovery: props.recovery, revision: owner.revision + 1 })
  return <RecoveryPanel key={owner.revision} {...props} />
}

function RecoveryPanel({ recovery, refresh, onCompleted }: Props) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [attempt, setAttempt] = useState<CashCommandArguments>()
  const [refreshFailed, setRefreshFailed] = useState(false)
  const active = useRef(false)
  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])
  let pending
  try { pending = recovery.pending() } catch {
    return <p role="alert">อ่านคำขอรับเงินค้างไม่ได้</p>
  }
  // Do not render the previous receipt or error alongside a replacement intent.
  const sameAttempt = !pending || JSON.stringify(attempt) === JSON.stringify(pending)
  if (!pending && !message) return null

  async function recover(args: CashCommandArguments) {
    if (busy || !active.current) return
    setAttempt(args)
    setBusy(true)
    setMessage('')
    setRefreshFailed(false)
    try {
      const result = await recovery.retry(...args)
      if (!active.current) return
      if ('status' in result && result.status === 200) {
        if (onCompleted) { onCompleted(args, result.body); return }
        const receipt = result.body as { receiptNumber: string; changeAmount: number }
        setMessage('ใบเสร็จทดสอบ ' + receipt.receiptNumber + ' · เงินทอน ' + receipt.changeAmount)
      } else if ('status' in result && result.status === 409 && isCashSaleRejection(result.body)) {
        setMessage('สาขาไม่รับคำขอรับเงินสด กรุณาตรวจสอบข้อมูลโต๊ะล่าสุด')
      } else {
        setMessage('ยังยืนยันผลไม่ได้ ตรวจสอบสถานะก่อนทำรายการใหม่')
        return
      }
      try { refresh() } catch { setRefreshFailed(true) }
    } catch (error) {
      if (active.current) setMessage(error instanceof CashDispatchBlocked
        ? 'ยังไม่ได้ส่งคำขอซ้ำ กรุณาตรวจคำขอรับเงินสดล่าสุด'
        : 'ยังยืนยันผลไม่ได้ ตรวจสอบสถานะก่อนทำรายการใหม่')
    } finally { if (active.current) setBusy(false) }
  }

  return <section aria-label="กู้ผลรับเงิน">
    {pending && <>
      <CashRequestSummary args={pending} />
      <button disabled={busy} onClick={() => { void recover(pending) }}>กู้ผลรับเงินจากคำขอเดิม</button>
    </>}
    {sameAttempt && message && <p role="status">{message}</p>}
    {sameAttempt && refreshFailed && <p role="alert">อ่านข้อมูลโต๊ะล่าสุดไม่ได้ กรุณารีเฟรชข้อมูล</p>}
  </section>
}
