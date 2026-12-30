import { useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type Ref } from 'react'
import type { SessionDetail } from '../api/orderingContracts.ts'
import type { createOrderingClient } from '../api/orderingClient.ts'
import { createBasketEditor } from './basketEditor.ts'
import { BasketPanel, type DraftLineEdit } from './BasketPanel.tsx'
import { MenuSelector } from './MenuSelector.tsx'
import type { BasketSubmissionResult } from './basketSubmission.ts'
import './OrderEntryWorkspace.css'

export interface OrderingEntryPort { client: ReturnType<typeof createOrderingClient>; factory: IDBFactory }

export type OrderEntryExit = (destination: string, proceed: () => void) => void
type Departure = { intent: object; destination: string; proceed: () => void }

export function OrderEntryWorkspace({ port, sessionId, listedSession, sentSession, sent, onSubmitStart, onAccepted, exitRef }: {
  listedSession?: SessionDetail['session']
  sentSession?: SessionDetail['session']
  exitRef?: Ref<OrderEntryExit>
  onSubmitStart: () => void
  port: OrderingEntryPort; sessionId: string; sent: ReactNode; onAccepted: (outcome: Extract<BasketSubmissionResult, { kind: 'durable' }>) => void
}) {
  const controller = useMemo(() => createBasketEditor(port.client, sessionId, port.factory), [port.client, port.factory, sessionId])
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
  useLayoutEffect(() => {
    if (listedSession) controller.observeSession(listedSession)
    if (sentSession) controller.observeSession(sentSession)
  }, [controller, listedSession, sentSession])
  const lineCount = state.issue === 'storageUnavailable' && !state.basket ? '—' : state.basket?.lines.length ?? 0
  const [tab, setTab] = useState<'basket' | 'sent'>('basket')
  const editSequence = useRef(0)
  const [edit, setEdit] = useState<{ owner: typeof controller; target: DraftLineEdit; trigger: HTMLButtonElement; id: number } | null>(null)
  const activeEdit = edit?.owner === controller ? edit : null
  const liveEdit = useRef(activeEdit)
  const focusOptions = useRef<() => void>(null)
  const restoreTrigger = useRef(false)
  const id = useId(), acknowledged = useRef<{ owner: typeof controller; requestId: string; localApplied: boolean } | null>(null)
  const tabs = useRef<HTMLDivElement>(null)
  const basketRegion = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const previous = liveEdit.current
    liveEdit.current = activeEdit
    // The row buttons are enabled again only after the picker has unmounted.
    if (!previous || previous.owner !== controller || activeEdit) return
    const trigger = previous.trigger
    if (tab === 'sent') tabs.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus()
    else if (restoreTrigger.current && trigger.isConnected && !trigger.disabled) trigger.focus()
    else basketRegion.current?.focus()
    restoreTrigger.current = false
  }, [activeEdit, controller, tab])
  useEffect(() => {
    const outcome = state.outcome
    if (outcome?.kind === 'durable' && outcome.response.result.status === 'BranchAccepted'
      && (acknowledged.current?.owner !== controller || acknowledged.current.requestId !== outcome.requestId ||
        !acknowledged.current.localApplied && outcome.localApplied)) {
      acknowledged.current = { owner: controller, requestId: outcome.requestId, localApplied: outcome.localApplied }
      onAccepted(outcome)
    }
  }, [state.outcome, controller, onAccepted])
  // Only voluntary navigation asks to discard a proposal. A lock or owner change always unmounts immediately.
  const intent = state.activity === 'idle' ? state.commentEdit ?? state.priceEdit ?? state.addition ?? activeEdit : null
  const [departure, setDeparture] = useState<Departure | null>(null)
  const pending = departure && departure.intent === intent ? departure : null
  const stay = useRef<HTMLButtonElement>(null), returning = useRef(false)
  useImperativeHandle(exitRef, () => (destination, proceed) => {
    if (intent) setDeparture({ intent, destination, proceed })
    else proceed()
  }, [intent])
  useLayoutEffect(() => {
    if (pending) stay.current?.focus()
    else if (returning.current) tabs.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus()
    returning.current = false
  }, [pending])
  const unsaved = !!intent
  useEffect(() => {
    if (!unsaved) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [unsaved])
  function resume() {
    returning.current = true
    setDeparture(null)
  }
  const description = state.commentEdit ? 'หมายเหตุ' : state.priceEdit ? 'ราคา' : state.addition ? 'เมนูที่ยังไม่ได้ลงตะกร้า' : 'ตัวเลือกของรายการเดิม'
  return <>
    {pending && <section className="entry-leave panel" role="alertdialog" aria-labelledby={id + '-leave-title'} aria-describedby={id + '-leave-detail'}
      onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); resume() } }}>
      <h2 id={id + '-leave-title'}>มีรายการที่ยังไม่ได้ยืนยัน</h2>
      <p id={id + '-leave-detail'}>หากไปที่ “{pending.destination}” ระบบจะทิ้ง{description}{state.addition ? '' : 'ที่ยังไม่ยืนยัน'} รายการที่บันทึกในตะกร้าแล้วจะยังอยู่</p>
      <div>
        <button ref={stay} onClick={resume}>อยู่หน้าเดิม</button>
        <button onClick={pending.proceed}>ทิ้งการแก้ไขและออก</button>
      </div>
    </section>}
    <div className="order-entry-workspace" hidden={!!pending}>
    <section className="order-entry-left" aria-label="ตะกร้าและรายการที่ส่งแล้ว" ref={basketRegion} tabIndex={-1}>
      <div className="order-entry-tabs" ref={tabs} role="tablist" aria-label="รายการของโต๊ะ" onKeyDown={event => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'Home' || event.key === 'End') {
          event.preventDefault()
          const next = event.key === 'Home' ? 'basket' : event.key === 'End' ? 'sent' : tab === 'basket' ? 'sent' : 'basket'
          setTab(next); tabs.current?.querySelector<HTMLButtonElement>(`[data-tab="${next}"]`)?.focus()
        }
      }}>
        {(['basket', 'sent'] as const).map(value => <button key={value} id={`${id}-${value}-tab`} data-tab={value} role="tab" aria-selected={tab === value}
          aria-controls={`${id}-${value}-panel`} tabIndex={tab === value ? 0 : -1} onClick={() => setTab(value)}>{value === 'basket' ? `ตะกร้า (${lineCount})` : 'ส่งแล้ว'}</button>)}
      </div>
      <div className="entry-tab-panel" role="tabpanel" hidden={tab !== 'basket'} id={`${id}-basket-panel`} aria-labelledby={`${id}-basket-tab`}><BasketPanel controller={controller} onSubmitStart={onSubmitStart} visible={tab === 'basket' && !pending}
        editing={activeEdit !== null} onResumePicker={() => focusOptions.current?.()}
        onEditLine={(target, trigger) => { setTab('basket'); setEdit({ owner: controller, target, trigger, id: ++editSequence.current }) }} /></div>
      <div className="entry-tab-panel" role="tabpanel" hidden={tab !== 'sent'} id={`${id}-sent-panel`} aria-labelledby={`${id}-sent-tab`}>{sent}</div>
    </section>
    <MenuSelector key={`${sessionId}:${activeEdit?.id ?? 'new'}`} controller={controller} editTarget={activeEdit?.target} focusPickerRef={focusOptions}
      onEndEditing={stale => {
        // A late save from an obsolete view must not close or refocus a newer editor.
        if (liveEdit.current !== activeEdit) return
        // Removing a line can reuse its button for a different item at the same index.
        restoreTrigger.current = !stale
        setEdit(null)
      }} onBeginSelection={() => { setTab('basket'); setEdit(null) }} />
    </div>
  </>
}
