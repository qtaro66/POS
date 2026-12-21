import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { createPrintAttention, type PrintAttentionPort } from './printAttention.ts'
import { FreshnessValue } from './DataFreshnessPanel.tsx'
import { printAttentionTarget, printPurposeLabels, printStatusLabels, type PrintAttentionTarget } from './printAttentionTarget.ts'

export function HomePrintAttention({ port, openDetails, observation }: { port: PrintAttentionPort; observation?: unknown; openDetails: (target?: PrintAttentionTarget) => void }) {
  const { controller } = useMemo(() => ({ observation, controller: createPrintAttention(port) }), [port, observation])
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
  useEffect(() => { void controller.refresh(); return controller.cancel }, [controller])
  return <section aria-labelledby="home-print-attention-title">
    <h3 id="home-print-attention-title">งานพิมพ์ที่ต้องตรวจสอบ</h3>
    <p role="status">{state.page ? <>
      <strong>{state.page.totalCount}</strong> งาน · เวลาอ้างอิง <FreshnessValue reading={{ phase: 'ready', timestamp: state.page.observedAt }} />
    </> : ({
      loading: 'กำลังอ่านจำนวนงานพิมพ์',
      unavailable: 'อ่านจำนวนงานพิมพ์ไม่ได้',
      unsupported: 'ยังไม่เชื่อมต่อรายการงานพิมพ์',
      ready: 'ยังไม่ทราบจำนวนงานพิมพ์',
    })[state.phase]}</p>
    {port.printAttention && <button className="refresh-button" disabled={state.phase === 'loading'} onClick={() => { void controller.refresh() }}>อ่านงานพิมพ์บนหน้าหลักใหม่</button>}
    {state.page && <><p>แสดงสูงสุด 6 งานจากหน้าที่อ่าน · ไม่ส่งงานพิมพ์ซ้ำ</p>
      <ul>{state.page.items.slice(0, 6).map(item => <li key={item.printJobId}>
        <strong>{printPurposeLabels[item.purpose]}</strong> · {printStatusLabels[item.status]} ({item.status})
        <p>Print Job {item.printJobId} · รอบโต๊ะ {item.tableSessionId}</p>
        {item.status === 'Unknown' && <p>อาจส่งไปแล้ว ห้ามส่งซ้ำอัตโนมัติ</p>}
        <button className="refresh-button" onClick={() => { if (controller.getSnapshot().page?.items.includes(item)) openDetails(printAttentionTarget(item)) }}>ตรวจงานพิมพ์ {item.printJobId}</button>
      </li>)}</ul>
      {state.page.items.length === 0 && <p>ไม่พบงานในหน้าที่อ่าน ไม่ใช่การยืนยันว่าเครื่องพิมพ์ทุกเครื่องปกติ</p>}</>}
    {port.printAttention && <button className="refresh-button" onClick={() => openDetails()}>เปิดรายละเอียดงานพิมพ์</button>}
  </section>
}
