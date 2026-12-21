import type { PrintAttentionItem } from '../api/printAttentionContracts.ts'

export type PrintAttentionTarget = Pick<PrintAttentionItem, 'printJobId' | 'requestId' | 'tableSessionId' | 'snapshotId' | 'purpose'>
const keys = ['printJobId', 'requestId', 'tableSessionId', 'snapshotId', 'purpose'] as const
export function printAttentionTarget(item: PrintAttentionItem): PrintAttentionTarget {
  return Object.freeze({ printJobId: item.printJobId, requestId: item.requestId, tableSessionId: item.tableSessionId, snapshotId: item.snapshotId, purpose: item.purpose })
}
export function matchesPrintAttentionTarget(item: PrintAttentionItem, target: PrintAttentionTarget) {
  return keys.every(key => item[key] === target[key])
}
export const printPurposeLabels = { KitchenOrder: 'ออร์เดอร์ครัว', BillPreview: 'ใบแจ้งยอด', CancellationInspection: 'ใบตรวจสอบการยกเลิก' }
export const printStatusLabels = { PrintQueued: 'รอส่งพิมพ์', Failed: 'ส่งพิมพ์ไม่สำเร็จ', Unknown: 'ไม่ทราบผลการส่ง', Dispatching: 'การส่งเกินเวลา Lease' }
