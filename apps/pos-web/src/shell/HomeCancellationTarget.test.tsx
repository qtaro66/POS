import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeAll, expect, it, vi } from 'vitest'
import App from '../App.tsx'
import { createPreviewReadClient, previewDetail } from '../ordering/preview.ts'
import type { OrderingReadClient } from '../ordering/readController.ts'
import type { CancellationQueueEntry } from '../api/orderingClient.ts'
import { HomeCancellationQueue } from './HomeCancellationQueue.tsx'
import { strings as s } from '../ordering/strings.ts'

const entry:CancellationQueueEntry={cancellationRequestId:'ORIGINAL',tableSessionId:'S-A04',status:'StatusRecorded',canConfirm:true,lines:[{orderLineId:'L',displayName:'Target item',requestedQuantity:2,checked:{orderLineId:'L',notStarted:2,inProgress:0,completed:0,notApplicable:0}}]}
const read=async()=>({kind:'ok' as const,value:[entry]})
function pending<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(r=>{resolve=r});return{promise,resolve}}
beforeAll(()=>{HTMLDialogElement.prototype.showModal=function(){this.open=true};HTMLDialogElement.prototype.close=function(){this.open=false}})
async function home(){fireEvent.click(screen.getByRole('button',{name:'หน้าหลัก'}));return screen.findByRole('button',{name:'เปิดโต๊ะของคำขอ'})}
async function reject(){fireEvent.click(await screen.findByRole('button',{name:'ปฏิเสธคำขอยกเลิก'}));fireEvent.click(screen.getByRole('button',{name:'ยืนยันปฏิเสธคำขอ'}))}

it('opens the original session with a fresh list/detail, clears status filters and focuses Tables',async()=>{
 const base=createPreviewReadClient(),activeTables=vi.fn(base.activeTables),sessionDetail=vi.fn(base.sessionDetail)
 render(<App client={{...base,activeTables,sessionDetail,cancellationQueue:read}}/>);await home()
 fireEvent.click(screen.getByRole('button',{name:'ดูโต๊ะรอชำระ'}));const open=await home();activeTables.mockClear();sessionDetail.mockClear();fireEvent.click(open)
 const main=screen.getByRole('main',{name:'โต๊ะ'});expect(document.activeElement).toBe(main)
 await within(main).findByText('โต๊ะ: A04');expect(activeTables).toHaveBeenCalledOnce();expect(sessionDetail.mock.calls[0][0]).toBe('S-A04')
 expect(screen.getByRole('button',{name:/A04/})).toBeTruthy();expect(screen.queryByLabelText(/PIN/)).toBeNull()
})
it('hides a previous selected bill until the fresh target list and detail are available',async()=>{
 const base=createPreviewReadClient(),late=pending<Awaited<ReturnType<typeof base.activeTables>>>();let hold=false
 render(<App client={{...base,cancellationQueue:read,activeTables:()=>hold?late.promise:base.activeTables()}}/>);
 fireEvent.click(await screen.findByRole('button',{name:/B12/}));await screen.findByText('โต๊ะ: B12');const open=await home();hold=true;fireEvent.click(open)
 expect(screen.queryByTestId('net-total')).toBeNull();expect(screen.queryByText('โต๊ะ: B12')).toBeNull()
 await act(async()=>late.resolve(await base.activeTables()));await screen.findByText('โต๊ะ: A04')
})
it.each(['missing','reused','unavailable'] as const)('does not fall back to a different session when the target is %s',async mode=>{
 const base=createPreviewReadClient(),detail=vi.fn(base.sessionDetail);let changed=false
 const activeTables:OrderingReadClient['activeTables']=async()=>!changed?base.activeTables():mode==='unavailable'?{kind:'unavailable',reason:'network'}:{kind:'ok',value:{schemaVersion:1,includesAvailableTables:false,sessions:mode==='reused'?[previewDetail('NEW','A04').session]:[]}}
 render(<App client={{...base,activeTables,sessionDetail:detail,cancellationQueue:read}}/>);const open=await home();changed=true;fireEvent.click(open)
 await screen.findByText(mode==='unavailable'?s.tablesError:s.notFound);expect(detail).not.toHaveBeenCalled();expect(screen.queryByTestId('net-total')).toBeNull()
})
it.each(['ok','unavailable','throw'] as const)('invalidates selected detail after a settled %s rejection, including uncertain responses',async mode=>{
 const base=createPreviewReadClient();let pendingRequest=true
 const detail=vi.fn(async(id:string)=>({kind:'ok' as const,value:{...previewDetail(id),hasOpenCancellationRequest:pendingRequest}}))
 const rejectCancellation:NonNullable<OrderingReadClient['rejectCancellation']>=async()=>{pendingRequest=false;if(mode==='throw')throw Error();return mode==='ok'?{kind:'ok',value:'Rejected'}:{kind:'unavailable',reason:'network'}}
 render(<App client={{...base,sessionDetail:detail,cancellationQueue:read,rejectCancellation}}/>);fireEvent.click(await screen.findByRole('button',{name:/A04/}));await screen.findByText(s.cancellationPending)
 await home();detail.mockClear();await reject();await screen.findByText(mode==='ok'?'ปฏิเสธคำขอแล้ว':'ยังยืนยันผลไม่ได้ กรุณาอ่านคิวใหม่');fireEvent.click(screen.getByRole('button',{name:'โต๊ะ'}));await screen.findByTestId('net-total')
 expect(screen.queryByText(s.cancellationPending)).toBeNull();expect(detail).toHaveBeenCalledOnce()
})
it('notifies the still-active parent when a command settles after leaving Home',async()=>{
 const base=createPreviewReadClient(),detail=vi.fn(base.sessionDetail),late=pending<Awaited<ReturnType<NonNullable<OrderingReadClient['rejectCancellation']>>>>()
 render(<App client={{...base,sessionDetail:detail,cancellationQueue:read,rejectCancellation:()=>late.promise}}/>);fireEvent.click(await screen.findByRole('button',{name:/A04/}));await screen.findByTestId('net-total');await home();await reject()
 fireEvent.click(screen.getByRole('button',{name:'โต๊ะ'}));detail.mockClear();await act(async()=>late.resolve({kind:'ok',value:'Rejected'}));expect(detail).toHaveBeenCalledOnce()
})
it('does not reactivate the old controller or refresh the replacement client after a late command',async()=>{
 const base=createPreviewReadClient(),oldList=vi.fn(base.activeTables),nextList=vi.fn(base.activeTables),late=pending<Awaited<ReturnType<NonNullable<OrderingReadClient['rejectCancellation']>>>>()
 const view=render(<App client={{...base,activeTables:oldList,cancellationQueue:read,rejectCancellation:()=>late.promise}}/>);await home();await reject()
 view.rerender(<App client={{...base,activeTables:nextList}}/>);fireEvent.click(screen.getByRole('button',{name:'โต๊ะ'}));await screen.findByRole('button',{name:/A04/});oldList.mockClear();nextList.mockClear();await act(async()=>late.resolve({kind:'ok',value:'Rejected'}));expect(oldList).not.toHaveBeenCalled();expect(nextList).not.toHaveBeenCalled()
})
it('passes only the frozen original session to navigation and no command',async()=>{
 const openSession=vi.fn(),rejectCancellation=vi.fn();render(<HomeCancellationQueue read={read} openSession={openSession} rejectCancellation={rejectCancellation}/>);fireEvent.click(await screen.findByRole('button',{name:'เปิดโต๊ะของคำขอ'}));expect(openSession).toHaveBeenCalledExactlyOnceWith('S-A04');expect(rejectCancellation).not.toHaveBeenCalled()
})
it('disables target navigation during a pending command and notifies only on settlement',async()=>{
 const openSession=vi.fn(),onChanged=vi.fn(),late=pending<Awaited<ReturnType<NonNullable<OrderingReadClient['rejectCancellation']>>>>();render(<HomeCancellationQueue read={read} openSession={openSession} onChanged={onChanged} rejectCancellation={()=>late.promise}/>);await reject();const button=screen.getByRole('button',{name:'เปิดโต๊ะของคำขอ'});expect((button as HTMLButtonElement).disabled).toBe(true);fireEvent.click(button);expect(openSession).not.toHaveBeenCalled();expect(onChanged).not.toHaveBeenCalled();await act(async()=>late.resolve({kind:'ok',value:'Rejected'}));expect(onChanged).toHaveBeenCalledOnce()
})
it('Cancel and queue reload do not notify a mutation',async()=>{
 const onChanged=vi.fn();render(<HomeCancellationQueue read={read} onChanged={onChanged} rejectCancellation={vi.fn()}/>);fireEvent.click(await screen.findByRole('button',{name:'ปฏิเสธคำขอยกเลิก'}));fireEvent.click(screen.getByRole('button',{name:'กลับ'}));fireEvent.click(screen.getByRole('button',{name:'อ่านคิวใหม่'}));await screen.findByText('Target item × 2');expect(onChanged).not.toHaveBeenCalled()
})
it('read-invalidation errors do not relabel a successfully accepted command as unknown',async()=>{
 render(<HomeCancellationQueue read={read} onChanged={()=>{throw Error()}} rejectCancellation={async()=>({kind:'ok',value:'Rejected'})}/>);await reject();await screen.findByText('ปฏิเสธคำขอแล้ว');expect(screen.queryByText('ยังยืนยันผลไม่ได้ กรุณาอ่านคิวใหม่')).toBeNull()
})
