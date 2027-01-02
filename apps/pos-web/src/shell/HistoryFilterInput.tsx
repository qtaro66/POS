import { useId, type Ref } from 'react'
import { isCashHistoryId } from '../api/cashHistoryContracts.ts'
import { isClosingReportDate } from '../api/closingReportWorkspaceContracts.ts'
import { isNoticeCopyCommandId } from '../api/noticeReprintContracts.ts'
import { isTransferNoticeIdentifier } from '../api/transferNoticeContracts.ts'

type Kind = 'receipt' | 'identifier' | 'cancelled' | 'request' | 'reason' | 'exactOrder' | 'date'

// The form's query validator decides whether to search. Explain a rejected
// draft using the same trimming rules, keeping the complete input editable.
function explain(kind: Kind, raw: string) {
  if (kind === 'date') return isClosingReportDate(raw) ? undefined : 'ระบุวันธุรกิจให้ครบ'
  const value = kind === 'exactOrder' ? raw : raw.trim()
  if (!value) return
  if (kind === 'request') return isNoticeCopyCommandId(value) ? undefined : 'ใช้รหัสคำขอ 36 ตัว รวมขีดคั่น และใช้ตัวอักษรเล็ก'
  const limit = { receipt: 128, identifier: 256, cancelled: 128, reason: 500, exactOrder: 256 }[kind]
  if (value.length > limit) return 'ยาวเกินกำหนด (' + value.length + '/' + limit + ')'
  if (kind === 'exactOrder' && value !== value.trim()) return 'ลบช่องว่างที่ต้นและท้ายรหัส'
  const valid = kind === 'cancelled' || kind === 'reason' ? isTransferNoticeIdentifier(value, limit) : isCashHistoryId(value)
  if (!valid) return 'ลบแท็บหรืออักขระควบคุมออก'
}

export function HistoryFilterInput({ label, kind, value, onChange, invalid, ref, disabled, required }: {
  label: string
  kind: Kind
  value: string
  onChange: (value: string) => void
  invalid: boolean
  ref?: Ref<HTMLInputElement>
  disabled?: boolean
  required?: boolean
}) {
  const hint = useId()
  const message = invalid && (kind !== 'date' || required) ? explain(kind, value) : undefined
  // A native maxlength can turn a pasted identifier into another valid ID.
  return <div className="history-filter-field">
    <label>{label}<input type={kind === 'date' ? 'date' : 'text'} ref={ref} value={value}
      disabled={disabled} required={required} onChange={event => onChange(event.target.value)}
      aria-invalid={message ? true : undefined} aria-describedby={message ? hint : undefined} /></label>
    {message && <small id={hint}>{message}</small>}
  </div>
}
