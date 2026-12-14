export interface TransferNotificationSelection { readonly orderLineId: string; readonly quantity: number }
export type TransferNoticeJobState = 'PrintQueued' | 'Dispatching' | 'PrintDispatched' | 'Failed' | 'Unknown' | 'Completed'
export interface TransferNoticeStatus {
  readonly schemaVersion: 1; readonly requestId: string; readonly transferEventId: string; readonly tableSessionId: string
  readonly sourceTableId: string; readonly destinationTableId: string; readonly createdAt: string; readonly dispatchEnabled: boolean
  readonly jobs: readonly { readonly printJobId: string; readonly targetStationId: string | null; readonly status: TransferNoticeJobState }[]
}
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
export const isTransferNoticeIdentifier = (value: unknown, max = 128): value is string => typeof value === 'string' && value.length > 0 && value.length <= max && value === value.trim() && Array.from(value).every(character => { const code = character.charCodeAt(0); return code >= 32 && (code < 127 || code > 159) })
function requireValue(value: unknown): asserts value { if (!value) throw new Error('Invalid transfer notice data.') }
function fields(value: Record<string, unknown>, names: readonly string[]) { return Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name)) }

export function snapshotTransferSelections(value: unknown): readonly TransferNotificationSelection[] {
  requireValue(Array.isArray(value) && value.length <= 1000)
  const ids = new Set<string>()
  return Object.freeze(value.map(item => {
    requireValue(object(item) && fields(item, ['orderLineId', 'quantity']) && isTransferNoticeIdentifier(item.orderLineId, 1024) && !ids.has(item.orderLineId))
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
  requireValue(value.schemaVersion === 1 && value.requestId === requestId && isTransferNoticeIdentifier(requestId) && value.tableSessionId === sessionId && isTransferNoticeIdentifier(sessionId))
  requireValue(isTransferNoticeIdentifier(value.transferEventId) && /^TRF-\d{6,}$/.test(value.transferEventId) && isTransferNoticeIdentifier(value.sourceTableId) && isTransferNoticeIdentifier(value.destinationTableId) && value.sourceTableId !== value.destinationTableId)
  requireValue(utc(value.createdAt) && typeof value.dispatchEnabled === 'boolean' && Array.isArray(value.jobs) && value.jobs.length >= 1 && value.jobs.length <= 1001)
  const jobIds = new Set<string>(), stations = new Set<string | null>()
  const jobs = value.jobs.map(job => {
    requireValue(object(job) && fields(job, ['printJobId', 'targetStationId', 'status']) && isTransferNoticeIdentifier(job.printJobId, 1024) && !jobIds.has(job.printJobId))
    requireValue((job.targetStationId === null || isTransferNoticeIdentifier(job.targetStationId, 1024)) && !stations.has(job.targetStationId))
    requireValue(['PrintQueued', 'Dispatching', 'PrintDispatched', 'Failed', 'Unknown', 'Completed'].includes(job.status as string))
    jobIds.add(job.printJobId); stations.add(job.targetStationId)
    return Object.freeze({ printJobId: job.printJobId, targetStationId: job.targetStationId, status: job.status as TransferNoticeJobState })
  })
  requireValue(stations.has(null))
  return Object.freeze({ schemaVersion: 1, requestId, transferEventId: value.transferEventId, tableSessionId: sessionId,
    sourceTableId: value.sourceTableId, destinationTableId: value.destinationTableId, createdAt: value.createdAt,
    dispatchEnabled: value.dispatchEnabled, jobs: Object.freeze(jobs) })
}

export interface TransferNoticeInspection {
  readonly schemaVersion: 1; readonly requestId: string; readonly transferEventId: string; readonly tableSessionId: string
  readonly printJobId: string; readonly targetStationId: string | null; readonly status: TransferNoticeJobState; readonly attemptCount: number
  readonly latestAttempt: null | { readonly printAttemptId: string; readonly status: 'Connecting' | 'Dispatching' | 'PrintDispatched' | 'Failed' | 'Unknown'
    readonly startedAt: string; readonly firstByteAt: string | null; readonly finishedAt: string | null; readonly automaticRetryAllowed: boolean }
}

function inspectionTimeKey(value: string): string {
  const [seconds, fraction = ''] = value.replace(/(?:Z|\+00:00)$/, '').split('.')
  return seconds + '.' + fraction.padEnd(7, '0')
}

export type TransferNoticeAttempt = NonNullable<TransferNoticeInspection['latestAttempt']>
export function parseTransferNoticeAttempt(value: unknown): TransferNoticeAttempt {
  requireValue(object(value) && fields(value, ['printAttemptId', 'status', 'startedAt', 'firstByteAt', 'finishedAt', 'automaticRetryAllowed']))
  requireValue(isTransferNoticeIdentifier(value.printAttemptId) && ['Connecting', 'Dispatching', 'PrintDispatched', 'Failed', 'Unknown'].includes(value.status as string))
  requireValue(utc(value.startedAt) && (value.firstByteAt === null || utc(value.firstByteAt)) && (value.finishedAt === null || utc(value.finishedAt)) && typeof value.automaticRetryAllowed === 'boolean')
  const active = value.status === 'Connecting' || value.status === 'Dispatching'
  requireValue(active === (value.finishedAt === null))
  requireValue(!(value.status === 'Dispatching' || value.status === 'PrintDispatched') || value.firstByteAt !== null)
  requireValue(!(value.status === 'Connecting' || value.status === 'Failed') || value.firstByteAt === null)
  requireValue(!value.automaticRetryAllowed || value.status === 'Failed')
  requireValue((value.firstByteAt === null || inspectionTimeKey(value.firstByteAt) >= inspectionTimeKey(value.startedAt)) &&
    (value.finishedAt === null || inspectionTimeKey(value.finishedAt) >= inspectionTimeKey(value.firstByteAt ?? value.startedAt)))
  return Object.freeze({ printAttemptId: value.printAttemptId, status: value.status as TransferNoticeAttempt['status'], startedAt: value.startedAt,
    firstByteAt: value.firstByteAt, finishedAt: value.finishedAt, automaticRetryAllowed: value.automaticRetryAllowed })
}

export function parseTransferNoticeInspection(value: unknown, requestId: string, sessionId: string, printJobId: string): TransferNoticeInspection {
  requireValue(isTransferNoticeIdentifier(requestId, 256) && isTransferNoticeIdentifier(sessionId, 256) && isTransferNoticeIdentifier(printJobId, 1024))
  requireValue(object(value) && fields(value, ['schemaVersion', 'requestId', 'transferEventId', 'tableSessionId', 'printJobId', 'targetStationId', 'status', 'attemptCount', 'latestAttempt']))
  requireValue(value.schemaVersion === 1 && value.requestId === requestId && value.tableSessionId === sessionId && value.printJobId === printJobId)
  requireValue(isTransferNoticeIdentifier(value.transferEventId) && /^TRF-\d{6,}$/.test(value.transferEventId) && (value.targetStationId === null || isTransferNoticeIdentifier(value.targetStationId, 1024)))
  requireValue(['PrintQueued', 'Dispatching', 'PrintDispatched', 'Failed', 'Unknown', 'Completed'].includes(value.status as string))
  requireValue(typeof value.attemptCount === 'number' && Number.isSafeInteger(value.attemptCount) && value.attemptCount >= 0 && value.attemptCount <= 2147483647)
  const attempt = value.latestAttempt
  requireValue((value.attemptCount === 0) === (attempt === null))
  let latestAttempt: TransferNoticeInspection['latestAttempt'] = null
  if (attempt !== null) {
    latestAttempt = parseTransferNoticeAttempt(attempt)
    requireValue(value.status === (latestAttempt.status === 'Connecting' ? 'PrintQueued' : latestAttempt.status) ||
      value.status === 'PrintQueued' && latestAttempt.status === 'Failed' && latestAttempt.automaticRetryAllowed)
  }
  return Object.freeze({ schemaVersion: 1, requestId, transferEventId: value.transferEventId, tableSessionId: sessionId, printJobId,
    targetStationId: value.targetStationId, status: value.status as TransferNoticeJobState, attemptCount: value.attemptCount, latestAttempt })
}
