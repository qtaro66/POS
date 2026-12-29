export interface PendingCommandJournal<T> {
  readonly key: string
  load(): Promise<T | null>
  add(intent: T): Promise<void>
  clear(expected: T): Promise<void>
}

// Each validator rebuilds every field in wire order before comparison.
export function samePendingCommand<T>(saved: T, expected: T) {
  return JSON.stringify(saved) === JSON.stringify(expected)
}

/** Each existing v1 store has a single reservation per scoped key. */
export function createPendingCommandJournal<T extends object>(
  name: 'pos-transfer-items-recovery' | 'pos-notice-copy-recovery' |
    'pos-discount-recovery' | 'pos-price-override-recovery' | 'pos-cancel-bill-recovery',
  key: string,
  validate: (value: unknown) => T, factory?: IDBFactory,
): PendingCommandJournal<T> {
  async function transact<R>(mode: IDBTransactionMode, work: (store: IDBObjectStore, set: (value: R) => void) => void) {
    // The browser can deny the getter itself. Resolve it again on a manual reread.
    const storage = factory ?? globalThis.indexedDB
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = storage.open(name, 1)
      let failed = false
      opening.onupgradeneeded = () => { opening.result.createObjectStore('pending') }
      opening.onsuccess = () => { if (failed) opening.result.close(); else resolve(opening.result) }
      opening.onerror = opening.onblocked = () => { failed = true; reject(new Error('Command journal unavailable.')) }
    })
    try {
      return await new Promise<R>((resolve, reject) => {
        const transaction = database.transaction('pending', mode)
        let result: R
        transaction.oncomplete = () => resolve(result)
        transaction.onabort = transaction.onerror = () => reject(new Error('Command journal transaction failed.'))
        try { work(transaction.objectStore('pending'), value => { result = value }) }
        catch { transaction.abort() }
      })
    } finally { database.close() }
  }

  function inspect(store: IDBObjectStore, apply: (intent: T | null) => void) {
    // get() alone cannot distinguish a missing key from a corrupt stored undefined.
    const request = store.getAll(key, 1)
    request.onsuccess = () => {
      try {
        if (!request.result.length) { apply(null); return }
        const value: unknown = request.result[0]
        if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 3 ||
          !Object.hasOwn(value, 'version') || !Object.hasOwn(value, 'scopeKey') || !Object.hasOwn(value, 'intent')) {
          throw new Error('Invalid command journal entry.')
        }
        const entry = value as { version: unknown; scopeKey: unknown; intent: unknown }
        if (entry.version !== 1 || entry.scopeKey !== key) throw new Error('Invalid command journal owner.')
        apply(validate(entry.intent))
      } catch { store.transaction.abort() }
    }
  }

  return {
    key,
    load: () => transact<T | null>('readonly', inspect),
    async add(value) {
      const intent = validate(value)
      await transact<void>('readwrite', store => { store.add({ version: 1, scopeKey: key, intent }, key) })
    },
    async clear(value) {
      const expected = validate(value)
      await transact<void>('readwrite', store => inspect(store, current => {
        if (!current) return
        if (!samePendingCommand(current, expected)) throw new Error('Command reservation changed.')
        store.delete(key)
      }))
    },
  }
}
