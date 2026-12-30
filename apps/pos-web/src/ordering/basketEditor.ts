import { boundedRead } from '../shell/systemReadDeadline.ts'
import { snapshotOrderLines, type createOrderingClient } from '../api/orderingClient.ts'
import type { FulfillmentType, MenuItem, OrderLine, SessionDetail, SessionMenu } from '../api/orderingContracts.ts'
import { createBasketStore, sameBasket, type BasketRecord, type BasketVersion } from './basketStore.ts'
import { basketSelectionProblem, isMenuItemAvailable } from './basketSelection.ts'
import { createBasketSubmission, type BasketSubmissionResult } from './basketSubmission.ts'
import { validateDraftPriceCommand, type DraftPriceReceipt } from '../api/draftPriceContracts.ts'
import type { DraftPriceHead } from '../api/draftPriceHeadContracts.ts'
import type { DraftPriceLine } from './draftPriceBasket.ts'
import { createDraftPriceRecovery, type DraftPriceResolution } from './draftPriceRecovery.ts'

type Client = ReturnType<typeof createOrderingClient>
type EditorIssue = 'storageUnavailable' | 'sessionUnavailable' | 'sessionLocked' | 'tableChanged' | 'catalogUnavailable' | 'catalogChanged' | 'localWriteFailed' | 'refreshRequired'
export interface DraftPriceReview extends BasketVersion { readonly previous: DraftPriceReceipt; readonly value: DraftPriceHead }
export interface CommentEdit {
  readonly basket: BasketRecord
  readonly index: number
  readonly text: string
}
export interface MenuAddition { readonly item: MenuItem }
export interface PriceEdit {
  readonly basket: BasketRecord
  readonly index: number
  readonly value: string
  readonly reason: string
}
export interface BasketEditorState {
  readonly priceEdit: PriceEdit | null
  readonly addition: MenuAddition | null
  readonly commentEdit: CommentEdit | null
  readonly priceResolution: DraftPriceResolution | null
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

const unknownPrice = 'ยังยืนยันผลราคาไม่ได้ เก็บคำสั่งเดิมไว้แล้ว กรุณาตรวจผลก่อนส่งออเดอร์'

export function canEditBasket(state: BasketEditorState) {
  return !state.addition && canChooseMenu(state)
}

export function canChooseMenu(state: BasketEditorState) {
  return !state.commentEdit && canWriteBasket(state)
}

function canWriteBasket(state: BasketEditorState) {
  return !state.priceEdit && readyToWrite(state)
}

export function canEditPrice(state: BasketEditorState, index: number) {
  return readyToWrite(state) && !state.addition && !state.commentEdit &&
    (!state.priceEdit || state.priceEdit.index === index) && !!state.basket?.lines[index]
}

export function proposedPrice(edit: PriceEdit, version: number | undefined): number | null {
  const { value, reason } = edit
  const numeric = /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : NaN
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version >= Number.MAX_SAFE_INTEGER ||
    !Number.isFinite(numeric) || numeric < 0 || numeric * edit.basket.lines[edit.index].quantity > Number.MAX_SAFE_INTEGER ||
    reason.trim().length > 500 || [...reason].some(c => { const code = c.charCodeAt(0); return code < 32 || code >= 127 && code <= 159 })) return null
  return numeric
}

function readyToWrite(state: BasketEditorState) {
  return state.phase === 'ready' && state.activity === 'idle' && state.issue === null && state.menu !== null &&
    !state.basket?.pendingRequestId && !state.basket?.pendingPrice && !state.priceHead && !state.priceResolution
}

/** Device-persistent editor state. No optimistic basket edits or network calls at construction. */
export function createBasketEditor(client: Client, tableSessionId: string, factory?: IDBFactory) {
  const baskets = createBasketStore(factory), submission = createBasketSubmission(client, factory, reviewSession)
  const scope = Object.freeze({ ...client.scope, employeeId: client.employeeId, tableSessionId })
  const prices = createDraftPriceRecovery(client, baskets, scope)
  let state: BasketEditorState = { priceEdit: null, addition: null, commentEdit: null, phase: 'idle', activity: 'idle', basket: null, detail: null, menu: null, issue: null, editError: null, newFulfillment: 'DineIn', outcome: null, priceMessage: null, priceNotFound: false, priceHead: null, priceResolution: null }
  const listeners = new Set<() => void>()
  let epoch = 0, abort: AbortController | undefined
  const update = (patch: Partial<BasketEditorState>) => { state = { ...state, ...patch }; for (const listener of listeners) listener() }
  function cancel() { epoch++; abort?.abort() }
  const readBasket = (signal: AbortSignal) => boundedRead(signal, () => baskets.load(scope))
  const editable = () => canEditBasket(state) && !abort?.signal.aborted

  // The floor and Sent read independently of the basket. An older in-flight
  // basket read must not undo a lock observed on either surface.
  let lockedThrough = -1
  let location: { version: number; tableId: string | null } | undefined

  function rememberTable(session: SessionDetail['session']) {
    if (!location || session.tableVersion > location.version) {
      location = { version: session.tableVersion, tableId: session.tableId }
    } else if (session.tableVersion === location.version && session.tableId !== location.tableId) {
      // A version cannot identify two destinations. Wait for a newer read.
      location.tableId = null
    }
  }

  function sessionIssue(session: SessionDetail['session']) {
    if (session.status !== 'Ordering' || session.tableVersion <= lockedThrough) return 'sessionLocked'
    if (location && session.tableVersion <= location.version && session.tableId !== location.tableId) return 'tableChanged'
    return null
  }

  function observeSession(session: SessionDetail['session']) {
    if (session.tableSessionId !== tableSessionId) return
    rememberTable(session)
    if (session.status !== 'Ordering') lockedThrough = Math.max(lockedThrough, session.tableVersion)
    if (!state.detail || (state.issue && state.issue !== 'refreshRequired' && state.issue !== 'tableChanged')) return
    const issue = sessionIssue(state.detail.session)
    if (issue && issue !== state.issue) update({ issue })
  }

  function reviewSession(session: SessionDetail['session']) {
    observeSession(session)
    if (state.issue === 'sessionLocked' || state.issue === 'tableChanged') return state.issue
    if (state.detail && state.detail.session.tableId !== session.tableId) return 'tableChanged'
    return sessionIssue(session)
  }

  async function refresh(priceMessage: string | null = null) {
    cancel()
    const current = epoch, controller = new AbortController()
    abort = controller
    update({ priceEdit: null, addition: null, commentEdit: null, phase: 'loading', activity: 'idle', basket: null, menu: null, detail: null, issue: null, editError: null, outcome: null, priceMessage, priceNotFound: false, priceHead: null })
    let basket: BasketRecord | null
    try { basket = await readBasket(controller.signal) }
    catch { if (current === epoch) update({ phase: 'ready', issue: 'storageUnavailable' }); return }
    if (current !== epoch) return
    update({ basket, outcome: submission.confirmedFor(basket) })
    const reads = await Promise.allSettled([
      boundedRead(controller.signal, signal => client.sessionDetail(tableSessionId, signal)),
      boundedRead(controller.signal, signal => client.sessionMenu(tableSessionId, signal)),
    ])
    if (current !== epoch || controller.signal.aborted) return
    const detail = reads[0].status === 'fulfilled' && reads[0].value.kind === 'ok' ? reads[0].value.value : null
    const menu = reads[1].status === 'fulfilled' && reads[1].value.kind === 'ok' ? reads[1].value.value : null
    if (detail) rememberTable(detail.session)
    const issue: EditorIssue | null = !detail ? 'sessionUnavailable'
      : sessionIssue(detail.session) ?? (!menu ? 'catalogUnavailable'
        : basket && basket.sessionMasterDataVersion !== menu.masterDataVersion ? 'catalogChanged' : null)
    update({ phase: 'ready', detail, menu, issue })
  }

  async function persist(lines: readonly OrderLine[], validateLine?: OrderLine, draftPrices = state.basket?.draftPrices, intent: CommentEdit | MenuAddition | null = null): Promise<boolean> {
    if (!canWriteBasket(state) || abort?.signal.aborted || (state.commentEdit ?? state.addition) !== intent) return false
    let snapshot: OrderLine[]
    try { snapshot = lines.length ? snapshotOrderLines(lines) : [] }
    catch { update({ editError: 'invalidLine' }); return false }
    if (validateLine && basketSelectionProblem({ lines: [validateLine] }, state.menu!)) { update({ editError: 'selectionUnavailable' }); return false }
    const current = epoch, expected = state.basket, version = state.basket?.sessionMasterDataVersion ?? state.menu!.masterDataVersion
    update({ activity: 'saving', editError: null, outcome: null })
    try {
      const saved = await baskets.save({ ...scope, sessionMasterDataVersion: version, lines: snapshot, ...(draftPrices ? { draftPrices } : {}) }, expected)
      if (current === epoch) update({ basket: saved, activity: 'idle', commentEdit: null, addition: null })
      return true
    } catch {
      // Retain the last committed view; require a reload instead of overwriting another tab.
      if (current === epoch) update({ activity: 'idle', issue: 'localWriteFailed' })
      return false
    }
  }

  async function finishPriceResult(value: DraftPriceResolution, signal: AbortSignal, retry: boolean) {
    try {
      const result = await prices.finish(value, signal, retry)
      if (signal.aborted) return
      if (result.kind === 'conflict') {
        // The old result no longer belongs to the current basket. Reopen its
        // saved command for a deliberate owner lookup against the latest row.
        const message = 'ข้อมูลคำขอในเครื่องไม่ตรงกับผลที่สาขายืนยัน เก็บรายการเดิมไว้เพื่อตรวจสอบ'
        update({ priceResolution: null })
        await refresh(message)
        return
      }
      const priceMessage = result.kind === 'replaced' ? 'ตะกร้าในเครื่องเปลี่ยนแล้ว ไม่ได้เขียนทับรายการ กรุณาตรวจข้อมูลล่าสุด'
        : value.receipt ? 'สาขาบันทึกราคาในตะกร้าแล้ว' : 'ข้อมูลโต๊ะหรือราคาเปลี่ยนแล้ว อ่านข้อมูลล่าสุดก่อนเริ่มคำสั่งใหม่'
      update({ basket: result.basket, priceResolution: null, priceMessage })
      if (!signal.aborted) await refresh(priceMessage)
    } catch {
      if (!signal.aborted) update({ priceMessage: 'บันทึกผลลงตะกร้าในเครื่องไม่ได้ กรุณาลองบันทึกผลเดิมอีกครั้ง' })
    }
  }

  async function finishPrice() {
    const value = state.priceResolution
    if (!value || state.phase !== 'ready' || state.activity !== 'idle' || abort?.signal.aborted) return
    const controller = new AbortController()
    abort = controller
    update({ activity: 'saving', priceMessage: null })
    try { await finishPriceResult(value, controller.signal, true) }
    finally { if (!controller.signal.aborted) update({ activity: 'idle' }) }
  }

  type Approval = { edit?: PriceEdit; index: number; value: number; reason: string | null; pin: string; expected: BasketRecord }
  type PriceAction = { kind: 'new' } & Approval | { kind: 'recover' } | { kind: 'retry'; pin: string }

  async function price(action: PriceAction) {
    let basket = state.basket
    if (!basket || state.phase !== 'ready' || state.activity !== 'idle' || basket.pendingRequestId || state.priceResolution || abort?.signal.aborted) return
    if (action.kind !== 'recover' && (!action.pin || action.pin.length > 128)) return
    if (action.kind === 'new') {
      if (state.priceEdit !== (action.edit ?? null) || !canEditPrice(state, action.index) || !sameBasket(basket, action.expected) ||
        !basket.lines[action.index] || state.detail?.session.status !== 'Ordering') return
    } else if (!basket.pendingPrice || action.kind === 'retry' && !state.priceNotFound) return
    const controller = new AbortController()
    const { signal } = controller
    abort = controller
    update({ priceEdit: null, activity: action.kind === 'recover' ? 'recoveringPrice' : 'authorizingPrice', priceMessage: null, priceNotFound: false })
    try {
      if (signal.aborted) return
      if (action.kind === 'new') {
        const target = basket.draftPrices?.[action.index]
        const intent = validateDraftPriceCommand({
          schemaVersion: 1, commandRequestId: crypto.randomUUID(), tableSessionId, expectedVersion: state.detail!.session.tableVersion,
          draftLineId: target?.draftLineId ?? crypto.randomUUID(), sellableItemId: basket.lines[action.index].sellableItemId,
          previousAuthorizationId: target?.receipt?.command.commandRequestId ?? null, newUnitPrice: action.value, reason: action.reason,
        })
        basket = await baskets.stagePrice(scope, basket, action.index, intent)
        if (signal.aborted) return
        update({ basket })
      }
      const request = action.kind === 'recover' ? { kind: 'lookup' as const } : { kind: 'authorize' as const, pin: action.pin }
      const result = await prices.request(basket, request, signal)
      if (signal.aborted) return
      switch (result.kind) {
        case 'confirmed':
          update({ priceResolution: result.value })
          await finishPriceResult(result.value, signal, false)
          return
        case 'changed':
          update({ basket: null, issue: 'storageUnavailable', priceMessage: 'ตรวจคำขอราคาเดิมในเครื่องไม่ได้ กรุณาอ่านข้อมูลล่าสุดก่อนดำเนินการ' })
          return
        case 'absent':
          update({ priceNotFound: true, priceMessage: 'สาขายังไม่พบคำสั่งราคา ใช้ PIN ใหม่เพื่อตรวจคำสั่งเดิมโดยไม่เปลี่ยนข้อมูล' })
          return
        case 'InvalidPin':
          update({ priceMessage: 'PIN ไม่ถูกต้อง ตรวจผลราคาเดิมก่อนยืนยันใหม่' })
          return
        case 'PermissionDenied':
          update({ priceMessage: 'PIN นี้ไม่มีสิทธิ์เปลี่ยนราคา ตรวจผลเดิมก่อนยืนยันใหม่' })
          return
        case 'unknown':
          update({ priceMessage: unknownPrice })
      }
    } catch {
      if (signal.aborted) return
      if (basket.pendingPrice) { update({ priceMessage: unknownPrice }); return }
      const priceMessage = 'บันทึกคำสั่งราคาไม่ได้ อ่านข้อมูลล่าสุดก่อนดำเนินการ'
      try {
        const saved = await readBasket(signal)
        if (!signal.aborted) update({ basket: saved, issue: 'localWriteFailed', priceMessage })
      } catch { if (!signal.aborted) update({ issue: 'storageUnavailable', priceMessage }) }
    } finally { if (!signal.aborted) update({ activity: 'idle' }) }
  }

  async function inspectPriceHead(index: number, expected: BasketRecord) {
    const basket = state.basket, entry = basket?.draftPrices?.[index]
    if (!basket || !editable() || !entry?.invalid || !entry.receipt || !sameBasket(basket, expected)) return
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
      const saved = await baskets.reconcilePrice(scope, basket, review.previous, checked.value)
      if (current !== epoch) return
      update({ basket: saved, priceHead: null })
      if (!controller.signal.aborted) await refresh('รับราคาอนุมัติล่าสุดจากสาขาแล้ว ยังไม่ได้ส่งออเดอร์')
    } catch { if (current === epoch) update({ priceMessage: 'ยังรับราคาล่าสุดไม่ได้ เก็บตะกร้าเดิมไว้ กรุณาอ่านข้อมูลล่าสุด', ...(writing ? { issue: 'localWriteFailed' as const, priceHead: null } : {}) }) }
    finally { if (current === epoch) update({ activity: 'idle' }) }
  }

  async function command(action: 'submit' | 'recover' | 'retry'): Promise<BasketSubmissionResult | null> {
    const basket = state.basket
    if (state.activity !== 'idle' || state.phase !== 'ready' || !basket || state.priceResolution) return null
    if (action === 'submit' ? !editable() : !basket.pendingRequestId) return null
    if (action === 'retry' && submission.confirmedFor(basket)) return null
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
    if (current === epoch) update({ activity: 'idle', basket: saved, outcome: submission.confirmedFor(saved) ?? outcome,
      issue: state.issue === 'tableChanged' || state.issue === 'sessionLocked' ? state.issue : 'refreshRequired' })
    return outcome
  }

  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    refresh: () => refresh(), cancel, observeSession,
    inspectPriceHead, acceptPriceHead, finishPrice,
    closePriceHead() { if (state.activity === 'idle') update({ priceHead: null, priceMessage: null }) },
    // Volatile form data only. The PIN is supplied once, at confirmation, and never joins this snapshot.
    changePriceEdit(index: number, expected: BasketRecord, previous: PriceEdit | null, value: string, reason: string) {
      if (state.basket !== expected || state.priceEdit !== previous || abort?.signal.aborted ||
        !Number.isSafeInteger(index) || !canEditPrice(state, index)) return
      update({ priceEdit: value || reason ? { basket: expected, index, value, reason } : null })
    },
    discardPriceEdit(edit: PriceEdit) {
      if (state.priceEdit === edit && state.activity === 'idle') update({ priceEdit: null })
    },
    async confirmPriceEdit(edit: PriceEdit, pin: string) {
      if (state.priceEdit !== edit || state.basket !== edit.basket) return
      const value = proposedPrice(edit, state.detail?.session.tableVersion)
      if (value === null) return
      await price({ kind: 'new', edit, index: edit.index, value, reason: edit.reason.trim() || null, pin, expected: edit.basket })
    },
    approvePrice: (index: number, value: number, reason: string | null, pin: string, expected: BasketRecord) => price({ kind: 'new', index, value, reason, pin, expected }),
    recoverPrice: () => price({ kind: 'recover' }),
    retryPrice: (pin: string) => price({ kind: 'retry', pin }),
    setNewFulfillment(type: FulfillmentType) { if (type === 'DineIn' || type === 'Takeaway') update({ newFulfillment: type }) },
    // Keep unconfirmed text in this editor only. A stale event must never target a new row at the same index.
    changeComment(index: number, text: string, expected: BasketRecord) {
      if (!canWriteBasket(state) || state.addition || abort?.signal.aborted || state.basket !== expected ||
        !Number.isSafeInteger(index) || !expected.lines[index] || (state.commentEdit && state.commentEdit.index !== index)) return
      const commentEdit = text === (expected.lines[index].comment ?? '') ? null : { basket: expected, index, text }
      update({ commentEdit })
    },
    discardComment(edit: CommentEdit) {
      if (state.commentEdit === edit && state.activity === 'idle') update({ commentEdit: null })
    },
    applyComment(edit: CommentEdit) {
      if (state.commentEdit !== edit || state.basket !== edit.basket) return Promise.resolve(false)
      const line = { ...edit.basket.lines[edit.index], comment: edit.text || null }
      return persist(edit.basket.lines.map((saved, index) => index === edit.index ? line : saved), line, edit.basket.draftPrices, edit)
    },
    beginAddition(item: MenuItem) {
      if (!canChooseMenu(state) || abort?.signal.aborted || !state.menu?.items.includes(item) || !isMenuItemAvailable(item)) return null
      // Reopening even the same item starts a different selection. Old handlers cannot confirm or cancel it.
      const addition = { item }
      update({ addition, editError: null })
      return addition
    },
    cancelAddition(addition: MenuAddition) {
      if (state.addition === addition && state.activity === 'idle') update({ addition: null, editError: null })
    },
    addLine(input: Omit<OrderLine, 'fulfillmentType'>, addition: MenuAddition | null = null) {
      if (state.addition !== addition || (addition && input.sellableItemId !== addition.item.sellableItemId)) return Promise.resolve(false)
      const line = { ...input, fulfillmentType: state.newFulfillment }
      return persist([...(state.basket?.lines ?? []), line], line, state.basket?.draftPrices ? [...state.basket.draftPrices, null] : undefined, addition)
    },
    replaceLine(index: number, line: OrderLine, expected?: BasketRecord) {
      if (expected && !sameBasket(state.basket, expected)) return Promise.resolve(false)
      if (!Number.isSafeInteger(index) || index < 0 || index >= (state.basket?.lines.length ?? 0)) return Promise.resolve(false)
      const prices = state.basket!.draftPrices?.map((price, position): DraftPriceLine | null => position === index && line.sellableItemId !== state.basket!.lines[index].sellableItemId ? null : price)
      return persist(state.basket!.lines.map((saved, position) => position === index ? line : saved), line, prices)
    },
    removeLine(index: number, expected?: BasketRecord) {
      if (expected && !sameBasket(state.basket, expected)) return Promise.resolve(false)
      if (!Number.isSafeInteger(index) || index < 0 || index >= (state.basket?.lines.length ?? 0)) return Promise.resolve(false)
      return persist(state.basket!.lines.filter((_saved, position) => position !== index), undefined, state.basket!.draftPrices?.filter((_saved, position) => position !== index))
    },
    submit: () => command('submit'), recover: () => command('recover'), retry: () => command('retry'),
  }
}
