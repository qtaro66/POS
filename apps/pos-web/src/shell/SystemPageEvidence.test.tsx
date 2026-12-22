import { act, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { createOrderingPreview } from '../ordering/orderingPreview.ts'
import { createCloudReplayStatus, type CloudReplayPort } from './cloudReplayStatus.ts'
import { createPrinterInventory, type PrinterInventoryPort } from './printerInventory.ts'
import { CloudReplayPanel } from './CloudReplayPanel.tsx'
import { PrinterInventoryPanel } from './PrinterInventoryPanel.tsx'
import type { CloudReplayPage } from '../api/cloudReplayContracts.ts'
import type { PrinterInventoryPage } from '../api/printerInventoryContracts.ts'
import type { QueryResult } from '../api/orderingClient.ts'

type Kind='replay'|'inventory'
type Page=CloudReplayPage|PrinterInventoryPage
type Read=(after?:string,signal?:AbortSignal)=>Promise<QueryResult<Page>>
const ok=(value:Page)=>({kind:'ok' as const,value})
function controller(kind:Kind,read?:Read){return kind==='replay'?createCloudReplayStatus({cloudReplayStatus:read as CloudReplayPort['cloudReplayStatus']}):createPrinterInventory({printerInventory:read as PrinterInventoryPort['printerInventory']})}
async function source(kind:Kind,after?:string){const f=createOrderingPreview(),r=await(kind==='replay'?f.client.cloudReplayStatus(after):f.client.printerInventory(after));if(r.kind!=='ok')throw Error('Fixture unavailable');return structuredClone(r.value)}
function cursor(page:Page){return 'nextAfterSequence'in page?page.nextAfterSequence:page.nextAfterPrinterId}
function pending<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(r=>{resolve=r});return{promise,resolve}}

for(const kind of ['replay','inventory'] as const){
 it(kind+' detaches public fields and freezes state/page/rows and replay summary',async()=>{
  const raw=await source(kind),original=structuredClone(raw);Object.assign(raw,{private:'PRIVATE'});Object.assign(raw.items[0],{token:'SECRET'});if('summary'in raw)Object.assign(raw.summary,{private:'PRIVATE'})
  const c=controller(kind,async()=>ok(raw));await c.refresh();const s=c.getSnapshot(),p=s.page!;expect(s.phase).toBe('ready');expect(p).not.toBe(raw);expect(JSON.stringify(p)).not.toMatch(/PRIVATE|SECRET/);expect(Object.isFrozen(s)&&Object.isFrozen(p)&&Object.isFrozen(p.items)&&p.items.every(Object.isFrozen)).toBe(true);if('summary'in p)expect(Object.isFrozen(p.summary)).toBe(true)
  Object.assign(raw.items[0],{requestedAt:'INVALID',displayName:'CHANGED'});Object.assign(raw,{observedAt:'INVALID'});if('summary'in raw)Object.assign(raw.summary,{pendingCount:999});expect(p).toEqual(original)
 })
 it.each(['time','count','row','cursor'] as const)(kind+' rejects a complete malformed %s page',async mode=>{
  const raw=await source(kind);if(mode==='time')Object.assign(raw,{observedAt:'INVALID'});if(mode==='count'){if('summary'in raw)Object.assign(raw.summary,{pendingCount:-1});else Object.assign(raw,{activeCount:999})}if(mode==='row'){if('summary'in raw)Object.assign(raw.items[0],{hasLease:'yes'});else Object.assign(raw.items[0],{host:'user:secret@private'})}if(mode==='cursor')Object.assign(raw,'summary'in raw?{nextAfterSequence:'INVALID'}:{nextAfterPrinterId:'MISMATCH'})
  const c=controller(kind,async()=>ok(raw));await c.refresh();expect(c.getSnapshot().phase).toBe('unavailable');expect(c.getSnapshot().page).toBeNull()
 })
 it(kind+' rejects a repeated next page before a cursor can cycle',async()=>{
  const raw=await source(kind),read=vi.fn<Read>().mockResolvedValue(ok(raw)),c=controller(kind,read);await c.refresh();await c.next();expect(read.mock.calls[1][0]).toBe(cursor(raw));expect(c.getSnapshot().phase).toBe('unavailable');expect(c.getSnapshot().page).toBeNull();await c.next();expect(read).toHaveBeenCalledTimes(2)
 })
 it(kind+' accepts a valid advancing page with a newer observation and retains exact cursor strings',async()=>{
  const first=await source(kind),next=await source(kind,cursor(first)!),read=vi.fn<Read>().mockResolvedValueOnce(ok(first)).mockResolvedValueOnce(ok({...next,observedAt:'2026-11-03T00:00:00Z'})),c=controller(kind,read);await c.refresh();await c.next();expect(c.getSnapshot().phase).toBe('ready');expect(c.getSnapshot().pageNumber).toBe(2);expect(c.getSnapshot().page?.observedAt).toBe('2026-11-03T00:00:00Z');expect(read.mock.calls[1][0]).toBe(cursor(first));expect(Object.isFrozen(c.getSnapshot().page)).toBe(true)
 })
 it(kind+' hides the old page after a malformed refresh and starts explicit recovery at page one',async()=>{
  const first=await source(kind),read=vi.fn<Read>().mockResolvedValueOnce(ok(first)).mockResolvedValueOnce(ok({...first,observedAt:'INVALID'})).mockResolvedValueOnce(ok(first)),c=controller(kind,read);await c.refresh();await c.refresh();expect(c.getSnapshot().phase).toBe('unavailable');expect(c.getSnapshot().page).toBeNull();await c.refresh();expect(c.getSnapshot().phase).toBe('ready');expect(c.getSnapshot().pageNumber).toBe(1);expect(read.mock.calls[2][0]).toBeUndefined()
 })
 it(kind+' discards cancelled old evidence before touching its malformed getters',async()=>{
  const first=await source(kind),late=pending<QueryResult<Page>>(),read=vi.fn<Read>().mockReturnValueOnce(late.promise).mockResolvedValue(ok(first)),c=controller(kind,read),old=c.refresh();await c.refresh();const stale=await source(kind),getter=vi.fn(()=>{throw Error('PRIVATE')});Object.defineProperty(stale,'observedAt',{get:getter});late.resolve(ok(stale));await old;expect(getter).not.toHaveBeenCalled();expect(read.mock.calls[0][1]?.aborted).toBe(true);expect(c.getSnapshot().phase).toBe('ready')
 })
 it(kind+' cannot use a malformed first page as a next-page instruction',async()=>{
  const raw=await source(kind),read=vi.fn<Read>().mockResolvedValue(ok({...raw,observedAt:'INVALID'})),c=controller(kind,read);await c.refresh();await c.next();expect(read).toHaveBeenCalledOnce();expect(c.getSnapshot().page).toBeNull()
 })
 it(kind+' publishes frozen initial/loading/unsupported states without inventing an empty page',async()=>{
  const c=controller(kind);expect(Object.isFrozen(c.getSnapshot())).toBe(true);await c.refresh();expect(c.getSnapshot().phase).toBe('unsupported');expect(c.getSnapshot().page).toBeNull();expect(Object.isFrozen(c.getSnapshot())).toBe(true)
 })
 it(kind+' panel keeps malformed custom data unavailable without a formatting crash or raw error',async()=>{
  const raw=await source(kind),read=vi.fn<Read>().mockResolvedValue(ok({...raw,observedAt:'PRIVATE-INVALID'})),view=render(kind==='replay'?<CloudReplayPanel port={{cloudReplayStatus:read as CloudReplayPort['cloudReplayStatus']}}/>:<PrinterInventoryPanel port={{printerInventory:read as PrinterInventoryPort['printerInventory']}}/>);await act(async()=>{});await screen.findByRole('alert');expect(view.container.textContent).not.toMatch(/PRIVATE-INVALID|Invalid time value/)
 })
}
