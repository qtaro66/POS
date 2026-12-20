import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import App from '../App.tsx'
import { createPreviewReadClient } from '../ordering/preview.ts'
import { createOrderingClient } from '../api/orderingClient.ts'
import type { OrderingReadClient } from '../ordering/readController.ts'
import { CurrentOperator } from './CurrentOperator.tsx'
import { currentOperator } from './currentOperator.ts'

const scope={serviceOrigin:'https://branch.example',branchId:'B',deviceId:'PRIVATE-DEVICE'}
function client(employeeId='E'):OrderingReadClient { return {...createPreviewReadClient(),scope,employeeId} }
function pending<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(r=>{resolve=r});return{promise,resolve}}
it('uses the existing client identity getter without a request, name inference or extra identity fields',()=>{
 const fetch=vi.fn<typeof globalThis.fetch>(),port=createOrderingClient({...scope,employeeId:'E',deviceCredential:'synthetic',employeeSessionToken:'synthetic'},{fetch})
 const value=currentOperator(port,false);expect(value).toEqual({kind:'Known',employeeId:'E',branchId:'B'});expect(Object.isFrozen(value)).toBe(true);expect(fetch).not.toHaveBeenCalled()
 expect(JSON.stringify(value)).not.toMatch(/PRIVATE|device|credential|token|session|serviceOrigin|displayName/)
})
it.each(['missingEmployee','missingScope','emptyEmployee','paddedEmployee','controlEmployee','dotEmployee','longEmployee','emptyBranch','paddedBranch','controlBranch','dotBranch','longBranch','unreadable'])('shows unknown for %s and never invents another employee',mode=>{
 const port=client();if(mode==='missingEmployee')Reflect.deleteProperty(port,'employeeId');if(mode==='missingScope')delete port.scope
 if(mode==='emptyEmployee')Object.assign(port,{employeeId:''});if(mode==='paddedEmployee')Object.assign(port,{employeeId:' E '});if(mode==='controlEmployee')Object.assign(port,{employeeId:'E\n'});if(mode==='dotEmployee')Object.assign(port,{employeeId:'.'});if(mode==='longEmployee')Object.assign(port,{employeeId:'E'.repeat(129)})
 if(mode==='emptyBranch')port.scope={...scope,branchId:''};if(mode==='paddedBranch')port.scope={...scope,branchId:' B '};if(mode==='controlBranch')port.scope={...scope,branchId:'B\n'};if(mode==='dotBranch')port.scope={...scope,branchId:'..'};if(mode==='longBranch')port.scope={...scope,branchId:'B'.repeat(129)}
 if(mode==='unreadable')Object.defineProperty(port,'employeeId',{get(){throw new Error('unavailable')}})
 expect(currentOperator(port,false)).toEqual({kind:'Unknown'});render(<CurrentOperator client={port} preview={false}/>);expect(screen.getByText('ยังไม่ทราบพนักงานปัจจุบัน')).toBeTruthy();expect(screen.queryByText('E',{exact:true})).toBeNull()
})
it('marks preview explicitly even if a synthetic scope exists, without reading private getters',()=>{
 const port=client();Object.defineProperty(port,'employeeId',{get(){throw new Error('must not read')}})
 expect(currentOperator(port,true)).toEqual({kind:'Preview'});render(<CurrentOperator client={port} preview/>);expect(screen.getByText('โหมดตัวอย่าง · ไม่มีพนักงานล็อกอิน')).toBeTruthy();expect(screen.queryByText(/สาขาที่ล็อกอิน/)).toBeNull()
})
it('copies the old observation and immediately replaces or clears it on the next render',()=>{
 const port=client(),old=currentOperator(port,false),view=render(<CurrentOperator client={port} preview={false}/>);expect(screen.getByText('E',{exact:true})).toBeTruthy()
 Object.assign(port,{employeeId:'NEW'});port.scope={...scope,branchId:'OTHER'};view.rerender(<CurrentOperator client={port} preview={false}/>);expect(screen.queryByText('E',{exact:true})).toBeNull();expect(screen.getByText('NEW')).toBeTruthy();expect(screen.getByText('OTHER')).toBeTruthy();expect(old).toEqual({kind:'Known',employeeId:'E',branchId:'B'})
 view.rerender(<CurrentOperator client={createPreviewReadClient()} preview={false}/>);expect(screen.getByText('ยังไม่ทราบพนักงานปัจจุบัน')).toBeTruthy();expect(screen.queryByText('NEW')).toBeNull()
})
it('escapes identity text and never reads or serializes private client properties',()=>{
 const port=client('<script>%_');Object.defineProperty(port,'deviceCredential',{get(){throw new Error('private')}});Object.defineProperty(port,'employeeSessionToken',{get(){throw new Error('private')}})
 render(<CurrentOperator client={port} preview={false}/>);expect(screen.getByText('<script>%_',{exact:true})).toBeTruthy();expect(document.querySelector('script')).toBeNull();expect(document.body.textContent).not.toContain('PRIVATE-DEVICE')
})
it('keeps the original identity on every shell page and Home, independent of failed data reads',async()=>{
 const port={...client(),activeTables:vi.fn<OrderingReadClient['activeTables']>().mockResolvedValue({kind:'unavailable',reason:'network'})};render(<App client={port}/>);
 for(const name of ['หน้าหลัก','โต๊ะ','ประวัติธุรกรรม','ร้านและกะ','รายงานปิด','สถานะระบบ']){fireEvent.click(screen.getByRole('button',{name}));expect(within(screen.getByLabelText('พนักงานบนแถบหลัก')).getByText('E',{exact:true})).toBeTruthy()}
 fireEvent.click(screen.getByRole('button',{name:'หน้าหลัก'}));expect(within(screen.getByRole('region',{name:'พนักงานปัจจุบัน'})).getByText('E',{exact:true})).toBeTruthy();await screen.findByText('อ่านงานชำระเงินไม่ได้ จำนวนยังไม่ทราบ')
})
it('removes operator and operational panels on lock without issuing a payment/lifecycle command',async()=>{
 const port=client(),onLock=vi.fn();render(<App client={port} onLock={onLock}/>);fireEvent.click(screen.getByRole('button',{name:'หน้าหลัก'}));await screen.findByRole('region',{name:'พนักงานปัจจุบัน'})
 fireEvent.click(screen.getByRole('button',{name:'ล็อกหน้าจอ'}));expect(onLock).toHaveBeenCalledOnce();expect(screen.queryByLabelText('พนักงานบนแถบหลัก')).toBeNull();expect(screen.queryByRole('region',{name:'พนักงานปัจจุบัน'})).toBeNull();expect(screen.queryByText('E',{exact:true})).toBeNull();expect(screen.queryByRole('button',{name:'โต๊ะ'})).toBeNull()
})
it('replaces current identity immediately while a late previous-client data request remains unresolved',async()=>{
 const late=pending<Awaited<ReturnType<OrderingReadClient['activeTables']>>>(),old={...client('OLD'),activeTables:()=>late.promise},next=client('NEW'),view=render(<App client={old}/>);
 fireEvent.click(screen.getByRole('button',{name:'หน้าหลัก'}));expect(within(screen.getByRole('region',{name:'พนักงานปัจจุบัน'})).getByText('OLD')).toBeTruthy()
 view.rerender(<App client={next}/>);expect(screen.queryByText('OLD',{exact:true})).toBeNull();expect(within(screen.getByLabelText('พนักงานบนแถบหลัก')).getByText('NEW')).toBeTruthy()
 await act(async()=>{late.resolve({kind:'ok',value:{schemaVersion:1,includesAvailableTables:false,sessions:[]}})});expect(screen.queryByText('OLD',{exact:true})).toBeNull()
})
