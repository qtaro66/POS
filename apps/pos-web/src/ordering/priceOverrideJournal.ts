import { validatePriceOverrideCommand } from '../api/priceOverrideContracts.ts'
import type { NoticeCopyScope } from './noticeReprintJournal.ts'
import { createPendingCommandJournal } from './pendingCommandJournal.ts'

export function createPriceOverrideJournal(scope: NoticeCopyScope, factory?: IDBFactory) {
  const key = JSON.stringify([scope.serviceOrigin, scope.branchId, scope.deviceId, scope.employeeId])
  return createPendingCommandJournal('pos-price-override-recovery', key, validatePriceOverrideCommand, factory)
}
