import type { CancellationQueueEntry, ProductionCheck } from './orderingClient.ts'
import { isTransferNoticeIdentifier as id } from './transferNoticeContracts.ts'

const object=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const count=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0
/** Exact detached read evidence; production/count authorization remains at Branch. */
export function captureCancellationQueue(value:unknown, canConfirm?:boolean):readonly CancellationQueueEntry[]|null {
  if(!Array.isArray(value))return null
  const requests=new Set<string>(),result:CancellationQueueEntry[]=[]
  for(const entry of value){
    if(!object(entry)||!id(entry.cancellationRequestId)||!id(entry.tableSessionId)||requests.has(entry.cancellationRequestId)||
      !['CancellationRequested','ProductionStatusChecking','StatusRecorded'].includes(String(entry.status))||
      !(entry.reason===undefined||entry.reason===null||typeof entry.reason==='string')||
      !(entry.canConfirm===undefined||typeof entry.canConfirm==='boolean')||!Array.isArray(entry.lines))return null
    requests.add(entry.cancellationRequestId)
    const ids=new Set<string>(),lines:CancellationQueueEntry['lines'][number][]=[]
    for(const line of entry.lines){
      if(!object(line)||!id(line.orderLineId)||ids.has(line.orderLineId)||typeof line.displayName!=='string'||!count(line.requestedQuantity)||line.requestedQuantity===0)return null
      ids.add(line.orderLineId);let checked:ProductionCheck|null|undefined
      if(line.checked!==undefined&&line.checked!==null){
        const c=line.checked
        if(!object(c)||c.orderLineId!==line.orderLineId||![c.notStarted,c.inProgress,c.completed,c.notApplicable].every(count))return null
        const total=(c.notStarted as number)+(c.inProgress as number)+(c.completed as number)+(c.notApplicable as number)
        if(!Number.isSafeInteger(total)||total!==line.requestedQuantity)return null
        checked=Object.freeze({orderLineId:line.orderLineId,notStarted:c.notStarted as number,inProgress:c.inProgress as number,completed:c.completed as number,notApplicable:c.notApplicable as number})
      }else {if(entry.status==='StatusRecorded')return null;checked=line.checked}
      lines.push(Object.freeze({orderLineId:line.orderLineId,displayName:line.displayName,requestedQuantity:line.requestedQuantity,checked}))
    }
    result.push(Object.freeze({cancellationRequestId:entry.cancellationRequestId,tableSessionId:entry.tableSessionId,status:entry.status as CancellationQueueEntry['status'],reason:entry.reason as string|null|undefined,canConfirm:canConfirm??entry.canConfirm===true,lines:Object.freeze(lines)}))
  }
  return Object.freeze(result)
}
