import { useState } from 'react'
import type { OrderingReadState } from '../ordering/readController.ts'
import { sessionLabels } from '../ordering/strings.ts'
import { paymentAttentionStatuses, projectPaymentAttention, type HomePaymentTarget } from './homePaymentAttention.ts'

export function HomePaymentAttention({ state, refresh, open }: {
  state: OrderingReadState; refresh: () => void; open?: (target: HomePaymentTarget) => void
}) {
  const [query, setQuery] = useState(''), [status, setStatus] = useState('')
  const rows = projectPaymentAttention(state), loading = state.tablesPhase === 'idle' || state.tablesPhase === 'loading'
  const filtered = rows?.filter(row => (!status || row.status === status) &&
    (row.tableId.includes(query.trim()) || row.tableSessionId.includes(query.trim())))
  return <section aria-label="งานชำระเงินค้าง"><h3>โต๊ะที่อยู่ในขั้นตอนชำระเงิน</h3>
    <button type="button" className="refresh-button" onClick={refresh} disabled={loading}>อ่านงานชำระเงินใหม่</button>
    <p role="status">{loading ? 'กำลังอ่านงานชำระเงิน' : rows === null ? 'อ่านงานชำระเงินไม่ได้ จำนวนยังไม่ทราบ' : `พบ ${rows.length} โต๊ะในขั้นตอนชำระเงิน จากรายการโต๊ะที่อ่านล่าสุด`}</p>
    <p>รวมงานค้างทุกวันธุรกิจ เปิดโต๊ะเพื่อตรวจสถานะและยอดล่าสุดจากสาขา</p>
    <dl className="system-readings">{paymentAttentionStatuses.map(value => <div key={value}>
      <dt>{sessionLabels[value]}</dt><dd>{rows === null ? 'ยังไม่ทราบ' : rows.filter(row => row.status === value).length}</dd>
    </div>)}</dl>
    <label>ค้นโต๊ะหรือรอบโต๊ะที่รอชำระ<input value={query} onChange={e => setQuery(e.target.value)} /></label>
    <label>สถานะงานชำระเงิน<select value={status} onChange={e => setStatus(e.target.value)}><option value="">ทุกสถานะ</option>
      {paymentAttentionStatuses.map(value => <option key={value} value={value}>{sessionLabels[value]}</option>)}</select></label>
    <button type="button" className="refresh-button" onClick={() => { setQuery(''); setStatus('') }}>ล้างตัวกรองงานชำระเงิน</button>
    {rows !== null && (rows.length === 0 ? <p>ไม่มีโต๊ะในขั้นตอนชำระเงิน</p> : <>
      <p>แสดง {filtered!.length} จาก {rows.length} โต๊ะ</p>
      {!filtered!.length ? <p>ไม่พบงานชำระเงินตามเงื่อนไข</p> : <ul>{filtered!.map(row => <li key={row.tableSessionId}>
        <strong>{row.tableId}</strong> · {sessionLabels[row.status]} · รอบโต๊ะ {row.tableSessionId} · รุ่น {row.tableVersion}
        {open && <button type="button" className="refresh-button" onClick={() => open(row)}>ตรวจโต๊ะ {row.tableId}</button>}
      </li>)}</ul>}
    </>)}
  </section>
}
