import { boundedRead } from '../shell/systemReadDeadline.ts'
import { snapshotOrderLines, type createOrderingClient } from '../api/orderingClient.ts'
import type { FulfillmentType, OrderLine, SessionDetail, SessionMenu } from '../api/orderingContracts.ts'
import { createBasketStore, type BasketRecord, type BasketVersion } from './basketStore.ts'
import { basketSelectionProblem, createBasketSubmission, type BasketSubmissionResult } from './basketSubmission.ts'
import { DraftPriceRejected, validateDraftPriceCommand, type DraftPriceCommand, type DraftPriceReceipt } from '../api/draftPriceContracts.ts'
import type { DraftPriceHead } from '../api/draftPriceHeadContracts.ts'
import type { DraftPriceLine } from './draftPriceBasket.ts'

type Client = ReturnType<typeof createOrderingClient>
type EditorIssue = 'storageUnavailable' | 'sessionUnavailable' | 'sessionLocked' | 'catalogUnavailable' | 'catalogChanged' | 'localWriteFailed' | 'refreshRequired'
export interface DraftPriceReview extends BasketVersion { readonly previous: DraftPriceReceipt; readonly value: DraftPriceHead }
export interface BasketEditorState {
  readonly priceHead: DraftPriceReview | null
  readonly phase: 'idle' | 'loading' | 'ready'
  readonly activity: 'idle' | 'saving' | 'submitting' | 'recovering' | 'retrying' | 'authorizingPrice' | 'recoveringPrice'
  readonly priceMessage: string | null
  readonly priceNotFound: boolean
  readonly basket: BasketRecord | null
  readonly detail: SessionDetail | null
  readonly menu: SessionMenu | null
  readonly issue: EditorIssue | null
  readonly editError: 'invalidLine' | 'selectionUnavailable' | null
  readonly newFulfillment: FulfillmentType
  readonly outcome: BasketSubmissionResult | null
}

/** Device-persistent editor state. No optimistic basket edits or network calls at construction. */
export function createBasketEditor(client: Client, tableSessionId: string, factory: IDBFactory | undefined = globalThis.indexedDB) {
  const baskets = createBasketStore(factory), submission = createBasketSubmission(client, factory)
  const scope = Object.freeze({ ...client.scope, employeeId: client.employeeId, tableSessionId })
  let state: BasketEditorState = { phase: 'idle', activity: 'idle', basket: null, detail: null, menu: null, issue: null, editError: null, newFulfillment: 'DineIn', outcome: null, priceMessage: null, priceNotFound: false, priceHead: null }
  const listeners = new Set<() => void>()
  let epoch = 0, abort: AbortController | undefined
  const update = (patch: Partial<BasketEditorState>) => { state = { ...state, ...patch }; for (const listener of listeners) listener() }
  function cancel() { epoch++; abort?.abort() }
  const readBasket = (signal: AbortSignal) => boundedRead(signal, () => baskets.load(scope))
  function editable() { return state.phase === 'ready' && state.activity === 'idle' && state.issue === null && state.menu !== null && !state.basket?.pendingRequestId && !state.basket?.pendingPrice && !state.priceHead }

  async function refresh() {
    cancel()
    const current = epoch, controller = new AbortController()
    abort = controller
    update({ phase: 'loading', activity: 'idle', basket: null, menu: null, detail: null, issue: null, editError: null, outcome: null, priceNotFound: false, priceHead: null })
    let basket: BasketRecord | null
    try { basket = await readBasket(controller.signal) }
    catch { if (current === epoch) update({ phase: 'ready', issue: 'storageUnavailable' }); return }
    if (current !== epoch) return
    update({ basket })
    const reads = await Promise.allSettled([
      boundedRead(controller.signal, signal => client.sessionDetail(tableSessionId, signal)),
      boundedRead(controller.signal, signal => client.sessionMenu(tableSessionId, signal)),
    ])
    if (current !== epoch || controller.signal.aborted) return
    const detail = reads[0].status === 'fulfilled' && reads[0].value.kind === 'ok' ? reads[0].value.value : null
    const menu = reads[1].status === 'fulfilled' && reads[1].value.kind === 'ok' ? reads[1].value.value : null
    const issue: EditorIssue | null = !detail ? 'sessionUnavailable' : detail.session.status !== 'Ordering' ? 'sessionLocked'
      : !menu ? 'catalogUnavailable' : basket && basket.sessionMasterDataVersion !== menu.masterDataVersion ? 'catalogChanged' : null
    update({ phase: 'ready', detail, menu, issue })
  }

  async function persist(lines: readonly OrderLine[], validateLine?: OrderLine, draftPrices = state.basket?.draftPrices): Promise<boolean> {
    if (!editable()) return false
    let snapshot: OrderLine[]
    try { snapshot = lines.length ? snapshotOrderLines(lines) : [] }
    catch { update({ editError: 'invalidLine' }); return false }
    if (validateLine && basketSelectionProblem({ lines: [validateLine] }, state.menu!)) { update({ editError: 'selectionUnavailable' }); return false }
    const current = epoch, expected = state.basket, version = state.basket?.sessionMasterDataVersion ?? state.menu!.masterDataVersion
    update({ activity: 'saving', editError: null, outcome: null })
    try {
      const saved = await baskets.save({ ...scope, sessionMasterDataVersion: version, lines: snapshot, ...(draftPrices ? { draftPrices } : {}) }, expected)
      if (current === epoch) update({ basket: saved, activity: 'idle' })
      return true
    } catch {
      // Retain the last committed view; require a reload instead of overwriting another tab.
      if (current === epoch) update({ activity: 'idle', issue: 'localWriteFailed' })
      return false
    }
  }

  async function price(action: 'new' | 'recover' | 'retry', input?: { index: number; value: number; reason: string | null; pin: string; expected: BasketVersion }, retryPin?: string) {
    let basket = state.basket
    if (!basket || state.phase !== 'ready' || state.activity !== 'idle' || basket.pendingRequestId) return
    if (action === 'new' && (!input || !editable() || basket.basketId !== input.expected.basketId || basket.revision !== input.expected.revision || !basket.lines[input.index] || state.detail?.session.status !== 'Ordering')) return
    if (action !== 'new' && (!basket.pendingPrice || action === 'retry' && !state.priceNotFound)) return
    const current = epoch, controller = new AbortController(); abort = controller
    update({ activity: action === 'recover' ? 'recoveringPrice' : 'authorizingPrice', priceMessage: null, priceNotFound: false })
    let intent: DraftPriceCommand | undefined = basket.pendingPrice
    try {
      if (action === 'new') {
        const target = basket.draftPrices?.[input!.index]
        intent = validateDraftPriceCommand({ schemaVersion: 1, commandRequestId: crypto.randomUUID(), tableSessionId, expectedVersion: state.detail!.session.tableVersion, draftLineId: target?.draftLineId ?? crypto.randomUUID(), sellableItemId: basket.lines[input!.index].sellableItemId, previousAuthorizationId: target?.receipt?.command.commandRequestId ?? null, newUnitPrice: input!.value, reason: input!.reason })
        basket = await baskets.stagePrice(scope, basket, input!.index, intent)
        if (current !== epoch) return
        update({ basket })
      }
      const result = action === 'recover'
        ? await boundedRead(controller.signal, signal => client.readDraftPrice(intent!, signal))
        : { kind: 'ok' as const, value: await client.authorizeDraftPrice(intent!, input?.pin ?? retryPin!, controller.signal) }
      if (current !== epoch) return
      if (result.kind === 'notFound') { update({ priceNotFound: true, priceMessage: 'สาขายังไม่พบคำสั่งราคา ใช้ PIN ใหม่เพื่อตรวจคำสั่งเดิมโดยไม่เปลี่ยนข้อมูล' }); return }
      const saved = await baskets.applyPrice(scope, basket, result.value)
      if (current !== epoch) return
      update({ basket: saved, priceMessage: 'สาขาบันทึกราคาในตะกร้าแล้ว' }); await refresh()
    } catch (cause) {
      if (current !== epoch) return
      // Only an authorization POST can definitively reject the saved intent.
      const rejection = action !== 'recover' && cause instanceof DraftPriceRejected ? cause : null
      if (rejection?.definitive && intent && basket.pendingPrice) {
        try {
          const saved = await baskets.rejectPrice(scope, basket, intent.commandRequestId, ['InvalidDraftPriceTarget', 'DraftPriceAuthorizationChanged', 'DraftPriceAlreadyConsumed'].includes(rejection.code))
          if (current !== epoch) return
          update({ basket: saved, priceMessage: 'ข้อมูลโต๊ะหรือราคาเปลี่ยนแล้ว อ่านข้อมูลล่าสุดก่อนเริ่มคำสั่งใหม่' }); await refresh(); return
        } catch { /* Preserve the intent when local retirement cannot commit. */ }
      }
      if (!basket.pendingPrice) {
        try { const saved = await readBasket(controller.signal); if (current === epoch) update({ basket: saved, issue: 'localWriteFailed' }) } catch { if (current === epoch) update({ issue: 'storageUnavailable' }) }
      }
      if (current !== epoch) return
      let message = 'ยังยืนยันผลราคาไม่ได้ เก็บคำสั่งเดิมไว้แล้ว กรุณาตรวจผลก่อนส่งออเดอร์'
      if (!basket.pendingPrice) message = 'บันทึกคำสั่งราคาไม่ได้ อ่านข้อมูลล่าสุดก่อนดำเนินการ'
      else if (rejection?.code === 'InvalidPin') message = 'PIN ไม่ถูกต้อง ตรวจผลราคาเดิมก่อนยืนยันใหม่'
      else if (rejection?.code === 'PermissionDenied') message = 'PIN นี้ไม่มีสิทธิ์เปลี่ยนราคา ตรวจผลเดิมก่อนยืนยันใหม่'
      else if (rejection) message = 'ยังยืนยันผลราคาไม่ได้ ตรวจผลคำสั่งเดิมก่อน'
      update({ priceMessage: message })
    } finally { if (current === epoch) update({ activity: 'idle' }) }
  }

  async function inspectPriceHead(index: number, expected: BasketVersion) {
    const basket = state.basket, entry = basket?.draftPrices?.[index]
    if (!basket || !editable() || !entry?.invalid || !entry.receipt || expected.basketId !== basket.basketId || expected.revision !== basket.revision) return
    const current = epoch, controller = new AbortController(); abort = controller; update({ activity: 'recoveringPrice', priceMessage: null })
    try {
      const previous = entry.receipt
      const result = await boundedRead(controller.signal, signal => client.readDraftPriceHead(previous, signal))
      if (current !== epoch) return
      if (result.kind === 'notFound') update({ priceMessage: 'สาขายังไม่พบการอนุมัติรายการเดิม เก็บราคาเดิมไว้เพื่อตรวจสอบ' })
      else update({ priceHead: { basketId: basket.basketId, revision: basket.revision, previous, value: result.value } })
    } catch { if (current === epoch) update({ priceMessage: 'ยังตรวจราคาล่าสุดไม่ได้ เก็บราคาเดิมไว้แล้ว กรุณาตรวจใหม่' }) }
    finally { if (current === epoch) update({ activity: 'idle' }) }
  }

  async function acceptPriceHead() {
    const review = state.priceHead, basket = state.basket
    if (!review || !basket || state.activity !== 'idle' || state.phase !== 'ready' || review.value.consumption || review.value.sessionStatus !== 'Ordering' || basket.pendingPrice || basket.pendingRequestId || basket.basketId !== review.basketId || basket.revision !== review.revision) return
    const current = epoch, controller = new AbortController(); abort = controller; update({ activity: 'recoveringPrice', priceMessage: null })
    let writing = false
    try {
      const checked = await boundedRead(controller.signal, signal => client.readDraftPriceHead(review.previous, signal))
      if (current !== epoch) return
      if (checked.kind !== 'ok' || checked.value.consumption || checked.value.sessionStatus !== 'Ordering' || JSON.stringify(checked.value.receipt) !== JSON.stringify(review.value.receipt)) {
        update({ priceHead: null, priceMessage: 'สถานะหรือราคาเปลี่ยนอีกครั้ง กรุณาตรวจราคาล่าสุดใหม่' }); return
      }
      writing = true
      const saved = await baskets.reconcilePrice(scope, review, review.previous, checked.value)
      if (current !== epoch) return
      update({ basket: saved, priceHead: null, priceMessage: 'รับราคาอนุมัติล่าสุดจากสาขาแล้ว ยังไม่ได้ส่งออเดอร์' }); await refresh()
    } catch { if (current === epoch) update({ priceMessage: 'ยังรับราคาล่าสุดไม่ได้ เก็บตะกร้าเดิมไว้ กรุณาอ่านข้อมูลล่าสุด', ...(writing ? { issue: 'localWriteFailed' as const, priceHead: null } : {}) }) }
    finally { if (current === epoch) update({ activity: 'idle' }) }
  }

  async function command(action: 'submit' | 'recover' | 'retry'): Promise<BasketSubmissionResult | null> {
    const basket = state.basket
    if (state.activity !== 'idle' || state.phase !== 'ready' || !basket) return null
    if (action === 'submit' ? !editable() : !basket.pendingRequestId) return null
    const current = epoch, controller = new AbortController()
    abort = controller
    update({ activity: action === 'submit' ? 'submitting' : action === 'recover' ? 'recovering' : 'retrying', editError: null, outcome: null })
    const outcome = await submission[action](tableSessionId, basket, controller.signal)
    if (current !== epoch) return outcome
    let saved: BasketRecord | null
    try { saved = await readBasket(controller.signal) }
    catch {
      if (current === epoch) update({ activity: 'idle', basket: null, outcome, issue: 'storageUnavailable' })
      return outcome
    }
    if (current === epoch) update({ activity: 'idle', basket: saved, outcome, issue: 'refreshRequired' })
    return outcome
  }

  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    refresh, cancel,
    inspectPriceHead, acceptPriceHead,
    closePriceHead() { if (state.activity === 'idle') update({ priceHead: null, priceMessage: null }) },
    approvePrice: (index: number, value: number, reason: string | null, pin: string, expected: BasketVersion) => price('new', { index, value, reason, pin, expected }),
    recoverPrice: () => price('recover'),
    retryPrice: (pin: string) => price('retry', undefined, pin),
    setNewFulfillment(type: FulfillmentType) { if (type === 'DineIn' || type === 'Takeaway') update({ newFulfillment: type }) },
    addLine(input: Omit<OrderLine, 'fulfillmentType'>) {
      const line = { ...input, fulfillmentType: state.newFulfillment }
      return persist([...(state.basket?.lines ?? []), line], line, state.basket?.draftPrices ? [...state.basket.draftPrices, null] : undefined)
    },
    replaceLine(index: number, line: OrderLine, expected?: BasketVersion) {
      if (expected && (!state.basket || expected.basketId !== state.basket.basketId || expected.revision !== state.basket.revision)) return Promise.resolve(false)
      if (!Number.isSafeInteger(index) || index < 0 || index >= (state.basket?.lines.length ?? 0)) return Promise.resolve(false)
      const prices = state.basket!.draftPrices?.map((price, position): DraftPriceLine | null => position === index && line.sellableItemId !== state.basket!.lines[index].sellableItemId ? null : price)
      return persist(state.basket!.lines.map((saved, position) => position === index ? line : saved), line, prices)
    },
    removeLine(index: number) {
      if (!Number.isSafeInteger(index) || index < 0 || index >= (state.basket?.lines.length ?? 0)) return Promise.resolve(false)
      return persist(state.basket!.lines.filter((_saved, position) => position !== index), undefined, state.basket!.draftPrices?.filter((_saved, position) => position !== index))
    },
    submit: () => command('submit'), recover: () => command('recover'), retry: () => command('retry'),
  }
}
