import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { createDataFreshness, type FreshnessPort } from './dataFreshness.ts'
import { FreshnessValue } from './DataFreshnessPanel.tsx'
import { DataSentSummary } from './DeliveryOverviewPanel.tsx'
import { deliveryView, legacyDeliveryView, at } from '../api/deliveryOverviewTestFixtures.ts'
import type { DeliveryOverview } from '../api/deliveryOverviewContracts.ts'

const ok=<T,>(value:T)=>({kind:'ok' as const,value})
for(const key of ['dataSyncStatus','dataSentStatus'] as const) it.each(['INVALID','2026-02-30T00:00:00Z','2026-11-21T10:00:00+07:00',42])('rejects malformed '+key+' timestamp %s as unavailable',async value=>{
 const c=createDataFreshness({[key]:async()=>ok(value)} as FreshnessPort);await c.refresh();expect(c.getSnapshot()[key==='dataSyncStatus'?'synced':'sent']).toEqual({phase:'unavailable'})
})
it('retains canonical high precision UTC timestamps and known never-recorded values',async()=>{
 const c=createDataFreshness({dataSyncStatus:async()=>ok(at),dataSentStatus:async()=>ok(null)});await c.refresh();expect(c.getSnapshot().synced).toEqual({phase:'ready',timestamp:at});expect(c.getSnapshot().sent).toEqual({phase:'ready',timestamp:null})
})
it.each([2,3])('detaches and freezes a validated v%s overview and all exposed channels',async version=>{
 const raw:DeliveryOverview=version===2?legacyDeliveryView(1):deliveryView(1,2,0,3,1,2)
 Object.assign(raw,{private:'PRIVATE'});Object.assign(raw.snapshot,{token:'SECRET'});Object.assign(raw.snapshot.tableEvents,{private:'PRIVATE'})
 const c=createDataFreshness({deliveryOverview:async()=>ok(raw)});await c.refresh();const state=c.getSnapshot(),saved=state.sent
 expect(saved.phase).toBe('ready');if(saved.phase!=='ready')throw Error('Expected ready snapshot');const view=saved.overview!
 expect(view).not.toBe(raw);expect(JSON.stringify(view)).not.toMatch(/PRIVATE|SECRET/);expect(Object.isFrozen(state)&&Object.isFrozen(saved)&&Object.isFrozen(view)&&Object.isFrozen(view.snapshot)).toBe(true)
 for(const channel of [view.snapshot.tableEvents,view.snapshot.closingReports,view.snapshot.lifecycleReports,...(view.schemaVersion===3?[view.snapshot.drawerAudits]:[])])expect(Object.isFrozen(channel)).toBe(true)
 raw.snapshot.tableEvents.pendingCount=999;raw.snapshot.asOf='INVALID';expect(view.snapshot.tableEvents.pendingCount).toBe(1);expect(view.snapshot.asOf).toBe(at)
})
it.each(['timestamp','count','state','drawer','version','snapshot'] as const)('rejects an entire malformed %s overview without using the legacy success',async mode=>{
 const raw=deliveryView(1),legacy=vi.fn(async()=>ok(at))
 if(mode==='timestamp')raw.snapshot.asOf='INVALID';if(mode==='count')raw.snapshot.tableEvents.pendingCount=999;if(mode==='state')raw.snapshot.state='Current';if(mode==='drawer')Object.assign(raw.snapshot,{drawerAudits:null});if(mode==='version')Object.assign(raw,{schemaVersion:1});if(mode==='snapshot')Object.assign(raw,{snapshot:null})
 const c=createDataFreshness({deliveryOverview:async()=>ok(raw),dataSentStatus:legacy});await c.refresh();expect(c.getSnapshot().sent).toEqual({phase:'unavailable'});expect(legacy).not.toHaveBeenCalled()
})
it('an unavailable overview cannot silently fall back to a stale legacy timestamp',async()=>{
 const legacy=vi.fn(async()=>ok(at)),c=createDataFreshness({deliveryOverview:async()=>({kind:'unavailable',reason:'network'}),dataSentStatus:legacy,dataSyncStatus:async()=>ok(at)});await c.refresh();expect(c.getSnapshot().sent).toEqual({phase:'unavailable'});expect(c.getSnapshot().synced).toEqual({phase:'ready',timestamp:at});expect(legacy).not.toHaveBeenCalled()
})
it('publishes frozen unsupported and loading readings without waiting for the other source',async()=>{
 let resolve!:(v:ReturnType<typeof ok<string|null>>)=>void;const c=createDataFreshness({dataSyncStatus:()=>new Promise(r=>{resolve=r})});const initial=c.getSnapshot();expect(Object.isFrozen(initial)&&Object.isFrozen(initial.synced)&&Object.isFrozen(initial.sent)).toBe(true);const work=c.refresh();expect(c.getSnapshot().sent).toEqual({phase:'unsupported'});expect(Object.isFrozen(c.getSnapshot().synced)).toBe(true);resolve(ok(null));await work
})
it('hides a valid prior overview when a later refresh is malformed and ignores old late completion',async()=>{
 let resolve!:(v:ReturnType<typeof ok<DeliveryOverview>>)=>void;const read=vi.fn<NonNullable<FreshnessPort['deliveryOverview']>>().mockResolvedValueOnce(ok(deliveryView(1))).mockImplementationOnce(()=>new Promise(r=>{resolve=r})).mockResolvedValueOnce(ok({...deliveryView(),schemaVersion:1} as never)),c=createDataFreshness({deliveryOverview:read});await c.refresh();const late=c.refresh(),signal=read.mock.calls[1][0]!;await c.refresh();expect(signal.aborted).toBe(true);expect(c.getSnapshot().sent).toEqual({phase:'unavailable'});resolve(ok(deliveryView(9)));await late;expect(c.getSnapshot().sent).toEqual({phase:'unavailable'})
})
it('guards direct freshness display from invalid timestamps without rendering raw values',()=>{
 expect(()=>render(<FreshnessValue reading={{phase:'ready',timestamp:'PRIVATE-INVALID'}}/>)).not.toThrow();expect(screen.getByText('อ่านข้อมูลไม่ได้')).toBeTruthy();expect(screen.queryByText('PRIVATE-INVALID')).toBeNull()
})
it('guards the legacy Data Sent display from invalid timestamps without changing its provenance label',()=>{
 expect(()=>render(<DataSentSummary reading={{phase:'ready',timestamp:'PRIVATE-INVALID'}}/>)).not.toThrow();expect(screen.getByText('อ่านข้อมูลไม่ได้')).toBeTruthy();expect(screen.queryByText('PRIVATE-INVALID')).toBeNull()
})
