import { useEffect, useId, useMemo, useRef, useSyncExternalStore } from 'react'
import type { BasketRecord } from './basketStore.ts'
import { canChooseMenu, canEditBasket, canEditPrice, type BasketEditorState, type createBasketEditor } from './basketEditor.ts'
import type { MenuItem, OrderLine } from '../api/orderingContracts.ts'
import { basketPanelStrings as s, editorIssueLabels, submissionBlockLabels } from './basketPanelStrings.ts'
import { basketSelectionMessages } from './basketSelectionMessages.ts'
import './BasketPanel.css'
import { DraftPriceLineControls, DraftPriceRecovery } from './DraftPriceControls.tsx'

type Controller = ReturnType<typeof createBasketEditor>
export interface DraftLineEdit {
  readonly basket: BasketRecord; readonly lineIndex: number
}
const money = new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 20 })
function Comment({ controller, state, index, disabled }: { controller: Controller; state: BasketEditorState; index: number; disabled: boolean }) {
  const { commentEdit, activity, issue } = state
  const basket = state.basket!
  const edit = commentEdit?.index === index ? commentEdit : null
  const button = useRef<HTMLButtonElement>(null), field = useRef<HTMLInputElement>(null)
  function discard() {
    if (!edit) return
    controller.discardComment(edit)
    field.current?.focus()
  }
  return <details className="basket-comment" data-editing={!!edit}><summary>{s.comment}</summary><form
    onKeyDown={event => {
      if (edit && event.key === 'Escape' && !event.nativeEvent.isComposing) {
        event.preventDefault()
        event.stopPropagation()
        discard()
      }
    }}
    onSubmit={async event => {
      event.preventDefault()
      if (!edit || disabled || issue) return
      const saved = await controller.applyComment(edit)
      if (saved && document.activeElement === document.body) button.current?.focus()
    }}>
    <label>หมายเหตุ<input ref={field} name="comment" value={edit?.text ?? basket.lines[index].comment ?? ''}
      disabled={disabled} readOnly={!!issue} onChange={event => controller.changeComment(index, event.target.value, basket)} /></label>
    <button ref={button} type="submit" disabled={disabled || !!issue} aria-disabled={!edit}>{s.applyComment}</button>
    {edit && <button type="button" disabled={activity !== 'idle'} onClick={discard}>ยกเลิกแก้หมายเหตุ</button>}
  </form></details>
}

export function BasketPanel({ controller, onSubmitStart, onEditLine, editing = false, onResumePicker, visible = true }: {
  onSubmitStart?: () => void
  controller: Controller; onEditLine?: (edit: DraftLineEdit, trigger: HTMLButtonElement) => void; visible?: boolean
  editing?: boolean; onResumePicker?: () => void
}) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
  const headingId = useId(), result = useRef<HTMLDivElement>(null)
  useEffect(() => { void controller.refresh(); return controller.cancel }, [controller])
  useEffect(() => { if (state.outcome) result.current?.focus() }, [state.outcome])
  const busy = state.activity !== 'idle' || state.phase !== 'ready'
  const editable = canEditBasket(state), comment = state.commentEdit, priceEdit = state.priceEdit
  const lines = state.basket?.lines ?? [], outcome = state.outcome
  const unreadable = state.issue === 'storageUnavailable' && !state.basket
  const status = outcome?.kind === 'durable' ? outcome.response.result.status === 'BranchAccepted' ? s.accepted : s.rejected
    : outcome?.kind === 'pending' ? s.pending : outcome?.kind === 'blocked' ? submissionBlockLabels[outcome.reason] : null
  const menu = state.menu && (!state.basket || state.menu.masterDataVersion === state.basket.sessionMasterDataVersion) ? state.menu : null
  const messages = useMemo(() => basketSelectionMessages(state, menu), [state, menu])
  const lineList = useRef<HTMLDivElement>(null)
  const summary = messages.size > 0 && <button type="button" className="basket-issue-summary"
    onClick={() => lineList.current?.querySelector<HTMLElement>('.basket-line-issue')?.focus()}>
    ตรวจรายการที่ต้องแก้ {messages.size} รายการ
  </button>
  const items = new Map(menu?.items.map(item => [item.sellableItemId, item]) ?? [])
  const commentItem = comment?.basket.lines[comment.index].sellableItemId
  return <section className="basket-panel" aria-labelledby={headingId} aria-busy={busy}>
    <header className="basket-heading"><div><h2 id={headingId}>{s.title} ({unreadable ? '—' : lines.length})</h2>{state.detail && <p>{state.issue === 'tableChanged' ? 'โต๊ะเดิม' : 'โต๊ะ'}: {state.detail.session.tableId}</p>}</div>
      <button onClick={() => { void controller.refresh() }} disabled={busy || !!comment || !!state.addition || !!priceEdit}>{s.refresh}</button></header>
    <fieldset className="basket-fulfillment" hidden={!!comment || !!priceEdit} disabled={!canChooseMenu(state)}><legend>{s.next}</legend>
      {(['DineIn', 'Takeaway'] as const).map(type => <label key={type}><input type="radio" name={`${headingId}-fulfillment`} checked={state.newFulfillment === type} onChange={() => { controller.setNewFulfillment(type) }} />{type === 'DineIn' ? s.dineIn : s.takeaway}</label>)}</fieldset>
    {state.phase !== 'ready' && <p role="status">{s.loading}</p>}
    {state.issue && !(outcome?.kind === 'blocked' && outcome.reason === state.issue) && !(state.basket?.pendingRequestId && state.issue === 'refreshRequired') && <p className="basket-notice" role="status">{editorIssueLabels[state.issue]}</p>}
    {state.editError && <p className="basket-error" role="alert">{s.editError}</p>}
    {state.activity !== 'idle' && <p role="status">{s[state.activity]}</p>}
    <DraftPriceRecovery key={String(visible)} controller={controller} state={state} />
    {status && <div ref={result} className={`basket-result ${outcome?.kind === 'durable' ? outcome.response.result.status === 'BranchAccepted' ? 'accepted' : 'rejected' : ''}`} tabIndex={-1} role="status"><strong>{status}</strong>
      {outcome?.kind === 'durable' && <><p>Request ID: {outcome.requestId}</p>{!outcome.localApplied && <p>{s.localWarning}</p>}</>}
      {(outcome?.kind === 'blocked' || outcome?.kind === 'pending' && unreadable) && outcome.requestId && <p>Request ID: {outcome.requestId}</p>}
      {summary}</div>}
    <div className="basket-lines" ref={lineList} role="region" aria-label="รายการในตะกร้า" tabIndex={0}>
      {!status && summary}
      {state.phase === 'ready' && !unreadable && !lines.length && <p className="basket-empty">{s.empty}</p>}
      {(['DineIn', 'Takeaway'] as const).map(type => {
        const matching = lines.map((line, index) => ({ line, index })).filter(row => row.line.fulfillmentType === type)
        if (!matching.length) return null
        return <section key={type} aria-label={type === 'DineIn' ? s.dineIn : s.takeaway}><h3>{type === 'DineIn' ? s.dineIn : s.takeaway}</h3>
          {matching.map(({ line, index }) => {
            const item = items.get(line.sellableItemId), name = item?.displayName ?? line.sellableItemId
            const problems = messages.get(index)
            const replace = async (next: OrderLine, target?: HTMLElement) => {
              const saved = await controller.replaceLine(index, next, state.basket!)
              if (saved && target?.isConnected && document.activeElement === document.body) target.focus()
              return saved
            }
            return <article className="basket-line" key={`${state.basket!.basketId}:${index}`} aria-label={`รายการ ${index + 1}: ${name}`}>
              <div className="basket-line-title"><strong>{name}</strong><span>{type === 'DineIn' ? s.dineIn : s.takeaway}</span></div>
              {problems && <div className="basket-line-issue" tabIndex={-1} role="group" aria-label={`ตรวจรายการ ${index + 1} ${name}`}>
                <strong>รายการ {index + 1} · {outcome?.kind === 'durable' ? 'สาขาปฏิเสธ' : 'ตรวจสอบก่อนส่ง'}</strong>
                <ul>{[...problems].map(message => <li key={message}>{message}</li>)}</ul>
              </div>}
              <p className="basket-unit">{s.unitPrice}: {state.basket?.draftPrices?.[index]?.receipt ? money.format(state.basket.draftPrices[index]!.receipt!.effectiveUnitPrice) : item?.unitPrice == null ? '—' : money.format(item.unitPrice)} บาท</p>
              {line.options?.map((option, optionIndex) => {
                const value: MenuItem | undefined = item?.optionGroups.find(group => group.optionGroupId === option.optionGroupId)?.options.find(value => value.sellableItemId === option.sellableItemId)
                return <p className="basket-option" key={optionIndex}>+ {value?.displayName ?? option.sellableItemId} ×{option.quantity} · {value?.unitPrice == null ? '—' : money.format(value.unitPrice)} บาท</p>
              })}
              {line.comment && <p className="basket-saved-comment">หมายเหตุ: {line.comment}</p>}
              <div className="basket-line-actions"><div className="basket-quantity"><button aria-label={`ลดจำนวน ${name}`} disabled={!editable || line.quantity <= 1} onClick={event => { void replace({ ...line, quantity: line.quantity - 1 }, event.currentTarget) }}>−</button>
                <output aria-label={`จำนวน ${name}`}>{line.quantity}</output><button aria-label={`เพิ่มจำนวน ${name}`} disabled={!editable || line.quantity >= 2_147_483_647} onClick={event => { void replace({ ...line, quantity: line.quantity + 1 }, event.currentTarget) }}>+</button></div>
                <label>รับสินค้า<select aria-label={`รับสินค้า ${name}`} disabled={!editable} value={line.fulfillmentType} onChange={event => { void replace({ ...line, fulfillmentType: event.target.value as OrderLine['fulfillmentType'] }) }}><option value="DineIn">{s.dineIn}</option><option value="Takeaway">{s.takeaway}</option></select></label>
                <button className="basket-delete" disabled={!editable} aria-label={`${s.remove} ${name}`} onClick={() => { void controller.removeLine(index, state.basket!) }}>{s.remove}</button></div>
              {onEditLine && <button className="basket-edit-options" disabled={!editable || editing || !item} aria-label={`แก้ตัวเลือก ${name}`} onClick={event => {
                onEditLine({ basket: state.basket!, lineIndex: index }, event.currentTarget)
              }}>แก้ตัวเลือก</button>}
              <Comment controller={controller} state={state} index={index}
                disabled={busy || editing || (!editable && comment?.index !== index)} />
              <DraftPriceLineControls key={JSON.stringify([state.basket!.basketId, state.basket!.revision, state.detail?.session.tableVersion, state.detail?.session.status, index, state.activity, editing, visible])} controller={controller} state={state} index={index} editable={!editing && canEditPrice(state, index)} />
            </article>
          })}</section>
      })}
    </div>
    <footer className="basket-footer">{!state.basket?.pendingRequestId && !comment && !state.addition && !priceEdit && <p>{s.confirmedTotals}</p>}
      {state.basket?.pendingRequestId && <><p className="basket-notice">{(!outcome || outcome.kind === 'blocked') && <>{s.pending}<br /></>}Request ID: {state.basket.pendingRequestId}</p>
        <button disabled={busy || !!state.priceResolution} onClick={() => { void controller.recover() }}>{s.check}</button>
        {!(outcome?.kind === 'durable' && outcome.requestId === state.basket.pendingRequestId) && <button disabled={busy || !!state.priceResolution || state.issue === 'tableChanged'} onClick={() => { void controller.retry() }}>{s.retry}</button>}</>}
      {comment && <div className="basket-comment-notice">
        <p role="status">{state.issue ? 'ยังไม่ได้บันทึกหมายเหตุ คัดลอกข้อความที่ต้องการไว้ แล้วยกเลิกแก้หมายเหตุก่อนอ่านข้อมูลใหม่'
          : 'กรุณาใช้หรือยกเลิกหมายเหตุก่อนแก้รายการอื่นหรือส่งออเดอร์'}</p>
        <button type="button" disabled={busy} onClick={() => {
          const details = lineList.current?.querySelector<HTMLDetailsElement>('.basket-comment[data-editing="true"]')
          if (details) { details.open = true; details.querySelector('input')?.focus() }
        }}>กลับไปแก้หมายเหตุ รายการ {comment.index + 1} {commentItem && (items.get(commentItem)?.displayName ?? commentItem)}</button>
      </div>}
      {priceEdit && <div className="basket-comment-notice">
        <p role="status">ราคาใหม่รายการ {priceEdit.index + 1} ยังไม่ได้รับอนุมัติ กรุณายืนยันหรือยกเลิกการแก้ราคาก่อนส่งออเดอร์</p>
        <button type="button" onClick={() => {
          const section = lineList.current?.querySelector<HTMLElement>('[data-price-edit="true"]')
          section?.querySelector<HTMLInputElement>('input[type="password"], fieldset:enabled input')?.focus()
        }}>กลับไปแก้ราคา รายการ {priceEdit.index + 1}</button>
      </div>}
      {state.addition && <div className="basket-comment-notice">
        <p role="status" className="basket-pending-item">
          ยังไม่ได้ลงตะกร้า · <strong>{state.addition.item.displayName}</strong>
          {state.issue ? ' · ยกเลิกการเลือกแล้วอ่านข้อมูลใหม่' : ' · ลงตะกร้าหรือยกเลิกก่อนส่งออเดอร์'}
        </p>
        {onResumePicker && <button type="button" disabled={busy} onClick={onResumePicker}>กลับไปเลือกเมนูที่ค้างอยู่</button>}
      </div>}
      {editing && <div className="basket-comment-notice">
        <p role="status">กรุณายืนยันหรือยกเลิกตัวเลือกเดิมก่อนแก้ตัวเลือกอื่นหรือส่งออเดอร์</p>
        {onResumePicker && <button type="button" onClick={onResumePicker}>กลับไปแก้ตัวเลือก</button>}
      </div>}
      {!state.basket?.pendingRequestId && <button className="basket-submit" disabled={!editable || !lines.length || editing || state.basket?.draftPrices?.some(entry => entry?.invalid)} onClick={() => { onSubmitStart?.(); void controller.submit() }}>ส่งออเดอร์ {unreadable ? '—' : lines.length} รายการ</button>}</footer>
  </section>
}
