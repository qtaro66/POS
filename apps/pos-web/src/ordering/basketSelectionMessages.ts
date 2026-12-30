import type { SessionMenu } from '../api/orderingContracts.ts'
import type { BasketEditorState } from './basketEditor.ts'
import { selectionIssues, type SelectionIssue } from './basketSelection.ts'
import { sameBasket } from './basketStore.ts'

export const selectionReasons: Record<SelectionIssue['reason'], string> = {
  soldOut: 'หมดแล้ว', unavailable: 'ไม่พร้อมขาย', price: 'ไม่มีราคาที่ใช้ได้',
  duplicate: 'เลือกซ้ำ', missingOption: 'ตัวเลือกไม่ตรงกับเมนู',
  invalidQuantity: 'กรอกจำนวนเต็มที่มากกว่า 0',
  quantity: 'จำนวนเกินที่กำหนด', minimum: 'เลือกไม่ครบขั้นต่ำ', maximum: 'เลือกเกินจำนวนที่กำหนด',
}

// Display only local menu labels. An error from an old request must never mark a replacement row.
export function basketSelectionMessages(state: BasketEditorState, menu: SessionMenu | null) {
  const { basket, outcome } = state
  const messages = new Map<number, Set<string>>()
  if (!basket || state.phase !== 'ready') return messages
  const feedback = outcome && outcome.kind !== 'pending' ? outcome.feedback : undefined
  let issues: readonly SelectionIssue[]
  if (feedback) {
    if (!sameBasket(basket, feedback.basket)) return messages
    issues = feedback.issues
  } else {
    if (outcome || state.issue || !menu || basket.pendingRequestId || basket.pendingPrice) return messages
    issues = selectionIssues(basket.lines, menu)
  }
  for (const { lineIndex, reason, optionId, optionGroupId } of issues) {
    let target = 'เมนูนี้'
    if (optionGroupId) {
      const item = menu?.items.find(item => item.sellableItemId === basket.lines[lineIndex].sellableItemId)
      const group = item?.optionGroups.find(group => group.optionGroupId === optionGroupId)
      if (!optionId && !group) continue
      target = optionId
        ? group?.options.find(option => option.sellableItemId === optionId)?.displayName ?? 'ตัวเลือกเดิม'
        : group!.displayName
    }
    const entries = messages.get(lineIndex) ?? new Set<string>()
    entries.add(target + ' · ' + selectionReasons[reason])
    messages.set(lineIndex, entries)
  }
  return messages
}
