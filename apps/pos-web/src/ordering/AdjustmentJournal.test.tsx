import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { afterEach, expect, it, vi } from 'vitest'
import type { DiscountCommand } from '../api/discountContracts.ts'
import type { CancelBillCommand } from '../api/cancelBillContracts.ts'
import type { PriceOverrideCommand } from '../api/priceOverrideContracts.ts'
import { createDiscountJournal } from './discountJournal.ts'
import { createPriceOverrideJournal } from './priceOverrideJournal.ts'
import { createCancelBillJournal } from './cancelBillJournal.ts'
import type { NoticeCopyScope } from './noticeReprintJournal.ts'
import type { PendingCommandJournal } from './pendingCommandJournal.ts'

const owner = { serviceOrigin: 'https://branch.example.test', branchId: 'BRANCH', deviceId: 'TILL', employeeId: 'CASHIER' }
const key = JSON.stringify([owner.serviceOrigin, owner.branchId, owner.deviceId, owner.employeeId])
const common = { schemaVersion: 1, commandRequestId: '11111111-2222-4333-8444-555555555555', tableSessionId: 'SESSION', expectedVersion: 4 } as const
const otherId = '11111111-2222-4333-8444-555555555556'
afterEach(() => { vi.restoreAllMocks() })

async function writeRaw(factory: IDBFactory, name: string, entry: unknown) {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = factory.open(name, 1)
    open.onupgradeneeded = () => open.result.createObjectStore('pending')
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction('pending', 'readwrite')
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
      tx.objectStore('pending').put(entry, key)
    })
  } finally { database.close() }
}

function journalTests<T extends { commandRequestId: string }>(
  name: string, create: (scope: NoticeCopyScope, factory?: IDBFactory) => PendingCommandJournal<T>,
  original: T, edits: Partial<T>[],
) {
  function setup() {
    const factory = new IDBFactory()
    return { factory, first: create(owner, factory), second: create(owner, factory) }
  }
  it(name + ' loads existing version 1 rows in canonical order without migration', async () => {
    const { factory, first } = setup()
    const intent = Object.fromEntries(Object.entries(original).reverse())
    await writeRaw(factory, name, { version: 1, scopeKey: key, intent })
    const saved = await first.load()
    expect(saved).toEqual(original)
    expect(Object.isFrozen(saved)).toBe(true)
    await first.clear(original)
    expect(await first.load()).toBeNull()
    expect(await factory.databases()).toEqual([{ name, version: 1 }])
  })

  for (const edit of edits) {
    it(name + ' never clears a changed ' + Object.keys(edit).join('/') + ' under the original ID', async () => {
      const { first, second } = setup()
      const changed = { ...original, ...edit }
      await second.add(changed)
      await expect(first.clear(original)).rejects.toThrow()
      expect(await second.load()).toEqual(changed)
      await second.clear(changed)
      expect(await first.load()).toBeNull()
    })
  }

  it(name + ' compares and deletes in a single transaction and recovers from a failed delete', async () => {
    const { first, second } = setup()
    await first.add(original)
    const read = vi.spyOn(IDBObjectStore.prototype, 'getAll')
    const remove = vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementationOnce(() => { throw new Error('failed') })
    await expect(first.clear(original)).rejects.toThrow()
    expect(remove).toHaveBeenCalledOnce()
    const store = read.mock.contexts[0] as IDBObjectStore
    expect(store.transaction.mode).toBe('readwrite')
    expect(remove.mock.contexts[0]).toBe(store)
    expect(await second.load()).toEqual(original)
    await first.clear(original)
    await second.clear(original)
    expect(remove).toHaveBeenCalledTimes(2)
    expect(await first.load()).toBeNull()
  })

  it(name + ' cannot overwrite a simultaneous reservation, even with a different ID', async () => {
    const { first, second } = setup(), next = { ...original, commandRequestId: otherId }
    const result = await Promise.allSettled([first.add(original), second.add(next)])
    expect(result.filter(x => x.status === 'fulfilled')).toHaveLength(1)
    const winner = result[0].status === 'fulfilled' ? original : next
    expect(await first.load()).toEqual(winner)
    await expect(first.add(winner)).rejects.toThrow()
    expect(await second.load()).toEqual(winner)
  })

  const envelope = { version: 1, scopeKey: key, intent: original }
  for (const [defect, value] of [
    ['stored undefined', undefined], ['null', null], ['wrong version', { ...envelope, version: 2 }],
    ['wrong owner', { ...envelope, scopeKey: 'other' }], ['extra wrapper field', { ...envelope, other: true }],
    ['extra command field', { ...envelope, intent: { ...original, pin: 'not-stored' } }],
  ] as const) {
    it(name + ' treats ' + defect + ' as unavailable and never repairs it', async () => {
      const { factory, first } = setup()
      await writeRaw(factory, name, value)
      const remove = vi.spyOn(IDBObjectStore.prototype, 'delete')
      await expect(first.load()).rejects.toThrow()
      await expect(first.clear(original)).rejects.toThrow()
      await expect(first.add(original)).rejects.toThrow()
      await expect(first.load()).rejects.toThrow()
      expect(remove).not.toHaveBeenCalled()
    })
  }

  it(name + ' handles a denied IndexedDB getter and can open on explicit reread', async () => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB')
    try {
      Object.defineProperty(globalThis, 'indexedDB', { configurable: true, get() { throw new Error('storage unavailable') } })
      const journal = create(owner)
      await expect(journal.load()).rejects.toThrow()
      Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: new IDBFactory() })
      expect(await journal.load()).toBeNull()
      await journal.add(original)
      expect(await journal.load()).toEqual(original)
    } finally {
      if (previous) Object.defineProperty(globalThis, 'indexedDB', previous)
      else Reflect.deleteProperty(globalThis, 'indexedDB')
    }
  })
}

journalTests<DiscountCommand>('pos-discount-recovery', createDiscountJournal,
  { ...common, orderLineId: null, discountKind: 'FixedAmount', requestedValue: 8 },
  [{ expectedVersion: 5 }, { tableSessionId: 'OTHER' }, { orderLineId: 'LINE' }, { requestedValue: 0 },
    { discountKind: 'Percentage' }, { discountKind: null, requestedValue: null }])
journalTests<PriceOverrideCommand>('pos-price-override-recovery', createPriceOverrideJournal,
  { ...common, orderLineId: 'LINE', newUnitPrice: 20, reason: 'Reason' },
  [{ expectedVersion: 5 }, { tableSessionId: 'OTHER' }, { orderLineId: 'OTHER' }, { newUnitPrice: 0 }, { reason: null }])
journalTests<CancelBillCommand>('pos-cancel-bill-recovery', createCancelBillJournal,
  { ...common, reason: 'Reason' }, [{ expectedVersion: 5 }, { tableSessionId: 'OTHER' }, { reason: null }])
