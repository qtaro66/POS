import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import App from '../App.tsx'
import { createOrderingPreview } from '../ordering/orderingPreview.ts'
import { HomeStoreOverview } from './HomeStoreOverview.tsx'
import { projectHomeStore } from './homeStoreOverview.ts'
import type { OrderingReadClient } from '../ordering/readController.ts'
import type { StoreWorkspace, StoreLifecycleState } from '../api/storeLifecycleContracts.ts'
type Read=NonNullable<OrderingReadClient['storeLifecycleWorkspace']>
const ctx=(employeeId:string,time:string)=>({employeeId,deviceId:'DEVICE',occurredAt:time,branchLocalDate:'2026-11-20'})
function workspace():StoreWorkspace {
 const first={storeSessionId:'S1',shiftId:'H1',openingCashAmount:555,opened:ctx('OPENER-1','2026-11-20T01:00:00Z'),closing:{storeSessionId:'S1',shiftId:'H1',closesStore:false,expectedCashAmount:777,actualCashAmount:null,cashDifference:null,reconciliationStatus:'NotReconciled',context:ctx('CLOSER','2026-11-20T02:00:00Z')}}
 return {branchId:'B',businessDate:'2026-11-20',asOf:'2026-11-20T04:00:00Z',current:{storeSessionId:'S1',activeShiftId:'H2',businessDate:'2026-11-20',isClosed:false,openingCashAmount:555,closing:first.closing},stores:[{storeSessionId:'S1',businessDate:'2026-11-20',openingCashAmount:555,opened:first.opened,isClosed:false,shifts:[first,{storeSessionId:'S1',shiftId:'H2',openingCashAmount:null,opened:ctx('OPENER-2','2026-11-20T02:00:00Z'),closing:null}]}]}
}
function closed(closesStore:boolean){const v=workspace(),close={...v.stores[0].shifts[0].closing!,shiftId:'H2',closesStore,actualCashAmount:closesStore?777:null,cashDifference:closesStore?0:null,reconciliationStatus:closesStore?'Reconciled':'NotReconciled',context:ctx('CLOSER','2026-11-20T03:00:00Z')};v.stores[0].shifts[1].closing=close;v.stores[0].isClosed=closesStore;v.current={...v.current!,activeShiftId:null,isClosed:closesStore,closing:close};return v}
const ok=(v=workspace())=>({kind:'ok' as const,value:v})
function pending<T>(){let resolve!:(v:T)=>void;const promise=new Promise<T>(r=>{resolve=r});return {promise,resolve}}
it('projects only frozen observed status and original attribution without cash/device/private fields',()=>{
 const raw=Object.assign(workspace(),{private:'PRIVATE'}),v=projectHomeStore(raw,'B');expect(v.status).toBe('ShiftOpen');expect(v.shiftCount).toBe(2);expect(v.durationMinutes).toBe(120);expect(v.storeOpened?.employeeId).toBe('OPENER-1');expect(v.shiftOpened?.employeeId).toBe('OPENER-2');expect(Object.isFrozen(v)&&Object.isFrozen(v.storeOpened)&&Object.isFrozen(v.shiftOpened)).toBe(true);raw.stores[0].opened.employeeId='CHANGED';expect(v.storeOpened?.employeeId).toBe('OPENER-1');expect(JSON.stringify(v)).not.toMatch(/PRIVATE|DEVICE|555|777|openingCash|expectedCash/)
})
it.each(['NotOpened','Closed','OpenWithoutShift'] as const)('distinguishes genuine %s without issuing lifecycle operations',status=>{
 const v=status==='NotOpened'?{...workspace(),current:null,stores:[]}:closed(status==='Closed');expect(projectHomeStore(v,'B').status).toBe(status)
})
it.each(['branch','date','asOf','missingStore','missingShift','closedActiveShift','contradictoryStore','twoActive','contextDay','contextTime','duplicateShift','closedProof','missingCurrent','openingMismatch','badId'])('rejects %s status evidence instead of claiming open or closed',mode=>{
 const v=workspace();if(mode==='branch')v.branchId='FOREIGN';if(mode==='date')v.businessDate='2026-02-30';if(mode==='asOf')v.asOf='2026-11-19T04:00:00Z';if(mode==='missingStore')v.stores=[];if(mode==='missingShift')v.current!.activeShiftId='MISSING';if(mode==='closedActiveShift')v.stores[0].shifts[1].closing=v.stores[0].shifts[0].closing;if(mode==='contradictoryStore')v.stores[0].isClosed=true;if(mode==='twoActive')v.stores[0].shifts[0].closing=null;if(mode==='contextDay')v.stores[0].opened.branchLocalDate='2026-11-19';if(mode==='contextTime')v.stores[0].opened.occurredAt='2026-11-20T08:00:00+07:00';if(mode==='duplicateShift')v.stores[0].shifts.push(v.stores[0].shifts[1]);if(mode==='closedProof')v.current!.closing!.closesStore=true;if(mode==='missingCurrent')v.current=null;if(mode==='openingMismatch')v.stores[0].opened={...v.stores[0].opened,employeeId:'OTHER'};if(mode==='badId')v.current!.storeSessionId=' padded ';expect(()=>projectHomeStore(v,'B')).toThrow()
})
it('does not invent previous-day opening attribution or turn an earlier active shift into no shift',()=>{
 const v=workspace();v.businessDate='2026-11-21';v.asOf='2026-11-21T04:00:00Z';v.stores=[];const result=projectHomeStore(v,'B');expect(result.status).toBe('ShiftOpen');expect(result.activeShiftId).toBe('H2');expect(result.storeBusinessDate).toBe('2026-11-20');expect(result.storeOpened).toBeNull();expect(result.shiftOpened).toBeNull();expect(result.durationMinutes).toBeNull();expect(result.shiftCount).toBe(0)
})
it('keeps status independent of browser time and reports unknown duration if Branch observation precedes opening',()=>{
 const v=workspace();v.asOf='2026-11-20T01:30:00Z';const result=projectHomeStore(v,'B');expect(result.status).toBe('ShiftOpen');expect(result.durationMinutes).toBeNull()
})
it('shows original openers, Bangkok time, count and observed duration with only refresh/navigation controls',async()=>{
 const read=vi.fn<Read>().mockResolvedValue(ok()),open=vi.fn();render(<HomeStoreOverview read={read} branchId="B" observation={0} openStore={open}/>);await screen.findByText('ร้านเปิด · กะเปิดอยู่');expect(screen.getByText('2 ชม. 0 นาที')).toBeTruthy();expect(screen.getByText(/OPENER-1/)).toBeTruthy();expect(screen.getByText(/OPENER-2/)).toBeTruthy();expect(document.querySelector('time[datetime="2026-11-20T01:00:00Z"]')?.textContent).toContain('08:00:00');expect(screen.queryByLabelText(/PIN/)).toBeNull();expect(screen.queryByRole('button',{name:'ปิดร้าน'})).toBeNull();fireEvent.click(screen.getByRole('button',{name:'เปิดหน้าร้านและกะ'}));expect(open).toHaveBeenCalledOnce();expect(read).toHaveBeenCalledOnce()
})
it('clears previous status on a failed refresh and recovers a confirmed empty state separately',async()=>{
 const read=vi.fn<Read>().mockResolvedValueOnce(ok()).mockResolvedValueOnce({kind:'unavailable',reason:'network'}).mockResolvedValueOnce(ok({...workspace(),current:null,stores:[]}));render(<HomeStoreOverview read={read} branchId="B" observation={0}/>);await screen.findByText('ร้านเปิด · กะเปิดอยู่');fireEvent.click(screen.getByRole('button',{name:'อ่านสถานะร้านและกะใหม่'}));await screen.findByText('อ่านสถานะร้านและกะไม่ได้');expect(screen.queryByText(/OPENER-1/)).toBeNull();expect(screen.queryByText('ยังไม่มีการเปิดร้าน')).toBeNull();fireEvent.click(screen.getByRole('button',{name:'อ่านสถานะร้านและกะใหม่'}));await screen.findByText('ยังไม่มีการเปิดร้าน')
})
it.each(['reader','branch','observation'])('aborts and hides old identity, attribution and late replies on %s replacement',async mode=>{
 const late=pending<Awaited<ReturnType<Read>>>(),next=pending<Awaited<ReturnType<Read>>>(),read=vi.fn<Read>().mockResolvedValueOnce(ok()).mockReturnValueOnce(late.promise).mockReturnValueOnce(next.promise),other=vi.fn<Read>().mockReturnValue(next.promise),view=render(<HomeStoreOverview read={read} branchId="B" observation={0}/>);await screen.findByText(/OPENER-1/);fireEvent.click(screen.getByRole('button',{name:'อ่านสถานะร้านและกะใหม่'}));const signal=read.mock.calls.at(-1)![0]!;view.rerender(<HomeStoreOverview read={mode==='reader'?other:read} branchId={mode==='branch'?'OTHER':'B'} observation={mode==='observation'?1:0}/>);expect(signal.aborted).toBe(true);expect(screen.queryByText(/OPENER-1/)).toBeNull();await act(async()=>{late.resolve(ok());next.resolve(ok({...workspace(),branchId:mode==='branch'?'OTHER':'B',current:null,stores:[]}))});await screen.findByText('ยังไม่มีการเปิดร้าน');expect(screen.queryByText(/OPENER-1/)).toBeNull()
})
it('routes Home to the existing Store/Shift page without creating a command or opening a PIN dialog',async()=>{
 const preview=createOrderingPreview(),command=vi.fn(),current=workspace().current as StoreLifecycleState
 const client={...preview.client,scope:{serviceOrigin:'https://branch.example',branchId:'B',deviceId:'D',employeeId:'E'},storeLifecycleWorkspace:vi.fn<Read>().mockResolvedValue(ok()),storeLifecycleCurrent:vi.fn().mockResolvedValue({kind:'ok',value:current}),storeLifecycleCommand:command}
 render(<App client={client}/>);fireEvent.click(screen.getByRole('button',{name:'หน้าหลัก'}));const home=within(screen.getByRole('main',{name:'หน้าหลัก'}));await home.findByText('ร้านเปิด · กะเปิดอยู่');fireEvent.click(home.getByRole('button',{name:'เปิดหน้าร้านและกะ'}));expect(screen.getByRole('main',{name:'ร้านและกะ'})).toBe(document.activeElement);expect(command).not.toHaveBeenCalled();expect(screen.queryByLabelText(/ยืนยัน PIN/)).toBeNull()
})
