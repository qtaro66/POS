import { useState, type FormEvent } from 'react'
import type { createOrderingClient } from '../api/orderingClient.ts'
import { validateNoticeCopyIntent, type NoticeCopyIntent, type NoticeCopyStatus, type NoticeCopyTarget } from '../api/noticeReprintContracts.ts'
import { createNoticeCopyJournal } from './noticeReprintJournal.ts'
import { useTransferCommand, useTransferOwnerKey } from './useTransferCommand.ts'

type Client = ReturnType<typeof createOrderingClient>
type Props = { client: Client; target: NoticeCopyTarget; factory?: IDBFactory }
type Result = Pick<NoticeCopyStatus, 'receipt' | 'status'>

export function NoticeReprint(props: Props) {
  const owner = useTransferOwnerKey(props.client, props.factory)
  return <NoticeReprintForm key={JSON.stringify([owner, props.client.noticeReprintScope, props.target])} {...props} />
}

function NoticeReprintForm({ client, target, factory }: Props) {
  const [journal] = useState(() => createNoticeCopyJournal(client.noticeReprintScope, target, factory))
  const { view, busy, submit, replay, read, reread } = useTransferCommand<NoticeCopyIntent, Result>(journal, {
    async post(intent, signal) {
      const receipt = await client.queueNoticeReprint(target, intent, signal)
      return { receipt, status: 'PrintQueued' }
    },
    async lookup(intent, signal) {
      const response = await client.noticeReprintStatus(intent.commandRequestId, target, signal)
      return response.kind === 'ok' ? response.value : null
    },
  })
  return <section aria-label="พิมพ์สำเนาใบแจ้งย้ายที่ไม่ทราบผล">
    <h4>พิมพ์สำเนาใบแจ้งย้าย</h4><p>ตรวจเครื่องจริงก่อนยืนยัน สำเนาเป็นงานใหม่และอาจซ้ำกับกระดาษเดิม ใช้ผู้ล็อกอินปัจจุบันโดยไม่ต้องกรอก PIN เพิ่ม</p>
    {view.kind === 'blocked' && <p role="alert">{view.reason === 'storage' ? 'บันทึกกู้สถานะไม่พร้อม จึงยังส่งคำสั่งไม่ได้' :
      view.reason === 'save' ? 'บันทึกคำขอสำเนาไม่ได้ ยังไม่ได้ส่งคำสั่ง กรุณาอ่านคำขอในเครื่องอีกครั้ง' :
        'ตรวจสอบคำขอสำเนาเดิมในเครื่องไม่ได้ จึงไม่ได้ส่งคำสั่ง กรุณาตรวจคำขอในแท็บอื่นแล้วอ่านอีกครั้ง'}</p>}
    {view.kind === 'saving' && <p role="status">กำลังบันทึกและตรวจสอบคำขอสำเนา</p>}
    {view.kind === 'resolved' && <>
      <p role="status">บันทึกงานสำเนาแล้ว: {view.result.status} — ยังไม่ยืนยันว่ากระดาษออก</p>
      {view.cleanup && !busy && <p role="alert">ยืนยันงานสำเนาแล้ว แต่ยังล้างคำขอในเครื่องไม่ได้ อ่านคำขออีกครั้งโดยไม่ส่งพิมพ์ซ้ำ</p>}
    </>}
    {(view.kind === 'blocked' || (view.kind === 'resolved' && view.cleanup)) &&
      <button disabled={busy} onClick={reread}>อ่านคำขอสำเนาอีกครั้ง</button>}
    {view.kind === 'pending' && <>
      <p>มีคำสั่งสำเนาเดิมรอยืนยันผล</p>
      <p>คำขอ {view.intent.commandRequestId} · เหตุผล {view.intent.reason}</p>
      {view.issue && <p role="alert">{view.issue === 'notFound' ? 'ยังไม่พบคำสั่งเดิม ตรวจสถานะหรือส่งคำสั่งเดิมอีกครั้งโดยยืนยันเอง' : 'ยังยืนยันผลคำสั่งไม่ได้ กรุณาตรวจคำสั่งเดิมก่อนทำรายการใหม่'}</p>}
      <button disabled={busy} onClick={read}>ตรวจสถานะคำสั่งสำเนาเดิม</button>
      <button disabled={busy} onClick={replay}>ส่งคำสั่งสำเนาเดิมอีกครั้ง</button>
    </>}
    {(view.kind === 'ready' || view.kind === 'loading' || (view.kind === 'blocked' && view.reason === 'storage')) &&
      <NoticeCopyDraft ready={view.kind === 'ready' && !busy} submit={submit} />}
  </section>
}

function NoticeCopyDraft({ ready, submit }: { ready: boolean; submit: (intent: NoticeCopyIntent) => void }) {
  const [reason, setReason] = useState(''), [inspected, setInspected] = useState(false), [risk, setRisk] = useState(false)
  const [invalid, setInvalid] = useState(false)
  const valid = ready && !!reason.trim() && inspected && risk
  function confirm(event: FormEvent) {
    event.preventDefault()
    if (!valid) return
    try { submit(validateNoticeCopyIntent({ schemaVersion: 1, commandRequestId: crypto.randomUUID(), reason, printerInspected: inspected, duplicateRiskAccepted: risk })) }
    catch { setInvalid(true) }
  }
  return <form onSubmit={confirm}>
    {invalid && <p role="alert">สร้างคำขอสำเนาไม่ได้ กรุณาตรวจสอบเหตุผลอีกครั้ง</p>}
    <label>เหตุผลพิมพ์สำเนาใบแจ้งย้าย<textarea maxLength={4096} required value={reason} onChange={event => { setReason(event.target.value); setInvalid(false) }} /></label>
    <label><input type="checkbox" checked={inspected} onChange={event => setInspected(event.target.checked)} />ตรวจเครื่องพิมพ์จริงแล้ว</label>
    <label><input type="checkbox" checked={risk} onChange={event => setRisk(event.target.checked)} />ยอมรับความเสี่ยงที่กระดาษอาจพิมพ์ซ้ำ</label>
    <button disabled={!valid}>ยืนยันสร้างงานสำเนาใหม่</button>
  </form>
}
