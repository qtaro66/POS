import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it, vi } from 'vitest'
import { createNoticeCopyJournal } from './noticeReprintJournal.ts'
import { createTransferItemsJournal } from './transferItemsJournal.ts'

const scope = { serviceOrigin: 'https://branch.test', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'STAFF' }
const target = { requestId: 'MOVE', tableSessionId: 'SOURCE', printJobId: 'ORIGINAL' }
const shared = { schemaVersion: 1 as const, commandRequestId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', reason: 'Checked' }
const transfer = {
  ...shared, sourceSessionId: 'SOURCE', sourceVersion: 2, destinationSessionId: 'DESTINATION', destinationVersion: 7,
  items: [{ orderLineId: 'LINE-A', quantity: 2, notifyQuantity: 1 }, { orderLineId: 'LINE-B', quantity: 3, notifyQuantity: 0 }],
  previewToken: 'A'.repeat(64),
}
const copy = { ...shared, printerInspected: true as const, duplicateRiskAccepted: true as const }
const scopeKeys = [scope.serviceOrigin, scope.branchId, scope.deviceId, scope.employeeId]

async function put(factory: IDBFactory, name: string, key: string, record: unknown) {
  return new Promise<void>((resolve, reject) => {
    const open = factory.open(name, 1)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result, transaction = db.transaction('pending', 'readwrite')
      transaction.objectStore('pending').put(record, key)
      transaction.oncomplete = () => { db.close(); resolve() }
      transaction.onabort = () => { db.close(); reject(transaction.error) }
    }
  })
}

describe('v1 transfer command journals', () => {
  it.each([
    ['source session', { sourceSessionId: 'OTHER' }], ['source version', { sourceVersion: 3 }],
    ['destination session', { destinationSessionId: 'OTHER' }], ['destination version', { destinationVersion: 8 }],
    ['reason', { reason: 'Another transfer' }], ['preview', { previewToken: 'B'.repeat(64) }],
    ['item order', { items: [...transfer.items].reverse() }], ['item id', { items: [transfer.items[0], { ...transfer.items[1], orderLineId: 'OTHER' }] }],
    ['quantity', { items: [transfer.items[0], { ...transfer.items[1], quantity: 4 }] }],
    ['notification', { items: [transfer.items[0], { ...transfer.items[1], notifyQuantity: 1 }] }],
  ] as const)('retains a same-ID transfer with a different %s', async (_, change) => {
    const factory = new IDBFactory(), reader = createTransferItemsJournal(scope, factory), writer = createTransferItemsJournal(scope, factory)
    const saved = { ...transfer, ...change }
    await writer.add(saved)
    await expect(reader.clear(transfer)).rejects.toThrow()
    expect(await writer.load()).toEqual(saved)
    await reader.clear(saved)
    await reader.clear(saved)
    expect(await writer.load()).toBeNull()
  })

  it('keeps a replacement reason verbatim, including whitespace and line breaks', async () => {
    const factory = new IDBFactory(), journal = createNoticeCopyJournal(scope, target, factory)
    const saved = { ...copy, reason: 'Checked\r\n ' }
    await journal.add(saved)
    await expect(journal.clear(copy)).rejects.toThrow()
    expect(await journal.load()).toEqual(saved)
    await journal.clear(saved)
    await journal.clear(saved)
    expect(await journal.load()).toBeNull()
  })

  it.each(['transfer', 'copy'])('opens the browser storage lazily and can recover from denied %s storage', async kind => {
    const storage = new IDBFactory()
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB')
    const get = vi.fn(() => storage).mockImplementationOnce(() => { throw new Error('Storage denied') })
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, get })
    try {
      const journal = kind === 'transfer' ? createTransferItemsJournal(scope) : createNoticeCopyJournal(scope, target)
      expect(get).not.toHaveBeenCalled()
      await expect(journal.load()).rejects.toThrow()
      expect(await journal.load()).toBeNull()
    } finally {
      if (descriptor) Object.defineProperty(globalThis, 'indexedDB', descriptor)
      else Reflect.deleteProperty(globalThis, 'indexedDB')
    }
  })

  it.each(['transfer', 'copy'])('distinguishes empty from malformed %s data and preserves unreadable entries', async kind => {
    const factory = new IDBFactory(), moving = kind === 'transfer'
    const key = JSON.stringify(moving ? scopeKeys : [...scopeKeys, target.requestId, target.tableSessionId, target.printJobId])
    const name = moving ? 'pos-transfer-items-recovery' : 'pos-notice-copy-recovery'
    const journal = moving ? createTransferItemsJournal(scope, factory) : createNoticeCopyJournal(scope, target, factory)
    const expected = { version: 1, scopeKey: key, intent: moving ? transfer : copy }
    const clear = () => moving ? createTransferItemsJournal(scope, factory).clear(transfer) : createNoticeCopyJournal(scope, target, factory).clear(copy)
    expect(await journal.load()).toBeNull()
    for (const corrupt of [undefined, null, { ...expected, scopeKey: 'OTHER' }, { ...expected, version: 2 },
      { ...expected, extra: true }, { ...expected, intent: moving ? { ...transfer, previewToken: null } : { ...copy, duplicateRiskAccepted: false } }]) {
      await put(factory, name, key, corrupt)
      await expect(journal.load()).rejects.toThrow()
      await expect(clear()).rejects.toThrow()
      await expect(journal.load()).rejects.toThrow()
    }
    await put(factory, name, key, expected)
    expect(await journal.load()).toEqual(expected.intent)
    await clear()
    expect(await journal.load()).toBeNull()
  })
})
