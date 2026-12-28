import { IDBFactory } from 'fake-indexeddb'
import { expect, it } from 'vitest'
import { createKitchenReprintJournal, readKitchenReprintRecovery } from './kitchenReprintRecovery.ts'

const scope = { serviceOrigin: 'https://branch.example.test', branchId: 'branch', deviceId: 'device', employeeId: 'employee' }
const target = { cashRequestId: 'cash', snapshotId: 'snapshot', orderLineId: 'line', originalPrintJobId: 'original', tableSessionId: 'session', orderBatchId: 'batch', productionStationId: 'station' }
const commandRequestId = '01234567-89ab-cdef-0123-456789abcdef'
const command = () => ({ commandRequestId, target: { ...target } })
const entry = () => ({ formatVersion: 1, scope: { ...scope }, ...command() })

it('commits one PIN-free pending entry and restores it without any mutation transport', async () => {
  const factory = new IDBFactory(), journal = createKitchenReprintJournal({ ...scope, deviceCredential: 'not-stored', employeeSessionToken: 'not-stored' } as typeof scope, factory)
  expect(await journal.load()).toBeNull()
  const pending = command(); const added = journal.add(pending); pending.target.orderLineId = 'changed-after-call'; await added
  expect(await createKitchenReprintJournal(scope, factory).load()).toEqual(entry())
  expect(JSON.stringify(await journal.load())).not.toMatch(/pin|reason|token|credential|not-stored/i)
  await expect(journal.add(command())).rejects.toThrow()
  await journal.clear(commandRequestId, target); expect(await journal.load()).toBeNull()
})

it('serializes competing tabs and preserves the winning target instead of overwriting it', async () => {
  const factory = new IDBFactory(), a = createKitchenReprintJournal(scope, factory), b = createKitchenReprintJournal(scope, factory)
  const other = { ...command(), commandRequestId: '11111111-1111-1111-1111-111111111111' }
  const results = await Promise.allSettled([a.add(command()), b.add(other)])
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  expect(results.filter(result => result.status === 'rejected')).toHaveLength(1)
  const saved = await a.load(); expect([commandRequestId, other.commandRequestId]).toContain(saved?.commandRequestId)
  await expect(a.clear(saved?.commandRequestId === commandRequestId ? other.commandRequestId : commandRequestId, target)).rejects.toThrow()
  expect(await b.load()).toEqual(saved)
})

it('isolates origin, Branch, terminal and employee independently', async () => {
  const factory = new IDBFactory(), journal = createKitchenReprintJournal(scope, factory); await journal.add(command())
  for (const other of [{ serviceOrigin: 'https://other.example.test' }, { branchId: 'other' }, { deviceId: 'other' }, { employeeId: 'other' }]) {
    const isolated = createKitchenReprintJournal({ ...scope, ...other }, factory)
    expect(await isolated.load()).toBeNull(); await isolated.add(command()); expect(await journal.load()).toEqual(entry())
  }
})

it('fails closed on unavailable storage and invalid/cross-owner records', async () => {
  const factory = { open: () => { throw new Error('Storage disabled') } } as unknown as IDBFactory
  await expect(createKitchenReprintJournal(scope, factory).add(command())).rejects.toThrow()
  await expect(createKitchenReprintJournal(scope, factory).load()).rejects.toThrow()
  for (const value of [{ ...entry(), pin: 'forbidden' }, { ...entry(), scope: { ...scope, employeeId: 'other' } }, { ...entry(), target: { ...target, reason: 'forbidden' } }, { ...entry(), commandRequestId: 'bad' }]) {
    expect(() => readKitchenReprintRecovery(value, scope)).toThrow()
  }
})

it('does not erase or repair a corrupted pending record', async () => {
  const factory = new IDBFactory(), journal = createKitchenReprintJournal(scope, factory); await journal.add(command())
  const database = await new Promise<IDBDatabase>((resolve, reject) => { const request = factory.open('pos-kitchen-reprint-recovery', 1); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) })
  await new Promise<void>((resolve, reject) => { const tx = database.transaction('pending', 'readwrite'); tx.objectStore('pending').put({ ...entry(), target: { ...target, orderLineId: '' } }, Object.values(scope)); tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error) })
  database.close()
  await expect(journal.load()).rejects.toThrow(); await expect(journal.clear(commandRequestId, target)).rejects.toThrow(); await expect(journal.add(command())).rejects.toThrow()
})

it.each(Object.keys(target) as Array<keyof typeof target>)('does not clear a replacement with the same command ID and another %s', async field => {
  const factory = new IDBFactory()
  const original = createKitchenReprintJournal(scope, factory), competing = createKitchenReprintJournal(scope, factory)
  await original.add(command())
  const seen = await original.load()
  await competing.clear(commandRequestId, target)
  const replacement = { commandRequestId, target: { ...target, [field]: 'other' } }
  await competing.add(replacement)
  await expect(original.clear(seen!.commandRequestId, seen!.target)).rejects.toThrow()
  expect(await competing.load()).toEqual({ ...entry(), ...replacement })
})

it('captures the expected target before opening the cleanup transaction and treats an already empty slot as clean', async () => {
  const journal = createKitchenReprintJournal(scope, new IDBFactory())
  await journal.add(command())
  const expected = { ...target }
  const clearing = journal.clear(commandRequestId, expected)
  expected.orderLineId = 'changed-after-call'
  await clearing
  await journal.clear(commandRequestId, target)
  expect(await journal.load()).toBeNull()
})

it('rejects incomplete or extra cleanup fields without modifying the original entry', async () => {
  const journal = createKitchenReprintJournal(scope, new IDBFactory())
  await journal.add(command())
  for (const invalid of [{ ...target, originalPrintJobId: '' }, { ...target, reason: 'invalid' }]) {
    await expect(journal.clear(commandRequestId, invalid)).rejects.toThrow()
    expect(await journal.load()).toEqual(entry())
  }
})

it('allows a denied IndexedDB getter to be retried after access is restored', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB')
  const factory = new IDBFactory()
  try {
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, get() { throw new Error('Storage denied') } })
    const journal = createKitchenReprintJournal(scope)
    await expect(journal.load()).rejects.toThrow()
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: factory })
    expect(await journal.load()).toBeNull()
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'indexedDB', descriptor)
    else Reflect.deleteProperty(globalThis, 'indexedDB')
  }
})
