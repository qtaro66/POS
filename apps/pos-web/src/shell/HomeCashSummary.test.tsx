import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import { formatHomeCash, parseHomeCashSummary } from '../api/homeCashSummaryContracts.ts'
import { HomeCashSummary } from './HomeCashSummary.tsx'
import type { OrderingReadClient } from '../ordering/readController.ts'
type Read=NonNullable<OrderingReadClient['homeCashSummary']>
const value=()=>({schemaVersion:1,branchId:'B',asOf:'2026-12-20T03:00:00Z',businessDate:'2026-12-20',paymentMethod:'Cash',receiptCount:2,appliedAmount:'0.3000000000000000000000000001',tenderedAmount:'2',changeAmount:'1.6999999999999999999999999999'})
const ok=(v=value())=>({kind:'ok' as const,value:parseHomeCashSummary(v,'B')})
const identity={serviceOrigin:'https://branch.example',branchId:'B',employeeId:'E',deviceId:'D',deviceCredential:'synthetic',employeeSessionToken:'synthetic'}
function pending<T>(){let resolve!:(v:T)=>void;const promise=new Promise<T>(r=>{resolve=r});return {promise,resolve}}
it('freezes exact strings and formats tiny fractions and above-decimal sums without floating point loss',()=>{
 const raw=value(),parsed=parseHomeCashSummary(raw,'B');raw.appliedAmount='CHANGED';expect(Object.isFrozen(parsed)).toBe(true);expect(formatHomeCash(parsed.appliedAmount)).toBe('0.3000000000000000000000000001');expect(formatHomeCash('158456325028528675187087900670')).toBe('158,456,325,028,528,675,187,087,900,670.00');expect(formatHomeCash('0')).toBe('0.00')
})
it.each(['branch','day','localTime','method','count','fractionalCount','unsafeCount','negative','numeric','leading','trailing','exponent','reconciliation','emptyNonzero','private','missing'])('rejects %s unsupported financial evidence',mode=>{
 const v:Record<string,unknown>={...value()}
 const fields:Record<string,[string,unknown]>={branch:['branchId','OTHER'],day:['businessDate','2026-12-19'],localTime:['asOf','2026-12-20T10:00:00+07:00'],method:['paymentMethod','All'],count:['receiptCount',-1],fractionalCount:['receiptCount',1.5],unsafeCount:['receiptCount',Number.MAX_SAFE_INTEGER+1],negative:['appliedAmount','-1'],numeric:['appliedAmount',0.3],leading:['appliedAmount','00.3'],trailing:['appliedAmount','0.30'],exponent:['appliedAmount','3e-1'],reconciliation:['changeAmount','1'],emptyNonzero:['receiptCount',0],private:['private','hidden']}
 if(mode==='missing')delete v.businessDate;else {const[k,x]=fields[mode];v[k]=x}expect(()=>parseHomeCashSummary(v,'B')).toThrow()
})
it('accepts confirmed empty evidence and validates the exact Branch midnight boundary',()=>{
 expect(parseHomeCashSummary({...value(),receiptCount:0,appliedAmount:'0',tenderedAmount:'0',changeAmount:'0'},'B').receiptCount).toBe(0);expect(parseHomeCashSummary({...value(),asOf:'2026-12-20T16:59:59.9999999Z'},'B').businessDate).toBe('2026-12-20');expect(()=>parseHomeCashSummary({...value(),asOf:'2026-12-20T17:00:00Z'},'B')).toThrow();expect(parseHomeCashSummary({...value(),asOf:'2026-12-20T17:00:00Z',businessDate:'2026-12-21'},'B').businessDate).toBe('2026-12-21')
})
it('uses only scoped GET without query/body/PIN and rejects bad HTTP, evidence and transport',async()=>{
 const fetch=vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(new Response(JSON.stringify(value()),{headers:{'content-type':'application/json'}})).mockResolvedValueOnce(new Response(JSON.stringify({...value(),branchId:'OTHER'}),{headers:{'content-type':'application/json'}})).mockResolvedValueOnce(new Response('',{status:503})).mockRejectedValueOnce(new Error('offline')),client=createOrderingClient(identity,{fetch});expect((await client.homeCashSummary()).kind).toBe('ok');for(let i=0;i<3;i++)expect((await client.homeCashSummary()).kind).toBe('unavailable');for(const[url,init]of fetch.mock.calls){expect(new URL(String(url)).pathname.endsWith('/home/cash-summary')).toBe(true);expect(new URL(String(url)).search).toBe('');expect(init?.method).toBe('GET');expect(init?.body).toBeUndefined();expect(JSON.stringify(init)).not.toContain('pin')}
})
it('shows count and exact applied sum, then marks a failed refresh unknown instead of zero or stale',async()=>{
 const read=vi.fn<Read>().mockResolvedValueOnce(ok()).mockResolvedValueOnce({kind:'unavailable',reason:'network'});render(<HomeCashSummary read={read} branchId="B" observation={0}/>);await screen.findByText('0.3000000000000000000000000001 บาท');expect(document.querySelector('time')?.getAttribute('datetime')).toBe(value().asOf);expect(document.querySelector('time')?.textContent).toContain('10:00:00');fireEvent.click(screen.getByRole('button',{name:'อ่านยอดเงินสดใหม่'}));await screen.findByText('อ่านยอดเงินสดไม่ได้ ยอดยังไม่ทราบ');expect(screen.getAllByRole('definition').map(n=>n.textContent)).toEqual(['ยังไม่ทราบ','ยังไม่ทราบ'])
})
it('includes zero-valued completed captures in a separate count',async()=>{
 const read=vi.fn<Read>().mockResolvedValue(ok({...value(),receiptCount:1,appliedAmount:'0',tenderedAmount:'0',changeAmount:'0'}));render(<HomeCashSummary read={read} branchId="B" observation={0}/>);await screen.findByText('0.00 บาท');expect(screen.getAllByRole('definition').map(n=>n.textContent)).toEqual(['1','0.00 บาท'])
})
it.each(['reader','branch','observation'])('hides old totals and aborts/discards late responses on %s replacement',async mode=>{
 const late=pending<Awaited<ReturnType<Read>>>(),next=pending<Awaited<ReturnType<Read>>>(),read=vi.fn<Read>().mockResolvedValueOnce(ok()).mockReturnValueOnce(late.promise).mockReturnValueOnce(next.promise),other=vi.fn<Read>().mockReturnValue(next.promise),view=render(<HomeCashSummary read={read} branchId="B" observation={0}/>);await screen.findByText('0.3000000000000000000000000001 บาท');fireEvent.click(screen.getByRole('button',{name:'อ่านยอดเงินสดใหม่'}));const signal=read.mock.calls.at(-1)![0]!;view.rerender(<HomeCashSummary read={mode==='reader'?other:read} branchId={mode==='branch'?'OTHER':'B'} observation={mode==='observation'?1:0}/>);expect(screen.queryByText('0.3000000000000000000000000001 บาท')).toBeNull();expect(signal.aborted).toBe(true);const replacement={...value(),branchId:mode==='branch'?'OTHER':'B',appliedAmount:'10',tenderedAmount:'10',changeAmount:'0'};await act(async()=>{late.resolve(ok());next.resolve({kind:'ok',value:parseHomeCashSummary(replacement,replacement.branchId)})});await screen.findByText('10.00 บาท');expect(screen.queryByText('0.3000000000000000000000000001 บาท')).toBeNull()
})
