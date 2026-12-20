import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import App from '../App.tsx'
import { createPreviewReadClient } from '../ordering/preview.ts'
import type { OrderingReadClient } from '../ordering/readController.ts'
import type { StoreLifecycleCommand, StoreLifecycleState, StoreShiftEntry, StoreWorkspace } from '../api/storeLifecycleContracts.ts'

const store='00000000-0000-4000-8000-000000000001',shift='00000000-0000-4000-8000-000000000002',prior='00000000-0000-4000-8000-000000000003'
const scope={serviceOrigin:'https://branch.example',branchId:'B',deviceId:'D'},key='pos-store-lifecycle:'+JSON.stringify(scope)
const context=(employeeId:string,hour:string)=>({employeeId,deviceId:'ORIGINAL-DEVICE',occurredAt:`2026-11-20T${hour}:00:00Z`,branchLocalDate:'2026-11-20'})
const closed:StoreShiftEntry={storeSessionId:store,shiftId:prior,openingCashAmount:500,opened:context('OPENER','01'),closing:{storeSessionId:store,shiftId:prior,closesStore:false,expectedCashAmount:500,actualCashAmount:null,cashDifference:null,reconciliationStatus:'NotReconciled',context:context('CLOSER','02')}}
const current:StoreLifecycleState={storeSessionId:store,activeShiftId:shift,isClosed:false,businessDate:'2026-11-20',openingCashAmount:500,closing:closed.closing}
const completed:StoreLifecycleState={...current,activeShiftId:null,closing:{...closed.closing!,shiftId:shift}}
const workspace:StoreWorkspace={branchId:'B',businessDate:'2026-11-20',asOf:'2026-11-20T04:00:00Z',current,stores:[{storeSessionId:store,businessDate:'2026-11-20',openingCashAmount:500,opened:closed.opened,isClosed:false,shifts:[closed,{storeSessionId:store,shiftId:shift,openingCashAmount:null,opened:context('OPENER-2','02'),closing:null}]}]}
type Command=NonNullable<OrderingReadClient['storeLifecycleCommand']>
type Retire=NonNullable<OrderingReadClient['retireStoreLifecycleRequest']>
type Closing=NonNullable<OrderingReadClient['storeShiftClosing']>
function client(){return {...createPreviewReadClient(),scope,employeeId:'E',storeLifecycleCurrent:vi.fn<NonNullable<OrderingReadClient['storeLifecycleCurrent']>>().mockResolvedValue({kind:'ok',value:current}),storeLifecycleCommand:vi.fn<Command>().mockResolvedValue({reason:'network'}),storeLifecycleRequestStatus:vi.fn<NonNullable<OrderingReadClient['storeLifecycleRequestStatus']>>().mockResolvedValue({status:200,body:{status:'NotFound',result:null}}),retireStoreLifecycleRequest:vi.fn<Retire>().mockResolvedValue({reason:'network'})}}
function pending<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(r=>{resolve=r});return{promise,resolve}}
function save(){const value:StoreLifecycleCommand={requestId:'00000000-0000-4000-8000-000000000004',storeSessionId:store,shiftId:shift,operation:'CloseShift',cashAmount:null};const raw=JSON.stringify(value);localStorage.setItem(key,raw);return{value,raw}}
async function enter(){fireEvent.click(screen.getByRole('button',{name:'ร้านและกะ'}));await screen.findByText('ร้านเปิด · มีกะเปิดอยู่')}
beforeAll(()=>{HTMLDialogElement.prototype.showModal=function(){this.open=true}})
afterEach(()=>localStorage.clear())

it.each(['เปิดร้าน','เปิดกะ','ปิดกะ','ปิดร้าน'])('locks the %s confirmation without submitting, persisting PIN or approving an operation',async operation=>{
 const port=client(),onLock=vi.fn();if(operation==='เปิดร้าน')port.storeLifecycleCurrent.mockResolvedValue({kind:'notFound'});if(operation==='เปิดกะ')port.storeLifecycleCurrent.mockResolvedValue({kind:'ok',value:completed})
 render(<App client={port} onLock={onLock}/>);fireEvent.click(screen.getByRole('button',{name:'ร้านและกะ'}));fireEvent.click(await screen.findByRole('button',{name:operation}));const d=within(screen.getByRole('dialog'))
 fireEvent.change(d.getByLabelText('ยืนยัน PIN'),{target:{value:'PIN-CANARY'}});fireEvent.change(d.getByRole('spinbutton'),{target:{value:'12.34'}})
 fireEvent.click(d.getByRole('button',{name:'ล็อกหน้าจอจากหน้าต่างร้านและกะ'}));expect(onLock).toHaveBeenCalledOnce();expect(port.storeLifecycleCommand).not.toHaveBeenCalled();expect(port.retireStoreLifecycleRequest).not.toHaveBeenCalled();expect(localStorage.getItem(key)).toBeNull();expect(screen.queryByRole('dialog')).toBeNull();expect(screen.queryByLabelText('ยืนยัน PIN')).toBeNull()
})
it.each(['ยืนยันคำขอเดิม','ยกเลิกคำขอที่ยังไม่บันทึก'])('locks %s without changing the saved command or automatically recovering it',async action=>{
 const saved=save(),port=client(),onLock=vi.fn();render(<App client={port} onLock={onLock}/>);await enter();fireEvent.click(screen.getByRole('button',{name:action}));const d=within(screen.getByRole('dialog'));fireEvent.change(d.getByLabelText('ยืนยัน PIN'),{target:{value:'PIN-CANARY'}})
 fireEvent.click(d.getByRole('button',{name:action==='ยืนยันคำขอเดิม'?'ล็อกหน้าจอจากหน้าต่างร้านและกะ':'ล็อกหน้าจอจากหน้าต่างยกเลิกคำขอ'}));expect(onLock).toHaveBeenCalledOnce();expect(localStorage.getItem(key)).toBe(saved.raw);expect(port.storeLifecycleCommand).not.toHaveBeenCalled();expect(port.retireStoreLifecycleRequest).not.toHaveBeenCalled();expect(port.storeLifecycleRequestStatus).not.toHaveBeenCalled()
})
it.each(['command','retirement'] as const)('keeps lock available during busy %s and leaves durable recovery untouched after a late reply',async mode=>{
 const port=client(),saved=mode==='retirement'?save():null,lateCommand=pending<Awaited<ReturnType<Command>>>(),lateRetire=pending<Awaited<ReturnType<Retire>>>(),onLock=vi.fn();port.storeLifecycleCommand.mockReturnValue(lateCommand.promise);port.retireStoreLifecycleRequest.mockReturnValue(lateRetire.promise)
 render(<App client={port} onLock={onLock}/>);await enter();fireEvent.click(screen.getByRole('button',{name:mode==='command'?'ปิดกะ':'ยกเลิกคำขอที่ยังไม่บันทึก'}));const d=within(screen.getByRole('dialog'));fireEvent.change(d.getByLabelText('ยืนยัน PIN'),{target:{value:'PIN-CANARY'}});fireEvent.submit(d.getByRole('button',{name:mode==='command'?'ยืนยันปิดกะ':'ยืนยันยกเลิกคำขอ'}).closest('form')!)
 const raw=localStorage.getItem(key)!;expect(raw).not.toContain('PIN-CANARY');expect(saved?raw===saved.raw:JSON.parse(raw).operation==='CloseShift').toBe(true)
 const lock=d.getByRole('button',{name:mode==='command'?'ล็อกหน้าจอจากหน้าต่างร้านและกะ':'ล็อกหน้าจอจากหน้าต่างยกเลิกคำขอ'});expect((lock as HTMLButtonElement).disabled).toBe(false);fireEvent.click(lock)
 await act(async()=>{lateCommand.resolve({status:200,body:completed});lateRetire.resolve({status:200,body:{status:'Retired',result:null}})});expect(onLock).toHaveBeenCalledOnce();expect(localStorage.getItem(key)).toBe(raw);expect(port.storeLifecycleRequestStatus).not.toHaveBeenCalled();expect(screen.queryByRole('dialog')).toBeNull()
})
it.each(['ready','loading'] as const)('locks a %s recorded-closing lookup without lifecycle commands or leaked results',async mode=>{
 const late=pending<Awaited<ReturnType<Closing>>>(),read=vi.fn<Closing>().mockReturnValue(mode==='loading'?late.promise:Promise.resolve({kind:'ok',value:closed})),port={...client(),storeLifecycleWorkspace:vi.fn().mockResolvedValue({kind:'ok',value:workspace}),storeShiftClosing:read},onLock=vi.fn()
 render(<App client={port} onLock={onLock}/>);await enter();fireEvent.click(await screen.findByRole('button',{name:'ดูผลปิดกะ'}));const d=within(screen.getByRole('dialog'));if(mode==='ready')await d.findByText('CLOSER');else await d.findByText('กำลังอ่านผลปิดกะ')
 fireEvent.click(d.getByRole('button',{name:'ล็อกหน้าจอจากหน้าต่างผลปิดกะ'}));expect(read.mock.calls[0][2]?.aborted).toBe(true);await act(async()=>{late.resolve({kind:'ok',value:closed})});expect(onLock).toHaveBeenCalledOnce();expect(port.storeLifecycleCommand).not.toHaveBeenCalled();expect(port.retireStoreLifecycleRequest).not.toHaveBeenCalled();expect(localStorage.getItem(key)).toBeNull();expect(screen.queryByText('CLOSER')).toBeNull()
})
it('replaces a same-scope client without carrying an open PIN/cash dialog into the new view',async()=>{
 const first=client(),next=client(),view=render(<App client={first}/>);await enter();fireEvent.click(screen.getByRole('button',{name:'ปิดกะ'}));const d=within(screen.getByRole('dialog'));fireEvent.change(d.getByLabelText('ยืนยัน PIN'),{target:{value:'OLD-PIN'}});fireEvent.change(d.getByRole('spinbutton'),{target:{value:'321'}})
 view.rerender(<App client={next}/>);await screen.findByText('ร้านเปิด · มีกะเปิดอยู่');expect(screen.queryByRole('dialog')).toBeNull();expect(screen.queryByDisplayValue('OLD-PIN')).toBeNull();expect(screen.queryByDisplayValue('321')).toBeNull();expect(first.storeLifecycleCommand).not.toHaveBeenCalled();expect(next.storeLifecycleCommand).not.toHaveBeenCalled()
})
it('prevents a late old-client accepted command from clearing the new client pending recovery or state',async()=>{
 const first=client(),late=pending<Awaited<ReturnType<Command>>>();first.storeLifecycleCommand.mockReturnValue(late.promise);const next=client(),newShift='00000000-0000-4000-8000-000000000099';next.storeLifecycleCurrent.mockResolvedValue({kind:'ok',value:{...current,activeShiftId:newShift}})
 const view=render(<App client={first}/>);await enter();fireEvent.click(screen.getByRole('button',{name:'ปิดกะ'}));const d=within(screen.getByRole('dialog'));fireEvent.change(d.getByLabelText('ยืนยัน PIN'),{target:{value:'OLD-PIN'}});fireEvent.submit(d.getByRole('button',{name:'ยืนยันปิดกะ'}).closest('form')!);const raw=localStorage.getItem(key)
 view.rerender(<App client={next}/>);await screen.findByText(newShift);await act(async()=>{late.resolve({status:200,body:completed})});expect(localStorage.getItem(key)).toBe(raw);expect(screen.getByText(newShift)).toBeTruthy();expect(next.storeLifecycleCommand).not.toHaveBeenCalled();expect(next.retireStoreLifecycleRequest).not.toHaveBeenCalled();expect(next.storeLifecycleRequestStatus).not.toHaveBeenCalled();expect(screen.queryByRole('dialog')).toBeNull()
})
