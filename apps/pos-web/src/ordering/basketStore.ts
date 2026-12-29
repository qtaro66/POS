import { snapshotOrderLines, validateCommandReceipt, validateCommandSnapshot, type CommandScope, type CommandSnapshot } from '../api/orderingClient.ts'
import type { CommandResponse, OrderLine } from '../api/orderingContracts.ts'
import { readJournalEntry, sameCommand, type JournalEntry } from './commandJournal.ts'
import { basketsStore, commandsStore, createOrderingDatabase } from './orderingDatabase.ts'
import { readDraftPrices, bindPendingPrice, readBoundPriceReceipt, basketWireLines, type DraftPriceLine } from './draftPriceBasket.ts'
import { parseDraftPriceReceipt, validateDraftPriceCommand, type DraftPriceCommand, type DraftPriceReceipt } from '../api/draftPriceContracts.ts'
import { parseDraftPriceHead, type DraftPriceHead } from '../api/draftPriceHeadContracts.ts'

export interface BasketOwner extends CommandScope { readonly employeeId: string }
export interface BasketScope extends BasketOwner { readonly tableSessionId: string }
export interface BasketInput extends BasketScope {
  readonly draftPrices?: readonly (DraftPriceLine | null)[]
  readonly sessionMasterDataVersion: string
  readonly lines: readonly OrderLine[]
}
export interface BasketVersion { readonly basketId: string; readonly revision: number }
export interface BasketRecord extends BasketInput, BasketVersion {
  readonly formatVersion: 1 | 2
  readonly pendingPrice?: DraftPriceCommand
  readonly pendingRequestId: string | null
}
export type BasketApplication = { readonly kind: 'accepted'; readonly basket: null } | { readonly kind: 'rejected'; readonly basket: BasketRecord }

const validId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 128 && value === value.trim() && value !== '.' && value !== '..' && ![...value].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
const validRevision = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 1
function nextRevision(revision: number) { const next = revision + 1; if (!validRevision(next)) throw new Error('Basket revision exhausted.'); return next }
function copyVersion(value: BasketVersion): BasketVersion {
  if (!value || !validId(value.basketId) || !validRevision(value.revision)) throw new Error('Invalid basket version.')
  return { basketId: value.basketId, revision: value.revision }
}
const ownerKey = (scope: BasketOwner) => [scope.serviceOrigin, scope.branchId, scope.deviceId, scope.employeeId]
const basketKey = (scope: BasketScope) => [...ownerKey(scope), scope.tableSessionId]
const commandKey = (command: CommandScope, requestId: string) => [command.serviceOrigin, command.branchId, command.deviceId, requestId]
const equalLines = (left: readonly OrderLine[], right: readonly OrderLine[]) => JSON.stringify(left) === JSON.stringify(right)

function cleanScope(scope: BasketScope): BasketScope {
  if (!scope || ![scope.branchId, scope.deviceId, scope.employeeId, scope.tableSessionId].every(validId) || typeof scope.serviceOrigin !== 'string') throw new Error('Invalid basket scope.')
  const origin = new URL(scope.serviceOrigin)
  if (origin.protocol !== 'https:' || origin.origin !== scope.serviceOrigin) throw new Error('Invalid basket origin.')
  return { serviceOrigin: scope.serviceOrigin, branchId: scope.branchId, deviceId: scope.deviceId, employeeId: scope.employeeId, tableSessionId: scope.tableSessionId }
}
function cleanInput(input: BasketInput): BasketInput {
  const scope = cleanScope(input)
  if (!validId(input.sessionMasterDataVersion) || !Array.isArray(input.lines)) throw new Error('Invalid basket.')
  const lines = input.lines.length === 0 ? [] : snapshotOrderLines(input.lines)
  if (lines.some(line => line.priceAuthorizationId !== undefined)) throw new Error('Basket prices require bound receipts.')
  if (new TextEncoder().encode(JSON.stringify(lines)).byteLength > 64 * 1024) throw new Error('Basket lines exceed 64 KiB.')
  return { ...scope, sessionMasterDataVersion: input.sessionMasterDataVersion, lines, ...(input.draftPrices === undefined ? {} : { draftPrices: readDraftPrices(input.draftPrices, scope, lines) }) }
}
export function readBasket(value: unknown): BasketRecord {
  if (!value || typeof value !== 'object') throw new Error('Invalid stored basket.')
  const saved = value as BasketRecord, input = cleanInput(saved)
  if (![1, 2].includes(saved.formatVersion) || (saved.formatVersion === 2) !== (input.draftPrices !== undefined) || !validId(saved.basketId) || !validRevision(saved.revision) || saved.pendingRequestId !== null && !validId(saved.pendingRequestId) || !equalLines(input.lines, saved.lines)) throw new Error('Invalid stored basket.')
  if (saved.formatVersion === 2 && Object.keys(saved).some(key => !['serviceOrigin', 'branchId', 'deviceId', 'employeeId', 'tableSessionId', 'sessionMasterDataVersion', 'lines', 'draftPrices', 'formatVersion', 'basketId', 'revision', 'pendingRequestId', 'pendingPrice'].includes(key))) throw new Error('Unknown priced basket fields.')
  const pendingPrice = saved.pendingPrice === undefined ? undefined : validateDraftPriceCommand(saved.pendingPrice)
  if (saved.pendingRequestId && input.draftPrices?.some(entry => entry?.invalid)) throw new Error('Invalid grant in frozen submission.')
  if (pendingPrice) { if (saved.formatVersion !== 2 || saved.pendingRequestId) throw new Error('Conflicting basket commands.'); bindPendingPrice(pendingPrice, input) }
  return { ...input, formatVersion: saved.formatVersion, basketId: saved.basketId, revision: saved.revision, pendingRequestId: saved.pendingRequestId, ...(pendingPrice ? { pendingPrice } : {}) }
}
function sameVersion(saved: BasketRecord | undefined, expected: BasketVersion | null) {
  return expected === null ? saved === undefined : expected && validId(expected.basketId) && validRevision(expected.revision) && saved?.basketId === expected.basketId && saved.revision === expected.revision
}
// Both operands are validated snapshots. A revision alone cannot identify a price on one of two identical lines.
export function sameBasket(saved: BasketRecord | null, expected: BasketRecord) {
  return !!saved && JSON.stringify(saved) === JSON.stringify(expected)
}

function readExpectedBasket(raw: unknown, expected: BasketRecord) {
  const saved = readBasket(raw)
  if (!sameBasket(saved, expected)) throw new Error('Saved basket changed.')
  return saved
}

function requireEditable(saved: BasketRecord | undefined, expected: BasketVersion | null) {
  if (!sameVersion(saved, expected) || saved?.pendingRequestId || saved?.pendingPrice) throw new Error('Basket changed or is awaiting a command result.')
}
function requireBound(saved: BasketRecord, expected: BasketVersion) {
  if (!sameVersion(saved, expected) || !saved.pendingRequestId) throw new Error('Basket changed or is not bound to a command.')
}
function matches(command: CommandSnapshot, basket: BasketScope): boolean {
  return basketKey(command).every((value, index) => value === basketKey(basket)[index])
}

function submissionEntry(raw: unknown, basket: BasketRecord, original?: CommandSnapshot) {
  const entry = readJournalEntry(raw)
  const { command } = entry
  if (command.requestId !== basket.pendingRequestId || command.action !== 'SubmitOrder' || !matches(command, basket) ||
      !equalLines(basketWireLines(basket), JSON.parse(command.body).lines) || original && !sameCommand(command, original)) {
    throw new Error('Order command no longer matches the basket.')
  }
  return entry
}

/** Local draft storage and atomic draft/journal coordination; never contacts Branch. */
export function createBasketStore(factory?: IDBFactory) {
  const transact = createOrderingDatabase(factory)
  return {
    async load(scope: BasketScope): Promise<BasketRecord | null> {
      const clean = cleanScope(scope)
      return transact([basketsStore], 'readonly', (tx, result) => {
        const request = tx.objectStore(basketsStore).get(basketKey(clean))
        request.onsuccess = () => { try { result(request.result === undefined ? null : readBasket(request.result)) } catch { tx.abort() } }
      })
    },
    async list(owner: BasketOwner): Promise<readonly BasketRecord[]> {
      const clean = cleanScope({ ...owner, tableSessionId: 'scope-validation' })
      return transact([basketsStore], 'readonly', (tx, result) => {
        const request = tx.objectStore(basketsStore).index('owner').getAll(ownerKey(clean))
        request.onsuccess = () => { try { result(request.result.map(readBasket)) } catch { tx.abort() } }
      })
    },
    async save(input: BasketInput, expected: BasketVersion | null): Promise<BasketRecord> {
      const snapshot = cleanInput(input), version = expected === null ? null : copyVersion(expected)
      return transact([basketsStore], 'readwrite', (tx, result) => {
        const store = tx.objectStore(basketsStore), request = store.get(basketKey(snapshot))
        request.onsuccess = () => {
          try {
            const saved = request.result === undefined ? undefined : readBasket(request.result)
            requireEditable(saved, version)
            if (saved && saved.sessionMasterDataVersion !== snapshot.sessionMasterDataVersion) throw new Error('Session catalog version cannot change.')
            if (saved?.draftPrices && !snapshot.draftPrices) throw new Error('Priced basket metadata cannot be silently dropped.')
            const next: BasketRecord = { ...snapshot, formatVersion: snapshot.draftPrices ? 2 : 1, basketId: saved?.basketId ?? crypto.randomUUID(), revision: nextRevision(saved?.revision ?? 0), pendingRequestId: null }
            store.put(next); result(next)
          } catch { tx.abort() }
        }
      })
    },
    async stagePrice(scope: BasketScope, expected: BasketRecord, index: number, value: DraftPriceCommand): Promise<BasketRecord> {
      const clean = cleanScope(scope), snapshot = readBasket(expected), command = validateDraftPriceCommand(value)
      return transact([basketsStore], 'readwrite', (tx, result) => {
        const store = tx.objectStore(basketsStore), request = store.get(basketKey(clean))
        request.onsuccess = () => { try {
          const saved = readExpectedBasket(request.result, snapshot); requireEditable(saved, snapshot)
          if (!Number.isSafeInteger(index) || index < 0 || index >= saved.lines.length) throw new Error('Invalid price target.')
          const draftPrices = [...(saved.draftPrices ?? saved.lines.map(() => null))]
          if (draftPrices[index] && draftPrices[index]!.draftLineId !== command.draftLineId) throw new Error('Price target changed.')
          draftPrices[index] ??= { draftLineId: command.draftLineId, receipt: null }
          const next = readBasket({ ...saved, formatVersion: 2, draftPrices, pendingPrice: command, revision: nextRevision(saved.revision) })
          bindPendingPrice(command, next); store.put(next); result(next)
        } catch { tx.abort() } }
      })
    },
    async applyPrice(scope: BasketScope, expected: BasketRecord, value: DraftPriceReceipt): Promise<BasketRecord> {
      const clean = cleanScope(scope), snapshot = readBasket(expected), raw = structuredClone(value)
      return transact([basketsStore], 'readwrite', (tx, result) => {
        const store = tx.objectStore(basketsStore), request = store.get(basketKey(clean))
        request.onsuccess = () => { try {
          const saved = readExpectedBasket(request.result, snapshot)
          if (!saved.pendingPrice || saved.pendingRequestId) throw new Error('Price command changed.')
          const { index, receipt } = readBoundPriceReceipt(saved, raw)
          const draftPrices = [...saved.draftPrices!]; draftPrices[index] = { draftLineId: receipt.command.draftLineId, receipt }
          const { pendingPrice: _pending, ...withoutPending } = saved
          const next = readBasket({ ...withoutPending, draftPrices, revision: nextRevision(saved.revision) }); store.put(next); result(next)
        } catch { tx.abort() } }
      })
    },
    async reconcilePrice(scope: BasketScope, expected: BasketRecord, previous: DraftPriceReceipt, value: DraftPriceHead): Promise<BasketRecord> {
      const clean = cleanScope(scope), snapshot = readBasket(expected), old = parseDraftPriceReceipt(previous, clean, validateDraftPriceCommand(previous.command)), head = parseDraftPriceHead(value, clean, old)
      if (head.consumption || head.sessionStatus !== 'Ordering') throw new Error('Draft price is not reusable.')
      return transact([basketsStore], 'readwrite', (tx, result) => {
        const store = tx.objectStore(basketsStore), request = store.get(basketKey(clean))
        request.onsuccess = () => { try {
          const saved = readExpectedBasket(request.result, snapshot); requireEditable(saved, snapshot)
          const index = saved.draftPrices?.findIndex(entry => entry?.draftLineId === old.command.draftLineId) ?? -1, entry = saved.draftPrices?.[index]
          if (!entry?.invalid || JSON.stringify(entry.receipt) !== JSON.stringify(old) || saved.lines[index].sellableItemId !== old.command.sellableItemId) throw new Error('Draft price target changed.')
          const draftPrices = [...saved.draftPrices!]; draftPrices[index] = { draftLineId: old.command.draftLineId, receipt: head.receipt }
          const next = readBasket({ ...saved, draftPrices, revision: nextRevision(saved.revision) }); store.put(next); result(next)
        } catch { tx.abort() } }
      })
    },
    async rejectPrice(scope: BasketScope, expected: BasketRecord, id: string, invalidate: boolean): Promise<BasketRecord> {
      const clean = cleanScope(scope), snapshot = readBasket(expected)
      return transact([basketsStore], 'readwrite', (tx, result) => {
        const store = tx.objectStore(basketsStore), request = store.get(basketKey(clean))
        request.onsuccess = () => { try {
          const saved = readExpectedBasket(request.result, snapshot)
          if (saved.pendingPrice?.commandRequestId !== id || saved.pendingRequestId) throw new Error('Different price command.')
          const index = bindPendingPrice(saved.pendingPrice, saved), draftPrices = [...saved.draftPrices!], previous = draftPrices[index]
          if (invalidate && previous?.receipt) draftPrices[index] = { ...previous, invalid: true }
          const { pendingPrice: _pending, ...withoutPending } = saved
          const next = readBasket({ ...withoutPending, draftPrices, revision: nextRevision(saved.revision) }); store.put(next); result(next)
        } catch { tx.abort() } }
      })
    },
    // Observe the basket and frozen bytes together. Two separate reads can straddle a competing edit.
    async loadSubmission(scope: BasketScope, expected: BasketRecord, original?: CommandSnapshot): Promise<JournalEntry> {
      const clean = cleanScope(scope), snapshot = readBasket(expected)
      const command = original && validateCommandSnapshot(original)
      if (!snapshot.pendingRequestId) throw new Error('Missing order request.')
      return transact([basketsStore, commandsStore], 'readonly', (tx, result) => {
        const row = tx.objectStore(basketsStore).get(basketKey(clean))
        const journal = tx.objectStore(commandsStore).get(commandKey(clean, snapshot.pendingRequestId!))
        journal.onsuccess = () => {
          try { result(submissionEntry(journal.result, readExpectedBasket(row.result, snapshot), command)) }
          catch { tx.abort() }
        }
      })
    },
    async retireDraftSubmission(scope: BasketScope, expected: BasketRecord, original: CommandSnapshot): Promise<BasketRecord> {
      const clean = cleanScope(scope), snapshot = readBasket(expected), command = validateCommandSnapshot(original)
      const id = command.requestId
      return transact([basketsStore, commandsStore], 'readwrite', (tx, result) => {
        const store = tx.objectStore(basketsStore), request = store.get(basketKey(clean))
        request.onsuccess = () => { try {
          const saved = readExpectedBasket(request.result, snapshot); requireBound(saved, snapshot)
          if (saved.pendingRequestId !== id || !saved.draftPrices?.some(entry => entry?.receipt)) throw new Error('Not a priced submission.')
          const journal = tx.objectStore(commandsStore), pending = journal.get(commandKey(clean, id))
          pending.onsuccess = () => { try {
            const entry = submissionEntry(pending.result, saved, command)
            if (entry.state !== 'pending') throw new Error('Submission already resolved.')
            const next = readBasket({ ...saved, pendingRequestId: null, revision: nextRevision(saved.revision), draftPrices: saved.draftPrices!.map(entry => entry?.receipt ? { ...entry, invalid: true } : entry) })
            journal.delete(commandKey(clean, id)); store.put(next); result(next)
          } catch { tx.abort() } }
        } catch { tx.abort() } }
      })
    },
    async remove(scope: BasketScope, expected: BasketVersion): Promise<void> {
      const clean = cleanScope(scope), version = copyVersion(expected)
      return transact([basketsStore], 'readwrite', (tx, result) => {
        const store = tx.objectStore(basketsStore), request = store.get(basketKey(clean))
        request.onsuccess = () => {
          try { const saved = readBasket(request.result); requireEditable(saved, version); store.delete(basketKey(clean)); result(undefined) }
          catch { tx.abort() }
        }
      })
    },
    async stage(scope: BasketScope, expected: BasketRecord, value: CommandSnapshot): Promise<BasketRecord> {
      const clean = cleanScope(scope), command = validateCommandSnapshot(value), snapshot = readBasket(expected)
      if (command.action !== 'SubmitOrder' || !matches(command, clean)) throw new Error('Command does not belong to this basket.')
      return transact([basketsStore, commandsStore], 'readwrite', (tx, result) => {
        const store = tx.objectStore(basketsStore), request = store.get(basketKey(clean))
        request.onsuccess = () => {
          try {
            const saved = readExpectedBasket(request.result, snapshot)
            requireEditable(saved, snapshot)
            if (!equalLines(basketWireLines(saved), JSON.parse(command.body).lines)) throw new Error('Command does not match the saved basket.')
            const journal = tx.objectStore(commandsStore), existing = journal.get(commandKey(command, command.requestId))
            existing.onsuccess = () => {
              try {
                if (existing.result !== undefined) { tx.abort(); return }
                const next = { ...saved, revision: nextRevision(saved.revision), pendingRequestId: command.requestId }
                // Both writes commit together, or neither becomes visible after reload.
                journal.add({ command, state: 'pending' }); store.put(next); result(next)
              } catch { tx.abort() }
            }
          } catch { tx.abort() }
        }
      })
    },
    async apply(scope: BasketScope, expected: BasketRecord, original: CommandSnapshot, receipt: CommandResponse): Promise<BasketApplication> {
      const clean = cleanScope(scope), response = structuredClone(receipt), snapshot = readBasket(expected), command = validateCommandSnapshot(original)
      return transact([basketsStore, commandsStore], 'readwrite', (tx, result) => {
        const store = tx.objectStore(basketsStore), request = store.get(basketKey(clean))
        request.onsuccess = () => {
          try {
            const saved = readExpectedBasket(request.result, snapshot)
            requireBound(saved, snapshot)
            const journal = tx.objectStore(commandsStore), commandRequest = journal.get(commandKey(saved, saved.pendingRequestId!))
            commandRequest.onsuccess = () => {
              try {
                const entry = submissionEntry(commandRequest.result, saved, command)
                if (entry.state !== 'resolved') throw new Error('Submission has no durable outcome.')
                const checked = validateCommandReceipt(response, entry.command)
                if (checked.result.status === 'BranchAccepted') { store.delete(basketKey(saved)); result({ kind: 'accepted', basket: null }) }
                else {
                  const next = { ...saved, revision: nextRevision(saved.revision), pendingRequestId: null }
                  store.put(next); result({ kind: 'rejected', basket: next })
                }
                journal.delete(commandKey(saved, saved.pendingRequestId!))
              } catch { tx.abort() }
            }
          } catch { tx.abort() }
        }
      })
    },
  }
}
