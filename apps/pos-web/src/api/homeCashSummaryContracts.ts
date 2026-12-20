import { isUtcTimestamp } from './printAttentionContracts.ts'
import { isClosingReportDate } from './closingReportWorkspaceContracts.ts'
export interface HomeCashSummary { readonly schemaVersion: 1; readonly branchId: string; readonly asOf: string; readonly businessDate: string; readonly paymentMethod: 'Cash'; readonly receiptCount: number; readonly appliedAmount: string; readonly tenderedAmount: string; readonly changeAmount: string }
const object = (v: unknown): v is Record<string,unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const amount = (v: unknown): v is string => typeof v === 'string' && /^(0|[1-9]\d{0,47})(?:\.\d{0,27}[1-9])?$/.test(v)
const units = (v: string) => { const [whole,fraction=''] = v.split('.'); return BigInt(whole + fraction.padEnd(28,'0')) }
const dayFormat = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit'})
export function homeCashDay(time: string) { const parts=dayFormat.formatToParts(new Date(time)),part=(name:string)=>parts.find(p=>p.type===name)!.value; return part('year').padStart(4,'0')+'-'+part('month')+'-'+part('day') }
export function parseHomeCashSummary(v: unknown, branch: string): HomeCashSummary {
  const keys=['schemaVersion','branchId','asOf','businessDate','paymentMethod','receiptCount','appliedAmount','tenderedAmount','changeAmount']
  if(!object(v)||Object.keys(v).length!==keys.length||!keys.every(k=>Object.hasOwn(v,k))||!branch||v.schemaVersion!==1||v.branchId!==branch||!isUtcTimestamp(v.asOf)||!isClosingReportDate(v.businessDate)||homeCashDay(v.asOf)!==v.businessDate||v.paymentMethod!=='Cash'||typeof v.receiptCount!=='number'||!Number.isSafeInteger(v.receiptCount)||v.receiptCount<0||!amount(v.appliedAmount)||!amount(v.tenderedAmount)||!amount(v.changeAmount)) throw new Error('Invalid Branch cash summary.')
  const a=units(v.appliedAmount),t=units(v.tenderedAmount),c=units(v.changeAmount)
  if(t-a!==c||v.receiptCount===0&&(a!==0n||t!==0n||c!==0n))throw new Error('Unreconciled Branch cash summary.')
  return Object.freeze({schemaVersion:1,branchId:branch,asOf:v.asOf,businessDate:v.businessDate,paymentMethod:'Cash',receiptCount:v.receiptCount,appliedAmount:v.appliedAmount,tenderedAmount:v.tenderedAmount,changeAmount:v.changeAmount})
}
export function formatHomeCash(value: string) { const [whole,fraction='']=value.split('.'); return new Intl.NumberFormat('th-TH').format(BigInt(whole))+'.'+fraction.padEnd(2,'0') }
