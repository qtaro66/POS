import { isTransferNoticeIdentifier } from '../api/transferNoticeContracts.ts'

export interface TransferNoticeReference { readonly requestId: string; readonly tableSessionId: string }
interface ReferenceScope { readonly serviceOrigin: string; readonly branchId: string; readonly deviceId: string; readonly employeeId: string }
export function createTransferNoticeReferenceStore(scope: ReferenceScope, storage?: Pick<Storage, 'getItem' | 'setItem'>) {
  const key = 'pos-last-transfer-notice:' + JSON.stringify([scope.serviceOrigin, scope.branchId, scope.deviceId, scope.employeeId])
  function validate(value: unknown): TransferNoticeReference {
    if (!value || typeof value !== 'object' || Object.keys(value).length !== 2 || !('requestId' in value) || !('tableSessionId' in value) ||
        !isTransferNoticeIdentifier(value.requestId) || !isTransferNoticeIdentifier(value.tableSessionId)) throw new Error('Invalid notice reference.')
    return Object.freeze({ requestId: value.requestId, tableSessionId: value.tableSessionId })
  }
  return {
    key,
    load(): TransferNoticeReference | null {
      try { const raw = (storage ?? globalThis.sessionStorage).getItem(key); return raw === null ? null : validate(JSON.parse(raw)) } catch { return null }
    },
    save(reference: TransferNoticeReference): boolean {
      try { (storage ?? globalThis.sessionStorage).setItem(key, JSON.stringify(validate(reference))); return true } catch { return false }
    },
  }
}
