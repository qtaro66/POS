import { validateDiscountCommand } from '../api/discountContracts.ts'
import type { NoticeCopyScope } from './noticeReprintJournal.ts'
import { createPendingCommandJournal } from './pendingCommandJournal.ts'

export function createDiscountJournal(scope: NoticeCopyScope, factory?: IDBFactory) {
  const key = JSON.stringify([scope.serviceOrigin, scope.branchId, scope.deviceId, scope.employeeId])
  return createPendingCommandJournal('pos-discount-recovery', key, validateDiscountCommand, factory)
}
