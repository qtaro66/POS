import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import App from '../App.tsx'
import type { OrderingReadClient, OrderingReadState } from '../ordering/readController.ts'
import { createPreviewReadClient, previewDetail } from '../ordering/preview.ts'
import { HomePaymentAttention } from './HomePaymentAttention.tsx'
import { currentPaymentTarget, projectPaymentAttention } from './homePaymentAttention.ts'

function state(): OrderingReadState {
  return { tablesPhase: 'ready', tables: [
    { tableSessionId: 'S-1', tableId: 'A01', status: 'PaymentPending', tableVersion: 3 },
    { tableSessionId: 'S-2', tableId: 'A02', status: 'PaymentInProgress', tableVersion: 4 },
    { tableSessionId: 'S-3', tableId: '%_ <script>', status: 'PartiallyPaid', tableVersion: 5 },
    { tableSessionId: 'S-4', tableId: 'A04', status: 'Ordering', tableVersion: 1 },
  ], selectedSessionId: null, detailPhase: 'idle', detail: null }
}
function pending<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r }); return { promise, resolve } }
it('copies and freezes all three recorded payment states without cash, private fields or Ordering', () => {
  const raw = state(); Object.assign(raw.tables[0], { private: 'PRIVATE', amount: 987654321 })
  const rows = projectPaymentAttention(raw)!; expect(rows.map(r => r.status)).toEqual(['PaymentPending','PaymentInProgress','PartiallyPaid'])
  expect(Object.isFrozen(rows) && rows.every(Object.isFrozen)).toBe(true)
  Object.assign(raw.tables[0], { tableId: 'CHANGED' }); expect(rows[0].tableId).toBe('A01')
  expect(JSON.stringify(rows)).not.toMatch(/PRIVATE|amount|987654321/)
})
it.each(['idle','loading','unavailable'] as const)('hides retained rows for %s without claiming zero', tablesPhase => {
  const v = { ...state(), tablesPhase }; expect(projectPaymentAttention(v)).toBeNull()
  render(<HomePaymentAttention state={v} refresh={vi.fn()} open={vi.fn()}/>); expect(screen.getAllByRole('definition').every(n => n.textContent === 'ยังไม่ทราบ')).toBe(true)
  expect(screen.queryByRole('button', { name: 'ตรวจโต๊ะ A01' })).toBeNull(); expect(screen.queryByText('ไม่มีโต๊ะในขั้นตอนชำระเงิน')).toBeNull()
})
it.each(['unknown','terminal','version','unsafeVersion','id','table','duplicateSession','duplicateTable'])('fails the whole projection on %s evidence', mode => {
  const v = state(), row = v.tables[0]
  if (mode === 'unknown') Object.assign(row, { status: 'Unknown' })
  if (mode === 'terminal') Object.assign(row, { status: 'Completed' })
  if (mode === 'version') Object.assign(row, { tableVersion: 0 })
  if (mode === 'unsafeVersion') Object.assign(row, { tableVersion: Number.MAX_SAFE_INTEGER + 1 })
  if (mode === 'id') Object.assign(row, { tableSessionId: ' padded ' })
  if (mode === 'table') Object.assign(row, { tableId: '' })
  if (mode === 'duplicateSession') Object.assign(v.tables[1], { tableSessionId: row.tableSessionId })
  if (mode === 'duplicateTable') Object.assign(v.tables[1], { tableId: row.tableId })
  expect(projectPaymentAttention(v)).toBeNull()
  render(<HomePaymentAttention state={v} refresh={vi.fn()} open={vi.fn()}/>); expect(screen.getByText('อ่านงานชำระเงินไม่ได้ จำนวนยังไม่ทราบ')).toBeTruthy(); expect(screen.queryByRole('button', { name: /^ตรวจโต๊ะ/ })).toBeNull()
})
it.each(['session','table','status','version','loading','removed'] as const)('rejects retained navigation after %s changes', mode => {
  const v = state(), target = projectPaymentAttention(v)![0]; expect(currentPaymentTarget(v,target)).toBe(true)
  if (mode === 'session') Object.assign(v.tables[0], { tableSessionId: 'NEW' })
  if (mode === 'table') Object.assign(v.tables[0], { tableId: 'NEW' })
  if (mode === 'status') Object.assign(v.tables[0], { status: 'Ordering' })
  if (mode === 'version') Object.assign(v.tables[0], { tableVersion: 4 })
  const next = mode === 'loading' ? { ...v, tablesPhase: 'loading' as const } : mode === 'removed' ? { ...v, tables: [] } : v
  expect(currentPaymentTarget(next,target)).toBe(false)
})
it('counts the complete pending snapshot, filters literal table/session IDs and status, then clears explicitly', () => {
  const refresh=vi.fn(),open=vi.fn(); render(<HomePaymentAttention state={state()} refresh={refresh} open={open}/>);
  expect(screen.getAllByRole('definition').map(n => n.textContent)).toEqual(['1','1','1'])
  fireEvent.change(screen.getByLabelText('ค้นโต๊ะหรือรอบโต๊ะที่รอชำระ'),{target:{value:'%_'}})
  expect(screen.getByText('แสดง 1 จาก 3 โต๊ะ')).toBeTruthy(); expect(document.querySelector('script')).toBeNull()
  fireEvent.change(screen.getByLabelText('สถานะงานชำระเงิน'),{target:{value:'PaymentPending'}})
  expect(screen.getByText('ไม่พบงานชำระเงินตามเงื่อนไข')).toBeTruthy(); expect(screen.queryByText('ไม่มีโต๊ะในขั้นตอนชำระเงิน')).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:'ล้างตัวกรองงานชำระเงิน'})); expect(screen.getByText('แสดง 3 จาก 3 โต๊ะ')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('ค้นโต๊ะหรือรอบโต๊ะที่รอชำระ'),{target:{value:'S-2'}})
  fireEvent.click(screen.getByRole('button',{name:'ตรวจโต๊ะ A02'})); expect(open).toHaveBeenCalledWith(projectPaymentAttention(state())![1]); expect(refresh).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button',{name:'อ่านงานชำระเงินใหม่'})); expect(refresh).toHaveBeenCalledOnce(); expect(screen.queryByLabelText(/PIN/)).toBeNull()
})
it('keeps filters across a refresh but removes stale actionable rows until the new source is ready', () => {
  const v=state(),view=render(<HomePaymentAttention state={v} refresh={vi.fn()} open={vi.fn()}/>);
  fireEvent.change(screen.getByLabelText('ค้นโต๊ะหรือรอบโต๊ะที่รอชำระ'),{target:{value:'A01'}})
  view.rerender(<HomePaymentAttention state={{...v,tablesPhase:'loading'}} refresh={vi.fn()} open={vi.fn()}/>); expect(screen.queryByRole('button',{name:'ตรวจโต๊ะ A01'})).toBeNull()
  view.rerender(<HomePaymentAttention state={{...v,tables:[]}} refresh={vi.fn()} open={vi.fn()}/>); expect(screen.getByText('ไม่มีโต๊ะในขั้นตอนชำระเงิน')).toBeTruthy(); expect((screen.getByLabelText('ค้นโต๊ะหรือรอบโต๊ะที่รอชำระ') as HTMLInputElement).value).toBe('A01')
})
it('opens the original session in the existing Tables split view, clears a previous status filter and reads fresh detail only', async () => {
  const base=createPreviewReadClient(),detail=vi.fn(base.sessionDetail),client={...base,sessionDetail:detail};render(<App client={client}/>);
  fireEvent.click(screen.getByRole('button',{name:'หน้าหลัก'}));await screen.findByText(/พบ 1 โต๊ะในขั้นตอนชำระเงิน/)
  fireEvent.click(screen.getByRole('button',{name:'ดูโต๊ะกำลังสั่ง'}));fireEvent.click(screen.getByRole('button',{name:'หน้าหลัก'}))
  fireEvent.click(screen.getByRole('button',{name:'ตรวจโต๊ะ B12'}));const main=screen.getByRole('main',{name:'โต๊ะ'});expect(main).toBe(document.activeElement)
  await within(main).findByText('โต๊ะ: B12');expect(detail.mock.calls.at(-1)?.[0]).toBe('S-B12');expect(screen.queryByLabelText(/PIN/)).toBeNull()
})
it('hides old client rows immediately and ignores late active-table reads after replacement', async () => {
  const first=pending<Awaited<ReturnType<OrderingReadClient['activeTables']>>>(),second=pending<Awaited<ReturnType<OrderingReadClient['activeTables']>>>(),base=createPreviewReadClient()
  const view=render(<App client={{...base,activeTables:()=>first.promise}}/>);fireEvent.click(screen.getByRole('button',{name:'หน้าหลัก'}))
  view.rerender(<App client={{...base,activeTables:()=>second.promise}}/>);expect(screen.queryByRole('button',{name:/^ตรวจโต๊ะ/})).toBeNull()
  await act(async()=>{first.resolve({kind:'ok',value:{schemaVersion:1,includesAvailableTables:false,sessions:[previewDetail('OLD','OLD').session]}});second.resolve({kind:'ok',value:{schemaVersion:1,includesAvailableTables:false,sessions:[]}})})
  await screen.findByText('ไม่มีโต๊ะในขั้นตอนชำระเงิน');expect(screen.queryByText('OLD')).toBeNull()
})
