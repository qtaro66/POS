import { isUtcTimestamp } from './printAttentionContracts.ts'
import { homeCashDay } from './homeCashSummaryContracts.ts'
import { isClosingReportDate } from './closingReportWorkspaceContracts.ts'
export interface OutstandingBucket { readonly tableCount: number; readonly amount: string }
export interface HomeOperationalTotals { readonly schemaVersion: 1; readonly branchId: string; readonly asOf: string; readonly businessDate: string; readonly openedToday: OutstandingBucket; readonly openedBeforeToday: OutstandingBucket; readonly outstandingAmount: string; readonly confirmedCancelledQuantity: number }
const object=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const count=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0
const money=(v:unknown):v is string=>typeof v==='string'&&/^(0|[1-9]\d{0,47})(?:\.\d{0,27}[1-9])?$/.test(v)
const units=(v:string)=>{const[w,f='']=v.split('.');return BigInt(w+f.padEnd(28,'0'))}
function bucket(v:unknown):OutstandingBucket {
 if(!object(v)||Object.keys(v).length!==2||!count(v.tableCount)||!money(v.amount)||v.tableCount===0&&units(v.amount)!==0n)throw Error('Invalid outstanding bucket.')
 return Object.freeze({tableCount:v.tableCount,amount:v.amount})
}
export function parseHomeOperationalTotals(v:unknown,branch:string):HomeOperationalTotals {
 const keys=['schemaVersion','branchId','asOf','businessDate','openedToday','openedBeforeToday','outstandingAmount','confirmedCancelledQuantity']
 if(!object(v)||Object.keys(v).length!==keys.length||!keys.every(k=>Object.hasOwn(v,k))||!branch||v.schemaVersion!==1||v.branchId!==branch||!isUtcTimestamp(v.asOf)||!isClosingReportDate(v.businessDate)||homeCashDay(v.asOf)!==v.businessDate||!count(v.confirmedCancelledQuantity)||!money(v.outstandingAmount))throw Error('Invalid operational totals.')
 const today=bucket(v.openedToday),earlier=bucket(v.openedBeforeToday)
 if(!Number.isSafeInteger(today.tableCount+earlier.tableCount)||units(today.amount)+units(earlier.amount)!==units(v.outstandingAmount))throw Error('Unreconciled outstanding totals.')
 return Object.freeze({schemaVersion:1,branchId:branch,asOf:v.asOf,businessDate:v.businessDate,openedToday:today,openedBeforeToday:earlier,outstandingAmount:v.outstandingAmount,confirmedCancelledQuantity:v.confirmedCancelledQuantity})
}
