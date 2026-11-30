import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { createOrderingClient, type OrderingSession, type QueryResult } from '../api/orderingClient.ts'
import { parseManualDrawerReadiness, type ManualDrawerReadiness } from '../api/manualDrawerReadinessContracts.ts'
import { ManualDrawerReadinessPanel, type ManualDrawerReadinessPort } from './ManualDrawerReadinessPanel.tsx'
import { createOrderingPreview } from '../ordering/orderingPreview.ts'
import App from '../App.tsx'

const scope = { serviceOrigin: 'https://branch.example', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE' }
const session: OrderingSession = { ...scope, deviceCredential: 'test-device-credential', employeeSessionToken: 'test-session-token' }
const ready = (): ManualDrawerReadiness => ({ schemaVersion: 1, branchId: scope.branchId, asOf: '2026-11-30T02:00:00Z', storeSessionId: 'STORE', shiftId: 'SHIFT', storeOpen: true, shiftOpen: true,
  cashierPrinterId: 'CASHIER', drawerSupported: true, pulseConfigured: true, configurationReady: true, blockers: [], commandAvailable: false, availabilityReason: 'CommandNotImplemented', hardwareStatus: 'Unknown' })
const missing = (): ManualDrawerReadiness => ({ ...ready(), storeSessionId: null, shiftId: null, storeOpen: false, shiftOpen: false,
  cashierPrinterId: null, drawerSupported: false, pulseConfigured: false, configurationReady: false, blockers: ['StoreNotOpen', 'ShiftNotOpen', 'CashierPrinterMissing'] })
const ok = (value = ready()): QueryResult<ManualDrawerReadiness> => ({ kind: 'ok', value })
const port = (read = vi.fn(async () => ok())): ManualDrawerReadinessPort => ({ manualDrawerReadiness: read, manualDrawerReadinessScope: scope })
function deferred<T>() { let resolve!: (v: T) => void; const promise = new Promise<T>(r => { resolve = r }); return { promise, resolve } }
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('manual drawer readiness evidence', () => {
  it('accepts complete, blocked and closed-store observations while projecting only public fields', () => {
    expect(parseManualDrawerReadiness({ ...ready(), pin: 'not-projected', host: 'not-projected', pulse: 'not-projected' }, scope.branchId)).toEqual(ready())
    expect(parseManualDrawerReadiness(missing(), scope.branchId)).toEqual(missing())
    expect(parseManualDrawerReadiness({ ...missing(), storeSessionId: 'CLOSED-STORE' }, scope.branchId).storeSessionId).toBe('CLOSED-STORE')
    expect(parseManualDrawerReadiness({ ...ready(), configurationReady: false, blockers: ['PrinterUnsupported'] }, scope.branchId).blockers).toEqual(['PrinterUnsupported'])
    expect(parseManualDrawerReadiness({ ...ready(), pulseConfigured: false, configurationReady: false, blockers: ['PulseInvalid'] }, scope.branchId).blockers).toEqual(['PulseInvalid'])
    expect(parseManualDrawerReadiness({ ...ready(), drawerSupported: false, pulseConfigured: false, configurationReady: false, blockers: ['DrawerUnsupported'] }, scope.branchId).blockers).toEqual(['DrawerUnsupported'])
  })
  it.each([
    { branchId: 'OTHER' }, { schemaVersion: 2 }, { asOf: '2026-11-30' }, { commandAvailable: true }, { availabilityReason: 'Available' }, { hardwareStatus: 'Ready' },
    { storeSessionId: null }, { shiftId: null }, { storeOpen: false }, { configurationReady: false }, { blockers: ['Unknown'] }, { blockers: ['PulseInvalid'] },
    { drawerSupported: false }, { cashierPrinterId: null }, { shiftOpen: false }, { pulseConfigured: 'true' }, { blockers: ['PrinterUnsupported', 'PrinterUnsupported'] },
  ])('rejects malformed or incoherent evidence %j', patch => {
    expect(() => parseManualDrawerReadiness({ ...ready(), ...patch }, scope.branchId)).toThrow('Invalid manual drawer readiness.')
  })
  it('requires blockers in canonical order and suppresses device blockers when cashier configuration is absent', () => {
    expect(() => parseManualDrawerReadiness({ ...missing(), blockers: ['ShiftNotOpen', 'StoreNotOpen', 'CashierPrinterMissing'] }, scope.branchId)).toThrow()
    expect(() => parseManualDrawerReadiness({ ...missing(), blockers: [...missing().blockers, 'DrawerUnsupported'] }, scope.branchId)).toThrow()
    expect(() => parseManualDrawerReadiness({ ...missing(), pulseConfigured: true }, scope.branchId)).toThrow()
  })
  it('uses one authenticated GET with no PIN/body or mutation and exposes credential-free full scope', async () => {
    const fetcher = vi.fn(async () => response(ready())); const client = createOrderingClient(session, { fetch: fetcher })
    expect(await client.manualDrawerReadiness()).toEqual(ok()); expect(client.manualDrawerReadinessScope).toEqual(scope)
    expect(fetcher).toHaveBeenCalledOnce()
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://branch.example/api/v1/ordering/manual-drawer/readiness'); expect(init.method).toBe('GET'); expect(init.body).toBeUndefined()
    expect(init.cache).toBe('no-store'); expect(init.credentials).toBe('omit'); expect(init.redirect).toBe('error')
    expect(init.headers).toMatchObject({ Authorization: 'Device test-device-credential', 'X-POS-Employee-Session': 'test-session-token' })
    expect(JSON.stringify(client.manualDrawerReadinessScope)).not.toMatch(/credential|token|pin/i)
  })
  it('maps authorization, missing endpoint, network and malformed evidence to unavailable without retries', async () => {
    for (const result of [response({}, 403), response({}, 404), response({ ...ready(), hardwareStatus: 'Ready' }), response({ ...ready(), branchId: 'OTHER' })]) {
      const fetcher = vi.fn(async () => result); expect((await createOrderingClient(session, { fetch: fetcher }).manualDrawerReadiness()).kind).toBe('unavailable'); expect(fetcher).toHaveBeenCalledOnce()
    }
    const fetcher = vi.fn(async () => { throw new Error('PRIVATE'); }); expect(await createOrderingClient(session, { fetch: fetcher }).manualDrawerReadiness()).toEqual({ kind: 'unavailable', reason: 'network' }); expect(fetcher).toHaveBeenCalledOnce()
  })
})

describe('manual drawer readiness panel', () => {
  it('shows configured conditions with Unknown physical status and permanently disabled lock action, no PIN or POST', async () => {
    const read = vi.fn(async () => ok()); render(<ManualDrawerReadinessPanel port={port(read)} />)
    await screen.findByText('เงื่อนไขจากข้อมูลที่บันทึกครบ แต่ยังไม่เปิดใช้คำสั่ง')
    expect(screen.getByText('สถานะอุปกรณ์จริง: Unknown — ยังไม่ได้ตรวจลิ้นชักจริง')).toBeTruthy()
    const action = screen.getByRole('button', { name: '🔒 เปิดลิ้นชักด้วยตนเอง' }) as HTMLButtonElement
    expect(action.disabled).toBe(true); fireEvent.click(action); expect(read).toHaveBeenCalledOnce(); expect(screen.queryByRole('textbox')).toBeNull()
  })
  it('shows every recorded blocker and handles a legacy capability without pretending the device is ready', async () => {
    const view = render(<ManualDrawerReadinessPanel port={port(vi.fn(async () => ok(missing())))} />)
    await screen.findByText('ร้านยังไม่เปิด'); expect(screen.getByText('กะยังไม่เปิด')).toBeTruthy(); expect(screen.getByText('ยังไม่มีเครื่องพิมพ์แคชเชียร์ที่เปิดใช้')).toBeTruthy()
    view.rerender(<ManualDrawerReadinessPanel port={{}} />); await screen.findByText('ยังไม่เชื่อมต่อข้อมูลความพร้อมลิ้นชักจากบริการสาขารุ่นนี้')
    expect(screen.queryByText('เงื่อนไขจากข้อมูลที่บันทึกครบ แต่ยังไม่เปิดใช้คำสั่ง')).toBeNull()
  })
  it('hides prior configuration while refreshing, ignores stale reads and reports invalid/foreign results', async () => {
    const old = deferred<QueryResult<ManualDrawerReadiness>>()
    const read = vi.fn().mockResolvedValueOnce(ok()).mockReturnValueOnce(old.promise).mockResolvedValueOnce(ok(missing())).mockResolvedValueOnce(ok({ ...ready(), branchId: 'FOREIGN' }))
    render(<ManualDrawerReadinessPanel port={port(read)} />); await screen.findByText('เงื่อนไขจากข้อมูลที่บันทึกครบ แต่ยังไม่เปิดใช้คำสั่ง')
    fireEvent.click(screen.getByRole('button', { name: 'อ่านความพร้อมลิ้นชักใหม่' })); expect(screen.queryByText('เงื่อนไขจากข้อมูลที่บันทึกครบ แต่ยังไม่เปิดใช้คำสั่ง')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'อ่านความพร้อมลิ้นชักใหม่' })); await screen.findByText('ร้านยังไม่เปิด')
    await act(async () => old.resolve(ok())); expect(screen.queryByText('เงื่อนไขจากข้อมูลที่บันทึกครบ แต่ยังไม่เปิดใช้คำสั่ง')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'อ่านความพร้อมลิ้นชักใหม่' })); await screen.findByRole('alert'); expect(screen.queryByText('ร้านยังไม่เปิด')).toBeNull()
  })
  it('isolates all owner dimensions and late responses when port/client changes', async () => {
    const old = deferred<QueryResult<ManualDrawerReadiness>>(); let signal: AbortSignal | undefined
    const first = { ...port(), manualDrawerReadiness: (value?: AbortSignal) => { signal = value; return old.promise } }
    const view = render(<ManualDrawerReadinessPanel port={first} />)
    await waitFor(() => expect(signal).toBeTruthy())
    for (const dimension of [{ serviceOrigin: 'https://other.example' }, { branchId: 'OTHER' }, { deviceId: 'OTHER' }, { employeeId: 'OTHER' }]) {
      const owner = { ...scope, ...dimension }; view.rerender(<ManualDrawerReadinessPanel port={{ ...port(vi.fn(async () => ok({ ...missing(), branchId: owner.branchId }))), manualDrawerReadinessScope: owner }} />)
      await screen.findByText('ร้านยังไม่เปิด')
    }
    expect(signal?.aborted).toBe(true); await act(async () => old.resolve(ok())); expect(screen.queryByText('เงื่อนไขจากข้อมูลที่บันทึกครบ แต่ยังไม่เปิดใช้คำสั่ง')).toBeNull()
  })
  it('is present in System Status and disappears on lock without changing authenticated state', async () => {
    const fixture = createOrderingPreview(), read = vi.fn(async () => ok({ ...ready(), branchId: fixture.client.scope.branchId }))
    render(<App client={{ ...fixture.client, manualDrawerReadiness: read, manualDrawerReadinessScope: { ...fixture.client.scope, employeeId: 'TEST' } }} />)
    fireEvent.click(screen.getByRole('button', { name: 'สถานะระบบ' })); await screen.findByRole('region', { name: 'ความพร้อมลิ้นชักเงิน' }); await screen.findByText('เงื่อนไขจากข้อมูลที่บันทึกครบ แต่ยังไม่เปิดใช้คำสั่ง')
    expect(read).toHaveBeenCalledOnce(); fireEvent.click(screen.getByRole('button', { name: 'ล็อกหน้าจอ' })); expect(screen.queryByRole('region', { name: 'ความพร้อมลิ้นชักเงิน' })).toBeNull()
  })
})
