import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import App from '../App.tsx'
import type { QueryResult } from '../api/orderingClient.ts'
import type { DeliveryOverview } from '../api/deliveryOverviewContracts.ts'
import { at, deliveryView, legacyDeliveryView } from '../api/deliveryOverviewTestFixtures.ts'
import { createOrderingPreview } from '../ordering/orderingPreview.ts'
import { DataFreshnessSidebar } from './DataFreshnessPanel.tsx'
import { DeliveryOverviewPanel } from './DeliveryOverviewPanel.tsx'

it('keeps Data Sent pending for drawer audit alone even after other channels were acknowledged', () => {
  const overview = deliveryView(0, 0, 0, 2, 0, 3)
  render(<DataFreshnessSidebar state={{ synced: { phase: 'unsupported' }, sent: { phase: 'ready', timestamp: at, overview } }} />)
  expect(screen.getByText('ยังมีรายการรอยืนยัน')).toBeTruthy()
  expect(screen.getByText('ประวัติลิ้นชักรอ 3')).toBeTruthy()
  expect(screen.queryByText('รายการในคิวที่อ่านได้รับการยืนยันแล้ว')).toBeNull()
})

it('shows drawer delivery detail, lease states and disabled sender warning without operational controls', () => {
  const overview = deliveryView(0, 0, 0, 1, 0, 4)
  overview.drawerAuditDeliveryEnabled = false
  Object.assign(overview.snapshot.drawerAudits, { inFlightCount: 1, delayedCount: 1, expiredLeaseCount: 1, unknownCount: 1 })
  render(<DeliveryOverviewPanel reading={{ phase: 'ready', timestamp: at, overview }} />)
  const drawer = within(screen.getByRole('region', { name: 'ประวัติลิ้นชักไปส่วนกลาง' }))
  expect(drawer.getByText('4 / 0 / 4')).toBeTruthy()
  expect(drawer.getByText('อยู่ระหว่างส่ง').nextElementSibling?.textContent).toBe('1')
  expect(drawer.getByText('รอถึงเวลาส่งหรือลองใหม่').nextElementSibling?.textContent).toBe('1')
  expect(drawer.getByText('การส่งเดิมหมดช่วงเวลาที่จองไว้').nextElementSibling?.textContent).toBe('1')
  expect(drawer.getByText('สถานะที่ระบบยังจำแนกไม่ได้').nextElementSibling?.textContent).toBe('1')
  expect(screen.getByText(/มีประวัติลิ้นชักรอยืนยัน แต่ยังไม่ได้ตั้งค่าเปิดส่ง/)).toBeTruthy()
  expect(screen.getByText(/ไม่ใช่การยืนยันว่าลิ้นชักเปิดจริง/)).toBeTruthy()
  expect(screen.queryAllByRole('button')).toHaveLength(0)
  expect(screen.queryAllByRole('textbox')).toHaveLength(0)
})

it('shows the validated latest drawer acknowledgement in both the aggregate and its channel', () => {
  const overview = deliveryView(0, 0, 0, 1, 0, 0, 2)
  const latest = '2026-11-21T03:00:00.1234568Z'
  overview.snapshot.lastConfirmedAt = latest
  overview.snapshot.drawerAudits.lastConfirmedAt = latest
  render(<DeliveryOverviewPanel reading={{ phase: 'ready', timestamp: latest, overview }} />)
  expect(screen.getByText('รายการในคิวที่อ่านได้รับการยืนยันแล้ว')).toBeTruthy()
  expect(screen.getAllByRole('time').filter(node => node.getAttribute('datetime') === latest)).toHaveLength(2)
  expect(screen.queryByText(/มีประวัติลิ้นชักรอยืนยัน แต่ยังไม่ได้ตั้งค่าเปิดส่ง/)).toBeNull()
})

it('qualifies v2 confirmation as partial without inventing drawer zeros, details or sender state', () => {
  const overview = legacyDeliveryView(0, 0, 0, 1)
  render(<DeliveryOverviewPanel reading={{ phase: 'ready', timestamp: at, overview }} />)
  expect(screen.getByText('คิวเดิมที่อ่านได้รับการยืนยันแล้ว')).toBeTruthy()
  expect(screen.getByText('ภาพรวมจากบริการรุ่นเดิม ยังไม่รวม audit ลิ้นชัก')).toBeTruthy()
  expect(screen.queryByText('รายการในคิวที่อ่านได้รับการยืนยันแล้ว')).toBeNull()
  expect(screen.queryByText(/ประวัติลิ้นชักรอ 0/)).toBeNull()
  expect(screen.queryByRole('region', { name: 'ประวัติลิ้นชักไปส่วนกลาง' })).toBeNull()
  expect(screen.queryByText(/· ประวัติลิ้นชัก ยังไม่เปิด/)).toBeNull()
})

it('retains known pending v2 work while qualifying missing drawer coverage', () => {
  const overview = legacyDeliveryView(1)
  render(<DeliveryOverviewPanel reading={{ phase: 'ready', timestamp: null, overview }} />)
  expect(screen.getByText('ยังมีรายการรอยืนยัน')).toBeTruthy()
  expect(screen.getByText(/ยังไม่รวม audit ลิ้นชัก/)).toBeTruthy()
  expect(screen.queryByText('คิวเดิมที่อ่านได้รับการยืนยันแล้ว')).toBeNull()
})

it('clears observed drawer counts after refresh failure and only reads while navigating system status', async () => {
  const user = userEvent.setup(), fixture = createOrderingPreview()
  const overview = deliveryView(0, 0, 0, 1, 0, 2)
  const deliveryOverview = vi.fn(async (): Promise<QueryResult<DeliveryOverview>> => ({ kind: 'ok', value: overview }))
  render(<App client={{ ...fixture.client, deliveryOverview }} preview />)
  const sidebar = within(screen.getByRole('region', { name: 'สถานะข้อมูลส่วนกลาง' }))
  await sidebar.findByText('ประวัติลิ้นชักรอ 2')
  await user.click(screen.getByRole('button', { name: 'สถานะระบบ' }))
  expect(await screen.findByRole('region', { name: 'ประวัติลิ้นชักไปส่วนกลาง' })).toBeTruthy()
  deliveryOverview.mockResolvedValue({ kind: 'unavailable', reason: 'network' })
  await user.click(screen.getByRole('button', { name: 'อ่านสถานะใหม่' }))
  await waitFor(() => expect(sidebar.getByText('อ่านข้อมูลไม่ได้')).toBeTruthy())
  expect(screen.queryByText('ประวัติลิ้นชักรอ 2')).toBeNull()
  expect(screen.queryByRole('region', { name: 'ประวัติลิ้นชักไปส่วนกลาง' })).toBeNull()
  expect(screen.queryByText('รายการในคิวที่อ่านได้รับการยืนยันแล้ว')).toBeNull()
  expect(fixture.state.postedBodies).toHaveLength(0)
})
