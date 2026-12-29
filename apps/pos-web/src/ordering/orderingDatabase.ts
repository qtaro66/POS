export const orderingDatabaseName = 'pos-pc-ordering-journal'
export const commandsStore = 'commands'
export const basketsStore = 'baskets'

/** Local schema 2 adds baskets without modifying schema-1 command records. */
export function createOrderingDatabase(factory?: IDBFactory) {
  // Share only a usable connection. A stalled open must not trap an explicit reread.
  let database: IDBDatabase | undefined
  function open(): Promise<IDBDatabase> {
    if (database) return Promise.resolve(database)
    return new Promise((resolve, reject) => {
      // The getter itself can throw. A failed open must not prevent an explicit reread.
      const storage = factory ?? globalThis.indexedDB
      if (!storage) throw new Error('Ordering recovery storage is unavailable.')
      const request = storage.open(orderingDatabaseName, 2)
      let settled = false
      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains(commandsStore)) {
          const store = db.createObjectStore(commandsStore, { keyPath: ['command.serviceOrigin', 'command.branchId', 'command.deviceId', 'command.requestId'] })
          store.createIndex('scope', ['command.serviceOrigin', 'command.branchId', 'command.deviceId'])
        }
        if (!db.objectStoreNames.contains(basketsStore)) {
          const store = db.createObjectStore(basketsStore, { keyPath: ['serviceOrigin', 'branchId', 'deviceId', 'employeeId', 'tableSessionId'] })
          store.createIndex('owner', ['serviceOrigin', 'branchId', 'deviceId', 'employeeId'])
          store.createIndex('request', ['serviceOrigin', 'branchId', 'deviceId', 'pendingRequestId'], { unique: true })
        }
      }
      request.onerror = request.onblocked = () => { settled = true; reject(new Error('Ordering recovery storage could not be opened.')) }
      request.onsuccess = () => {
        if (settled) { request.result.close(); return }
        if (database) { request.result.close(); resolve(database); return }
        const connection = request.result
        database = connection
        const forget = () => { if (database === connection) database = undefined }
        connection.onversionchange = () => { connection.close(); forget() }
        connection.addEventListener('close', forget)
        resolve(connection)
      }
    })
  }
  return async function transaction<T>(names: string[], mode: IDBTransactionMode, work: (tx: IDBTransaction, result: (value: T) => void) => void): Promise<T> {
    const db = await open()
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(names, mode)
      let value: T
      tx.oncomplete = () => resolve(value)
      tx.onerror = tx.onabort = () => reject(new Error('Ordering recovery storage transaction failed.'))
      try { work(tx, result => { value = result }) }
      catch { tx.abort() }
    })
  }
}
