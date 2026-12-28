import { validateCancelBillCommand, type CancelBillCommand } from '../api/cancelBillContracts.ts'
import type { NoticeCopyScope } from './noticeReprintJournal.ts'

export function createCancelBillJournal(scope: NoticeCopyScope, factory: IDBFactory | undefined = globalThis.indexedDB) {
  const key = JSON.stringify([scope.serviceOrigin, scope.branchId, scope.deviceId, scope.employeeId])
  async function transact<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore, set: (value: T) => void) => void): Promise<T> {
    if (!factory) throw new Error('Bill cancellation recovery unavailable.')
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = factory.open('pos-cancel-bill-recovery', 1); let failed = false
      opening.onupgradeneeded = () => { opening.result.createObjectStore('pending') }
      opening.onsuccess = () => { if (failed) opening.result.close(); else resolve(opening.result) }
      opening.onerror = opening.onblocked = () => { failed = true; reject(new Error('Bill cancellation recovery unavailable.')) }
    })
    try { return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction('pending', mode); let result: T
      transaction.oncomplete = () => resolve(result); transaction.onabort = transaction.onerror = () => reject(new Error('Bill cancellation recovery unavailable.'))
      try { work(transaction.objectStore('pending'), value => { result = value }) } catch { transaction.abort() }
    }) } finally { database.close() }
  }
  function read(value: unknown): CancelBillCommand | null {
    if (value === undefined) return null
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 3 || !('version' in value) || value.version !== 1 || !('scopeKey' in value) || value.scopeKey !== key || !('intent' in value)) throw new Error('Invalid bill cancellation recovery.')
    const intent = validateCancelBillCommand(value.intent); return intent
  }
  return {
    load: () => transact<CancelBillCommand | null>('readonly', (store, set) => { const request = store.get(key); request.onsuccess = () => { try { set(read(request.result)) } catch { store.transaction.abort() } } }),
    async add(value: CancelBillCommand) {
      const intent = validateCancelBillCommand(value)
      await transact<void>('readwrite', store => { const request = store.get(key); request.onsuccess = () => { if (request.result !== undefined) store.transaction.abort(); else store.add({ version: 1, scopeKey: key, intent }, key) } })
    },
    async clear(id: string, expected?: CancelBillCommand) {
      await transact<void>('readwrite', store => {
        const request = store.get(key)
        request.onsuccess = () => {
          try {
            const intent = read(request.result)
            if (intent && (intent.commandRequestId !== id || expected && JSON.stringify(intent) !== JSON.stringify(expected))) {
              store.transaction.abort()
              return
            }
            store.delete(key)
          } catch { store.transaction.abort() }
        }
      })
    },
  }
}
