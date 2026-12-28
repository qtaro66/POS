import { validateTransferItemsRequest } from '../api/transferItemsContracts.ts'
import type { NoticeCopyScope } from './noticeReprintJournal.ts'
import { createTransferCommandJournal } from './transferCommandJournal.ts'

export function createTransferItemsJournal(scope: NoticeCopyScope, factory?: IDBFactory) {
  const key = JSON.stringify([scope.serviceOrigin, scope.branchId, scope.deviceId, scope.employeeId])
  return createTransferCommandJournal('pos-transfer-items-recovery', key, value => {
    const intent = validateTransferItemsRequest(value)
    if (intent.previewToken === null) throw new Error('Transfer preview missing.')
    return intent
  }, factory)
}
