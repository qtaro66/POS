import { useEffect, useState } from 'react'
import { floorPlanLabels, floorPlanStatuses, parseFloorPlan, type FloorPlan, type FloorPlanStatus } from '../api/floorPlanContracts.ts'
import type { OrderingReadClient } from '../ordering/readController.ts'
type Read = NonNullable<OrderingReadClient['floorPlan']>
function useFloorPlan(read: Read, observation: unknown) {
  const [revision, setRevision] = useState(0)
  const [state, setState] = useState<{ owner: Read; observation: unknown; revision: number; value: FloorPlan | null }>()
  useEffect(() => {
    const abort = new AbortController()
    void read(abort.signal).then(result => { if (!abort.signal.aborted) setState({ owner: read, observation, revision, value: result.kind === 'ok' ? parseFloorPlan(result.value) : null }) }).catch(() => { if (!abort.signal.aborted) setState({ owner: read, observation, revision, value: null }) })
    return () => abort.abort()
  }, [read, observation, revision])
  const current = state?.owner === read && state.observation === observation && state.revision === revision ? state : undefined
  return { plan: current?.value, loading: current === undefined, refresh: () => setRevision(n => n + 1) }
}
export function HomeFloorPlan({ read, observation, openTables }: { read: Read; observation: unknown; openTables: (status?: FloorPlanStatus) => void }) {
  const { plan, loading, refresh } = useFloorPlan(read, observation)
  return <section aria-label="สรุปผังโต๊ะของสาขา"><h3>จำนวนโต๊ะจากผังของสาขา</h3><button type="button" className="refresh-button" onClick={refresh} disabled={loading}>อ่านผังโต๊ะใหม่</button><p role="status">{loading ? 'กำลังอ่านผังโต๊ะ' : !plan ? 'อ่านผังโต๊ะไม่ได้ จำนวนโต๊ะยังไม่ทราบ' : `ทะเบียนโต๊ะรุ่น ${plan.masterDataVersion} · สถานะจากการอ่านครั้งเดียว`}</p><dl className="system-readings">{floorPlanStatuses.map(status => <div key={status}><dt>{floorPlanLabels[status]}</dt><dd>{plan ? plan.tables.filter(t => t.status === status).length : 'ยังไม่ทราบ'}</dd>{plan && <button type="button" className="refresh-button" onClick={() => openTables(status)}>ดู{floorPlanLabels[status]}</button>}</div>)}</dl></section>
}
interface RosterProps { read: Read; observation: unknown; status?: FloorPlanStatus; onStatus: (status?: FloorPlanStatus) => void }
export function RegisteredFloorPlan(props: RosterProps) {
  const [owner, setOwner] = useState({ read: props.read, revision: 0 })
  if (owner.read !== props.read) setOwner({ read: props.read, revision: owner.revision + 1 })
  return <Roster key={owner.revision} {...props} />
}
function Roster({ read, observation, status, onStatus }: RosterProps) {
  const { plan, loading, refresh } = useFloorPlan(read, observation)
  const [query, setQuery] = useState(''), [zone, setZone] = useState('')
  const zones = [...new Set(plan?.tables.map(t => t.zone) ?? [])]
  const zoneKey = (value: string | null) => value === null ? 'none' : 'zone:' + value
  const foundZone = zone === '' || zones.some(z => zoneKey(z) === zone)
  const rows = plan?.tables.filter(t => (!status || t.status === status) && (zone === '' || zone === zoneKey(t.zone)) && (t.tableId.includes(query.trim()) || t.displayName.includes(query.trim()))) ?? []
  return <section className="table-panel panel registered-floor-plan" aria-label="ผังโต๊ะของสาขา"><h2>ผังโต๊ะของสาขา</h2><p>อ่านอย่างเดียว ทะเบียนจัดการโดย Back Office โต๊ะที่ยังมีรอบเปิดอยู่จะแสดงต่อแม้ไม่อยู่ในทะเบียนล่าสุด</p><button type="button" className="refresh-button" disabled={loading} onClick={refresh}>อ่านผังโต๊ะใหม่</button><label>ค้นรหัสหรือชื่อโต๊ะ<input maxLength={128} value={query} onChange={e => setQuery(e.target.value)} /></label><label>โซนของโต๊ะ<select value={zone} onChange={e => setZone(e.target.value)}><option value="">ทุกโซน</option>{zones.map(z => <option key={zoneKey(z)} value={zoneKey(z)}>{z ?? 'ไม่ระบุโซน'}</option>)}{!foundZone && <option value={zone}>โซนเดิมไม่มีในผังล่าสุด</option>}</select></label><label>สถานะในผังโต๊ะ<select value={status ?? ''} onChange={e => onStatus(e.target.value === '' ? undefined : e.target.value as FloorPlanStatus)}><option value="">ทุกสถานะ</option>{floorPlanStatuses.map(s => <option key={s} value={s}>{floorPlanLabels[s]}</option>)}</select></label><button type="button" className="refresh-button" onClick={() => { setQuery(''); setZone(''); onStatus(undefined) }}>ล้างตัวกรองผังโต๊ะ</button>
    {loading ? <p role="status">กำลังอ่านผังโต๊ะ</p> : !plan ? <p role="alert">อ่านผังโต๊ะไม่ได้ กรุณาอ่านใหม่</p> : <><p>ทะเบียนโต๊ะรุ่น {plan.masterDataVersion} · พบ {rows.length} จาก {plan.tables.length} โต๊ะ</p>{rows.length === 0 ? <p>ไม่พบโต๊ะตามเงื่อนไขผังโต๊ะ</p> : <div className="table-grid">{rows.map(t => <div className="table-tile" key={t.tableId}><strong>{t.displayName}</strong><span>รหัส {t.tableId} · {t.zone ?? 'ไม่ระบุโซน'} · {floorPlanLabels[t.status]}</span>{t.tableSessionId === null ? <span>เปิดโต๊ะผ่านส่วนเปิดโต๊ะที่ลงทะเบียนด้านล่าง</span> : <span>เลือกรอบโต๊ะจากรายการที่เปิดอยู่ด้านล่าง</span>}</div>)}</div>}</>}</section>
}
