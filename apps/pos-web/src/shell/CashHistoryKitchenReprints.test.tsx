import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import type { QueryResult } from '../api/orderingClient.ts'
import type { CashHistoryKitchenReprintPage, CashHistoryKitchenReprintAttemptsPage, CashHistoryKitchenReprintQuery } from '../api/cashHistoryKitchenReprintContracts.ts'
import { copyPage, copyEntry, copyAttempts, copySnapshot, copyOriginalJob, copyLine } from '../api/cashHistoryKitchenReprintTestFixtures.ts'
import { CashHistoryKitchenReprints } from './CashHistoryKitchenReprints.tsx'

const ok = <T,>(value: T): QueryResult<T> => ({ kind: 'ok', value })
const reader = () => vi.fn(async (_cash: string, _snapshot: string, _query: CashHistoryKitchenReprintQuery = {}, _signal?: AbortSignal): Promise<QueryResult<CashHistoryKitchenReprintPage>> => ok(copyPage()))
const attemptsReader = () => vi.fn(async (_cash: string, _snapshot: string, _command: string, _query: CashHistoryKitchenReprintQuery = {}, _signal?: AbortSignal): Promise<QueryResult<CashHistoryKitchenReprintAttemptsPage>> => ok(copyAttempts()))
const props = { branchId: 'branch', requestId: 'cash/+1', snapshot: copySnapshot, originalJob: copyOriginalJob, lines: [copyLine] }
const panel = () => within(screen.getByRole('region', { name: 'ประวัติสำเนาครัว' }))
const attemptPanel = () => within(screen.getByRole('region', { name: 'ครั้งที่พยายามส่งสำเนาครัว' }))

it('shows actors, frozen references, reason as plain text and uncertainty without any PIN or send command', async () => {
  const read = reader(); render(<CashHistoryKitchenReprints {...props} read={read} />)
  const reason = await screen.findByText(/เหตุผล: <b>Recorded reason<\/b>/)
  expect(reason.textContent).toBe('เหตุผล: <b>Recorded reason</b>\noriginal')
  expect(panel().getByText(/ผู้ขอ requester · ผู้ยืนยัน PIN approver · เครื่อง device/)).toBeTruthy()
  expect(panel().getByText(/งานต้นฉบับ original\/\+1 · งานสำเนา branch:/)).toBeTruthy()
  expect(panel().getByText(/อาจมีกระดาษออกแล้ว/)).toBeTruthy()
  expect(screen.getByRole('region', { name: 'ประวัติสำเนาครัว' }).querySelector('b')).toBeNull()
  expect(screen.queryByRole('textbox')).toBeNull(); expect(screen.queryByLabelText(/PIN ผู้มีสิทธิ์/)).toBeNull()
  expect(panel().queryByRole('button', { name: /^(พิมพ์|ส่งซ้ำ|เปิดลิ้นชัก)/ })).toBeNull(); expect(read).toHaveBeenCalledOnce()
})

it('loads additional copies once and refresh hides old content while waiting for a new observation', async () => {
  const read = reader().mockResolvedValueOnce(ok(copyPage([copyEntry(2)], 'cursor'))).mockResolvedValueOnce(ok(copyPage([copyEntry(1)])))
  render(<CashHistoryKitchenReprints {...props} read={read} />)
  const more = await panel().findByRole('button', { name: 'อ่านสำเนาครัวเพิ่มเติม' }); fireEvent.click(more); fireEvent.click(more)
  await waitFor(() => expect(panel().getAllByRole('button', { name: 'ดูครั้งที่พยายามส่งสำเนานี้' })).toHaveLength(2))
  expect(read).toHaveBeenCalledTimes(2); expect(read.mock.calls[1][2]).toEqual({ limit: 20, cursor: 'cursor' })
  let finish!: (value: QueryResult<CashHistoryKitchenReprintPage>) => void
  read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  await userEvent.click(panel().getByRole('button', { name: 'อ่านประวัติสำเนาครัวใหม่' }))
  expect(panel().queryByText(/ผู้ขอ requester/)).toBeNull(); expect(panel().getByRole('status').textContent).toContain('กำลังอ่าน')
  finish(ok(copyPage([{ ...copyEntry(3), status: 'PrintDispatched', attemptCount: 4 }])))
  await panel().findByText(/สถานะสำเนา: ส่งข้อมูลแล้ว/)
  expect(panel().getAllByRole('button', { name: 'ดูครั้งที่พยายามส่งสำเนานี้' })).toHaveLength(1)
})

it('rejects duplicate or foreign continuation and hides accumulated rows until an explicit refresh', async () => {
  const read = reader().mockResolvedValueOnce(ok(copyPage([copyEntry()], 'cursor'))).mockResolvedValueOnce(ok(copyPage([copyEntry()])))
  render(<CashHistoryKitchenReprints {...props} read={read} />)
  await userEvent.click(await panel().findByRole('button', { name: 'อ่านสำเนาครัวเพิ่มเติม' }))
  await panel().findByRole('alert'); expect(panel().queryByText(/ผู้ขอ requester/)).toBeNull()
  read.mockResolvedValueOnce(ok({ ...copyPage(), branchId: 'foreign' }))
  await userEvent.click(panel().getByRole('button', { name: 'อ่านประวัติสำเนาครัวใหม่' })); await panel().findByRole('alert')
  expect(panel().queryByText(/ผู้ขอ requester/)).toBeNull()
})

it('ignores late old-reader and old-subject history after replacement even if transport ignores abort', async () => {
  let finish!: (value: QueryResult<CashHistoryKitchenReprintPage>) => void
  const old = reader().mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const view = render(<CashHistoryKitchenReprints {...props} read={old} />)
  const current = reader().mockResolvedValue(ok(copyPage([])))
  view.rerender(<CashHistoryKitchenReprints {...props} read={current} />)
  await panel().findByText(/ไม่พบสำเนาครัวที่บันทึกไว้/)
  finish(ok(copyPage())); await waitFor(() => expect(panel().queryByText(/ผู้ขอ requester/)).toBeNull())
  const changed = { ...copySnapshot, snapshotId: 'different-source' }, next = reader().mockResolvedValue(ok({ ...copyPage([]), snapshotId: changed.snapshotId }))
  view.rerender(<CashHistoryKitchenReprints {...props} snapshot={changed} read={next} originalJob={undefined} />)
  await panel().findByText(/ไม่พบสำเนาครัวที่บันทึกไว้/); expect(next.mock.calls[0][1]).toBe('different-source')
})

it('opens copy attempts, accepts changed job observations, and paginates recorded attempts without authorizing resend', async () => {
  const read = reader(), attempt = copyAttempts().items[0]
  const attempts = attemptsReader().mockResolvedValueOnce(ok(copyAttempts(copyEntry(), 'cursor')))
    .mockResolvedValueOnce(ok({ ...copyAttempts({ ...copyEntry(), status: 'PrintDispatched', attemptCount: 4 }), items: [{ ...attempt, printAttemptId: 'attempt1', attemptNumber: 1 }] }))
  render(<CashHistoryKitchenReprints {...props} read={read} attemptsRead={attempts} />)
  await userEvent.click(await panel().findByRole('button', { name: 'ดูครั้งที่พยายามส่งสำเนานี้' }))
  await attemptPanel().findByText(/ครั้งที่ 3 · ไม่ทราบผล/)
  expect(attemptPanel().getByText('ค่าการส่งซ้ำอัตโนมัติที่บันทึก: ไม่อนุญาต')).toBeTruthy()
  await userEvent.click(attemptPanel().getByRole('button', { name: 'อ่านครั้งที่พยายามส่งสำเนาเพิ่มเติม' }))
  await attemptPanel().findByText(/ครั้งที่ 1 · ไม่ทราบผล/)
  expect(attemptPanel().getByText(/สถานะที่อ่าน: ส่งข้อมูลแล้ว · จำนวนครั้งที่งานบันทึก 4/)).toBeTruthy()
  expect(attempts.mock.calls[1][2]).toBe(copyEntry().receipt.requestId); expect(attempts.mock.calls[1][3]).toEqual({ limit: 20, cursor: 'cursor' })
  expect(attemptPanel().queryByRole('button', { name: /^(ส่งซ้ำ|พิมพ์|ลองส่ง)/ })).toBeNull()
})

it('copy attempt refresh rejects changed immutable actors and empty attempts remain an observation only', async () => {
  const attempts = attemptsReader().mockResolvedValueOnce(ok({ ...copyAttempts(), items: [] }))
  render(<CashHistoryKitchenReprints {...props} read={reader()} attemptsRead={attempts} />)
  await userEvent.click(await panel().findByRole('button', { name: 'ดูครั้งที่พยายามส่งสำเนานี้' }))
  await attemptPanel().findByText(/ไม่พบครั้งที่พยายามส่งสำเนาที่บันทึกไว้/)
  attempts.mockResolvedValueOnce(ok(copyAttempts({ ...copyEntry(), approverEmployeeId: 'different' })))
  await userEvent.click(attemptPanel().getByRole('button', { name: 'อ่านครั้งที่พยายามส่งสำเนาใหม่' }))
  await attemptPanel().findByRole('alert'); expect(attemptPanel().queryByText(/งานสำเนา branch:/)).toBeNull()
})

it('ignores late attempts for a previously selected copy and a replaced attempt reader', async () => {
  const read = reader().mockResolvedValue(ok(copyPage([copyEntry(1), copyEntry(2)])))
  let finish!: (value: QueryResult<CashHistoryKitchenReprintAttemptsPage>) => void
  const attempts = attemptsReader().mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    .mockResolvedValue(ok({ ...copyAttempts(copyEntry(2)), items: [] }))
  const view = render(<CashHistoryKitchenReprints {...props} read={read} attemptsRead={attempts} />)
  const choose = await panel().findAllByRole('button', { name: 'ดูครั้งที่พยายามส่งสำเนานี้' })
  await userEvent.click(choose[0]); await userEvent.click(choose[1]); await attemptPanel().findByText(/ไม่พบครั้งที่พยายามส่งสำเนาที่บันทึกไว้/)
  finish(ok(copyAttempts())); await waitFor(() => expect(attemptPanel().queryByText(/ครั้งที่ 3/)).toBeNull())
  const replacement = attemptsReader().mockResolvedValue({ kind: 'unavailable', reason: 'network' })
  view.rerender(<CashHistoryKitchenReprints {...props} read={read} attemptsRead={replacement} />)
  await attemptPanel().findByRole('alert'); expect(attemptPanel().queryByText(/ครั้งที่ 3/)).toBeNull()
})

it('explains unavailable legacy capabilities and empty copy history without manufacturing a successful print', async () => {
  const view = render(<CashHistoryKitchenReprints {...props} read={undefined} />)
  expect(panel().getByText(/ยังไม่เชื่อมต่อประวัติสำเนาครัว/)).toBeTruthy()
  view.rerender(<CashHistoryKitchenReprints {...props} read={reader().mockResolvedValue(ok(copyPage([])))} />)
  await panel().findByText(/ไม่ได้ยืนยันว่าไม่เคยพิมพ์/)
  view.rerender(<CashHistoryKitchenReprints {...props} read={reader()} />)
  await userEvent.click(await panel().findByRole('button', { name: 'ดูครั้งที่พยายามส่งสำเนานี้' }))
  expect(attemptPanel().getByText(/ยังไม่เชื่อมต่อครั้งที่พยายามส่งสำเนา/)).toBeTruthy()
  expect(attemptPanel().queryByText(/สถานะที่อ่าน:/)).toBeNull()
})

it.each(['copies', 'attempts'])('retires incomplete kitchen %s on timeout until an explicit first-page refresh', async kind => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const copies = kind === 'copies', read = reader(), attempts = attemptsReader()
    if (copies) read.mockResolvedValueOnce(ok(copyPage([copyEntry()], 'cursor'))).mockImplementationOnce(() => new Promise(() => {}))
    else attempts.mockResolvedValueOnce(ok(copyAttempts(copyEntry(), 'cursor'))).mockImplementationOnce(() => new Promise(() => {}))
    render(<CashHistoryKitchenReprints {...props} read={read} attemptsRead={attempts} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    if (!copies) {
      fireEvent.click(panel().getByRole('button', { name: 'ดูครั้งที่พยายามส่งสำเนานี้' }))
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    }
    const area = copies ? panel : attemptPanel
    const more = copies ? 'อ่านสำเนาครัวเพิ่มเติม' : 'อ่านครั้งที่พยายามส่งสำเนาเพิ่มเติม'
    const refresh = copies ? 'อ่านประวัติสำเนาครัวใหม่' : 'อ่านครั้งที่พยายามส่งสำเนาใหม่'
    const record = copies ? /ผู้ขอ requester/ : /ครั้งที่ 3 · ไม่ทราบผล/
    expect(area().getByText(record)).toBeTruthy()
    fireEvent.click(area().getByRole('button', { name: more }))
    await act(async () => { await vi.advanceTimersByTimeAsync(10000) })
    expect(area().getByRole('alert')).toBeTruthy()
    expect(area().queryByText(record)).toBeNull()
    expect(copies ? read.mock.calls[1][3]?.aborted : attempts.mock.calls[1][4]?.aborted).toBe(true)
    expect(copies ? read : attempts).toHaveBeenCalledTimes(2)
    fireEvent.click(area().getByRole('button', { name: refresh }))
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(copies ? read.mock.calls[2][2] : attempts.mock.calls[2][3]).toEqual({ limit: 20 })
    expect(area().getByText(record)).toBeTruthy()
    expect(area().queryByRole('button', { name: /^(ส่งซ้ำ|พิมพ์|ลองส่ง)/ })).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  } finally { vi.useRealTimers() }
})

it.each(['cycle', 'empty'])('hides an inconsistent kitchen copy list after a %s until explicit refresh', async fault => {
  const read = reader().mockResolvedValueOnce(ok(copyPage([copyEntry(3)], 'A')))
    .mockResolvedValueOnce(ok(copyPage([copyEntry(2)], 'B')))
    .mockResolvedValueOnce(ok(fault === 'cycle' ? copyPage([copyEntry(1)], 'A') : copyPage([])))
    .mockResolvedValueOnce(ok(copyPage([copyEntry(3)], 'B')))
    .mockResolvedValueOnce(ok(copyPage([copyEntry(2)], 'A')))
  render(<CashHistoryKitchenReprints {...props} read={read} />)
  const more = async () => userEvent.click(await panel().findByRole('button', { name: 'อ่านสำเนาครัวเพิ่มเติม' }))
  await more()
  await more()
  await panel().findByRole('alert')
  expect(panel().queryByText(/ผู้ขอ requester/)).toBeNull()
  expect(read).toHaveBeenCalledTimes(3)
  await userEvent.click(panel().getByRole('button', { name: 'อ่านประวัติสำเนาครัวใหม่' }))
  await more()
  await waitFor(() => expect(panel().getAllByRole('button', { name: 'ดูครั้งที่พยายามส่งสำเนานี้' })).toHaveLength(2))
  expect(panel().queryByRole('alert')).toBeNull()
})

it.each(['cycle', 'empty'])('isolates a %s in kitchen copy attempts from the parent copy list', async fault => {
  const attempt = (n: number, cursor: string | null) => ({
    ...copyAttempts(copyEntry(), cursor), items: [{ ...copyAttempts().items[0], printAttemptId: 'att-' + n, attemptNumber: n }],
  })
  const read = reader(), attempts = attemptsReader().mockResolvedValueOnce(ok(attempt(3, 'A')))
    .mockResolvedValueOnce(ok(attempt(2, 'B')))
    .mockResolvedValueOnce(ok(fault === 'cycle' ? attempt(1, 'A') : { ...copyAttempts(), items: [] }))
  render(<CashHistoryKitchenReprints {...props} read={read} attemptsRead={attempts} />)
  await userEvent.click(await panel().findByRole('button', { name: 'ดูครั้งที่พยายามส่งสำเนานี้' }))
  const more = async () => userEvent.click(await attemptPanel().findByRole('button', { name: 'อ่านครั้งที่พยายามส่งสำเนาเพิ่มเติม' }))
  await more()
  await attemptPanel().findByText(/ครั้งที่ 2/)
  await more()
  await attemptPanel().findByRole('alert')
  expect(attemptPanel().queryByText(/ครั้งที่ 1/)).toBeNull()
  expect(panel().getByText(/ผู้ขอ requester/)).toBeTruthy()
  expect(attempts).toHaveBeenCalledTimes(3)
  expect(read).toHaveBeenCalledOnce()
})
