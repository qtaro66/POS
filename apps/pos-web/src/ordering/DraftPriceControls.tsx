import { useRef, useState } from 'react'
import { proposedPrice, type PriceEdit, type createBasketEditor } from './basketEditor.ts'

type Controller = ReturnType<typeof createBasketEditor>
type State = ReturnType<Controller['getSnapshot']>
const amount = (value: number) => value.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 20 })
function targetLine(basket: NonNullable<State['basket']>, draftLineId: string) {
  const index = basket.draftPrices?.findIndex(entry => entry?.draftLineId === draftLineId) ?? -1
  const line = basket.lines[index]
  return line ? `รายการที่ ${index + 1} · ${line.sellableItemId} · จำนวน ${line.quantity}` : 'ไม่พบรายการเดิมในตะกร้า'
}
function Pin({ label, confirm, cancel }: { label: string; confirm: (value: string) => void; cancel: () => void }) {
  const [pin, setPin] = useState('')
  return <form aria-label={label} onKeyDown={event => {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
    event.stopPropagation(); event.preventDefault(); setPin(''); cancel()
  }} onSubmit={event => { event.preventDefault(); if (!pin || pin.length > 128) return; const fresh = pin; setPin(''); confirm(fresh) }}>
    <label>PIN ผู้อนุมัติราคาตะกร้า<input autoFocus type="password" autoComplete="new-password" maxLength={128} value={pin} onChange={event => setPin(event.target.value)} /></label>
    <button type="submit" disabled={!pin}>ยืนยัน PIN ราคาตะกร้า</button><button type="button" onClick={() => { setPin(''); cancel() }}>ยกเลิก PIN ราคาตะกร้า</button>
  </form>
}
export function DraftPriceRecovery({ controller, state }: { controller: Controller; state: State }) {
  return <><div aria-live="polite">{state.priceMessage && <p role="status">{state.priceMessage}</p>}</div>
    {state.priceHead && <section aria-label="ราคาอนุมัติล่าสุดจากสาขา"><h3>ตรวจราคาอนุมัติล่าสุด</h3>
      <p>รายการ {state.priceHead.previous.command.sellableItemId} · ราคาในเครื่อง {amount(state.priceHead.previous.effectiveUnitPrice)} → สาขาล่าสุด {amount(state.priceHead.value.receipt.effectiveUnitPrice)} บาทต่อหน่วย</p>
      <p>Master {amount(state.priceHead.value.receipt.masterUnitPrice)} · ผู้อนุมัติ {state.priceHead.value.receipt.approverEmployeeId}</p>{state.priceHead.value.receipt.command.reason && <p>เหตุผลที่สาขาบันทึก: {state.priceHead.value.receipt.command.reason}</p>}
      {state.priceHead.value.consumption ? <p role="alert">การอนุมัตินี้ถูกใช้ส่งออเดอร์แล้ว ใช้กับตะกร้าซ้ำไม่ได้ · คำขอ {state.priceHead.value.consumption.orderRequestId} · รายการ {state.priceHead.value.consumption.orderLineId}</p>
        : state.priceHead.value.sessionStatus !== 'Ordering' ? <p role="alert">โต๊ะยังไม่พร้อมส่งออเดอร์ เก็บราคาเดิมไว้เพื่อตรวจสอบ</p>
          : <><p>เป็นราคาอนุมัติที่สาขาบันทึกแล้ว การรับข้อมูลนี้ไม่ส่งออเดอร์หรือเปลี่ยนราคาที่สาขา</p><button disabled={state.activity !== 'idle'} onClick={() => { void controller.acceptPriceHead() }}>ยืนยันรับราคาล่าสุดกับรายการเดิม</button></>}
      <button disabled={state.activity !== 'idle'} onClick={() => controller.closePriceHead()}>ปิดผลตรวจราคาล่าสุด</button>
    </section>}
    {state.priceResolution && <KnownPrice controller={controller} state={state} />}
    {!state.priceResolution && state.basket?.pendingPrice && <PendingPrice key={JSON.stringify([state.basket.basketId, state.basket.revision, state.basket.pendingPrice.commandRequestId, state.priceNotFound, state.activity])} controller={controller} state={state} />}
  </>
}
function KnownPrice({ controller, state }: { controller: Controller; state: State }) {
  const { basket, receipt } = state.priceResolution!
  const command = basket.pendingPrice!
  return <section aria-label="ผลราคาตะกร้าที่สาขายืนยันแล้ว">
    <h3>{receipt ? 'สาขาอนุมัติราคาแล้ว' : 'สาขาปฏิเสธคำขอราคาแล้ว'}</h3>
    <p>{targetLine(basket, command.draftLineId)} · ราคาที่ขอ {amount(command.newUnitPrice)} บาทต่อหน่วย</p>
    <p>คำขอ {command.commandRequestId} · รุ่นโต๊ะ {command.expectedVersion}</p>
    {receipt && <p>ผู้อนุมัติ {receipt.approverEmployeeId} · ราคาเดิม {amount(receipt.previousUnitPrice)} บาทต่อหน่วย</p>}
    <p>บันทึกผลเดิมลงตะกร้าในเครื่องเท่านั้น ไม่มีการส่งออเดอร์หรือขออนุมัติราคาซ้ำ</p>
    <button disabled={state.phase !== 'ready' || state.activity !== 'idle'} onClick={() => { void controller.finishPrice() }}>บันทึกผลราคาที่ทราบแล้วในเครื่อง</button>
  </section>
}

function PendingPrice({ controller, state }: { controller: Controller; state: State }) {
  const [prompt, setPrompt] = useState(false), basket = state.basket!, command = basket.pendingPrice!, busy = state.activity !== 'idle' || state.phase !== 'ready'
  return <section aria-label="คำสั่งราคาตะกร้าที่ค้าง"><h3>มีคำสั่งราคาตะกร้าค้าง</h3>
    <p>{targetLine(basket, command.draftLineId)} · ราคาใหม่ {amount(command.newUnitPrice)} บาท · ยังส่งหรือแก้ตะกร้านี้ไม่ได้</p>
    <p>คำขอ {command.commandRequestId} · รุ่นโต๊ะ {command.expectedVersion}</p>
    {command.reason && <p>เหตุผลที่บันทึก {command.reason}</p>}
    <button disabled={busy || prompt} onClick={() => { void controller.recoverPrice() }}>ตรวจผลราคาตะกร้าที่ค้าง</button>
    {state.priceNotFound && <><button disabled={busy || prompt} onClick={() => setPrompt(true)}>🔑 ใช้ PIN ใหม่กับคำสั่งราคาเดิม</button>
      {prompt && <Pin label="ยืนยันคำสั่งราคาตะกร้าเดิม" cancel={() => setPrompt(false)} confirm={pin => { setPrompt(false); void controller.retryPrice(pin) }} />}</>}
  </section>
}
export function DraftPriceLineControls({ controller, state, index, editable }: { controller: Controller; state: State; index: number; editable: boolean }) {
  const [approval, setApproval] = useState<PriceEdit | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const basket = state.basket!, receipt = basket.draftPrices?.[index]?.receipt, line = basket.lines[index]
  const edit = state.priceEdit?.index === index ? state.priceEdit : null
  const value = edit?.value ?? '', reason = edit?.reason ?? ''
  const numeric = edit && proposedPrice(edit, state.detail?.session.tableVersion)
  const prompt = editable && !!edit && approval === edit && numeric !== null
  function discard() {
    if (!edit) return
    setApproval(null)
    controller.discardPriceEdit(edit)
    input.current?.focus()
  }
  return <section aria-label={`ราคาตะกร้ารายการ ${index + 1}`} data-price-edit={!!edit}
    onKeyDown={event => {
      if (!edit || event.key !== 'Escape' || event.nativeEvent.isComposing) return
      event.preventDefault(); event.stopPropagation()
      if (prompt) setApproval(null)
      else discard()
    }}>
    {receipt && <><p>ราคาอนุมัติ {amount(receipt.effectiveUnitPrice)} บาทต่อหน่วย · ผู้อนุมัติ {receipt.approverEmployeeId}</p>
      <p>Master {amount(receipt.masterUnitPrice)} · เดิม {amount(receipt.previousUnitPrice)} → ใหม่ {amount(receipt.effectiveUnitPrice)}</p>{receipt.command.reason && <p>เหตุผลราคา: {receipt.command.reason}</p>}
      <p>คงราคาอนุมัติเมื่อแก้จำนวน ตัวเลือก รับสินค้า หรือหมายเหตุ</p></>}
    {basket.draftPrices?.[index]?.invalid && <><p role="alert">การอนุมัติราคาเดิมใช้ไม่ได้ ตรวจรายการหรือยืนยันราคาใหม่ก่อนส่ง</p>
      <button disabled={!editable || !!edit} onClick={() => { void controller.inspectPriceHead(index, basket) }}>ตรวจราคาล่าสุดจากสาขารายการ {index + 1}</button></>}
    <fieldset disabled={!editable || prompt}><legend>เปลี่ยนราคาสินค้าในตะกร้า</legend>
      <label>ราคาใหม่รายการ {index + 1}<input ref={input} inputMode="decimal" value={value} onChange={event => controller.changePriceEdit(index, basket, edit, event.target.value, reason)} /></label>
      <label>เหตุผลราคาตะกร้ารายการ {index + 1} (ไม่บังคับ)<input maxLength={500} value={reason} onChange={event => controller.changePriceEdit(index, basket, edit, value, event.target.value)} /></label>
    </fieldset>
    <p>ราคาต่อหน่วยสำหรับทั้งจำนวนของรายการนี้ ตัวเลือกคิดเพิ่มตามเดิม ทุกการเปลี่ยนราคาต้องใช้ PIN</p>
    {numeric === null && value && <p>กรอกราคาตั้งแต่ 0 ขึ้นไปในช่วงที่หน้าจอรองรับ และเหตุผลไม่เกิน 500 ตัวอักษร</p>}
    <button disabled={!editable || numeric === null || prompt} onClick={() => setApproval(edit)}>🔑 ยืนยันราคาตะกร้ารายการ {index + 1}</button>
    {edit && !prompt && <button type="button" onClick={discard}>ยกเลิกแก้ราคา รายการ {index + 1}</button>}
    {prompt && <><p>ยืนยันราคา {amount(numeric)} บาทต่อหน่วย · รายการที่ {index + 1} · {line.sellableItemId} · จำนวน {line.quantity}</p><Pin label={`อนุมัติราคาตะกร้ารายการ ${index + 1}`} cancel={() => setApproval(null)} confirm={pin => { setApproval(null); void controller.confirmPriceEdit(edit, pin) }} /></>}
  </section>
}
