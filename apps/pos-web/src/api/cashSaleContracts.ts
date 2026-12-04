import { isUtcTimestamp } from './printAttentionContracts.ts'

export type CashCommandArguments = readonly [action: 'request-payment' | 'complete-cash-sale', tableSessionId: string,
  expectedVersion: number, requestId: string, clientCreatedAt: string, tenderedAmount?: number]
export interface CashSaleResult {
  tableSessionId: string; employeeId: string; deviceId: string; expectedVersion: number
  shiftId: string; storeSessionId: string; businessDate: string; tenderedAmount: number
  appliedAmount: number; changeAmount: number; receiptNumber: string; printStatus: 'QueuedForSimulation'
}
export const isCashIdentifier = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 128
  && value !== '.' && value !== '..' && value === value.trim() && ![...value].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
function record(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value) }
function cents(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error('Invalid cash amount.')
  const minor = Math.round(value * 100)
  if (!Number.isSafeInteger(minor) || value !== minor / 100) throw new Error('Invalid cash precision.')
  return minor
}
export function validateCashCommandArguments(value: unknown): asserts value is CashCommandArguments {
  if (!Array.isArray(value) || value.length !== 6 || !['request-payment', 'complete-cash-sale'].includes(value[0])
    || !isCashIdentifier(value[1]) || !Number.isSafeInteger(value[2]) || !Number.isSafeInteger(value[2] + 2) || value[2] < 1 || !isCashIdentifier(value[3]) || !isUtcTimestamp(value[4]) || value[4].startsWith('0000')) throw new Error('Invalid cash request.')
  if (value[0] === 'complete-cash-sale') cents(value[5])
  else if (value[5] !== undefined) throw new Error('Unexpected cash amount.')
}
/** Binds the existing simulation receipt DTO to the original immutable request tuple. */
export function parseCashSaleResult(value: unknown, args: CashCommandArguments, identity: { employeeId: string; deviceId: string }): CashSaleResult {
  validateCashCommandArguments(args)
  if (args[0] !== 'complete-cash-sale' || !record(value) || value.tableSessionId !== args[1] || value.expectedVersion !== args[2]
    || value.employeeId !== identity.employeeId || value.deviceId !== identity.deviceId || value.tenderedAmount !== args[5]
    || !['shiftId', 'storeSessionId', 'receiptNumber'].every(key => isCashIdentifier(value[key]))
    || typeof value.businessDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.businessDate)
    || value.businessDate < '0001-01-01'
    || !Number.isFinite(Date.parse(value.businessDate)) || new Date(value.businessDate).toISOString().slice(0, 10) !== value.businessDate
    || value.printStatus !== 'QueuedForSimulation') throw new Error('Cash receipt does not match the request.')
  if (cents(value.tenderedAmount) !== cents(value.appliedAmount) + cents(value.changeAmount)) throw new Error('Invalid cash arithmetic.')
  return value as unknown as CashSaleResult
}
export function isCashSaleRejection(value: unknown): boolean {
  return record(value) && Object.keys(value).length === 2 && value.schemaVersion === 1 && value.errorCode === 'CashSaleUnavailable'
}
