import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { HomeOperationalTotals } from './HomeOperationalTotals.tsx'
import { parseHomeOperationalTotals } from '../api/homeOperationalTotalsContracts.ts'
import { createOrderingClient } from '../api/orderingClient.ts'
const branch='TEST-BRANCH'
function data(){return{schemaVersion:1,branchId:branch,asOf:'2026-12-21T00:00:00Z',businessDate:'2026-12-21',openedToday:{tableCount:2,amount:'100.1'},openedBeforeToday:{tableCount:1,amount:'20.2'},outstandingAmount:'120.3',confirmedCancelledQuantity:2}}
function pending<T>(){let resolve!:(v:T)=>void;const promise=new Promise<T>(r=>{resolve=r});return{promise,resolve}}
const ok=(value=data())=>({kind:'ok' as const,value:value as ReturnType<typeof parseHomeOperationalTotals>})
it('freezes detached buckets and reconciles exact amounts without floating point addition',()=>{
 const raw=data(),v=parseHomeOperationalTotals(raw,branch);raw.openedToday.amount='999';expect(v.openedToday.amount).toBe('100.1');expect(Object.isFrozen(v)&&Object.isFrozen(v.openedToday)&&Object.isFrozen(v.openedBeforeToday)).toBe(true)
})
it.each(['branch','day','stamp','negativeCount','fractionalCount','unsafeCount','negativeMoney','floatMoney','mismatch','nonzeroEmpty','private','bucketPrivate'] as const)('rejects %s proof without partial totals',mode=>{
 const v=data();if(mode==='branch')v.branchId='OTHER';if(mode==='day')v.businessDate='2026-12-20';if(mode==='stamp')v.asOf='INVALID';if(mode==='negativeCount')v.confirmedCancelledQuantity=-1;if(mode==='fractionalCount')v.confirmedCancelledQuantity=0.5;if(mode==='unsafeCount')v.confirmedCancelledQuantity=Number.MAX_SAFE_INTEGER+1;if(mode==='negativeMoney')v.openedToday.amount='-1';if(mode==='floatMoney')Object.assign(v,{outstandingAmount:120.3});if(mode==='mismatch')v.outstandingAmount='120.4';if(mode==='nonzeroEmpty')v.openedToday.tableCount=0;if(mode==='private')Object.assign(v,{private:'PRIVATE'});if(mode==='bucketPrivate')Object.assign(v.openedToday,{private:'PRIVATE'});expect(()=>parseHomeOperationalTotals(v,branch)).toThrow()
})
it('uses exact 28-digit fractions and above-decimal sums for display',async()=>{
 const v=data();v.openedToday.amount='79228162514264337593543950335';v.openedBeforeToday.amount='79228162514264337593543950335';v.outstandingAmount='158456325028528675187087900670';parseHomeOperationalTotals(v,branch);render(<HomeOperationalTotals read={async()=>ok(v)} branchId={branch} observation={0}/>);await screen.findByText('158,456,325,028,528,675,187,087,900,670.00 บาท');const tiny=data();tiny.openedToday.amount='0.1000000000000000000000000001';tiny.openedBeforeToday.amount='0.2';tiny.outstandingAmount='0.3000000000000000000000000001';expect(parseHomeOperationalTotals(tiny,branch).outstandingAmount).toBe(tiny.outstandingAmount)
})
it('renders original opening-day buckets and actual cancelled units, not request counts',async()=>{
 render(<HomeOperationalTotals read={async()=>ok()} branchId={branch} observation={0}/>);await screen.findByText('2 โต๊ะ · 100.10 บาท');expect(screen.getByText('1 โต๊ะ · 20.20 บาท')).toBeTruthy();expect(screen.getByText('120.30 บาท')).toBeTruthy();expect(screen.getByText('หน่วยที่ยืนยันยกเลิกวันนี้').nextElementSibling?.textContent).toBe('2')
})
it('distinguishes a failed observation from confirmed zero',async()=>{
 const zero=data();Object.assign(zero,{openedToday:{tableCount:0,amount:'0'},openedBeforeToday:{tableCount:0,amount:'0'},outstandingAmount:'0',confirmedCancelledQuantity:0});const read=vi.fn().mockResolvedValueOnce({kind:'unavailable',reason:'network'}).mockResolvedValueOnce(ok(zero));render(<HomeOperationalTotals read={read} branchId={branch} observation={0}/>);await screen.findByText('อ่านยอดรอชำระและจำนวนยกเลิกไม่ได้ ยอดยังไม่ทราบ');expect(screen.queryByText('0.00 บาท')).toBeNull();fireEvent.click(screen.getByRole('button',{name:'อ่านยอดรอชำระและจำนวนยกเลิกใหม่'}));await screen.findByText('0.00 บาท')
})
it('hides old values on observation/reader/branch changes and ignores late responses',async()=>{
 const late=pending<ReturnType<typeof ok>>(),read=vi.fn().mockResolvedValueOnce(ok()).mockReturnValueOnce(late.promise);const view=render(<HomeOperationalTotals read={read} branchId={branch} observation={0}/>);await screen.findByText('120.30 บาท');view.rerender(<HomeOperationalTotals read={read} branchId={branch} observation={1}/>);expect(screen.queryByText('120.30 บาท')).toBeNull();view.rerender(<HomeOperationalTotals read={async()=>({kind:'unavailable',reason:'network'})} branchId="OTHER" observation={1}/>);await screen.findByText('อ่านยอดรอชำระและจำนวนยกเลิกไม่ได้ ยอดยังไม่ทราบ');await act(async()=>late.resolve(ok()));expect(screen.queryByText('120.30 บาท')).toBeNull()
})
it('makes only a no-query/body authenticated GET and validates Branch scope',async()=>{
 const fetch=vi.fn(async()=>new Response(JSON.stringify(data()),{status:200,headers:{'content-type':'application/json'}})),client=createOrderingClient({serviceOrigin:'https://fixture.example',branchId:branch,deviceId:'TEST-DEVICE',employeeId:'TEST-EMPLOYEE',deviceCredential:'v1.aaaa',employeeSessionToken:'v1.bbbb'},{fetch});const result=await client.homeOperationalTotals();expect(result.kind).toBe('ok');expect(fetch).toHaveBeenCalledOnce();const [url,init]=fetch.mock.calls[0] as unknown as [string,RequestInit];expect(new URL(url).pathname).toBe('/api/v1/ordering/home/operational-totals');expect(new URL(url).search).toBe('');expect(init.method).toBe('GET');expect(init.body).toBeUndefined();expect(init.cache).toBe('no-store')
})
