import type { OrderingReadClient } from '../ordering/readController.ts'
import { isTransferNoticeIdentifier } from '../api/transferNoticeContracts.ts'

export type CurrentOperatorSnapshot = Readonly<
  { kind: 'Known'; employeeId: string; branchId: string } | { kind: 'Unknown' | 'Preview' }
>

/** Display only the identity already bound to this client, without a lookup or transaction attribution. */
export function currentOperator(client: Pick<OrderingReadClient, 'scope' | 'employeeId'>, preview: boolean): CurrentOperatorSnapshot {
  if (preview) return Object.freeze({ kind: 'Preview' })
  try {
    const employeeId = client.employeeId, branchId = client.scope?.branchId
    if (isTransferNoticeIdentifier(employeeId) && isTransferNoticeIdentifier(branchId) &&
        !['.', '..'].includes(employeeId) && !['.', '..'].includes(branchId))
      return Object.freeze({ kind: 'Known', employeeId, branchId })
  } catch { /* An unreadable identity is unknown; no prior operator is retained. */ }
  return Object.freeze({ kind: 'Unknown' })
}
