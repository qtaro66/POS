import type { InspectOrderLine } from './useHistoryNavigation.ts'
import { useMemo } from 'react'
import type { createOrderingClient } from '../api/orderingClient.ts'
import type { CancelledBillDetail } from '../api/cancelledBillHistoryContracts.ts'
import type { CashHistoryEventQuery } from '../api/cashHistoryEventContracts.ts'
import { CashHistoryEvents } from './CashHistoryEvents.tsx'

export function CancelledBillEvents({ read, subject, onInspectOrderLine }: { onInspectOrderLine?: InspectOrderLine; read: ReturnType<typeof createOrderingClient>['cancelledBillEvents']; subject: CancelledBillDetail }) {
  const adapter = useMemo(() => async (_id: string, query: CashHistoryEventQuery = {}, signal?: AbortSignal) => {
    const result = await read(subject, query, signal)
    signal?.throwIfAborted()
    if (result.kind !== 'ok') return result
    const { commandRequestId, ...page } = result.value
    return { kind: 'ok' as const, value: { ...page, cashRequestId: commandRequestId, events: [...page.events] } }
  }, [read, subject])
  return <section aria-label="เหตุการณ์บิลยกเลิก"><CashHistoryEvents onInspectOrderLine={onInspectOrderLine} read={adapter} branchId={subject.branchId} requestId={subject.receipt.command.commandRequestId} tableSessionId={subject.receipt.command.tableSessionId} unavailableText="ยังอ่านหลักฐานบิลยกเลิกไม่ได้ กรุณาอ่านหลักฐานใหม่" /></section>
}
