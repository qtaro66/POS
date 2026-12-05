import { validateNoticeCopyIntent, validateNoticeCopyTarget, type NoticeCopyIntent, type NoticeCopyTarget } from '../api/noticeReprintContracts.ts'
export interface NoticeCopyScope { readonly serviceOrigin: string; readonly branchId: string; readonly deviceId: string; readonly employeeId: string }
export function createNoticeCopyJournal(scope: NoticeCopyScope, target: NoticeCopyTarget, factory: IDBFactory | undefined = globalThis.indexedDB) {
  const selected = validateNoticeCopyTarget(target)
  const key = JSON.stringify([scope.serviceOrigin, scope.branchId, scope.deviceId, scope.employeeId, selected.requestId, selected.tableSessionId, selected.printJobId])
  async function transact<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore, set: (value: T) => void) => void): Promise<T> {
    if (!factory) throw new Error('Notice copy recovery unavailable.')
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = factory.open('pos-notice-copy-recovery', 1); let failed = false
      opening.onupgradeneeded = () => { opening.result.createObjectStore('pending') }
      opening.onsuccess = () => { if (failed) opening.result.close(); else resolve(opening.result) }
      opening.onerror = opening.onblocked = () => { failed = true; reject(new Error('Notice copy recovery unavailable.')) }
    })
    try {
      return await new Promise<T>((resolve, reject) => {
        const transaction = database.transaction('pending', mode); let result: T
        transaction.oncomplete = () => resolve(result)
        transaction.onabort = transaction.onerror = () => reject(new Error('Notice copy recovery unavailable.'))
        try { work(transaction.objectStore('pending'), value => { result = value }) } catch { transaction.abort() }
      })
    } finally { database.close() }
  }
  function read(value: unknown): NoticeCopyIntent | null {
    if (value === undefined) return null
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 3 ||
      !('version' in value) || value.version !== 1 || !('scopeKey' in value) || value.scopeKey !== key || !('intent' in value)) throw new Error('Invalid notice copy recovery.')
    return validateNoticeCopyIntent(value.intent)
  }
  return {
    key,
    load: () => transact<NoticeCopyIntent | null>('readonly', (store, set) => {
      const request = store.get(key); request.onsuccess = () => { try { set(read(request.result)) } catch { store.transaction.abort() } }
    }),
    async add(value: NoticeCopyIntent) {
      const intent = validateNoticeCopyIntent(value)
      await transact<void>('readwrite', store => {
        const request = store.get(key); request.onsuccess = () => { if (request.result !== undefined) store.transaction.abort(); else store.add({ version: 1, scopeKey: key, intent }, key) }
      })
    },
    async clear(command: string) {
      await transact<void>('readwrite', store => {
        const request = store.get(key); request.onsuccess = () => {
          try { const entry = read(request.result); if (entry && entry.commandRequestId !== command) throw new Error('Different command'); store.delete(key) }
          catch { store.transaction.abort() }
        }
      })
    },
  }
}
