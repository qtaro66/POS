import { useMemo, useState } from 'react'
import { useAdjustmentFormKey, useAdjustmentJournal, useAdjustmentResult, useOrderingOwnerKey, type AdjustmentResult } from './useAdjustmentJournal.ts'
import type { OrderingEntryPort } from './OrderEntryWorkspace.tsx'
import type { SessionDetail } from '../api/orderingContracts.ts'
import { DiscountRejected, validateDiscountCommand, type DiscountCommand, type DiscountReceipt } from '../api/discountContracts.ts'
import { createDiscountJournal } from './discountJournal.ts'

const money = (value: number) => value.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
type Props = { port: OrderingEntryPort; detail: SessionDetail | null; refresh: () => void }

export function DiscountWorkspace(props: Props) {
  const owner = useOrderingOwnerKey(props.port)
  return <DiscountOwner key={owner} {...props} />
}

function DiscountOwner(props: Props) {
  const owner = useAdjustmentResult<DiscountCommand, DiscountReceipt>()
  const receipt = owner.result?.receipt
  const formKey = useAdjustmentFormKey(props.port, props.detail)
  return <section aria-label="ส่วนลดรายการและท้ายบิล"><h3>ส่วนลดรายการและท้ายบิล</h3>
    <DiscountScope key={formKey} {...props} owner={owner} />
    {receipt === null && <p role="alert">โต๊ะหรือรายการเปลี่ยนแล้ว โหลดข้อมูลล่าสุดก่อนเริ่มคำสั่งใหม่</p>}
    {receipt && <section aria-label="ผลส่วนลดที่ยืนยันแล้ว"><h4>บันทึกส่วนลดแล้ว</h4><p>คำขอ {receipt.command.commandRequestId}</p><p>โต๊ะ {receipt.command.tableSessionId} · {receipt.command.orderLineId === null ? 'ท้ายบิล' : 'รายการ ' + receipt.command.orderLineId}</p><p>ผู้อนุมัติ {receipt.approverEmployeeId} · ผู้ทำรายการ {receipt.requesterEmployeeId}</p><p>ฐานที่ลดได้ {money(receipt.after.eligibleBase)} · จำนวนที่ขอ {money(receipt.after.requestedAmount)} · ใช้จริง {money(receipt.after.appliedAmount)} บาท</p><p>ยอดสุทธิก่อน {money(receipt.beforeTotals.amountDue)} → หลัง {money(receipt.afterTotals.amountDue)} บาท</p></section>}
  </section>
}

function DiscountScope({ port, detail, refresh, owner }: Props & { owner: AdjustmentResult<DiscountCommand, DiscountReceipt> }) {
  const { client } = port, journal = useMemo(() => createDiscountJournal(client.noticeReprintScope, port.factory), [client, port.factory])
  const { loaded, failed, pending, busy, reload, submit, recover, notFound, awaitingRefresh, canCheck, cleanup,
    pin, setPin, prompt, setPrompt, error } = useAdjustmentJournal(journal, owner, {
    post: client.applyDiscount, lookup: client.readDiscount, rejection: DiscountRejected, refresh, asOf: detail?.asOf,
    messages: {
      invalid: 'PIN ไม่ถูกต้อง ตรวจผลเดิมก่อนยืนยัน PIN ใหม่', denied: 'ผู้ยืนยันไม่มีสิทธิ์ส่วนลดล่าสุด ตรวจผลเดิมก่อนลองใหม่',
      uncertain: 'ยังยืนยันผลส่วนลดไม่ได้ ตรวจผลคำสั่งเดิมก่อน ห้ามสร้างคำสั่งทดแทน',
      absent: 'ยังไม่พบคำสั่งนี้ที่สาขา ใช้ PIN ใหม่เพื่อตรวจคำสั่งเดิมกับสาขา โดยไม่เปลี่ยนเป้าหมายหรือรุ่นข้อมูล',
      unreadable: 'อ่านผลส่วนลดไม่ได้ เก็บคำสั่งเดิมไว้แล้ว กรุณาตรวจใหม่',
      cleanup: 'สาขาบันทึกส่วนลดแล้ว แต่ยังล้างคำขอในเครื่องไม่ได้',
    },
  })
  const [target, setTarget] = useState(''), [kind, setKind] = useState('FixedAmount'), [value, setValue] = useState('')
  const lines = detail?.batches.flatMap(batch => batch.lines).filter(line => line.status === 'Active' && line.activeQuantity > 0) ?? []
  const editable = detail?.session.status === 'Ordering'
  const matches = pending && editable && pending.tableSessionId === detail.session.tableSessionId && pending.expectedVersion === detail.session.tableVersion && (pending.orderLineId === null || lines.some(line => line.orderLineId === pending.orderLineId))
  const numeric = value.trim() !== '' && /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : NaN
  const valid = kind === 'Remove' || Number.isFinite(numeric) && numeric >= 0 && numeric <= Number.MAX_SAFE_INTEGER && (kind !== 'Percentage' || numeric <= 100)
  const canStart = loaded && !awaitingRefresh && !busy && !pending && editable && valid && (target === '' || lines.some(line => line.orderLineId === target))
  const prepare = () => validateDiscountCommand({ schemaVersion: 1, commandRequestId: crypto.randomUUID(), tableSessionId: detail!.session.tableSessionId, expectedVersion: detail!.session.tableVersion, orderLineId: target || null, discountKind: kind === 'Remove' ? null : kind, requestedValue: kind === 'Remove' ? null : numeric })

  return <>
    <p>ทุกการเพิ่ม เปลี่ยน หรือลบ ต้องใช้ PIN ผู้มีสิทธิ์เฉพาะครั้งนี้ ส่วนลดจำนวนเงินเกินฐานได้ โดยใช้จริงไม่เกินฐาน</p>
    {!loaded && !failed && <p role="status">กำลังอ่านคำสั่งส่วนลดที่บันทึกไว้</p>}
    {failed ? <><p role="alert">บันทึกกู้คำสั่งส่วนลดไม่พร้อม ยังส่งส่วนลดไม่ได้</p>
      <button disabled={busy} onClick={reload}>อ่านคำสั่งส่วนลดอีกครั้ง</button></>
      : error && <p role="alert">{error}</p>}
    {cleanup && <button onClick={cleanup}>ล้างคำขอที่ทราบผลแล้วในเครื่อง</button>}
    {pending ? <div><p>มีคำสั่งส่วนลดค้างของโต๊ะ {pending.tableSessionId} · {pending.orderLineId === null ? 'ท้ายบิล' : 'รายการ ' + pending.orderLineId} · {pending.discountKind ?? 'ลบส่วนลด'} {pending.requestedValue ?? ''}</p>
      <p>คำขอ {pending.commandRequestId} · รุ่นโต๊ะ {pending.expectedVersion}</p>
      {canCheck && <button disabled={busy || !loaded} onClick={recover}>ตรวจผลส่วนลดที่ค้าง</button>}
      {notFound && <><button disabled={busy} onClick={() => { setPin(''); setPrompt(true) }}>🔑 ตรวจยืนยันคำสั่งเดิมกับสาขา</button>{!matches && <p>ข้อมูลโต๊ะหรือรายการเปลี่ยนแล้ว สาขาจะตรวจคำสั่งเดิมและปฏิเสธหากแก้ส่วนลดไม่ได้ โดยไม่เปลี่ยนเป้าหมายหรือเลขคำสั่ง</p>}</>}
    </div> : <>
      <fieldset disabled={busy || prompt || !loaded || !editable}><legend>กำหนดส่วนลด</legend>
        <label>เป้าหมายส่วนลด<select value={target} onChange={event => setTarget(event.target.value)}><option value="">ท้ายบิล</option>{lines.map(line => <option key={line.orderLineId} value={line.orderLineId}>{line.displayName} · จำนวน {line.activeQuantity} · ใช้ส่วนลดแล้ว {money(line.activeDiscountAmount)}</option>)}</select></label>
        <label>รูปแบบส่วนลด<select value={kind} onChange={event => setKind(event.target.value)}><option value="FixedAmount">จำนวนเงิน</option><option value="Percentage">เปอร์เซ็นต์</option><option value="Remove">ลบส่วนลด</option></select></label>
        {kind !== 'Remove' && <label>ค่าส่วนลด<input type="number" min={0} max={kind === 'Percentage' ? 100 : undefined} step="any" value={value} onChange={event => setValue(event.target.value)} /></label>}
        {!valid && <p>กรอกส่วนลดตั้งแต่ 0 ขึ้นไป เปอร์เซ็นต์ต้องไม่เกิน 100</p>}
      </fieldset>
      {awaitingRefresh && <p role="status">โหลดข้อมูลโต๊ะล่าสุดก่อนทำส่วนลดครั้งถัดไป</p>}
      {!editable && <p>เลือกโต๊ะที่กำลังรับออเดอร์ ส่วนลดแก้ไม่ได้ตั้งแต่สถานะรอชำระเงิน</p>}
      {detail?.billPreviewTotals && <p>ส่วนลดท้ายบิลที่ใช้จริงปัจจุบัน {money(detail.billPreviewTotals.billDiscountAmount)} บาท</p>}
      <button disabled={!canStart || prompt} onClick={() => { setPin(''); setPrompt(true) }}>🔑 ยืนยันส่วนลด</button>
    </>}
    {prompt && <form onSubmit={event => { event.preventDefault(); submit(prepare, canStart) }} aria-label="ยืนยันสิทธิ์ส่วนลด"><p>ยืนยัน {pending ? 'คำสั่งเดิม' : target ? 'ส่วนลดรายการ' : 'ส่วนลดท้ายบิล'} · {pending ? (pending.discountKind ?? 'ลบส่วนลด') : (kind === 'Remove' ? 'ลบส่วนลด' : kind)} {pending?.requestedValue ?? (kind === 'Remove' ? '' : value)}</p>
      <label>PIN ผู้อนุมัติส่วนลด<input autoFocus type="password" autoComplete="new-password" maxLength={128} value={pin} disabled={busy} onChange={event => setPin(event.target.value)} /></label>
      <button type="submit" disabled={busy || !pin || !(pending ? notFound : canStart)}>ยืนยัน PIN และส่งส่วนลด</button><button type="button" disabled={busy} onClick={() => { setPin(''); setPrompt(false) }}>ยกเลิกการกรอก PIN</button>
    </form>}

  </>
}
