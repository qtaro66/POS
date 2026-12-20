import { parseStoreWorkspace, type StoreOperationContext } from '../api/storeLifecycleContracts.ts'
import { isClosingReportDate } from '../api/closingReportWorkspaceContracts.ts'
import { isUtcTimestamp } from '../api/printAttentionContracts.ts'
import { isTransferNoticeIdentifier } from '../api/transferNoticeContracts.ts'
export interface HomeOpening { readonly employeeId: string; readonly occurredAt: string }
export interface HomeStoreSnapshot {
  readonly branchId: string; readonly businessDate: string; readonly asOf: string
  readonly status: 'NotOpened' | 'Closed' | 'OpenWithoutShift' | 'ShiftOpen'
  readonly storeSessionId: string | null; readonly storeBusinessDate: string | null
  readonly activeShiftId: string | null; readonly storeOpened: HomeOpening | null; readonly shiftOpened: HomeOpening | null
  readonly shiftCount: number; readonly durationMinutes: number | null
}
const date = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit'})
function day(time: string) { const parts=date.formatToParts(new Date(time)),p=(key:string)=>parts.find(v=>v.type===key)!.value;return p('year').padStart(4,'0')+'-'+p('month')+'-'+p('day') }
function requireValue(v: unknown): asserts v { if(!v)throw new Error('Invalid Home store observation.') }
function opening(value: StoreOperationContext, businessDate: string): HomeOpening {
  requireValue(isTransferNoticeIdentifier(value.employeeId)&&isUtcTimestamp(value.occurredAt)&&value.branchLocalDate===businessDate&&day(value.occurredAt)===businessDate)
  return Object.freeze({employeeId:value.employeeId,occurredAt:value.occurredAt})
}
export function projectHomeStore(value: unknown, branch: string): HomeStoreSnapshot {
  requireValue(isTransferNoticeIdentifier(branch))
  const v=parseStoreWorkspace(value,branch)
  requireValue(isUtcTimestamp(v.asOf)&&isClosingReportDate(v.businessDate)&&day(v.asOf)===v.businessDate)
  let count=0
  for(const store of v.stores){
    requireValue(isTransferNoticeIdentifier(store.storeSessionId)&&isClosingReportDate(store.businessDate));opening(store.opened,store.businessDate)
    requireValue(store.shifts.length>0)
    const first=store.shifts[0].opened
    requireValue((['employeeId','deviceId','occurredAt','branchLocalDate'] as const).every(key=>store.opened[key]===first[key]))
    for(const shift of store.shifts){requireValue(isTransferNoticeIdentifier(shift.shiftId));opening(shift.opened,store.businessDate);if(shift.closing)opening(shift.closing.context,store.businessDate);count++}
    requireValue(Number.isSafeInteger(count))
  }
  const c=v.current
  if(!c){requireValue(v.stores.length===0);return Object.freeze({branchId:branch,businessDate:v.businessDate,asOf:v.asOf,status:'NotOpened',storeSessionId:null,storeBusinessDate:null,activeShiftId:null,storeOpened:null,shiftOpened:null,shiftCount:count,durationMinutes:null})}
  requireValue(isTransferNoticeIdentifier(c.storeSessionId)&&isClosingReportDate(c.businessDate)&&(c.activeShiftId===null||isTransferNoticeIdentifier(c.activeShiftId)))
  if(c.closing){opening(c.closing.context,c.businessDate);requireValue(c.closing.closesStore===c.isClosed)}
  if(c.isClosed)requireValue(c.closing?.closesStore===true)
  const store=v.stores.find(s=>s.storeSessionId===c.storeSessionId),shift=store?.shifts.find(s=>s.shiftId===c.activeShiftId)
  if(c.businessDate===v.businessDate){
    requireValue(store&&store.isClosed===c.isClosed)
    const active=store.shifts.filter(s=>s.closing===null)
    requireValue(c.activeShiftId===null?active.length===0:active.length===1&&shift===active[0])
    if(c.closing)requireValue(store.shifts.some(s=>s.shiftId===c.closing!.shiftId&&s.closing!==null))
  }else requireValue(store===undefined)
  const storeOpened=store?opening(store.opened,store.businessDate):null,shiftOpened=shift?opening(shift.opened,store!.businessDate):null
  const elapsed=shiftOpened?Date.parse(v.asOf)-Date.parse(shiftOpened.occurredAt):null
  return Object.freeze({branchId:branch,businessDate:v.businessDate,asOf:v.asOf,status:c.isClosed?'Closed':c.activeShiftId===null?'OpenWithoutShift':'ShiftOpen',storeSessionId:c.storeSessionId,storeBusinessDate:c.businessDate,activeShiftId:c.activeShiftId,storeOpened,shiftOpened,shiftCount:count,durationMinutes:elapsed===null||elapsed<0?null:Math.floor(elapsed/60000)})
}
