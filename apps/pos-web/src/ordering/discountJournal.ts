import { validateDiscountCommand, type DiscountCommand } from '../api/discountContracts.ts'
import type { NoticeCopyScope } from './noticeReprintJournal.ts'

export function createDiscountJournal(scope: NoticeCopyScope, factory: IDBFactory | undefined = globalThis.indexedDB) {
  const key = JSON.stringify([scope.serviceOrigin, scope.branchId, scope.deviceId, scope.employeeId])
  async function transact<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore, set: (value: T) => void) => void): Promise<T> {
    if (!factory) throw new Error('Discount recovery unavailable.')
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = factory.open('pos-discount-recovery', 1); let failed = false
      opening.onupgradeneeded = () => { opening.result.createObjectStore('pending') }
      opening.onsuccess = () => { if (failed) opening.result.close(); else resolve(opening.result) }
      opening.onerror = opening.onblocked = () => { failed = true; reject(new Error('Discount recovery unavailable.')) }
    })
    try { return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction('pending', mode); let result: T
      transaction.oncomplete = () => resolve(result); transaction.onabort = transaction.onerror = () => reject(new Error('Discount recovery unavailable.'))
      try { work(transaction.objectStore('pending'), value => { result = value }) } catch { transaction.abort() }
    }) } finally { database.close() }
  }
  function read(value: unknown): DiscountCommand | null {
    if (value === undefined) return null
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 3 || !('version' in value) || value.version !== 1 || !('scopeKey' in value) || value.scopeKey !== key || !('intent' in value)) throw new Error('Invalid discount recovery.')
    const intent = validateDiscountCommand(value.intent); return intent
  }
  return {
    load: () => transact<DiscountCommand | null>('readonly', (store, set) => { const request = store.get(key); request.onsuccess = () => { try { set(read(request.result)) } catch { store.transaction.abort() } } }),
    async add(value: DiscountCommand) {
      const intent = validateDiscountCommand(value)
      await transact<void>('readwrite', store => { const request = store.get(key); request.onsuccess = () => { if (request.result !== undefined) store.transaction.abort(); else store.add({ version: 1, scopeKey: key, intent }, key) } })
    },
    async clear(id: string) { await transact<void>('readwrite', store => { const request = store.get(key); request.onsuccess = () => { try { const intent = read(request.result); if (intent && intent.commandRequestId !== id) throw new Error('Different discount'); store.delete(key) } catch { store.transaction.abort() } } }) },
  }
}
