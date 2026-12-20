import { useState } from 'react'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { floorPlanStatuses, parseFloorPlan, type FloorPlanStatus } from '../api/floorPlanContracts.ts'
import { createOrderingClient } from '../api/orderingClient.ts'
import { HomeFloorPlan, RegisteredFloorPlan } from './RegisteredFloorPlan.tsx'
import type { OrderingReadClient } from '../ordering/readController.ts'
import App from '../App.tsx'
import { createPreviewReadClient } from '../ordering/preview.ts'
type Read = NonNullable<OrderingReadClient['floorPlan']>
const table = (id = 'A01', status: FloorPlanStatus = 'Available', zone: string | null = 'Main') => ({ tableId: id, displayName: 'Name ' + id, zone, status, tableSessionId: status === 'Available' ? null : 'S-' + id, tableVersion: status === 'Available' ? null : 2 })
const raw = (tables = [table(), table('A02','Ordering'),table('LEGACY','PartiallyPaid',null)]) => ({ schemaVersion: 1, masterDataVersion: 'V1', tables })
const identity = { serviceOrigin: 'https://branch.example', branchId: 'B', employeeId: 'E', deviceId: 'D', deviceCredential: 'synthetic', employeeSessionToken: 'synthetic' }
const response = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
const ok = (value = raw()) => ({ kind: 'ok' as const, value: parseFloorPlan(value) })
function Roster({ read, observation = 0 }: { read: Read; observation?: unknown }) { const [status,setStatus] = useState<FloorPlanStatus>(); return <RegisteredFloorPlan read={read} observation={observation} status={status} onStatus={setStatus} /> }
function pending<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r }); return { promise, resolve } }
it('detaches and freezes one complete empty or occupied Branch floor snapshot without inferring missing tables', () => {
  const input = raw(floorPlanStatuses.map((s,i) => table('T'+i,s))), parsed = parseFloorPlan(input)
  expect(parsed.tables).toHaveLength(5); expect(Object.isFrozen(parsed) && Object.isFrozen(parsed.tables) && parsed.tables.every(Object.isFrozen)).toBe(true)
  input.tables[0].displayName='CHANGED'; expect(parsed.tables[0].displayName).not.toBe('CHANGED'); expect(parseFloorPlan(raw([])).tables).toHaveLength(0)
})
it.each(['unknownStatus','availableSession','availableVersion','occupiedSession','occupiedVersion','duplicateTable','duplicateSession','extraRoot','extraTable','invalidZone','invalidName','invalidVersion','invalidRegistry'])('rejects %s without claiming any availability', mode => {
  const v = raw() as ReturnType<typeof raw> & Record<string,unknown>
  if(mode==='unknownStatus') (v.tables[0] as unknown as Record<string,unknown>).status='Closed'
  if(mode==='availableSession') v.tables[0].tableSessionId='S'
  if(mode==='availableVersion') v.tables[0].tableVersion=1
  if(mode==='occupiedSession') v.tables[1].tableSessionId=null
  if(mode==='occupiedVersion') v.tables[1].tableVersion=0
  if(mode==='duplicateTable') v.tables.push({...v.tables[0]})
  if(mode==='duplicateSession') v.tables[2].tableSessionId=v.tables[1].tableSessionId
  if(mode==='extraRoot') v.private='secret'
  if(mode==='extraTable') Object.assign(v.tables[0],{private:'secret'})
  if(mode==='invalidZone') v.tables[0].zone=' padded '
  if(mode==='invalidName') v.tables[0].displayName='\n'
  if(mode==='invalidVersion') v.tables[1].tableVersion=Number.MAX_SAFE_INTEGER+1
  if(mode==='invalidRegistry') v.masterDataVersion=''
  expect(()=>parseFloorPlan(v)).toThrow()
})
it('uses only authenticated GET /floor-plan with no query/body/PIN and fails closed on unavailable or invalid evidence', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(response(raw())).mockResolvedValueOnce(response({...raw(),private:'hidden'})).mockResolvedValueOnce(new Response('',{status:503})).mockRejectedValueOnce(new Error('offline'))
  const client=createOrderingClient(identity,{fetch}); expect((await client.floorPlan()).kind).toBe('ok'); expect((await client.floorPlan()).kind).toBe('unavailable'); expect((await client.floorPlan()).kind).toBe('unavailable'); expect((await client.floorPlan()).kind).toBe('unavailable')
  for(const[url,init]of fetch.mock.calls){expect(new URL(String(url)).pathname.endsWith('/floor-plan')).toBe(true);expect(new URL(String(url)).search).toBe('');expect(init?.method).toBe('GET');expect(init?.body).toBeUndefined();expect(JSON.stringify(init)).not.toContain('pin')}
})
it('shows counts for every status from one snapshot and routes Available without issuing a command', async () => {
  const read=vi.fn<Read>().mockResolvedValue(ok(raw(floorPlanStatuses.map((s,i)=>table('T'+i,s))))),open=vi.fn()
  render(<HomeFloorPlan read={read} observation={0} openTables={open}/>);await screen.findByText(/ทะเบียนโต๊ะรุ่น V1/)
  expect(screen.getAllByRole('definition').map(n=>n.textContent)).toEqual(['1','1','1','1','1']);fireEvent.click(screen.getByRole('button',{name:'ดูโต๊ะว่าง'}));expect(open).toHaveBeenCalledWith('Available');expect(read).toHaveBeenCalledTimes(1)
})
it('distinguishes a confirmed empty floor plan from an unavailable refresh', async () => {
  const read=vi.fn<Read>().mockResolvedValueOnce(ok(raw([]))).mockResolvedValueOnce({kind:'unavailable',reason:'network'})
  render(<HomeFloorPlan read={read} observation={0} openTables={vi.fn()}/>);await screen.findByText(/ทะเบียนโต๊ะรุ่น V1/);expect(screen.getAllByRole('definition').map(n=>n.textContent)).toEqual(['0','0','0','0','0']);fireEvent.click(screen.getByRole('button',{name:'อ่านผังโต๊ะใหม่'}));await screen.findByText('อ่านผังโต๊ะไม่ได้ จำนวนโต๊ะยังไม่ทราบ');expect(screen.getAllByRole('definition').every(n=>n.textContent==='ยังไม่ทราบ')).toBe(true);expect(screen.queryByRole('button',{name:'ดูโต๊ะว่าง'})).toBeNull()
})
it('filters the complete recorded roster by exact zone/status and literal ID or name, then clears explicitly', async () => {
  const value=raw([table(),table('A02','Ordering'),{...table('X','Available',null),displayName:'%_ <script>'}]),read=vi.fn<Read>().mockResolvedValue(ok(value))
  render(<Roster read={read}/>);await screen.findByText(/พบ 3 จาก 3 โต๊ะ/)
  fireEvent.change(screen.getByLabelText('สถานะในผังโต๊ะ'),{target:{value:'Available'}});await screen.findByText(/พบ 2 จาก 3 โต๊ะ/)
  fireEvent.change(screen.getByLabelText('โซนของโต๊ะ'),{target:{value:'none'}});await screen.findByText(/พบ 1 จาก 3 โต๊ะ/)
  fireEvent.change(screen.getByLabelText('ค้นรหัสหรือชื่อโต๊ะ'),{target:{value:'%_'}});expect(screen.getByText('%_ <script>')).toBeTruthy();expect(document.querySelector('script')).toBeNull()
  fireEvent.change(screen.getByLabelText('ค้นรหัสหรือชื่อโต๊ะ'),{target:{value:'NOTFOUND'}});expect(screen.getByText('ไม่พบโต๊ะตามเงื่อนไขผังโต๊ะ')).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{name:'ล้างตัวกรองผังโต๊ะ'}));await screen.findByText(/พบ 3 จาก 3 โต๊ะ/);expect(read).toHaveBeenCalledTimes(1);expect(screen.queryByRole('button',{name:/เปิดโต๊ะ /})).toBeNull()
})
it('keeps a removed zone visibly selected instead of broadening when registry publication changes', async () => {
  const read=vi.fn<Read>().mockResolvedValueOnce(ok()).mockResolvedValueOnce(ok({...raw([table('NEW','Available','New zone')]),masterDataVersion:'V2'}))
  render(<Roster read={read}/>);await screen.findByText(/พบ 3 จาก 3 โต๊ะ/);fireEvent.change(screen.getByLabelText('โซนของโต๊ะ'),{target:{value:'zone:Main'}});fireEvent.click(screen.getByRole('button',{name:'อ่านผังโต๊ะใหม่'}));await screen.findByText(/ทะเบียนโต๊ะรุ่น V2/);expect(screen.getByRole('option',{name:'โซนเดิมไม่มีในผังล่าสุด'})).toBeTruthy();expect(screen.getByText('ไม่พบโต๊ะตามเงื่อนไขผังโต๊ะ')).toBeTruthy()
})
it('hides prior-owner rows and query immediately and ignores its late result after reader replacement', async () => {
  const old=pending<Awaited<ReturnType<Read>>>(),next=pending<Awaited<ReturnType<Read>>>(),read=vi.fn<Read>().mockReturnValueOnce(Promise.resolve(ok())).mockReturnValueOnce(old.promise),other=vi.fn<Read>().mockReturnValue(next.promise)
  const view=render(<Roster read={read}/>);await screen.findByText('Name A01');fireEvent.change(screen.getByLabelText('ค้นรหัสหรือชื่อโต๊ะ'),{target:{value:'A01'}});fireEvent.click(screen.getByRole('button',{name:'อ่านผังโต๊ะใหม่'}));const signal=read.mock.calls.at(-1)![0]!
  view.rerender(<Roster read={other}/>);expect(screen.queryByText('Name A01')).toBeNull();expect((screen.getByLabelText('ค้นรหัสหรือชื่อโต๊ะ') as HTMLInputElement).value).toBe('');expect(signal.aborted).toBe(true)
  await act(async()=>{old.resolve(ok());next.resolve(ok(raw([table('NEW')])))});await screen.findByText('Name NEW');expect(screen.queryByText('Name A01')).toBeNull()
})
it('invalidates an old observation while a new active-table observation is pending', async () => {
  const late=pending<Awaited<ReturnType<Read>>>(),read=vi.fn<Read>().mockReturnValueOnce(late.promise).mockResolvedValueOnce(ok(raw([table('NEW')]))),view=render(<HomeFloorPlan read={read} observation={0} openTables={vi.fn()}/>)
  const signal=read.mock.calls[0][0]!;view.rerender(<HomeFloorPlan read={read} observation={1} openTables={vi.fn()}/>);await screen.findByText(/ทะเบียนโต๊ะรุ่น V1/);expect(signal.aborted).toBe(true);await act(async()=>{late.resolve(ok())});expect(screen.getAllByRole('definition').map(n=>n.textContent)).toEqual(['1','0','0','0','0'])
})
it('routes Home Available to the recorded roster while preserving the original active-session selection workflow', async () => {
  const base=createPreviewReadClient(),floorPlan=vi.fn<Read>().mockResolvedValue(ok(raw([table(),table('A04','Ordering')]))),detail=vi.fn(base.sessionDetail)
  render(<App client={{...base,floorPlan,sessionDetail:detail}}/>);await screen.findByRole('button',{name:/A04/});fireEvent.click(screen.getByRole('button',{name:'หน้าหลัก'}));const home=within(screen.getByRole('main',{name:'หน้าหลัก'}));await home.findByRole('button',{name:'ดูโต๊ะว่าง'});fireEvent.click(home.getByRole('button',{name:'ดูโต๊ะว่าง'}));const roster=within(screen.getByRole('region',{name:'ผังโต๊ะของสาขา'}));await roster.findByText(/พบ 1 จาก 2 โต๊ะ/);expect((roster.getByLabelText('สถานะในผังโต๊ะ') as HTMLSelectElement).value).toBe('Available');expect(detail).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:/A04/}));await vi.waitFor(()=>expect(detail).toHaveBeenCalled())
})
