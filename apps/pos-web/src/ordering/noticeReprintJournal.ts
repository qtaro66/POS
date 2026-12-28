import { validateNoticeCopyIntent, validateNoticeCopyTarget, type NoticeCopyTarget } from '../api/noticeReprintContracts.ts'
import { createTransferCommandJournal } from './transferCommandJournal.ts'

export interface NoticeCopyScope { readonly serviceOrigin: string; readonly branchId: string; readonly deviceId: string; readonly employeeId: string }
export function createNoticeCopyJournal(scope: NoticeCopyScope, target: NoticeCopyTarget, factory?: IDBFactory) {
  const selected = validateNoticeCopyTarget(target)
  const key = JSON.stringify([scope.serviceOrigin, scope.branchId, scope.deviceId, scope.employeeId, selected.requestId, selected.tableSessionId, selected.printJobId])
  return createTransferCommandJournal('pos-notice-copy-recovery', key, validateNoticeCopyIntent, factory)
}
