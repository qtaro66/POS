import { type Ref, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { MenuItem, OrderOption, SessionMenu } from '../api/orderingContracts.ts'
import { canChooseMenu, type createBasketEditor, type MenuAddition } from './basketEditor.ts'
import { isMenuItemAvailable, selectionIssues, type SelectionIssue } from './basketSelection.ts'
import { selectionReasons } from './basketSelectionMessages.ts'
import { sameBasket } from './basketStore.ts'
import { basketPanelStrings } from './basketPanelStrings.ts'
import type { DraftLineEdit } from './BasketPanel.tsx'

type Group = MenuItem['optionGroups'][number]
type Selection = { owner: ReturnType<typeof createBasketEditor>; menu: SessionMenu; item: MenuItem; options: OrderOption[]; incomplete?: SelectionIssue[]; stage: 'subitem' | 'topping'; edit?: DraftLineEdit; addition?: MenuAddition }
const money = new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 20 })
// Keep each occurrence separate until the employee chooses which one to remove.
function conflictingOptions(selection: Selection, issues: readonly SelectionIssue[]) {
  const conflicts = issues.filter(issue => issue.reason === 'duplicate' || issue.reason === 'missingOption')
  if (!conflicts.length) return []
  return selection.options.flatMap((option, index) => {
    const issue = conflicts.find(problem => problem.optionGroupId === option.optionGroupId && problem.optionId === option.sellableItemId)
    if (!issue) return []
    const group = selection.item.optionGroups.find(group => group.optionGroupId === option.optionGroupId)
    const item = group?.options.find(item => item.sellableItemId === option.sellableItemId)
    return [{ index, option, reason: issue.reason, group: group?.displayName ?? option.optionGroupId, name: item?.displayName ?? option.sellableItemId }]
  })
}

function Choices({ groups, selection, issues, change, disabled }: {
  groups: readonly Group[]; selection: Selection; issues: readonly SelectionIssue[]
  change: (group: Group, item: MenuItem | null, quantity: number | null) => void; disabled: boolean
}) {
  const id = useId()
  const { options, incomplete } = selection
  return groups.map(group => {
    const problems = issues.filter(issue => issue.optionGroupId === group.optionGroupId)
    const needsReset = !group.allowRepeatedOption && group.maxSelections === 1 && problems.some(problem => problem.reason === 'quantity' || problem.reason === 'maximum')
    const total = options.filter(option => option.optionGroupId === group.optionGroupId).reduce((sum, option) => sum + option.quantity, 0)
    return <fieldset key={group.optionGroupId} disabled={disabled}><legend>{group.displayName}</legend>
      <p className="selection-rule">เลือก {group.minSelections}–{group.maxSelections} รวมตามจำนวน · เลือกแล้ว {Number.isSafeInteger(total) && total >= 0 && !problems.some(problem => problem.reason === 'invalidQuantity') ? total : '—'}</p>
      {problems.length > 0 && <ul className="option-problems" role="status">{problems.map(problem => {
        const name = group.options.find(item => item.sellableItemId === problem.optionId)?.displayName
        return <li key={JSON.stringify([problem.optionId, problem.reason])}>{name && name + ' · '}{selectionReasons[problem.reason]}</li>
      })}</ul>}
      {group.options.map(item => {
        const quantity = options.find(option => option.optionGroupId === group.optionGroupId && option.sellableItemId === item.sellableItemId)?.quantity ?? 0
        const pending = incomplete?.some(issue => issue.optionGroupId === group.optionGroupId && issue.optionId === item.sellableItemId)
        return <label className="option-choice" key={item.sellableItemId}>
          {group.allowRepeatedOption
            ? <input type="number" aria-label={`จำนวน ${item.displayName}`} min={0} max={isMenuItemAvailable(item) ? group.maxQuantityPerOption : quantity} step={1}
              value={pending ? '' : quantity} disabled={!isMenuItemAvailable(item) && quantity === 0}
              aria-invalid={problems.some(problem => problem.optionId === item.sellableItemId)}
              onInput={event => {
                // Both an unfinished number and a clear can read as ''. React may skip onChange between them.
                const input = event.currentTarget
                if (input.validity.badInput) change(group, item, null)
                else if (pending && input.value === '') change(group, item, 0)
              }}
              onChange={event => {
                if (event.currentTarget.validity.badInput) return
                const next = Number(event.currentTarget.value)
                if (isMenuItemAvailable(item) || (Number.isSafeInteger(next) && next >= 0 && next < quantity)) change(group, item, next)
              }} />
            : <input type={group.maxSelections === 1 ? 'radio' : 'checkbox'} name={`${id}-${group.optionGroupId}`} checked={quantity > 0} disabled={!isMenuItemAvailable(item) && quantity === 0}
              onChange={event => change(group, item, event.target.checked ? 1 : 0)} />}
          <span>{item.displayName}{!isMenuItemAvailable(item) && <small> / ไม่พร้อมขาย</small>}</span><span>{item.unitPrice === null ? '—' : money.format(item.unitPrice)}</span>
        </label>
      })}
      {(group.minSelections === 0 || needsReset) && <button type="button" className="clear-options" onClick={() => change(group, null, 0)}>ล้างตัวเลือกกลุ่มนี้</button>}
    </fieldset>
  })
}

export function MenuSelector({ controller, onBeginSelection, editTarget, focusPickerRef, onEndEditing }: {
  controller: ReturnType<typeof createBasketEditor>; onBeginSelection: () => void; editTarget?: DraftLineEdit
  focusPickerRef: Ref<() => void>; onEndEditing: (stale: boolean) => void
}) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
  const [selection, setSelection] = useState<Selection | null>(() => {
    if (!editTarget || state.menu?.masterDataVersion !== editTarget.basket.sessionMasterDataVersion) return null
    const original = editTarget.basket.lines[editTarget.lineIndex]
    if (!original) return null
    const item = state.menu.items.find(value => value.sellableItemId === original.sellableItemId)
    if (!item) return null
    return { owner: controller, menu: state.menu, item, options: (original.options ?? []).map(option => ({ ...option })),
      stage: item.optionGroups.some(group => group.optionType === 'SubItem') ? 'subitem' : 'topping', edit: editTarget }
  })
  const [saveFailed, setSaveFailed] = useState(false)
  const review = useRef<HTMLElement>(null), subitemColumn = useRef<HTMLElement>(null)
  const trigger = useRef<HTMLButtonElement>(null), popover = useRef<HTMLDivElement>(null)
  const cancelEdit = useRef<HTMLButtonElement>(null), closeTopping = useRef<HTMLButtonElement>(null)
  const selected = selection?.owner === controller && selection.menu === state.menu &&
    (selection.edit || selection.addition === state.addition) ? selection : null
  const editable = canChooseMenu(state)
  const saving = state.activity === 'saving'
  const liveSelection = useRef(selection)
  useLayoutEffect(() => {
    liveSelection.current = selection?.owner === controller ? selection : null
    return () => { liveSelection.current = null }
  }, [selection, controller])
  const menu = state.menu && (!state.basket || state.menu.masterDataVersion === state.basket.sessionMasterDataVersion) ? state.menu : null
  const editStale = !!editTarget && (!selected || !sameBasket(state.basket, editTarget.basket) || menu?.masterDataVersion !== editTarget.basket.sessionMasterDataVersion)
  function close() {
    if (selected?.addition) {
      if (controller.getSnapshot().activity === 'saving') return
      controller.cancelAddition(selected.addition)
    }
    setSelection(null)
    if (editTarget) onEndEditing(editStale)
    else trigger.current?.focus()
  }
  function change(group: Group, item: MenuItem | null, quantity: number | null) {
    setSelection(previous => {
      if (!previous) return previous
      const replaceGroup = !item || group.maxSelections === 1 && quantity !== null && quantity > 0
      const incomplete = (previous.incomplete ?? []).filter(issue =>
        issue.optionGroupId !== group.optionGroupId || !replaceGroup && issue.optionId !== item.sellableItemId)
      if (quantity === null) {
        if (!item) return previous
        incomplete.push({ lineIndex: 0, optionGroupId: group.optionGroupId, optionId: item.sellableItemId, reason: 'invalidQuantity' })
        return { ...previous, incomplete }
      }
      const options = previous.options.filter(option =>
        option.optionGroupId !== group.optionGroupId || !replaceGroup && option.sellableItemId !== item.sellableItemId)
      if (item && quantity !== 0) options.push({ optionGroupId: group.optionGroupId, sellableItemId: item.sellableItemId, quantity })
      const subitems = previous.item.optionGroups.filter(value => value.optionType === 'SubItem')
      const advance = group.optionType === 'SubItem' && quantity === 1 && subitems.length === 1 && group.maxSelections === 1
      return { ...previous, options, incomplete, stage: advance ? 'topping' : previous.stage }
    })
  }
  const line = selected && (selected.edit ? { ...selected.edit.basket.lines[selected.edit.lineIndex], options: selected.options } : { sellableItemId: selected.item.sellableItemId, quantity: 1, options: selected.options, fulfillmentType: state.newFulfillment })
  // Retain the last quantity for removal-only controls, but don't count it while its input is incomplete.
  const incomplete = selected?.incomplete ?? []
  const completeOptions = line?.options.filter(option => !incomplete.some(issue =>
    issue.optionGroupId === option.optionGroupId && issue.optionId === option.sellableItemId))
  const issues = line && menu ? selectionIssues([{ ...line, options: completeOptions }], menu).concat(incomplete) : []
  const conflicts = selected?.edit ? conflictingOptions(selected, issues) : []
  const subitems = selected?.item.optionGroups.filter(group => group.optionType === 'SubItem') ?? []
  const rootIssue = issues.find(issue => !issue.optionGroupId)
  const invalidSubitem = !!rootIssue || issues.some(issue => subitems.some(group => group.optionGroupId === issue.optionGroupId))
  const topping = !conflicts.length && selected?.stage === 'topping' && (!subitems.length || !invalidSubitem)
  const invalid = editStale || !line || !menu || issues.length > 0
  const picker = conflicts.length ? review : topping ? popover : subitemColumn
  const focusTarget = editStale ? cancelEdit : selected?.addition && state.issue && topping ? closeTopping : picker
  useImperativeHandle(focusPickerRef, () => () => focusTarget.current?.focus(), [focusTarget])
  useEffect(() => {
    picker.current?.focus()
  }, [picker, conflicts.length, selected?.stage, selected?.item])
  return <section className="menu-selector panel" aria-label="เมนูอาหาร" aria-busy={state.activity === 'saving'}>
    <header><h2>เมนูอาหาร</h2><div className="menu-categories" aria-label="หมวดหมู่">ทั้งหมด</div><p>ราคาต่อหน่วยจากข้อมูลของโต๊ะ ไม่ใช่ยอดสุทธิของตะกร้า</p></header>
    {state.priceEdit && <p className="option-edit-notice" role="status">มีราคาที่ยังไม่ได้ยืนยันในแท็บตะกร้า รายการ {state.priceEdit.index + 1}</p>}
    {state.commentEdit && <p className="option-edit-notice" role="status">มีหมายเหตุที่ยังไม่ได้ยืนยันในแท็บตะกร้า รายการ {state.commentEdit.index + 1}</p>}
    {editTarget && <div className="option-edit-notice" role="status"><strong>กำลังแก้ตัวเลือกรายการเดิม</strong> · รายการ {editTarget.lineIndex + 1}
      <p>{editStale ? 'ตะกร้าหรือข้อมูลเมนูเปลี่ยนแล้ว กรุณายกเลิกและเลือกแก้รายการใหม่' : 'จำนวน หมายเหตุ และรูปแบบรับสินค้าจะคงเดิม'}</p>
      {!editStale && rootIssue && <p>เมนูนี้ · {selectionReasons[rootIssue.reason]}</p>}
      <button ref={cancelEdit} onClick={close}>ยกเลิกแก้ตัวเลือก</button></div>}
    {!menu && <p role="status" className="menu-empty">ยังอ่านเมนูที่ตรงกับโต๊ะไม่ได้ กรุณารีเฟรชตะกร้า</p>}
    {menu?.items.length === 0 && <p className="menu-empty">ไม่มีเมนูในข้อมูลของโต๊ะ</p>}
    {selected && conflicts.length > 0 ? <section className="option-review" ref={review} tabIndex={-1} aria-label="ตรวจตัวเลือกเดิม"
      onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); close() } }}>
      <h3>ตรวจตัวเลือกเดิม · {selected.item.displayName}</h3>
      <p>นำตัวเลือกที่ไม่ใช้แล้วออกทีละรายการ การเปลี่ยนแปลงจะบันทึกเมื่อกดยืนยันแก้ตัวเลือก</p>
      <ul>{conflicts.map(({ index, option, group, name, reason }) => <li key={index}>
        <div><strong>{index + 1}. {name} ×{option.quantity}</strong><p>{group} · {selectionReasons[reason]}</p></div>
        <button type="button" disabled={!editable || editStale} aria-label={`นำตัวเลือกที่ ${index + 1} ออก`}
          onClick={() => setSelection({ ...selected, options: selected.options.filter((_, position) => position !== index) })}>นำออก</button>
      </li>)}</ul>
    </section> : <div className={`menu-columns ${subitems.length ? 'has-subitems' : ''}`}>
      <div className="menu-rows" role="region" aria-label="รายการอาหาร" tabIndex={0}>
        {menu?.items.map(item => <button key={item.sellableItemId} className={`menu-row ${selected?.item === item ? 'selected' : ''}`} disabled={!editable || !!editTarget || !isMenuItemAvailable(item)}
          aria-label={`เลือกเมนู ${item.displayName}`} onClick={event => {
            if (selected?.addition?.item === item) {
              onBeginSelection()
              picker.current?.focus()
              return
            }
            const addition = controller.beginAddition(item)
            if (!addition) return
            onBeginSelection()
            trigger.current = event.currentTarget; setSaveFailed(false)
            setSelection({ owner: controller, menu, item, addition, options: [], stage: item.optionGroups.some(group => group.optionType === 'SubItem') ? 'subitem' : 'topping' })
          }}><span><strong>{item.displayName}</strong><small>{item.sellableItemId}</small></span>
          <span>{item.availability.soldOut ? <span className="badge cancelled">Sold Out</span> : !isMenuItemAvailable(item) ? 'ไม่พร้อมขาย' : money.format(item.unitPrice!)}</span></button>)}
      </div>
      {selected && subitems.length > 0 && <section className="subitem-column" ref={subitemColumn} tabIndex={-1} aria-label="เลือกรายการย่อย"
        onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); close() } }}>
        <h3>เลือกรายการย่อย</h3><p>{selected.item.displayName}</p>
        {selected.addition && !topping && <button type="button" disabled={saving} onClick={close}>ยกเลิกเลือกเมนู</button>}
        <Choices groups={subitems} selection={selected} issues={issues} change={change} disabled={!editable || editStale || topping} />
        <button disabled={!editable || editStale || topping || invalidSubitem}
          onClick={() => setSelection({ ...selected, stage: 'topping' })}>เลือก Topping</button>
      </section>}
    </div>}
    {selected && topping && <div ref={popover} className="topping-popover" role="dialog" aria-label="เลือก Topping" tabIndex={-1}
      onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); close() } }}>
      <header><h3>เลือก Topping</h3><button ref={closeTopping} aria-label="ปิดตัวเลือก Topping" disabled={!!selected.addition && saving} onClick={close}>×</button></header>
      <p>{selected.item.displayName}{selected.addition && <> · <strong>{state.newFulfillment === 'DineIn' ? basketPanelStrings.dineIn : basketPanelStrings.takeaway}</strong></>}</p>
      {subitems.length > 0 && <button type="button" disabled={!editable || editStale}
        onClick={() => setSelection({ ...selected, stage: 'subitem' })}>กลับไปเลือกรายการย่อย</button>}
      <Choices issues={issues} groups={selected.item.optionGroups.filter(group => group.optionType === 'Topping')} selection={selected} change={change} disabled={!editable || editStale} />
      {!selected.item.optionGroups.some(group => group.optionType === 'Topping') && <p>ไม่มี Topping สำหรับเมนูนี้</p>}
      {invalid && <p className="selection-rule" role="status">กรุณาเลือกให้ครบตามจำนวนที่กำหนด และใช้ตัวเลือกที่พร้อมขาย</p>}
      {saveFailed && <p role="alert">บันทึกลงตะกร้าไม่สำเร็จ กรุณาตรวจสอบสถานะตะกร้า</p>}
      <button className="add-to-basket" disabled={!editable || invalid} onClick={async () => {
        if (!line || invalid) return
        const saved = selected?.edit
          ? await controller.replaceLine(selected.edit.lineIndex, line, selected.edit.basket)
          : await controller.addLine({ sellableItemId: line.sellableItemId, quantity: line.quantity, options: line.options }, selected.addition)
        if (liveSelection.current !== selected) return
        if (saved) close(); else setSaveFailed(true)
      }}>{editTarget ? 'ยืนยันแก้ตัวเลือก' : 'ลงตะกร้า'}</button>
    </div>}
  </section>
}
