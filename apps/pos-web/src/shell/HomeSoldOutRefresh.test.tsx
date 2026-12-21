import { act, fireEvent, render, screen, within, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import App from '../App.tsx'
import { createPreviewReadClient } from '../ordering/preview.ts'
import type { OrderingReadClient } from '../ordering/readController.ts'
import type { SoldOutPage } from '../api/soldOutContracts.ts'
import { HomeSoldOut } from './HomeSoldOut.tsx'

type Read=NonNullable<OrderingReadClient['soldOut']>
type Adjust=NonNullable<OrderingReadClient['adjustSoldOut']>
const row=(id:string)=>({sellableItemId:id,displayName:id,stationId:'KITCHEN',changedByEmployeeId:'ORIGINAL',changedAt:'2026-11-03T00:00:00Z'})
const page=(id='OLD'):SoldOutPage=>({totalCount:1,nextOffset:null,items:[row(id)]})
const ok=(value:SoldOutPage)=>({kind:'ok' as const,value})
function pending<T>(){let resolve!:(v:T)=>void;const promise=new Promise<T>(r=>{resolve=r});return{promise,resolve}}
function dialog(container:HTMLElement){const d=container.querySelector('dialog')!;d.showModal=()=>{d.open=true};d.close=()=>{d.open=false};return d}
const expand=()=>fireEvent.click(screen.getByRole('button',{name:'ดูรายการ Sold Out ทั้งหมด'}))

it('primary Home refresh rereads Sold Out without submitting an adjustment',async()=>{
 const read=vi.fn<Read>().mockResolvedValue(ok(page())),adjust=vi.fn<Adjust>()
 render(<App client={{...createPreviewReadClient(),soldOut:read,adjustSoldOut:adjust}}/>);await screen.findByRole('button',{name:/A04/});fireEvent.click(screen.getByRole('button',{name:'หน้าหลัก'}));await screen.findByText('OLD');read.mockClear()
 fireEvent.click(screen.getByRole('button',{name:'อ่านสรุปหน้าหลักใหม่'}));await waitFor(()=>expect(read.mock.calls.length).toBeGreaterThan(0));await screen.findByText('OLD');expect(adjust).not.toHaveBeenCalled()
})
it('changed observation hides old values synchronously and aborts the old read',async()=>{
 const late=pending<Awaited<ReturnType<Read>>>(),read=vi.fn<Read>().mockResolvedValueOnce(ok(page())).mockReturnValue(late.promise),view=render(<HomeSoldOut read={read} observation={0}/>);await screen.findByText('OLD');const signal=read.mock.calls[0][2]!
 view.rerender(<HomeSoldOut read={read} observation={1}/>);expect(screen.queryByText('OLD')).toBeNull();expect(screen.getByText('กำลังอ่านรายการ Sold Out')).toBeTruthy();expect(signal.aborted).toBe(true)
 await act(async()=>late.resolve(ok(page('NEW'))));await screen.findByText('NEW')
})
it('a superseded same-reader observation cannot restore a late page',async()=>{
 const late=pending<Awaited<ReturnType<Read>>>(),read=vi.fn<Read>().mockReturnValueOnce(late.promise).mockResolvedValue(ok(page('NEW'))),view=render(<HomeSoldOut read={read} observation={0}/>);const signal=read.mock.calls[0][2]!
 view.rerender(<HomeSoldOut read={read} observation={1}/>);await screen.findByText('NEW');expect(signal.aborted).toBe(true);await act(async()=>late.resolve(ok(page('STALE'))));expect(screen.queryByText('STALE')).toBeNull()
})
it('an unchanged observation does not poll or reread',async()=>{
 const read=vi.fn<Read>().mockResolvedValue(ok(page())),observation={},view=render(<HomeSoldOut read={read} observation={observation}/>);await screen.findByText('OLD');view.rerender(<HomeSoldOut read={read} observation={observation}/>);expect(read).toHaveBeenCalledOnce()
})
it('refresh preserves search/item drafts and the explicit original confirmation target',async()=>{
 const read=vi.fn<Read>().mockResolvedValue(ok(page())),adjust=vi.fn<Adjust>().mockResolvedValue('Applied'),view=render(<HomeSoldOut read={read} adjust={adjust} observation={0}/>),d=dialog(view.container);expand();await screen.findByRole('button',{name:'ยกเลิก Sold Out OLD'})
 fireEvent.change(screen.getByLabelText('ชื่อเมนูหรือรหัสสินค้า'),{target:{value:'search draft'}});fireEvent.change(screen.getByLabelText('รหัสสินค้าที่จะตั้ง Sold Out'),{target:{value:'item draft'}});fireEvent.click(screen.getByRole('button',{name:'ยกเลิก Sold Out OLD'}));expect(d.open).toBe(true)
 read.mockResolvedValue(ok(page('NEW')));view.rerender(<HomeSoldOut read={read} adjust={adjust} observation={1}/>);await screen.findByRole('button',{name:'ยกเลิก Sold Out NEW'});expect(view.container.querySelector('dialog')).toBe(d);expect(d.open).toBe(true);expect((screen.getByLabelText('ชื่อเมนูหรือรหัสสินค้า') as HTMLInputElement).value).toBe('search draft');expect((screen.getByLabelText('รหัสสินค้าที่จะตั้ง Sold Out') as HTMLInputElement).value).toBe('item draft');expect(adjust).not.toHaveBeenCalled()
 fireEvent.click(within(d).getByRole('button',{name:'ยืนยันยกเลิก Sold Out'}));await screen.findByText('บันทึก Sold Out แล้ว');expect(adjust.mock.calls[0][0]).toMatchObject({sellableItemId:'OLD',expectedSoldOut:true,soldOut:false})
})
it('refresh keeps an in-flight adjustment attached with its mutex and does not abort or replay it',async()=>{
 const read=vi.fn<Read>().mockResolvedValue(ok(page())),late=pending<Awaited<ReturnType<Adjust>>>(),adjust=vi.fn<Adjust>().mockReturnValue(late.promise),view=render(<HomeSoldOut read={read} adjust={adjust} observation={0}/>);expand();await screen.findByRole('button',{name:'ยกเลิก Sold Out OLD'});fireEvent.change(screen.getByLabelText('รหัสสินค้าที่จะตั้ง Sold Out'),{target:{value:'OTHER'}});fireEvent.click(screen.getByRole('button',{name:'ตั้ง Sold Out'}));const signal=adjust.mock.calls[0][1]!
 view.rerender(<HomeSoldOut read={read} adjust={adjust} observation={1}/>);await screen.findByText('กำลังบันทึก Sold Out');expect(signal.aborted).toBe(false);const b=screen.getByRole('button',{name:'ตั้ง Sold Out'});expect((b as HTMLButtonElement).disabled).toBe(true);fireEvent.click(b);expect(adjust).toHaveBeenCalledOnce();await act(async()=>late.resolve('Applied'));await screen.findByText('บันทึก Sold Out แล้ว');expect(adjust).toHaveBeenCalledOnce()
})
it('refresh retains an uncertain operation for explicit identical manual retry only',async()=>{
 const read=vi.fn<Read>().mockResolvedValue(ok(page())),adjust=vi.fn<Adjust>().mockResolvedValueOnce('Unknown').mockResolvedValue('Replayed'),view=render(<HomeSoldOut read={read} adjust={adjust} observation={0}/>);expand();fireEvent.change(screen.getByLabelText('รหัสสินค้าที่จะตั้ง Sold Out'),{target:{value:'OTHER'}});fireEvent.click(screen.getByRole('button',{name:'ตั้ง Sold Out'}));await screen.findByRole('button',{name:'ลองคำขอเดิมอีกครั้ง'});const original=adjust.mock.calls[0][0]
 view.rerender(<HomeSoldOut read={read} adjust={adjust} observation={1}/>);await screen.findByText('OLD');expect(adjust).toHaveBeenCalledOnce();fireEvent.click(screen.getByRole('button',{name:'ลองคำขอเดิมอีกครั้ง'}));await screen.findByText('ระบบเคยบันทึกคำขอนี้แล้ว');expect(adjust.mock.calls[1][0]).toEqual(original)
})
it.each(['unavailable','throws','malformed'] as const)('refresh %s is unknown rather than the previous count or zero',async mode=>{
 const read=vi.fn<Read>().mockResolvedValueOnce(ok(page())),view=render(<HomeSoldOut read={read} observation={0}/>);await screen.findByText('OLD')
 if(mode==='throws')read.mockRejectedValue(new Error('offline'));else if(mode==='unavailable')read.mockResolvedValue({kind:'unavailable',reason:'network'});else read.mockResolvedValue(ok({...page(),items:[{...row('BAD'),changedByEmployeeId:''}]}))
 view.rerender(<HomeSoldOut read={read} observation={1}/>);await screen.findByText('อ่านรายการ Sold Out ไม่ได้');expect(screen.queryByText('OLD')).toBeNull();expect(screen.queryByText('ทั้งหมด 0 รายการ')).toBeNull()
})
it('refresh retains the applied search and current page without inferring a new offset',async()=>{
 const first={totalCount:26,nextOffset:25,items:Array.from({length:25},(_,i)=>row('ITEM-'+i))},read=vi.fn<Read>().mockImplementation(async(_s,offset)=>ok(offset===25?{totalCount:26,nextOffset:null,items:[row('LAST')]}:first)),view=render(<HomeSoldOut read={read} observation={0}/>);expand();fireEvent.change(screen.getByLabelText('ชื่อเมนูหรือรหัสสินค้า'),{target:{value:'ITEM'}});fireEvent.click(screen.getByRole('button',{name:'ค้นหา Sold Out'}));fireEvent.click(await screen.findByRole('button',{name:'Sold Out หน้าถัดไป'}));await screen.findByText('LAST');read.mockClear()
 view.rerender(<HomeSoldOut read={read} observation={1}/>);await screen.findByText('LAST');expect(read.mock.calls[0].slice(0,2)).toEqual(['ITEM',25]);expect(screen.getByRole('button',{name:'Sold Out หน้าก่อนหน้า'})).toBeTruthy()
})
it('Sold Out remains independently readable when primary Home table refresh fails',async()=>{
 const client=createPreviewReadClient(),activeTables=vi.fn(client.activeTables),read=vi.fn<Read>().mockResolvedValue(ok(page()));render(<App client={{...client,activeTables,soldOut:read}}/>);await screen.findByRole('button',{name:/A04/});fireEvent.click(screen.getByRole('button',{name:'หน้าหลัก'}));await screen.findByText('OLD');read.mockClear();activeTables.mockResolvedValueOnce({kind:'unavailable',reason:'network'})
 fireEvent.click(screen.getByRole('button',{name:'อ่านสรุปหน้าหลักใหม่'}));await screen.findByText('อ่านงานชำระเงินไม่ได้ จำนวนยังไม่ทราบ');expect(read.mock.calls.length).toBeGreaterThan(0);await screen.findByText('OLD')
})
it('removing the read port during refresh hides old evidence and cancels its read',async()=>{
 const late=pending<Awaited<ReturnType<Read>>>(),read=vi.fn<Read>().mockReturnValue(late.promise),view=render(<HomeSoldOut read={read} observation={0}/>);const signal=read.mock.calls[0][2]!
 view.rerender(<HomeSoldOut observation={1}/>);expect(signal.aborted).toBe(true);expect(screen.getByText('ยังไม่เชื่อมต่อรายการ Sold Out')).toBeTruthy();await act(async()=>late.resolve(ok(page())));expect(screen.queryByText('OLD')).toBeNull()
})
