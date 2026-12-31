import { validateCommandSnapshot, type CommandScope, type CommandSnapshot } from '../api/orderingClient.ts'
import { basketsStore, commandsStore, createOrderingDatabase } from './orderingDatabase.ts'

export interface JournalEntry { readonly command: CommandSnapshot; readonly state: 'pending' | 'resolved' }
type LoadedEntry = JournalEntry & { readonly closeBasket?: unknown }
export interface CommandJournal {
  add(command: CommandSnapshot): Promise<boolean>
  load(scope: CommandScope, requestId: string, withCloseBasket?: boolean): Promise<LoadedEntry | null>
  list(scope: CommandScope): Promise<readonly JournalEntry[]>
  resolve(command: CommandSnapshot): Promise<void>
  finalize(command: CommandSnapshot): Promise<void>
}

const scopeKey = (scope: CommandScope) => [scope.serviceOrigin, scope.branchId, scope.deviceId]
const key = (command: CommandScope & { requestId: string }) => [...scopeKey(command), command.requestId]
export const sameCommand = (left: CommandSnapshot, right: CommandSnapshot) => JSON.stringify(left) === JSON.stringify(right)

export function readJournalEntry(value: unknown): JournalEntry {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 2 ||
    !('command' in value) || !('state' in value) || (value.state !== 'pending' && value.state !== 'resolved')) {
    throw new Error('Invalid command journal entry.')
  }
  return { command: validateCommandSnapshot(value.command), state: value.state }
}

/** Frozen command requests contain no credentials or financial authority. Basket receipts have their own validated format. */
export function createCommandJournal(factory?: IDBFactory): CommandJournal {
  const transact = createOrderingDatabase(factory)
  function transaction<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore, result: (value: T) => void) => void, includeBaskets = false) {
    return transact<T>(includeBaskets ? [commandsStore, basketsStore] : [commandsStore], mode, (tx, result) => work(tx.objectStore(commandsStore), result))
  }

  async function change(command: CommandSnapshot, finalize: boolean): Promise<void> {
    const snapshot = validateCommandSnapshot(command)
    await transaction<void>('readwrite', store => {
      const request = store.get(key(snapshot))
      request.onsuccess = () => {
        try {
          const saved = readJournalEntry(request.result)
          if (!sameCommand(saved.command, snapshot) || finalize && saved.state !== 'resolved') throw new Error('Unresolved or changed command.')
          if (finalize) {
            const bound = store.transaction.objectStore(basketsStore).index('request').count(key(snapshot))
            bound.onsuccess = () => { if (bound.result > 0) store.transaction.abort(); else store.delete(key(snapshot)) }
          }
          else store.put({ command: snapshot, state: 'resolved' })
        } catch { store.transaction.abort() }
      }
    }, finalize)
  }

  return {
    async add(command) {
      const snapshot = validateCommandSnapshot(command)
      return transaction<boolean>('readwrite', (store, result) => {
        const request = store.get(key(snapshot))
        request.onsuccess = () => {
          try {
            if (request.result !== undefined) {
              if (!sameCommand(readJournalEntry(request.result).command, snapshot)) throw new Error('Request identifier collision.')
              result(false)
            } else { store.add({ command: snapshot, state: 'pending' }); result(true) }
          } catch { store.transaction.abort() }
        }
      })
    },
    async load(scope, requestId, withCloseBasket = false) {
      return transaction<LoadedEntry | null>('readonly', (store, result) => {
        const request = store.get(key({ ...scope, requestId }))
        request.onsuccess = () => {
          try {
            const entry = request.result === undefined ? null : readJournalEntry(request.result)
            if (!withCloseBasket || entry?.command.action !== 'CloseTable') { result(entry); return }
            // Check the reservation and its owner's basket in a single read-only snapshot.
            const { employeeId, tableSessionId } = entry.command
            const basket = store.transaction.objectStore(basketsStore).get([...scopeKey(scope), employeeId, tableSessionId])
            basket.onsuccess = () => result({ ...entry, closeBasket: basket.result })
          } catch { store.transaction.abort() }
        }
      }, withCloseBasket)
    },
    async list(scope) {
      return transaction<JournalEntry[]>('readonly', (store, result) => {
        const request = store.index('scope').getAll(scopeKey(scope))
        request.onsuccess = () => {
          try { result(request.result.map(readJournalEntry)) }
          catch { store.transaction.abort() }
        }
      })
    },
    resolve: command => change(command, false),
    finalize: command => change(command, true),
  }
}
