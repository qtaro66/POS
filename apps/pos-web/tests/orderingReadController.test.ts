import test from 'node:test'
import assert from 'node:assert/strict'
import { createOrderingReadController } from '../src/ordering/readController.ts'
import { createPreviewReadClient, previewDetail } from '../src/ordering/preview.ts'
import type { QueryResult } from '../src/api/orderingClient.ts'
import type { SessionDetail } from '../src/api/orderingContracts.ts'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

test('read controller loads active tables then authoritative details without changing amounts', async () => {
  const controller = createOrderingReadController(createPreviewReadClient())
  await controller.refresh()
  assert.equal(controller.getSnapshot().detailPhase, 'idle')
  await controller.selectSession('S-A04')
  assert.deepEqual(controller.getSnapshot().detail, previewDetail())
  assert.equal(controller.getSnapshot().detail?.billPreviewTotals?.netTotal, 530)
})

test('rapid selection ignores a late old-table response even when transport ignores abort', async () => {
  const old = deferred<QueryResult<SessionDetail>>()
  const preview = createPreviewReadClient()
  const controller = createOrderingReadController({ ...preview, sessionDetail: async id => id === 'S-A04' ? old.promise : { kind: 'ok', value: previewDetail('S-B12', 'B12') } })
  await controller.refresh()
  const first = controller.selectSession('S-A04')
  await controller.selectSession('S-B12')
  old.resolve({ kind: 'ok', value: previewDetail() }); await first
  assert.equal(controller.getSnapshot().detail?.session.tableId, 'B12')
})

test('refresh hides prior financial data before awaiting reads and keeps it hidden on failure', async () => {
  const preview = createPreviewReadClient()
  let fail = false
  const waiting = deferred<QueryResult<SessionDetail>>()
  const controller = createOrderingReadController({ ...preview, sessionDetail: async id => fail ? waiting.promise : preview.sessionDetail(id) })
  await controller.refresh(); await controller.selectSession('S-A04')
  fail = true
  const refreshing = controller.refresh()
  assert.equal(controller.getSnapshot().detail, null)
  waiting.resolve({ kind: 'unavailable', reason: 'network' }); await refreshing
  assert.equal(controller.getSnapshot().detailPhase, 'unavailable')
  assert.equal(controller.getSnapshot().detail, null)
})

test('unchanged tableVersion does not suppress refreshing newly accepted batches', async () => {
  const preview = createPreviewReadClient()
  let calls = 0
  const controller = createOrderingReadController({ ...preview, sessionDetail: async id => { calls++; return preview.sessionDetail(id) } })
  await controller.refresh(); await controller.selectSession('S-A04'); await controller.refresh()
  assert.equal(calls, 2)
})

test('removed table clears selection and cancelled requests cannot restore data', async () => {
  const preview = createPreviewReadClient()
  let empty = false
  const controller = createOrderingReadController({ ...preview, activeTables: async () => empty ? { kind: 'ok', value: { schemaVersion: 1, includesAvailableTables: false, sessions: [] } } : preview.activeTables() })
  await controller.refresh(); await controller.selectSession('S-A04')
  empty = true; await controller.refresh()
  assert.equal(controller.getSnapshot().selectedSessionId, null)
  assert.equal(controller.getSnapshot().detailPhase, 'notFound')
  assert.equal(controller.getSnapshot().detail, null)
})

test('controller cancellation ignores pending results and permits a fresh mount', async () => {
  const waiting = deferred<QueryResult<SessionDetail>>()
  const preview = createPreviewReadClient()
  let wait = true
  const controller = createOrderingReadController({ ...preview, sessionDetail: async id => wait ? waiting.promise : preview.sessionDetail(id) })
  await controller.refresh()
  const pending = controller.selectSession('S-A04'); controller.cancel()
  waiting.resolve({ kind: 'ok', value: previewDetail() }); await pending
  assert.equal(controller.getSnapshot().detail, null)
  wait = false; await controller.refresh()
  assert.equal(controller.getSnapshot().detailPhase, 'ready')
})

test('explicit target reads a fresh list and hides a previously selected bill synchronously', async () => {
  const base = createPreviewReadClient(), list = deferred<Awaited<ReturnType<typeof base.activeTables>>>()
  let hold = false
  const controller = createOrderingReadController({ ...base, activeTables: () => hold ? list.promise : base.activeTables() })
  await controller.refresh(); await controller.selectSession('S-B12'); hold = true
  const opening = controller.openSession('S-A04')
  assert.equal(controller.getSnapshot().detail, null); assert.equal(controller.getSnapshot().selectedSessionId, 'S-A04')
  list.resolve(await base.activeTables()); await opening
  assert.equal(controller.getSnapshot().detail?.session.tableSessionId, 'S-A04')
})

for (const replacement of [false, true]) test('missing target never selects a reused table: ' + replacement, async () => {
  const base = createPreviewReadClient(); let calls = 0
  const controller = createOrderingReadController({ ...base, activeTables: async () => ({kind:'ok',value:{schemaVersion:1,includesAvailableTables:false,sessions:replacement?[{tableSessionId:'NEW',tableId:'A04',tableVersion:1,status:'Ordering'}]:[]}}), sessionDetail: async id => { calls++; return base.sessionDetail(id) } })
  await controller.openSession('S-A04')
  assert.equal(calls, 0); assert.equal(controller.getSnapshot().selectedSessionId, null)
  assert.equal(controller.getSnapshot().detailPhase, 'notFound'); assert.equal(controller.getSnapshot().detail, null)
})

test('late target lists cannot overwrite a newer explicit target', async () => {
  const base = createPreviewReadClient(), old = deferred<Awaited<ReturnType<typeof base.activeTables>>>()
  let first = true
  const controller = createOrderingReadController({ ...base, activeTables: () => { if(first){first=false;return old.promise}return base.activeTables() } })
  const pending = controller.openSession('S-A04'); await controller.openSession('S-B12')
  old.resolve({kind:'ok',value:{schemaVersion:1,includesAvailableTables:false,sessions:[]}}); await pending
  assert.equal(controller.getSnapshot().detail?.session.tableSessionId,'S-B12')
})

test('late target details cannot overwrite a newer explicit target', async () => {
  const base = createPreviewReadClient(), old = deferred<QueryResult<SessionDetail>>()
  const controller = createOrderingReadController({ ...base, sessionDetail: id => id === 'S-A04' ? old.promise : base.sessionDetail(id) })
  const pending = controller.openSession('S-A04'); await new Promise(resolve => setImmediate(resolve))
  await controller.openSession('S-B12'); old.resolve({kind:'ok',value:previewDetail()}); await pending
  assert.equal(controller.getSnapshot().detail?.session.tableSessionId,'S-B12')
})

for (const fail of ['list','detail','throw'] as const) test('target ' + fail + ' failure hides previous amounts', async () => {
  const base = createPreviewReadClient(); let failing = false
  const controller = createOrderingReadController({ ...base, activeTables: async () => { if(failing&&fail==='throw')throw Error(); return failing&&fail==='list'?{kind:'unavailable',reason:'network'}:base.activeTables() },sessionDetail: id => failing&&fail==='detail'?Promise.resolve({kind:'unavailable',reason:'network'}):base.sessionDetail(id) })
  await controller.openSession('S-B12'); failing=true; await controller.openSession('S-A04')
  assert.equal(controller.getSnapshot().detail,null); assert.equal(controller.getSnapshot().detailPhase,'unavailable')
})

test('disposed controller ignores old action notifications and navigation until explicit remount', async () => {
  const base=createPreviewReadClient();let calls=0
  const controller=createOrderingReadController({...base,activeTables:()=>{calls++;return base.activeTables()}})
  await controller.openSession('S-A04'); controller.cancel()
  await controller.refreshAfterAction(); await controller.openSession('S-B12'); await controller.selectSession('S-B12')
  assert.equal(calls,1); assert.equal(controller.isActive(),false)
  await controller.refresh(); assert.equal(calls,2); assert.equal(controller.isActive(),true)
})

test('settled action refreshes selected detail even when table version is unchanged', async () => {
  const base=createPreviewReadClient();let calls=0
  const controller=createOrderingReadController({...base,sessionDetail:id=>{calls++;return base.sessionDetail(id)}})
  await controller.openSession('S-A04'); const pending=controller.refreshAfterAction()
  assert.equal(controller.getSnapshot().detail,null);await pending;assert.equal(calls,2)
})

test('synchronous disposal by a list subscriber prevents the following detail request', async () => {
  const base=createPreviewReadClient();let calls=0
  const controller=createOrderingReadController({...base,sessionDetail:id=>{calls++;return base.sessionDetail(id)}})
  controller.subscribe(()=>{if(controller.getSnapshot().tablesPhase==='ready')controller.cancel()})
  await controller.openSession('S-A04'); assert.equal(calls,0)
})
