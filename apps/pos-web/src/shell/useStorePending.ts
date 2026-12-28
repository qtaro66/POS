import { useState } from 'react'
import type { StoreLifecycleCommand } from '../api/storeLifecycleContracts.ts'

type Command = StoreLifecycleCommand
const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
type Slot = { pending: Command | null; blocked: boolean; resolved?: Command }

function readPending(key: string): Command | null {
  const text = localStorage.getItem(key)
  if (text === null) return null
  const value = JSON.parse(text) as Command
  const amount = value?.cashAmount
  const validAmount = amount === null ? value.operation === 'OpenShift' || value.operation === 'CloseShift' :
    Number.isFinite(amount) && amount >= 0 && Math.round(amount * 100) / 100 === amount
  if (!value || Object.keys(value).length !== 5 ||
      !['OpenStore', 'OpenShift', 'CloseShift', 'CloseStore'].includes(value.operation) ||
      ![value.requestId, value.storeSessionId, value.shiftId].every(id => typeof id === 'string' && idPattern.test(id)) ||
      !validAmount) {
    throw new Error('Invalid pending command.')
  }
  return { requestId: value.requestId, storeSessionId: value.storeSessionId, shiftId: value.shiftId,
    operation: value.operation, cashAmount: value.cashAmount }
}

function same(left: Command | null, right: Command | null) {
  if (!left || !right) return left === right
  return left.requestId === right.requestId && left.storeSessionId === right.storeSessionId &&
    left.shiftId === right.shiftId && left.operation === right.operation && left.cashAmount === right.cashAmount
}

function load(key: string, resolved?: Command): Slot {
  try {
    const pending = readPending(key)
    // Retry only the local cleanup of a known result. A different request must survive.
    if (resolved && same(pending, resolved)) {
      localStorage.removeItem(key)
      return { pending: null, blocked: false }
    }
    return { pending, blocked: false }
  } catch { return { pending: null, blocked: true, resolved } }
}

/** The slot belongs to the terminal. Recheck its full contents before acting on a displayed request. */
export function useStorePending(key: string) {
  const [slot, setSlot] = useState(() => load(key))

  function matches(expected: Command | null, resolved?: Command) {
    try {
      if (same(readPending(key), expected)) return true
    } catch { /* The operator can explicitly reread storage. */ }
    setSlot({ pending: null, blocked: true, resolved })
    return false
  }

  function stage(command: Command) {
    if (!matches(slot.pending)) return false
    if (slot.pending) return same(slot.pending, command)
    try {
      localStorage.setItem(key, JSON.stringify(command))
      setSlot({ pending: command, blocked: false })
      return true
    } catch {
      setSlot({ pending: null, blocked: true })
      return false
    }
  }

  function finish(command: Command) {
    if (!matches(command, command)) return
    try {
      localStorage.removeItem(key)
      setSlot({ pending: null, blocked: false })
    } catch { setSlot({ pending: null, blocked: true, resolved: command }) }
  }

  function reread() {
    const next = load(key, slot.resolved)
    setSlot(next)
    return next
  }

  return {
    pending: slot.pending, storageError: slot.blocked, resolved: slot.resolved,
    stillPending: () => matches(slot.pending), stage, finish, reread,
  }
}
