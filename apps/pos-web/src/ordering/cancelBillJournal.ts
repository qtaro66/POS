import { validateCancelBillCommand } from '../api/cancelBillContracts.ts'
import type { NoticeCopyScope } from './noticeReprintJournal.ts'
import { createPendingCommandJournal } from './pendingCommandJournal.ts'

export function createCancelBillJournal(scope: NoticeCopyScope, factory?: IDBFactory) {
  const key = JSON.stringify([scope.serviceOrigin, scope.branchId, scope.deviceId, scope.employeeId])
  return createPendingCommandJournal('pos-cancel-bill-recovery', key, validateCancelBillCommand, factory)
}
