import { useCallback, useEffect, useRef, useState } from 'react'
import type { createOrderingClient } from '../api/orderingClient.ts'
import {
  parseKitchenReprintReceipt, parseKitchenReprintStatus,
  type KitchenReprintReceipt, type KitchenReprintStatus, type KitchenReprintTarget,
} from '../api/kitchenReprintContracts.ts'
import {
  readKitchenReprintRecovery, sameKitchenReprintCommand,
  type KitchenReprintJournal, type KitchenReprintRecoveryEntry as Entry,
} from '../ordering/kitchenReprintRecovery.ts'
import { historyRead } from './historyRead.ts'

export type KitchenReprintPort = Pick<ReturnType<typeof createOrderingClient>, 'kitchenReprintScope' | 'kitchenReprint' | 'kitchenReprintStatus'>
type Pending = { kind: 'pending'; entry: Entry; error?: string }
type Accepted = { kind: 'accepted'; entry: Entry; receipt: KitchenReprintReceipt; status?: KitchenReprintStatus; cleanup: boolean; error?: string }
type Rejected = { kind: 'rejected'; entry: Entry; error: string }
type Blocked = { kind: 'blocked'; unsent?: Entry; error: string }
type View = { kind: 'ready'; error?: string } | Pending | Accepted | Rejected | Blocked
type Action = 'local' | 'status' | 'send' | 'cleanup'
type Visit = { signal: AbortSignal; publish(value: View): void; progress(action: Action): void }
const unavailable = 'ยังอ่านข้อมูลกู้คำขอพิมพ์ซ้ำในเครื่องไม่ได้ จึงยังสั่งพิมพ์ซ้ำไม่ได้'
const unsent = 'ยังบันทึกข้อมูลกู้คำขอในเครื่องไม่ได้ จึงยังไม่ได้สั่งพิมพ์ซ้ำ'
const unchecked = 'ยังตรวจสอบคำขอที่บันทึกในเครื่องไม่ได้ จึงยังไม่ได้สั่งพิมพ์ซ้ำ'
const uncertain = 'ยังยืนยันผลคำขอพิมพ์ซ้ำไม่ได้ ห้ามสั่งซ้ำ'

async function load(journal: KitchenReprintJournal, port: KitchenReprintPort, signal: AbortSignal) {
  const value = await historyRead(signal, () => journal.load())
  signal.throwIfAborted()
  return value === null ? null : readKitchenReprintRecovery(value, port.kitchenReprintScope)
}

function released(result: Accepted | Rejected): View {
  return result.kind === 'accepted' ? { ...result, cleanup: false } : { kind: 'ready', error: result.error }
}

// A failed local delete cannot turn a definitive Branch outcome into an uncertain print.
async function finish(journal: KitchenReprintJournal, result: Accepted | Rejected, visit: Visit) {
  const { commandRequestId, target } = result.entry
  if (visit.signal.aborted) return
  visit.progress('cleanup')
  visit.publish(result)
  try {
    await journal.clear(commandRequestId, target)
    visit.publish(released(result))
  } catch { /* The confirmed result remains visible with its local cleanup action. */ }
}

async function observe(journal: KitchenReprintJournal, port: KitchenReprintPort, current: Pending | Accepted, visit: Visit) {
  const { entry } = current
  visit.progress('status')
  try {
    const result = await historyRead(visit.signal, signal => port.kitchenReprintStatus(entry.commandRequestId, signal))
    if (visit.signal.aborted) return
    if (result.kind !== 'ok') throw new Error('Missing copy status')
    const status = parseKitchenReprintStatus(result.value, port.kitchenReprintScope.branchId, entry.commandRequestId, entry.target)
    if (current.kind === 'accepted' && current.receipt.queuedAt !== status.receipt.queuedAt) throw new Error('Changed receipt')
    const accepted: Accepted = { kind: 'accepted', entry, receipt: status.receipt, status, cleanup: true }
    if (current.kind === 'accepted' && !current.cleanup) visit.publish({ ...accepted, cleanup: false })
    else await finish(journal, accepted, visit)
  } catch {
    visit.publish({ ...current, error: current.kind === 'pending' ? uncertain :
      'ยังอ่านสถานะล่าสุดไม่ได้ กำลังแสดงข้อมูลครั้งก่อน กรุณาตรวจสถานะอีกครั้ง' })
  }
}

async function restore(journal: KitchenReprintJournal, port: KitchenReprintPort, previous: View, visit: Visit) {
  try {
    const saved = await load(journal, port, visit.signal)
    if (visit.signal.aborted) return
    // Only this live visit can prove a reservation was never sent or was definitively rejected.
    if (previous.kind === 'accepted' || previous.kind === 'rejected') {
      if (!saved) { visit.publish(released(previous)); return }
      if (sameKitchenReprintCommand(saved, previous.entry)) return finish(journal, previous, visit)
    }
    if (!saved) { visit.publish({ kind: 'ready' }); return }
    if (previous.kind === 'blocked' && previous.unsent && sameKitchenReprintCommand(saved, previous.unsent)) {
      await journal.clear(saved.commandRequestId, saved.target)
      visit.publish({ kind: 'ready' })
      return
    }
    const pending: Pending = { kind: 'pending', entry: saved }
    visit.publish(pending)
    await observe(journal, port, pending, visit)
  } catch {
    visit.publish(previous.kind === 'ready' ? { kind: 'blocked', error: unavailable } : previous)
  }
}

function rejection(code: number) {
  if (code === 401) return 'PIN ไม่ผ่าน กรุณายืนยันใหม่'
  if (code === 403) return 'ไม่มีสิทธิ์พิมพ์ครัวซ้ำ กรุณาใช้ PIN ของผู้มีสิทธิ์'
  return 'สาขาปฏิเสธคำขอ กรุณาตรวจข้อมูลก่อนยืนยันใหม่'
}

export function useKitchenReprintRecovery(port: KitchenReprintPort, journal: KitchenReprintJournal) {
  const [view, setView] = useState<View>({ kind: 'ready' })
  const [action, setAction] = useState<Action | null>('local')
  const active = useRef<AbortController | null>(null)
  const preparing = useRef<{ target: KitchenReprintTarget; controller: AbortController } | null>(null)

  const run = useCallback(async (kind: Action, work: (visit: Visit) => Promise<void>) => {
    if (active.current) return
    const controller = new AbortController()
    const { signal } = controller
    active.current = controller
    setAction(kind)
    try {
      await work({
        signal,
        publish(value) { if (!signal.aborted) setView(value) },
        progress(next) { if (!signal.aborted) setAction(next) },
      })
    } finally {
      if (active.current === controller) { active.current = null; setAction(null) }
    }
  }, [])

  useEffect(() => {
    void run('local', visit => restore(journal, port, { kind: 'ready' }, visit))
    return () => { active.current?.abort(); active.current = null }
  }, [port, journal, run])

  function submit(target: KitchenReprintTarget, reason: string, pin: string, close: () => void) {
    if (view.kind !== 'ready' || action) return
    void run('send', async visit => {
      const controller = new AbortController()
      preparing.current = { target, controller }
      const beforeSend = AbortSignal.any([visit.signal, controller.signal])
      let reserved: Entry | undefined
      try {
        const entry = readKitchenReprintRecovery({ formatVersion: 1, scope: port.kitchenReprintScope,
          commandRequestId: crypto.randomUUID(), target }, port.kitchenReprintScope)
        await journal.add({ commandRequestId: entry.commandRequestId, target: entry.target })
        reserved = entry
        const saved = await load(journal, port, beforeSend)
        beforeSend.throwIfAborted()
        if (!saved || !sameKitchenReprintCommand(saved, entry)) throw new Error('Different copy reservation')
      } catch {
        pin = ''
        if (beforeSend.aborted && reserved) {
          // The target disappeared before the POST. Release only our own never-sent reservation.
          try { await journal.clear(reserved.commandRequestId, reserved.target); visit.publish({ kind: 'ready' }); return }
          catch { /* A changed or unreadable slot stays protected. */ }
        }
        visit.publish({ kind: 'blocked', error: reserved ? unchecked : unsent, unsent: reserved })
        return
      } finally { preparing.current = null }

      const entry = reserved
      try {
        const result = await port.kitchenReprint(entry.target, entry.commandRequestId, reason, pin, visit.signal)
        pin = ''
        if (visit.signal.aborted) return
        if (result.kind === 'rejected') {
          await finish(journal, { kind: 'rejected', entry, error: rejection(result.httpStatus) }, visit)
          return
        }
        if (result.kind === 'queued') {
          const receipt = parseKitchenReprintReceipt(result.receipt, port.kitchenReprintScope.branchId, entry.commandRequestId, entry.target)
          close()
          await finish(journal, { kind: 'accepted', entry, receipt, cleanup: true }, visit)
          return
        }
      } catch { /* An invalid receipt or interrupted POST still needs the original status GET. */ }
      finally { pin = '' }
      if (!visit.signal.aborted) {
        close()
        visit.publish({ kind: 'pending', entry, error: uncertain })
      }
    })
  }

  const cleanup = view.kind === 'rejected' || view.kind === 'accepted' && view.cleanup
  const busy = action !== null
  return {
    view, action, busy, cleanup, submit,
    blocked: busy || view.kind !== 'ready',
    cancelPreparation(target: KitchenReprintTarget) {
      if (preparing.current?.target === target) preparing.current.controller.abort()
    },
    dismiss() { if (!busy && !cleanup && (view.kind === 'ready' || view.kind === 'accepted')) setView({ kind: 'ready' }) },
    reread() {
      if (!busy && (view.kind === 'blocked' || cleanup)) void run('local', visit => restore(journal, port, view, visit))
    },
    inspect() {
      if (!busy && (view.kind === 'pending' || view.kind === 'accepted')) void run('status', visit => observe(journal, port, view, visit))
    },
  }
}
