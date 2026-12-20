import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { OrderingReadClient } from '../ordering/readController.ts'
import { HomeSoldOut } from './HomeSoldOut.tsx'
import App from '../App.tsx'
import { createPreviewReadClient } from '../ordering/preview.ts'
import { parseSoldOutPage, type SoldOutPage } from '../api/soldOutContracts.ts'

type Read=NonNullable<OrderingReadClient['soldOut']>
type Adjust=NonNullable<OrderingReadClient['adjustSoldOut']>
const row=(id='OLD')=>({sellableItemId:id,displayName:id,stationId:'KITCHEN',changedByEmployeeId:'ORIGINAL',changedAt:'2026-11-03T00:00:00Z'})
const page=(id='OLD'):SoldOutPage=>({totalCount:1,nextOffset:null,items:[row(id)]})
const wire=()=>({schemaVersion:1,totalCount:1,nextOffset:null as number|null,items:[row()]})
function pending<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(r=>{resolve=r});return{promise,resolve}}
function dialogs(container:HTMLElement){const d=container.querySelector('dialog')!;d.showModal=()=>{d.open=true};d.close=()=>{d.open=false};return d}
it.each(['read','adjust'])('clears all old drafts, filters and confirmation synchronously when %s ownership changes',async mode=>{
 const read=vi.fn<Read>().mockResolvedValue({kind:'ok',value:page()}),other=vi.fn<Read>().mockResolvedValue({kind:'ok',value:page('NEW')}),adjust=vi.fn<Adjust>(),next=vi.fn<Adjust>()
 const view=render(<HomeSoldOut read={read} adjust={adjust}/>);const old=dialogs(view.container)
 fireEvent.click(screen.getByRole('button',{name:'ดูรายการ Sold Out ทั้งหมด'}));await screen.findByRole('button',{name:'ยกเลิก Sold Out OLD'})
 fireEvent.change(screen.getByLabelText('ชื่อเมนูหรือรหัสสินค้า'),{target:{value:'old filter'}});fireEvent.change(screen.getByLabelText('รหัสสินค้าที่จะตั้ง Sold Out'),{target:{value:'OLD-DRAFT'}})
 fireEvent.click(screen.getByRole('button',{name:'ยกเลิก Sold Out OLD'}));expect(old.open).toBe(true)
 view.rerender(<HomeSoldOut read={mode==='read'?other:read} adjust={mode==='adjust'?next:adjust}/>);
 expect(view.container.querySelector('dialog')?.open).toBe(false);expect(screen.queryByLabelText('รหัสสินค้าที่จะตั้ง Sold Out')).toBeNull();expect(screen.getByRole('button',{name:'ดูรายการ Sold Out ทั้งหมด'})).toBeTruthy();expect(adjust).not.toHaveBeenCalled();expect(next).not.toHaveBeenCalled()
})
it('detaches and freezes selected fields only, retaining original employee/time and removing private extras',()=>{
 const raw=wire();Object.assign(raw,{private:'PRIVATE'});Object.assign(raw.items[0],{token:'TOKEN'});const saved=parseSoldOutPage(raw,0)!
 expect(Object.isFrozen(saved)&&Object.isFrozen(saved.items)&&saved.items.every(Object.isFrozen)).toBe(true);expect(JSON.stringify(saved)).not.toMatch(/PRIVATE|TOKEN/)
 raw.items[0].changedByEmployeeId='NEW';expect(saved.items[0].changedByEmployeeId).toBe('ORIGINAL');expect(saved.items[0].changedAt).toBe('2026-11-03T00:00:00Z')
})
it.each(['item','employee','station','utc','duplicate','count','size','next','negativeOffset','fractionOffset','unsafeOffset'])('rejects whole %s observations',mode=>{
 const v=wire();let offset=0
 if(mode==='item')v.items[0].sellableItemId=' padded ';if(mode==='employee')v.items[0].changedByEmployeeId='';if(mode==='station')v.items[0].stationId='\n';if(mode==='utc')v.items[0].changedAt='2026-11-03T00:00:00+07:00'
 if(mode==='duplicate'){v.items.push({...v.items[0]});v.totalCount=2}if(mode==='count')v.totalCount=Number.MAX_SAFE_INTEGER+1;if(mode==='size')v.totalCount=2;if(mode==='next')v.nextOffset=1
 if(mode==='negativeOffset')offset=-1;if(mode==='fractionOffset')offset=.5;if(mode==='unsafeOffset')offset=Number.MAX_SAFE_INTEGER+1
 expect(parseSoldOutPage(v,offset)).toBeNull()
})
it('keeps valid empty, removed-name/station and beyond-end pages explicit without inferring stock',()=>{
 expect(parseSoldOutPage({schemaVersion:1,totalCount:0,nextOffset:null,items:[]},0)?.totalCount).toBe(0)
 const v=wire();Object.assign(v.items[0],{displayName:null,stationId:null});expect(parseSoldOutPage(v,0)?.items[0].displayName).toBeNull()
 expect(parseSoldOutPage({schemaVersion:1,totalCount:2,nextOffset:null,items:[]},25)?.items).toEqual([])
})
it('discards a late previous-reader page and requires a new confirmation for the new item',async()=>{
 const late=pending<Awaited<ReturnType<Read>>>(),read=vi.fn<Read>().mockReturnValue(late.promise),next=vi.fn<Read>().mockResolvedValue({kind:'ok',value:page('NEW')}),adjust=vi.fn<Adjust>().mockResolvedValue('Applied')
 const view=render(<HomeSoldOut read={read} adjust={adjust}/>);const signal=read.mock.calls[0][2]!
 view.rerender(<HomeSoldOut read={next} adjust={adjust}/>);expect(signal.aborted).toBe(true);dialogs(view.container)
 await act(async()=>{late.resolve({kind:'ok',value:page()})});await screen.findByText('NEW');expect(screen.queryByText('OLD')).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'ดูรายการ Sold Out ทั้งหมด'}));await screen.findByRole('button',{name:'ยกเลิก Sold Out NEW'});fireEvent.click(screen.getByRole('button',{name:'ยกเลิก Sold Out NEW'}));expect(adjust).not.toHaveBeenCalled()
 fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'ยืนยันยกเลิก Sold Out'}));await screen.findByText('บันทึก Sold Out แล้ว');expect(adjust.mock.calls[0][0].sellableItemId).toBe('NEW')
})
it('aborts the old adjustment owner, hides pending/late outcomes and never retries against the new owner',async()=>{
 const read=vi.fn<Read>().mockResolvedValue({kind:'ok',value:{totalCount:0,nextOffset:null,items:[]}}),late=pending<Awaited<ReturnType<Adjust>>>(),adjust=vi.fn<Adjust>().mockReturnValue(late.promise),next=vi.fn<Adjust>()
 const view=render(<HomeSoldOut read={read} adjust={adjust}/>);fireEvent.click(screen.getByRole('button',{name:'ดูรายการ Sold Out ทั้งหมด'}));fireEvent.change(screen.getByLabelText('รหัสสินค้าที่จะตั้ง Sold Out'),{target:{value:'ITEM'}});fireEvent.click(screen.getByRole('button',{name:'ตั้ง Sold Out'}));const signal=adjust.mock.calls[0][1]!
 view.rerender(<HomeSoldOut read={read} adjust={next}/>);expect(signal.aborted).toBe(true);await act(async()=>{late.resolve('Applied')});expect(screen.queryByText('บันทึก Sold Out แล้ว')).toBeNull();expect(screen.queryByRole('button',{name:'ลองคำขอเดิมอีกครั้ง'})).toBeNull();expect(next).not.toHaveBeenCalled()
})
it('validates the observation again at the UI boundary and distinguishes unavailable from empty',async()=>{
 const v=page();Object.assign(v.items[0],{changedByEmployeeId:''});const read=vi.fn<Read>().mockResolvedValueOnce({kind:'ok',value:v}).mockResolvedValueOnce({kind:'ok',value:{totalCount:0,nextOffset:null,items:[]}})
 render(<HomeSoldOut read={read}/>);await screen.findByText('อ่านรายการ Sold Out ไม่ได้');expect(screen.queryByText('ทั้งหมด 0 รายการ')).toBeNull();fireEvent.click(screen.getByRole('button',{name:'อ่านรายการ Sold Out ใหม่'}));await screen.findByText('ทั้งหมด 0 รายการ')
})
it('locks through the existing App action from an open confirmation without clearing Sold Out',async()=>{
 const read=vi.fn<Read>().mockResolvedValue({kind:'ok',value:page()}),adjust=vi.fn<Adjust>(),onLock=vi.fn()
 const view=render(<App client={{...createPreviewReadClient(),soldOut:read,adjustSoldOut:adjust}} onLock={onLock}/>);fireEvent.click(screen.getByRole('button',{name:'หน้าหลัก'}));dialogs(view.container)
 fireEvent.click(screen.getByRole('button',{name:'ดูรายการ Sold Out ทั้งหมด'}));await screen.findByRole('button',{name:'ยกเลิก Sold Out OLD'});fireEvent.click(screen.getByRole('button',{name:'ยกเลิก Sold Out OLD'}))
 fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'ล็อกหน้าจอจากหน้าต่างยืนยัน'}));expect(onLock).toHaveBeenCalledOnce();expect(adjust).not.toHaveBeenCalled();expect(screen.queryByRole('dialog')).toBeNull();expect(screen.queryByRole('button',{name:'โต๊ะ'})).toBeNull()
})
