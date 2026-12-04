export interface TransferNotificationSelection { readonly orderLineId: string; readonly quantity: number }
export type TransferNoticeJobState = 'PrintQueued' | 'Dispatching' | 'PrintDispatched' | 'Failed' | 'Unknown' | 'Completed'
export interface TransferNoticeStatus {
  readonly schemaVersion: 1; readonly requestId: string; readonly transferEventId: string; readonly tableSessionId: string
  readonly sourceTableId: string; readonly destinationTableId: string; readonly createdAt: string; readonly dispatchEnabled: boolean
  readonly jobs: readonly { readonly printJobId: string; readonly targetStationId: string | null; readonly status: TransferNoticeJobState }[]
}
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
const identifier = (value: unknown, max = 128): value is string => typeof value === 'string' && value.length > 0 && value.length <= max && value === value.trim() && !/[\u0000-\u001f\u007f-\u009f]/u.test(value)
function requireValue(value: unknown): asserts value { if (!value) throw new Error('Invalid transfer notice data.') }
function fields(value: Record<string, unknown>, names: readonly string[]) { return Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name)) }

export function snapshotTransferSelections(value: unknown): readonly TransferNotificationSelection[] {
  requireValue(Array.isArray(value) && value.length <= 1000)
  const ids = new Set<string>()
  return Object.freeze(value.map(item => {
    requireValue(object(item) && fields(item, ['orderLineId', 'quantity']) && identifier(item.orderLineId, 1024) && !ids.has(item.orderLineId))
    requireValue(typeof item.quantity === 'number' && Number.isSafeInteger(item.quantity) && item.quantity >= 0 && item.quantity <= 2147483647)
    ids.add(item.orderLineId)
    return Object.freeze({ orderLineId: item.orderLineId, quantity: item.quantity })
  }))
}

function utc(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,7})?(?:Z|\+00:00)$/.exec(value)
  if (!parts || Number(parts[1]) < 1) return false
  const date = new Date(value)
  return [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds()]
    .every((part, index) => part === Number(parts[index + 1]))
}

export function parseTransferNoticeStatus(value: unknown, requestId: string, sessionId: string): TransferNoticeStatus {
  requireValue(object(value) && fields(value, ['schemaVersion', 'requestId', 'transferEventId', 'tableSessionId', 'sourceTableId', 'destinationTableId', 'createdAt', 'dispatchEnabled', 'jobs']))
  requireValue(value.schemaVersion === 1 && value.requestId === requestId && identifier(requestId) && value.tableSessionId === sessionId && identifier(sessionId))
  requireValue(identifier(value.transferEventId) && /^TRF-\d{6,}$/.test(value.transferEventId) && identifier(value.sourceTableId) && identifier(value.destinationTableId) && value.sourceTableId !== value.destinationTableId)
  requireValue(utc(value.createdAt) && typeof value.dispatchEnabled === 'boolean' && Array.isArray(value.jobs) && value.jobs.length >= 1 && value.jobs.length <= 1001)
  const jobIds = new Set<string>(), stations = new Set<string | null>()
  const jobs = value.jobs.map(job => {
    requireValue(object(job) && fields(job, ['printJobId', 'targetStationId', 'status']) && identifier(job.printJobId, 1024) && !jobIds.has(job.printJobId))
    requireValue((job.targetStationId === null || identifier(job.targetStationId, 1024)) && !stations.has(job.targetStationId))
    requireValue(['PrintQueued', 'Dispatching', 'PrintDispatched', 'Failed', 'Unknown', 'Completed'].includes(job.status as string))
    jobIds.add(job.printJobId); stations.add(job.targetStationId)
    return Object.freeze({ printJobId: job.printJobId, targetStationId: job.targetStationId, status: job.status as TransferNoticeJobState })
  })
  requireValue(stations.has(null))
  return Object.freeze({ schemaVersion: 1, requestId, transferEventId: value.transferEventId, tableSessionId: sessionId,
    sourceTableId: value.sourceTableId, destinationTableId: value.destinationTableId, createdAt: value.createdAt,
    dispatchEnabled: value.dispatchEnabled, jobs: Object.freeze(jobs) })
}
