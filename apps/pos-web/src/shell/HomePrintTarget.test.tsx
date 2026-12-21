import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import App from '../App.tsx'
import { createPreviewReadClient } from '../ordering/preview.ts'
import { HomePrintAttention } from './HomePrintAttention.tsx'
import { PrintAttentionPanel } from './PrintAttentionPanel.tsx'
import { createPrintAttention } from './printAttention.ts'
import { printAttentionTarget } from './printAttentionTarget.ts'
import type { PrintAttentionPage, PrintAttentionItem } from '../api/printAttentionContracts.ts'
import type { QueryResult } from '../api/orderingClient.ts'

function item(id='J'):PrintAttentionItem{return{printJobId:id,requestId:'R',tableSessionId:'S',snapshotId:'SN',purpose:'CancellationInspection',targetStation:'KITCHEN',status:'Unknown',attentionReason:'SendOutcomeUnknown',createdAt:'2026-12-20T10:00:00Z',assignedPrinterId:null,nextRetryAt:null,latestAttemptStatus:'Unknown',latestAttemptFinishedAt:null}}
function page(items=[item()]):PrintAttentionPage{return{schemaVersion:1,observedAt:'2026-12-20T10:00:00Z',totalCount:items.length,items,nextCursor:null}}
const ok=(value=page())=>({kind:'ok' as const,value})
function pending<T>(){let resolve!:(v:T)=>void;const promise=new Promise<T>(r=>{resolve=r});return{promise,resolve}}

it('projects and freezes detached validated pages and public original targets',async()=>{
 const raw=page();Object.assign(raw.items[0],{private:'PRIVATE'});const c=createPrintAttention({printAttention:async()=>ok(raw)});await c.refresh();const v=c.getSnapshot().page!;const target=printAttentionTarget(v.items[0]);Object.assign(raw.items[0],{tableSessionId:'NEW'});expect(v.items[0].tableSessionId).toBe('S');expect(JSON.stringify(v)).not.toContain('PRIVATE');expect(Object.isFrozen(v)&&Object.isFrozen(v.items)&&Object.isFrozen(v.items[0])&&Object.isFrozen(target)).toBe(true);expect(Object.keys(target).sort()).toEqual(['printJobId','purpose','requestId','snapshotId','tableSessionId'])
})
it.each(['duplicate','purpose','reason','count','timestamp','cursor','id'] as const)('makes malformed %s proof unavailable at the coordinator boundary',async mode=>{
 const v=page();if(mode==='duplicate')Object.assign(v,{items:[item(),item()],totalCount:2});if(mode==='purpose')Object.assign(v.items[0],{purpose:'RAW'});if(mode==='reason')Object.assign(v.items[0],{attentionReason:'SendFailed'});if(mode==='count')Object.assign(v,{totalCount:-1});if(mode==='timestamp')Object.assign(v,{observedAt:'yesterday'});if(mode==='cursor')Object.assign(v,{nextCursor:' bad '});if(mode==='id')Object.assign(v.items[0],{printJobId:' J '});const c=createPrintAttention({printAttention:async()=>ok(v)});await c.refresh();expect(c.getSnapshot().phase).toBe('unavailable');expect(c.getSnapshot().page).toBeNull()
})
it('limits Home to six rows without paging automatically or treating total as displayed count',async()=>{
 const read=vi.fn(async()=>ok(page(Array.from({length:8},(_,i)=>item('J'+i))))),open=vi.fn();render(<HomePrintAttention port={{printAttention:read}} openDetails={open}/>);await screen.findByRole('button',{name:'ตรวจงานพิมพ์ J0'});expect(screen.getAllByRole('button',{name:/^ตรวจงานพิมพ์ /})).toHaveLength(6);expect(read).toHaveBeenCalledOnce();fireEvent.click(screen.getByRole('button',{name:'ตรวจงานพิมพ์ J2'}));expect(open).toHaveBeenCalledExactlyOnceWith(printAttentionTarget(item('J2')))
})
it.each(['KitchenOrder','BillPreview','CancellationInspection'] as const)('labels %s identically in Home and the detail page',async purpose=>{
 const row={...item(),purpose},port={printAttention:async()=>ok(page([row]))},label={KitchenOrder:'ออร์เดอร์ครัว',BillPreview:'ใบแจ้งยอด',CancellationInspection:'ใบตรวจสอบการยกเลิก'}[purpose];render(<><HomePrintAttention port={port} openDetails={vi.fn()}/><PrintAttentionPanel port={port}/></>);expect((await screen.findAllByText(new RegExp(label))).length).toBeGreaterThanOrEqual(2)
})
it('hides old Home rows/counts during refresh and keeps them hidden after a failed read',async()=>{
 const late=pending<QueryResult<PrintAttentionPage>>(),read=vi.fn().mockResolvedValueOnce(ok()).mockReturnValueOnce(late.promise);render(<HomePrintAttention port={{printAttention:read}} openDetails={vi.fn()}/>);await screen.findByRole('button',{name:'ตรวจงานพิมพ์ J'});fireEvent.click(screen.getByRole('button',{name:'อ่านงานพิมพ์บนหน้าหลักใหม่'}));expect(screen.queryByRole('button',{name:'ตรวจงานพิมพ์ J'})).toBeNull();await act(async()=>late.resolve({kind:'unavailable',reason:'network'}));await screen.findByText('อ่านจำนวนงานพิมพ์ไม่ได้');expect(screen.queryByText('1')).toBeNull()
})
it('distinguishes observed empty from unsupported or unknown and never claims printer health',async()=>{
 const view=render(<HomePrintAttention port={{}} openDetails={vi.fn()}/>);expect(screen.getByText('ยังไม่เชื่อมต่อรายการงานพิมพ์')).toBeTruthy();view.rerender(<HomePrintAttention port={{printAttention:async()=>ok(page([]))}} openDetails={vi.fn()}/>);await screen.findByText('ไม่พบงานในหน้าที่อ่าน ไม่ใช่การยืนยันว่าเครื่องพิมพ์ทุกเครื่องปกติ');expect(screen.queryByRole('button',{name:/^ตรวจงานพิมพ์ /})).toBeNull()
})
it('opens original job detail in System, focuses the section and clears target explicitly',async()=>{
 const read=vi.fn(async()=>ok(page([item(),item('OTHER')])));render(<App client={{...createPreviewReadClient(),printAttention:read}}/>);await screen.findByRole('button',{name:/A04/});fireEvent.click(screen.getByRole('button',{name:'หน้าหลัก'}));fireEvent.click(await screen.findByRole('button',{name:'ตรวจงานพิมพ์ J'}));expect(screen.getByRole('heading',{name:'งานพิมพ์ที่ต้องตรวจสอบ'})).toBe(document.activeElement);await screen.findByRole('article',{name:'งานพิมพ์ J'});expect(screen.queryByRole('article',{name:'งานพิมพ์ OTHER'})).toBeNull();expect(read).toHaveBeenCalledTimes(2);fireEvent.click(screen.getByRole('button',{name:'ดูงานพิมพ์ทั้งหมด'}));expect(screen.getByRole('article',{name:'งานพิมพ์ OTHER'})).toBeTruthy();expect(read).toHaveBeenCalledTimes(2)
})
it.each(['requestId','tableSessionId','snapshotId','purpose'] as const)('does not substitute the same job ID with changed original %s',async key=>{
 const row=item(),changed={...row,[key]:key==='purpose'?'BillPreview':'FOREIGN'} as PrintAttentionItem;render(<PrintAttentionPanel port={{printAttention:async()=>ok(page([changed]))}} target={printAttentionTarget(row)}/>);await screen.findByText(/ไม่พบงานต้นทางที่ตรงกันในหน้าที่อ่าน/);expect(screen.queryByRole('article')).toBeNull();expect(screen.getByRole('complementary',{name:'งานพิมพ์ต้นทาง'}).textContent).toContain('J')
})
it('keeps missing targets page-scoped and reads the next cursor only on explicit request',async()=>{
 const first={...page([item('OTHER')]),totalCount:2,nextCursor:'NEXT'},read=vi.fn().mockResolvedValueOnce(ok(first)).mockResolvedValueOnce(ok({...page(),totalCount:2}));render(<PrintAttentionPanel port={{printAttention:read}} target={printAttentionTarget(item())}/>);await screen.findByText(/ไม่พบงานต้นทางที่ตรงกันในหน้าที่อ่าน/);expect(read).toHaveBeenCalledOnce();fireEvent.click(screen.getByRole('button',{name:'หน้าถัดไป'}));await screen.findByRole('article',{name:'งานพิมพ์ J'});expect(read.mock.calls[1][0]).toBe('NEXT')
})
it('ignores a late Home reader after source replacement',async()=>{
 const late=pending<QueryResult<PrintAttentionPage>>(),open=vi.fn(),view=render(<HomePrintAttention port={{printAttention:()=>late.promise}} openDetails={open}/>);view.rerender(<HomePrintAttention port={{printAttention:async()=>ok(page([item('NEW')]))}} openDetails={open}/>);await screen.findByRole('button',{name:'ตรวจงานพิมพ์ NEW'});await act(async()=>late.resolve(ok()));expect(screen.queryByRole('button',{name:'ตรวจงานพิมพ์ J'})).toBeNull()
})
it('does not carry the original print target into a replacement client or locked view',async()=>{
 const base=createPreviewReadClient(),port=async()=>ok(),view=render(<App client={{...base,printAttention:port}}/>);fireEvent.click(screen.getByRole('button',{name:'หน้าหลัก'}));fireEvent.click(await screen.findByRole('button',{name:'ตรวจงานพิมพ์ J'}));await screen.findByRole('article');view.rerender(<App client={{...base,printAttention:async()=>ok(page([item('NEW')]))}}/>);expect(screen.queryByRole('complementary',{name:'งานพิมพ์ต้นทาง'})).toBeNull();fireEvent.click(screen.getByRole('button',{name:'ล็อกหน้าจอ'}));expect(screen.queryByText(/Print Job ต้นทาง/)).toBeNull()
})
it('generic details navigation clears a retained target',async()=>{
 render(<App client={{...createPreviewReadClient(),printAttention:async()=>ok(page([item(),item('OTHER')]))}}/>);fireEvent.click(screen.getByRole('button',{name:'หน้าหลัก'}));fireEvent.click(await screen.findByRole('button',{name:'ตรวจงานพิมพ์ J'}));await screen.findByRole('article');fireEvent.click(screen.getByRole('button',{name:'หน้าหลัก'}));fireEvent.click(await screen.findByRole('button',{name:'เปิดรายละเอียดงานพิมพ์'}));await screen.findByRole('article',{name:'งานพิมพ์ OTHER'});expect(screen.queryByRole('complementary',{name:'งานพิมพ์ต้นทาง'})).toBeNull()
})
