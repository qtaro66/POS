import type { CommandResponse, MenuItem, OrderLine, SessionMenu } from '../api/orderingContracts.ts'
import type { BasketRecord } from './basketStore.ts'

type Problem = 'soldOut' | 'unavailable' | 'price' | 'duplicate' | 'missingOption' | 'quantity' | 'invalidQuantity' | 'minimum' | 'maximum'
export interface SelectionIssue {
  readonly lineIndex: number
  readonly reason: Problem
  readonly optionGroupId?: string
  readonly optionId?: string
}
export interface SelectionFeedback { readonly basket: BasketRecord; readonly issues: readonly SelectionIssue[] }

function availabilityProblem(item: MenuItem): Problem | undefined {
  const status = item.availability
  if (status.soldOut) return 'soldOut'
  if (!status.existsInActivePackage || !status.centralActive || !status.branchEnabled) return 'unavailable'
  if (item.unitPrice === null || !status.hasCurrentPrice) return 'price'
}
export const isMenuItemAvailable = (item: MenuItem) => !availabilityProblem(item)

export function blockReason(issue: SelectionIssue) {
  return issue.reason === 'soldOut' || issue.reason === 'price' || issue.reason === 'unavailable'
    ? 'selectionUnavailable' : 'invalidSelection'
}

// Keep the original wire order even when the view groups lines by fulfillment.
export function selectionIssues(lines: readonly OrderLine[], menu: SessionMenu): SelectionIssue[] {
  const items = new Map(menu.items.map(item => [item.sellableItemId, item]))
  const issues: SelectionIssue[] = []
  lines.forEach((line, lineIndex) => {
    if (line.quantity > 2_147_483_647) issues.push({ lineIndex, reason: 'quantity' })
    const item = items.get(line.sellableItemId)
    if (!item) { issues.push({ lineIndex, reason: 'unavailable' }); return }
    const reason = availabilityProblem(item)
    if (reason) issues.push({ lineIndex, reason })
    const selected = new Set<string>()
    const counts = new Map<string, bigint>()
    for (const option of line.options ?? []) {
      const { optionGroupId, sellableItemId: optionId, quantity } = option
      const group = item.optionGroups.find(group => group.optionGroupId === optionGroupId)
      const value = group?.options.find(value => value.sellableItemId === optionId)
      const target = { lineIndex, optionGroupId, optionId }
      const key = JSON.stringify([optionGroupId, optionId])
      if (!group || !value) { issues.push({ ...target, reason: 'missingOption' }); continue }
      if (selected.has(key)) issues.push({ ...target, reason: 'duplicate' })
      selected.add(key)
      // The picker can contain a fractional or negative input before a draft exists.
      if (!Number.isSafeInteger(quantity) || quantity < 1) {
        issues.push({ ...target, reason: 'invalidQuantity' })
        continue
      }
      if (quantity > 2_147_483_647 || quantity > (group.allowRepeatedOption ? group.maxQuantityPerOption : 1)) issues.push({ ...target, reason: 'quantity' })
      const problem = availabilityProblem(value)
      if (problem) issues.push({ ...target, reason: problem })
      counts.set(optionGroupId, (counts.get(optionGroupId) ?? 0n) + BigInt(quantity))
    }
    for (const group of item.optionGroups) {
      const count = counts.get(group.optionGroupId) ?? 0n
      if (count < BigInt(group.minSelections)) issues.push({ lineIndex, reason: 'minimum', optionGroupId: group.optionGroupId })
      if (count > BigInt(group.maxSelections)) issues.push({ lineIndex, reason: 'maximum', optionGroupId: group.optionGroupId })
    }
  })
  return issues
}

export function basketSelectionProblem(basket: Pick<BasketRecord, 'lines'>, menu: SessionMenu) {
  const first = selectionIssues(basket.lines, menu)[0]
  return first && blockReason(first)
}

const itemCodes = new Map<string, Problem>([
  ['catalogItemNotFound', 'unavailable'], ['itemNotInActivePackage', 'unavailable'],
  ['itemCentralInactive', 'unavailable'], ['itemBranchDisabled', 'unavailable'],
  ['itemSoldOut', 'soldOut'], ['itemCurrentPriceUnavailable', 'price'], ['resolvedPriceUnavailable', 'price'],
])
const optionCodes = new Map<string, Problem>([
  ['optionSoldOut', 'soldOut'], ['optionCurrentPriceUnavailable', 'price'], ['resolvedPriceUnavailable', 'price'],
  ['optionNotInActivePackage', 'unavailable'], ['optionCentralInactive', 'unavailable'], ['optionBranchDisabled', 'unavailable'],
  ['duplicateOptionSelection', 'duplicate'], ['optionGroupNotFound', 'missingOption'], ['optionNotInGroup', 'missingOption'],
  ['optionQuantityNotAllowed', 'quantity'],
])

// Branch issues are advisory. Never turn an unknown detail into a retry or expose arbitrary server text.
function branchIssue(value: unknown, lines: readonly OrderLine[]): SelectionIssue | undefined {
  if (!value || typeof value !== 'object') return
  const { lineSequence, code, sellableItemId, optionGroupId } = value as Record<string, unknown>
  if (typeof lineSequence !== 'number' || !Number.isSafeInteger(lineSequence) || typeof code !== 'string') return
  const lineIndex = lineSequence - 1, line = lines[lineIndex]
  if (!line) return
  if (code === 'catalogSnapshotUnavailable' && sellableItemId == null && optionGroupId == null) return { lineIndex, reason: 'unavailable' }
  if (optionGroupId == null) {
    const reason = itemCodes.get(code)
    if (reason && sellableItemId === line.sellableItemId) return { lineIndex, reason }
    return
  }
  if (typeof optionGroupId !== 'string' || !optionGroupId.trim()) return
  if (sellableItemId == null && (code === 'optionGroupBelowMinimum' || code === 'optionGroupAboveMaximum')) {
    return { lineIndex, optionGroupId, reason: code === 'optionGroupBelowMinimum' ? 'minimum' : 'maximum' }
  }
  const reason = optionCodes.get(code)
  if (reason && typeof sellableItemId === 'string' && line.options?.some(o => o.optionGroupId === optionGroupId && o.sellableItemId === sellableItemId)) {
    return { lineIndex, optionGroupId, optionId: sellableItemId, reason }
  }
}

export function rejectionFeedback(response: CommandResponse, basket: BasketRecord): SelectionFeedback | undefined {
  const { result, validationDetails } = response
  if (result.status !== 'Rejected' || result.errorCode !== 'CatalogValidationFailed') return
  if (!validationDetails || typeof validationDetails !== 'object' || !('schemaVersion' in validationDetails) ||
      validationDetails.schemaVersion !== 1 || !('errors' in validationDetails) || !Array.isArray(validationDetails.errors)) return
  const unique = new Map<string, SelectionIssue>()
  for (const error of validationDetails.errors) {
    const issue = branchIssue(error, basket.lines)
    if (issue) unique.set(JSON.stringify(issue), issue)
  }
  if (unique.size) return { basket, issues: [...unique.values()] }
}
