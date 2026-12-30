import { StrictMode } from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from '../App.tsx'
import { previewDetail } from './preview.ts'
import { createOrderingPreview } from './orderingPreview.ts'
import { basketPanelStrings as bs, editorIssueLabels } from './basketPanelStrings.ts'
import * as editorModule from './basketEditor.ts'

type Fixture = ReturnType<typeof createOrderingPreview>
async function open(user: ReturnType<typeof userEvent.setup>, fixture: Fixture) {
  const view = render(<StrictMode><App client={fixture.client} ordering={{ factory: fixture.factory }} preview /></StrictMode>)
  await user.click(await screen.findByRole('button', { name: /A04/ }))
  await user.click(await screen.findByRole('button', { name: 'เปิดหน้ารายการ' }))
  await screen.findByRole('button', { name: 'เลือกเมนู น้ำเปล่า' })
  await waitFor(() => expect(screen.queryByText(bs.loading)).toBeNull())
  return view
}
async function addWater(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'เลือกเมนู น้ำเปล่า' }))
  await user.click(within(screen.getByRole('dialog', { name: 'เลือก Topping' })).getByRole('button', { name: 'ลงตะกร้า' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
}
afterEach(() => vi.restoreAllMocks())

describe('PC POS complete ordering workspace', () => {
  it('separates SubItem selection from the Topping popover and persists the original root/option IDs', async () => {
    const user = userEvent.setup(), fixture = createOrderingPreview()
    await open(user, fixture)
    expect((screen.getByRole('button', { name: 'เลือกเมนู ข้าวผัดปู' }) as HTMLButtonElement).disabled).toBe(true)
    await user.click(screen.getByRole('button', { name: 'เลือกเมนู ผัดเปรี้ยวหวาน' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    const subitems = within(screen.getByRole('region', { name: 'เลือกรายการย่อย' }))
    expect((subitems.getByRole('button', { name: 'เลือก Topping' }) as HTMLButtonElement).disabled).toBe(true)
    await user.click(subitems.getByRole('radio', { name: /ไก่ชิ้น/ }))
    const popover = within(screen.getByRole('dialog', { name: 'เลือก Topping' }))
    expect(popover.queryByRole('radio', { name: /ไก่ชิ้น|เต้าหู้/ })).toBeNull()
    await user.clear(popover.getByRole('spinbutton', { name: 'จำนวน ไข่ดาว' }))
    await user.type(popover.getByRole('spinbutton', { name: 'จำนวน ไข่ดาว' }), '2')
    await user.click(popover.getByRole('button', { name: 'ลงตะกร้า' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const saved = await fixture.baskets.load(fixture.scope)
    expect(saved?.lines).toEqual([{ sellableItemId: 'DEMO-STIR', quantity: 1, fulfillmentType: 'DineIn', comment: null, options: [
      { optionGroupId: 'DEMO-SUB', sellableItemId: 'DEMO-CHICKEN', quantity: 1 },
      { optionGroupId: 'DEMO-TOPPING', sellableItemId: 'DEMO-EGG', quantity: 2 },
    ] }])
    expect(fixture.state.postedBodies).toHaveLength(0)
  })

  it('opens direct Topping selection and blocks fractional or excessive option quantities', async () => {
    const user = userEvent.setup(), fixture = createOrderingPreview()
    await open(user, fixture)
    await user.click(screen.getByRole('button', { name: 'เลือกเมนู ข้าวผัดกุ้ง' }))
    expect(screen.queryByRole('region', { name: 'เลือกรายการย่อย' })).toBeNull()
    const dialog = screen.getByRole('dialog'), popover = within(dialog)
    const quantity = popover.getByRole('spinbutton', { name: 'จำนวน ไข่ดาว' })
    for (const value of ['3', '1.5', '-1']) {
      fireEvent.change(quantity, { target: { value } })
      expect((popover.getByRole('button', { name: 'ลงตะกร้า' }) as HTMLButtonElement).disabled).toBe(true)
    }
    await user.clear(quantity); await user.type(quantity, '1')
    await user.click(popover.getByRole('button', { name: 'ลงตะกร้า' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect((await fixture.baskets.load(fixture.scope))?.lines[0].options?.[0].quantity).toBe(1)
  })

  it('Escape closes the popover and returns keyboard focus without saving a draft', async () => {
    const user = userEvent.setup(), fixture = createOrderingPreview()
    await open(user, fixture)
    const trigger = screen.getByRole('button', { name: 'เลือกเมนู น้ำเปล่า' })
    await user.click(trigger)
    expect(document.activeElement).toBe(screen.getByRole('dialog'))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(trigger)
    expect(await fixture.baskets.load(fixture.scope)).toBeNull()
  })

  it('selecting a menu from Sent reveals Basket and its fulfillment choice before a persisted add', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    await open(user, fixture)
    await user.click(screen.getByRole('radio', { name: bs.takeaway }))
    await user.click(screen.getByRole('tab', { name: 'ส่งแล้ว' }))
    await user.click(screen.getByRole('button', { name: 'เลือกเมนู น้ำเปล่า' }))
    expect(screen.getByRole('tab', { name: 'ตะกร้า (0)' }).getAttribute('aria-selected')).toBe('true')
    expect((screen.getByRole('radio', { name: bs.takeaway }) as HTMLInputElement).checked).toBe(true)
    expect(await fixture.baskets.load(fixture.scope)).toBeNull()
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'ลงตะกร้า' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect((await fixture.baskets.load(fixture.scope))?.lines[0].fulfillmentType).toBe('Takeaway')
  })

  it('preserves mixed fulfillment and committed edits through tabs, main navigation, back and remount', async () => {
    const user = userEvent.setup(), fixture = createOrderingPreview()
    const view = await open(user, fixture)
    await addWater(user)
    await user.click(screen.getByRole('radio', { name: bs.takeaway }))
    await addWater(user)
    expect((await fixture.baskets.load(fixture.scope))?.lines.map(line => line.fulfillmentType)).toEqual(['DineIn', 'Takeaway'])
    await user.click(screen.getByRole('tab', { name: 'ส่งแล้ว' }))
    expect(screen.queryByRole('button', { name: /^ส่งออเดอร์/ })).toBeNull()
    await user.keyboard('{ArrowLeft}')
    expect(screen.getByRole('tab', { name: 'ตะกร้า (2)' }).getAttribute('aria-selected')).toBe('true')
    await user.click(screen.getByRole('button', { name: 'หน้าหลัก' }))
    await user.click(screen.getByRole('button', { name: 'โต๊ะ' }))
    await screen.findByRole('tab', { name: 'ตะกร้า (2)' })
    await user.click(screen.getByRole('button', { name: 'กลับผังโต๊ะ' }))
    await user.click(screen.getByRole('button', { name: 'เปิดหน้ารายการ' }))
    await screen.findByRole('tab', { name: 'ตะกร้า (2)' })
    view.unmount()
    await open(user, fixture)
    await screen.findByRole('tab', { name: 'ตะกร้า (2)' })
    expect(fixture.state.postedBodies).toHaveLength(0)
  })

  it('submits the persisted basket once, retains acceptance, and refreshes authoritative Sent data', async () => {
    const user = userEvent.setup(), fixture = createOrderingPreview()
    await open(user, fixture)
    await addWater(user)
    await user.click(screen.getByRole('button', { name: 'ส่งออเดอร์ 1 รายการ' }))
    await screen.findByRole('button', { name: 'ปิดข้อความรับออร์เดอร์' })
    expect(screen.getAllByText(bs.accepted).length).toBeGreaterThanOrEqual(2)
    expect(fixture.state.postedBodies).toHaveLength(1)
    const posted = JSON.parse(fixture.state.postedBodies[0])
    expect(posted.context.tableSessionId).toBe(fixture.scope.tableSessionId)
    expect(posted.lines).toEqual([{ sellableItemId: 'DEMO-WATER', quantity: 1, fulfillmentType: 'DineIn', comment: null, options: [] }])
    await user.click(screen.getByRole('tab', { name: 'ส่งแล้ว' }))
    const sent = within(screen.getByRole('tabpanel', { name: 'ส่งแล้ว' }))
    expect(await sent.findByText('DEMO-BATCH-1')).toBeTruthy()
    expect(sent.getByTestId('net-total').textContent).toBe('20.00 บาท')
    expect(sent.queryByRole('button', { name: /ส่งออเดอร์|เพิ่มจำนวน|ลบรายการ/ })).toBeNull()
    expect((await fixture.baskets.load(fixture.scope))?.lines ?? []).toHaveLength(0)
    expect(fixture.state.postedBodies).toHaveLength(1)
  })

  it('lost acknowledgement remains pending until explicit GET recovery, including after remount', async () => {
    const user = userEvent.setup(), fixture = createOrderingPreview()
    fixture.state.postBehavior = 'lostAfterAccept'
    const view = await open(user, fixture)
    await addWater(user)
    await user.click(screen.getByRole('button', { name: 'ส่งออเดอร์ 1 รายการ' }))
    await screen.findByText(bs.pending)
    const pending = await fixture.baskets.load(fixture.scope)
    expect(screen.queryByRole('button', { name: /^ส่งออเดอร์/ })).toBeNull()
    expect(pending?.pendingRequestId).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'ปิดข้อความรับออร์เดอร์' })).toBeNull()
    view.unmount()
    await open(user, fixture)
    expect(fixture.state.postedBodies).toHaveLength(1)
    await user.click(await screen.findByRole('button', { name: bs.check }))
    await screen.findByRole('button', { name: 'ปิดข้อความรับออร์เดอร์' })
    expect(fixture.state.postedBodies).toHaveLength(1)
    expect(screen.getAllByText(new RegExp(pending!.pendingRequestId!)).length).toBeGreaterThan(0)
  })

  it('retries only on explicit request using the original body and request ID', async () => {
    const user = userEvent.setup(), fixture = createOrderingPreview()
    fixture.state.postBehavior = 'unavailable'
    await open(user, fixture); await addWater(user)
    await user.click(screen.getByRole('button', { name: 'ส่งออเดอร์ 1 รายการ' }))
    await screen.findByText(bs.pending)
    expect((screen.getByRole('button', { name: 'เลือกเมนู น้ำเปล่า' }) as HTMLButtonElement).disabled).toBe(true)
    fixture.state.postBehavior = 'accept'
    await user.click(screen.getByRole('button', { name: bs.retry }))
    await screen.findByRole('button', { name: 'ปิดข้อความรับออร์เดอร์' })
    expect(fixture.state.postedBodies).toHaveLength(2)
    expect(fixture.state.postedBodies[1]).toBe(fixture.state.postedBodies[0])
  })

  it('rejection keeps the draft without claiming acceptance or refreshing it into Sent', async () => {
    const user = userEvent.setup(), fixture = createOrderingPreview()
    fixture.state.postBehavior = 'reject'
    await open(user, fixture); await addWater(user)
    await user.click(screen.getByRole('button', { name: 'ส่งออเดอร์ 1 รายการ' }))
    await screen.findByText(bs.rejected)
    expect(screen.queryByRole('button', { name: 'ปิดข้อความรับออร์เดอร์' })).toBeNull()
    expect((await fixture.baskets.load(fixture.scope))?.lines).toHaveLength(1)
    await user.click(screen.getByRole('tab', { name: 'ส่งแล้ว' }))
    expect(screen.queryByText('DEMO-BATCH-1')).toBeNull()
    expect(screen.queryByTestId('net-total')).toBeNull()
  })

  it('blocks additions and submission after a frozen catalog mismatch without repricing the stored draft', async () => {
    const user = userEvent.setup(), fixture = createOrderingPreview()
    await open(user, fixture); await addWater(user)
    const saved = await fixture.baskets.load(fixture.scope)
    fixture.state.menu = { ...fixture.state.menu, masterDataVersion: 'DEMO-NEW' }
    await user.click(screen.getByRole('button', { name: bs.refresh }))
    await screen.findByText(editorIssueLabels.catalogChanged)
    expect(screen.queryByRole('button', { name: 'เลือกเมนู น้ำเปล่า' })).toBeNull()
    expect((screen.getByRole('button', { name: 'ส่งออเดอร์ 1 รายการ' }) as HTMLButtonElement).disabled).toBe(true)
    expect(await fixture.baskets.load(fixture.scope)).toEqual(saved)
  })

  it('an unavailable required Topping cannot be bypassed in the popover', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    fixture.state.menu = { ...fixture.state.menu, items: fixture.state.menu.items.map(item => item.sellableItemId !== 'DEMO-RICE' ? item : {
      ...item, optionGroups: item.optionGroups.map(group => ({ ...group, minSelections: 1, options: group.options.map(option => ({ ...option, availability: { ...option.availability, soldOut: true } })) })),
    }) }
    await open(user, fixture)
    await user.click(screen.getByRole('button', { name: 'เลือกเมนู ข้าวผัดกุ้ง' }))
    const popover = within(screen.getByRole('dialog'))
    expect((popover.getByRole('spinbutton', { name: 'จำนวน ไข่ดาว' }) as HTMLInputElement).disabled).toBe(true)
    expect((popover.getByRole('button', { name: 'ลงตะกร้า' }) as HTMLButtonElement).disabled).toBe(true)
    expect(await fixture.baskets.load(fixture.scope)).toBeNull()
  })

  it('availability changing after a persisted add blocks the entire submission and preserves the draft', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    await open(user, fixture); await addWater(user)
    const saved = await fixture.baskets.load(fixture.scope)
    fixture.state.menu = { ...fixture.state.menu, items: fixture.state.menu.items.map(item => item.sellableItemId !== 'DEMO-WATER' ? item : { ...item, availability: { ...item.availability, soldOut: true } }) }
    await user.click(screen.getByRole('button', { name: 'ส่งออเดอร์ 1 รายการ' }))
    await screen.findByText('สินค้าหรือตัวเลือกบางรายการยังไม่พร้อมขาย โปรดตรวจสอบตะกร้า')
    expect(within(screen.getByRole('article', { name: /น้ำเปล่า/ })).getByText('เมนูนี้ · หมดแล้ว')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: bs.refresh }))
    await screen.findByText('เมนูนี้ · หมดแล้ว')
    expect(fixture.state.postedBodies).toHaveLength(0)
    expect(await fixture.baskets.load(fixture.scope)).toEqual(saved)
  })

  it('storage failure is not an editable empty basket and does not expose submit or menu actions', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    vi.spyOn(fixture.factory, 'open').mockImplementation(() => { throw new Error('Synthetic unavailable storage') })
    render(<App client={fixture.client} ordering={{ factory: fixture.factory }} />)
    await user.click(await screen.findByRole('button', { name: /A04/ }))
    await user.click(await screen.findByRole('button', { name: 'เปิดหน้ารายการ' }))
    await screen.findByText(editorIssueLabels.storageUnavailable)
    expect(screen.queryByRole('button', { name: 'เลือกเมนู น้ำเปล่า' })).toBeNull()
    expect(screen.queryByText(bs.empty)).toBeNull()
    expect(screen.getByRole('tab', { name: 'ตะกร้า (—)' })).toBeDefined()
    expect((screen.getByRole('button', { name: 'ส่งออเดอร์ — รายการ' }) as HTMLButtonElement).disabled).toBe(true)
    expect(fixture.state.postedBodies).toHaveLength(0)
  })

  it('a lock discovered at submit preflight prevents sending and retains the draft', async () => {
    const user = userEvent.setup(), fixture = createOrderingPreview()
    await open(user, fixture); await addWater(user)
    fixture.state.locked = true
    await user.click(screen.getByRole('button', { name: 'ส่งออเดอร์ 1 รายการ' }))
    await screen.findByText(editorIssueLabels.sessionLocked)
    expect(fixture.state.postedBodies).toHaveLength(0)
    expect((await fixture.baskets.load(fixture.scope))?.lines).toHaveLength(1)
  })

  it('a new employee client on the same device cannot inherit draft or selection UI', async () => {
    const user = userEvent.setup(), first = createOrderingPreview()
    const view = await open(user, first); await addWater(user)
    await user.click(screen.getByRole('button', { name: 'เลือกเมนู ผัดเปรี้ยวหวาน' }))
    const next = createOrderingPreview({ factory: first.factory, employeeId: 'PREVIEW-OTHER' })
    view.rerender(<App client={next.client} ordering={{ factory: next.factory }} />)
    expect(screen.queryByRole('tab')).toBeNull()
    await user.click(await screen.findByRole('button', { name: /A04/ }))
    await user.click(await screen.findByRole('button', { name: 'เปิดหน้ารายการ' }))
    await screen.findByText(bs.empty)
    expect(screen.queryByRole('region', { name: 'เลือกรายการย่อย' })).toBeNull()
    expect((await first.baskets.load(first.scope))?.lines).toHaveLength(1)
    expect(await next.baskets.load(next.scope)).toBeNull()
  })

  it('keeps durable acceptance and local-write warnings while refreshing the independent read view', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    const original = editorModule.createBasketEditor(fixture.client, fixture.scope.tableSessionId, fixture.factory)
    const state: editorModule.BasketEditorState = { ...original.getSnapshot(), phase: 'ready', issue: 'storageUnavailable', outcome: {
      kind: 'durable', requestId: 'DEMO-LOCAL-WARNING', localApplied: false,
      response: { result: { schemaVersion: 1, requestId: 'DEMO-LOCAL-WARNING', status: 'BranchAccepted', tableSessionId: fixture.scope.tableSessionId, tableSessionStatus: 'Ordering', tableVersion: 2, errorCode: null, serverReceivedAt: '2026-11-01T09:30:00Z', branchSequence: 2 }, validationDetails: null },
    } }
    vi.spyOn(editorModule, 'createBasketEditor').mockReturnValue({ ...original, refresh: async () => {}, cancel: () => {}, getSnapshot: () => state, subscribe: () => () => {} })
    render(<App client={fixture.client} ordering={{ factory: fixture.factory }} />)
    await user.click(await screen.findByRole('button', { name: /A04/ }))
    await user.click(await screen.findByRole('button', { name: 'เปิดหน้ารายการ' }))
    await screen.findByRole('button', { name: 'ปิดข้อความรับออร์เดอร์' })
    expect(screen.getByText(bs.localWarning)).toBeTruthy()
    expect(screen.getByText(/ข้อมูลในเครื่องยังปรับปรุงไม่ครบ/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'กลับผังโต๊ะ' }))
    await screen.findByRole('button', { name: 'เปิดหน้ารายการ' })
    expect(screen.getByText(/ข้อมูลในเครื่องยังปรับปรุงไม่ครบ/)).toBeTruthy()
    vi.spyOn(fixture.client, 'activeTables').mockResolvedValue({ kind: 'ok', value: {
      schemaVersion: 1, includesAvailableTables: false, sessions: [],
    } })
    await user.click(screen.getByRole('button', { name: 'รีเฟรชข้อมูล' }))
    await waitFor(() => expect(screen.queryByText(/ข้อมูลในเครื่องยังปรับปรุงไม่ครบ/)).toBeNull())
    expect(screen.queryByText(/DEMO-LOCAL-WARNING/)).toBeNull()
    expect(fixture.state.postedBodies).toHaveLength(0)
  })
})

describe('basket catalog feedback', () => {
  const rice = { sellableItemId: 'DEMO-RICE', quantity: 1, fulfillmentType: 'Takeaway' as const,
    options: [{ optionGroupId: 'DEMO-TOPPING', sellableItemId: 'DEMO-EGG', quantity: 1 }] }
  const seed = (fixture: Fixture) => fixture.baskets.save({
    ...fixture.scope, sessionMasterDataVersion: fixture.state.menu.masterDataVersion,
    lines: [rice, { ...rice, fulfillmentType: 'DineIn' }],
  }, null)
  const eggError = { lineSequence: 1, code: 'optionSoldOut', sellableItemId: 'DEMO-EGG', optionGroupId: 'DEMO-TOPPING' }
  const submit = () => screen.getByRole('button', { name: 'ส่งออเดอร์ 2 รายการ' })

  for (const behavior of ['reject', 'lostAfterReject'] as const) {
    it(behavior + ' identifies the original takeaway row even when dine-in renders first', async () => {
      const fixture = createOrderingPreview(), user = userEvent.setup()
      const saved = await seed(fixture)
      fixture.state.postBehavior = behavior
      fixture.state.rejectionDetails = { schemaVersion: 1, errors: [
        eggError, eggError, { ...eggError, code: 'optionQuantityNotAllowed' },
        { ...eggError, lineSequence: 2, sellableItemId: 'OTHER' },
        { lineSequence: 2, optionGroupId: 'UNKNOWN', code: 'optionGroupAboveMaximum' },
      ] }
      await open(user, fixture)
      await user.click(submit())
      if (behavior === 'lostAfterReject') {
        await screen.findByText(bs.pending)
        expect(screen.queryByText('ไข่ดาว · หมดแล้ว')).toBeNull()
        await user.click(screen.getByRole('button', { name: bs.check }))
      }
      await screen.findByText(bs.rejected)
      const issue = screen.getByRole('group', { name: 'ตรวจรายการ 1 ข้าวผัดกุ้ง' })
      expect(within(issue).getByText('ไข่ดาว · หมดแล้ว')).toBeTruthy()
      expect(within(issue).getByText('ไข่ดาว · จำนวนเกินที่กำหนด')).toBeTruthy()
      expect(within(screen.getByRole('region', { name: bs.dineIn })).queryByText(/สาขาปฏิเสธ/)).toBeNull()
      await user.click(screen.getByRole('button', { name: 'ตรวจรายการที่ต้องแก้ 1 รายการ' }))
      expect(document.activeElement).toBe(issue)
      expect((await fixture.baskets.load(fixture.scope))?.lines).toEqual(saved.lines)
      await user.click(screen.getByRole('button', { name: bs.refresh }))
      await waitFor(() => expect(screen.queryByText(bs.loading)).toBeNull())
      expect(screen.queryByText('ไข่ดาว · หมดแล้ว')).toBeNull()
      expect(fixture.state.postedBodies).toHaveLength(1)
    })
  }

  it('shows every affected line and clears only the corrected row after a local save', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    await seed(fixture)
    const [item] = fixture.state.menu.items
    const [group] = item.optionGroups
    fixture.state.menu = { ...fixture.state.menu, items: [{ ...item, optionGroups: [{ ...group, minSelections: 2 }] }, ...fixture.state.menu.items.slice(1)] }
    await open(user, fixture)
    expect(screen.getAllByText('เพิ่มพิเศษ · เลือกไม่ครบขั้นต่ำ')).toHaveLength(2)
    await user.click(screen.getByRole('button', { name: 'ตรวจรายการที่ต้องแก้ 2 รายการ' }))
    expect(document.activeElement).toBe(screen.getByRole('group', { name: 'ตรวจรายการ 2 ข้าวผัดกุ้ง' }))
    const dineIn = within(screen.getByRole('region', { name: bs.dineIn }))
    await user.click(dineIn.getByRole('button', { name: 'แก้ตัวเลือก ข้าวผัดกุ้ง' }))
    fireEvent.change(screen.getByRole('spinbutton', { name: 'จำนวน ไข่ดาว' }), { target: { value: '2' } })
    await user.click(screen.getByRole('button', { name: 'ยืนยันแก้ตัวเลือก' }))
    await screen.findByRole('button', { name: 'ตรวจรายการที่ต้องแก้ 1 รายการ' })
    expect(dineIn.queryByText('เพิ่มพิเศษ · เลือกไม่ครบขั้นต่ำ')).toBeNull()
    expect(screen.getByRole('group', { name: 'ตรวจรายการ 1 ข้าวผัดกุ้ง' })).toBeTruthy()
    expect(fixture.state.postedBodies).toHaveLength(0)
  })

  it('falls back to the generic receipt when untrusted details do not identify an original option', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    await seed(fixture)
    fixture.state.postBehavior = 'reject'
    fixture.state.rejectionDetails = { schemaVersion: 1, errors: [
      { ...eggError, sellableItemId: 'UNTRUSTED' }, { ...eggError, code: 'UNTRUSTED' }, { ...eggError, lineSequence: 3 },
    ] }
    await open(user, fixture)
    await user.click(submit())
    await screen.findByText(bs.rejected)
    expect(screen.queryByText(/UNTRUSTED|ตรวจรายการที่ต้องแก้/)).toBeNull()
    expect(fixture.state.postedBodies).toHaveLength(1)
  })
})

describe('option group navigation and quantities', () => {
  it('preserves a Topping while the cashier goes back and changes SubItem', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    await open(user, fixture)
    await user.click(screen.getByRole('button', { name: 'เลือกเมนู ผัดเปรี้ยวหวาน' }))
    await user.click(screen.getByRole('radio', { name: /ไก่ชิ้น/ }))
    fireEvent.change(screen.getByRole('spinbutton', { name: 'จำนวน ไข่ดาว' }), { target: { value: '2' } })
    await user.click(screen.getByRole('button', { name: 'กลับไปเลือกรายการย่อย' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('region', { name: 'เลือกรายการย่อย' }))
    expect(await fixture.baskets.load(fixture.scope)).toBeNull()
    await user.click(screen.getByRole('radio', { name: /เต้าหู้/ }))
    expect((screen.getByRole('spinbutton', { name: 'จำนวน ไข่ดาว' }) as HTMLInputElement).value).toBe('2')
    await user.click(screen.getByRole('button', { name: 'ลงตะกร้า' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect((await fixture.baskets.load(fixture.scope))?.lines[0].options).toEqual([
      { optionGroupId: 'DEMO-TOPPING', sellableItemId: 'DEMO-EGG', quantity: 2 },
      { optionGroupId: 'DEMO-SUB', sellableItemId: 'DEMO-TOFU', quantity: 1 },
    ])
    expect(fixture.state.postedBodies).toHaveLength(0)
  })

  it('requires valid per-option quantities and group totals before moving to Topping', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    Object.assign(fixture.state.menu.items[1].optionGroups[0], { minSelections: 2, maxSelections: 3, maxQuantityPerOption: 2, allowRepeatedOption: true })
    await open(user, fixture)
    await user.click(screen.getByRole('button', { name: 'เลือกเมนู ผัดเปรี้ยวหวาน' }))
    const column = within(screen.getByRole('region', { name: 'เลือกรายการย่อย' }))
    const next = column.getByRole('button', { name: 'เลือก Topping' }) as HTMLButtonElement
    const set = (name: string, quantity: string) => fireEvent.change(column.getByRole('spinbutton', { name }), { target: { value: quantity } })
    for (const value of ['1', '-1', '1.5', '3']) {
      set('จำนวน ไก่ชิ้น', value)
      expect(next.disabled).toBe(true)
    }
    expect(column.getByText('ไก่ชิ้น · จำนวนเกินที่กำหนด')).toBeTruthy()
    set('จำนวน ไก่ชิ้น', '2')
    expect(next.disabled).toBe(false)
    set('จำนวน เต้าหู้', '2')
    expect(next.disabled).toBe(true)
    expect(column.getByText('เลือกเกินจำนวนที่กำหนด')).toBeTruthy()
    set('จำนวน เต้าหู้', '1')
    expect(column.getByText(/เลือกแล้ว 3/)).toBeTruthy()
    await user.click(next)
    expect(screen.getByRole('dialog')).toBeTruthy()
    await user.keyboard('{Escape}')
    expect(await fixture.baskets.load(fixture.scope)).toBeNull()
  })
})

it('keeps a pending note across Sent tab navigation and sends only the explicitly applied value', async () => {
  const user = userEvent.setup(), fixture = createOrderingPreview()
  await open(user, fixture)
  await addWater(user)
  await user.click(screen.getByText(bs.comment))
  const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'หมายเหตุ' })
  await user.type(field, 'ไม่เย็น')
  for (const name of ['เลือกเมนู น้ำเปล่า', 'แก้ตัวเลือก น้ำเปล่า', 'ส่งออเดอร์ 1 รายการ']) {
    expect(screen.getByRole<HTMLButtonElement>('button', { name }).disabled).toBe(true)
  }
  await user.click(screen.getByRole('tab', { name: 'ส่งแล้ว' }))
  expect(screen.getByText('มีหมายเหตุที่ยังไม่ได้ยืนยันในแท็บตะกร้า รายการ 1')).toBeTruthy()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'เลือกเมนู น้ำเปล่า' }).disabled).toBe(true)
  await user.click(screen.getByRole('tab', { name: 'ตะกร้า (1)' }))
  expect(field.value).toBe('ไม่เย็น')
  expect(fixture.state.postedBodies).toHaveLength(0)
  await user.click(screen.getByRole('button', { name: bs.applyComment }))
  await screen.findByText('หมายเหตุ: ไม่เย็น')
  await user.click(screen.getByRole('button', { name: 'ส่งออเดอร์ 1 รายการ' }))
  await screen.findByRole('button', { name: 'ปิดข้อความรับออร์เดอร์' })
  expect(fixture.state.postedBodies).toHaveLength(1)
  expect(JSON.parse(fixture.state.postedBodies[0]).lines[0].comment).toBe('ไม่เย็น')
})

it('prevents overlapping option and comment edits and unlocks the input on cancel', async () => {
  const user = userEvent.setup(), fixture = createOrderingPreview()
  await open(user, fixture)
  await addWater(user)
  await user.click(screen.getByText(bs.comment))
  const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'หมายเหตุ' })
  await user.click(screen.getByRole('button', { name: 'แก้ตัวเลือก น้ำเปล่า' }))
  expect(field.disabled).toBe(true)
  await user.keyboard('{Escape}')
  expect(field.disabled).toBe(false)
  expect(fixture.state.postedBodies).toHaveLength(0)
})

describe('pending new menu selection', () => {
  async function start(name = 'ผัดเปรี้ยวหวาน') {
    const user = userEvent.setup(), fixture = createOrderingPreview()
    const view = await open(user, fixture)
    await addWater(user)
    const saved = (await fixture.baskets.load(fixture.scope))!
    const submit = screen.getByRole<HTMLButtonElement>('button', { name: 'ส่งออเดอร์ 1 รายการ' })
    const trigger = screen.getByRole('button', { name: 'เลือกเมนู ' + name })
    await user.click(trigger)
    return { fixture, user, view, submit, trigger, saved }
  }

  const resumeMenu = () => screen.getByRole('button', { name: 'กลับไปเลือกเมนูที่ค้างอยู่' })
  const eggs = () => screen.getByRole<HTMLInputElement>('spinbutton', { name: 'จำนวน ไข่ดาว' })
  const add = () => screen.getByRole<HTMLButtonElement>('button', { name: 'ลงตะกร้า' })

  it('resumes a direct Topping on a repeated menu click and saves it exactly once', async () => {
    const { fixture, user, submit, trigger, saved } = await start('ข้าวผัดกุ้ง')
    const dialog = screen.getByRole('dialog')
    fireEvent.change(eggs(), { target: { value: '2' } })
    await user.click(trigger)
    expect(eggs().value).toBe('2')
    expect(document.activeElement).toBe(dialog)
    expect(submit.disabled).toBe(true)
    expect(await fixture.baskets.load(fixture.scope)).toEqual(saved)
    await user.click(add())
    await screen.findByRole('tab', { name: 'ตะกร้า (2)' })
    const updated = await fixture.baskets.load(fixture.scope)
    expect(updated?.revision).toBe(saved.revision + 1)
    expect(updated?.lines[0]).toEqual(saved.lines[0])
    expect(updated?.lines[1].options).toEqual([{ optionGroupId: 'DEMO-TOPPING', sellableItemId: 'DEMO-EGG', quantity: 2 }])
    expect(screen.queryByRole('button', { name: 'กลับไปเลือกเมนูที่ค้างอยู่' })).toBeNull()
    await user.click(trigger)
    expect(eggs().value).toBe('0')
    expect(fixture.state.postedBodies).toHaveLength(0)
  })

  it('returns from Sent to the same Topping with SubItem and fulfillment intact', async () => {
    const { fixture, user, submit, trigger, saved } = await start()
    await user.click(screen.getByRole('radio', { name: bs.takeaway }))
    await user.click(screen.getByRole('radio', { name: /เต้าหู้/ }))
    fireEvent.change(eggs(), { target: { value: '2' } })
    await user.click(screen.getByRole('tab', { name: 'ส่งแล้ว' }))
    await user.click(trigger)
    expect(screen.getByRole('tab', { name: 'ตะกร้า (1)' }).getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(screen.getByRole('dialog'))
    expect(eggs().value).toBe('2')
    expect(submit.disabled).toBe(true)
    await user.click(add())
    await screen.findByRole('tab', { name: 'ตะกร้า (2)' })
    await user.click(screen.getByRole('button', { name: 'ส่งออเดอร์ 2 รายการ' }))
    await screen.findByRole('button', { name: 'ปิดข้อความรับออร์เดอร์' })
    expect(fixture.state.postedBodies).toHaveLength(1)
    expect(JSON.parse(fixture.state.postedBodies[0]).lines).toEqual([saved.lines[0], {
      sellableItemId: 'DEMO-STIR', quantity: 1, fulfillmentType: 'Takeaway', comment: null, options: [
        { optionGroupId: 'DEMO-SUB', sellableItemId: 'DEMO-TOFU', quantity: 1 },
        { optionGroupId: 'DEMO-TOPPING', sellableItemId: 'DEMO-EGG', quantity: 2 },
      ],
    }])
  })

  it('resumes SubItem review after Back and preserves the unconfirmed Topping', async () => {
    const { user, trigger, fixture, saved } = await start()
    await user.click(screen.getByRole('radio', { name: /ไก่ชิ้น/ }))
    fireEvent.change(eggs(), { target: { value: '2' } })
    await user.click(screen.getByRole('button', { name: 'กลับไปเลือกรายการย่อย' }))
    await user.click(trigger)
    const column = screen.getByRole('region', { name: 'เลือกรายการย่อย' })
    expect(document.activeElement).toBe(column)
    expect(within(column).getByRole<HTMLInputElement>('radio', { name: /ไก่ชิ้น/ }).checked).toBe(true)
    resumeMenu().focus()
    await user.keyboard('{Enter}')
    expect(document.activeElement).toBe(column)
    await user.click(screen.getByRole('button', { name: 'เลือก Topping' }))
    expect(eggs().value).toBe('2')
    await user.click(resumeMenu())
    expect(document.activeElement).toBe(screen.getByRole('dialog'))
    await user.keyboard('{Escape}')
    expect(document.activeElement).toBe(trigger)
    expect(await fixture.baskets.load(fixture.scope)).toEqual(saved)
    expect(fixture.state.postedBodies).toHaveLength(0)
  })

  it('keeps an invalid option quantity blocked through keyboard reactivation', async () => {
    const { user, trigger, submit, fixture, saved } = await start('ข้าวผัดกุ้ง')
    fireEvent.change(eggs(), { target: { value: '3' } })
    trigger.focus()
    await user.keyboard('{Enter}')
    expect(eggs().value).toBe('3')
    expect(add().disabled).toBe(true)
    expect(submit.disabled).toBe(true)
    expect(document.activeElement).toBe(screen.getByRole('dialog'))
    await user.keyboard('{Escape}')
    expect(await fixture.baskets.load(fixture.scope)).toEqual(saved)
    expect(fixture.state.postedBodies).toHaveLength(0)
  })

  it('after a failed add the return action focuses cancellation and never retries the write', async () => {
    const { user, fixture, saved, submit } = await start('ข้าวผัดกุ้ง')
    fireEvent.change(eggs(), { target: { value: '1' } })
    const other = await fixture.baskets.save({ ...saved, lines: [{ ...saved.lines[0], quantity: 4 }] }, saved)
    await user.click(add())
    await screen.findByText(editorIssueLabels.localWriteFailed)
    await user.click(resumeMenu())
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'ปิดตัวเลือก Topping' }))
    expect(eggs().value).toBe('1')
    expect(add().disabled).toBe(true)
    await user.keyboard('{Enter}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(submit.disabled).toBe(true)
    expect(await fixture.baskets.load(fixture.scope)).toEqual(other)
    expect(fixture.state.postedBodies).toHaveLength(0)
  })

  it('returns to the replacement item even if both menu rows share the same name', async () => {
    const user = userEvent.setup(), fixture = createOrderingPreview()
    const { items } = fixture.state.menu
    const copy = { ...items[2], sellableItemId: 'DEMO-OTHER', displayName: items[0].displayName }
    Object.assign(fixture.state.menu, { items: [...items, copy] })
    await open(user, fixture)
    const [rice, other] = screen.getAllByRole('button', { name: 'เลือกเมนู ข้าวผัดกุ้ง' })
    await user.click(rice)
    fireEvent.change(eggs(), { target: { value: '2' } })
    await user.click(other)
    await user.click(resumeMenu())
    expect(document.activeElement).toBe(screen.getByRole('dialog'))
    expect(screen.queryByRole('spinbutton', { name: 'จำนวน ไข่ดาว' })).toBeNull()
    await user.click(add())
    await screen.findByRole('tab', { name: 'ตะกร้า (1)' })
    expect((await fixture.baskets.load(fixture.scope))?.lines).toEqual([
      { sellableItemId: 'DEMO-OTHER', quantity: 1, fulfillmentType: 'DineIn', comment: null, options: [] },
    ])
    expect(fixture.state.postedBodies).toHaveLength(0)
  })

  it('does not send an incomplete batch from the SubItem column and supports pointer cancellation', async () => {
    const { fixture, user, submit, trigger, saved } = await start()
    expect(submit.disabled).toBe(true)
    await user.click(submit)
    expect(fixture.state.postedBodies).toHaveLength(0)
    expect(screen.getByText(/ยังไม่ได้ลงตะกร้า/).textContent).toContain('ผัดเปรี้ยวหวาน')
    await user.click(screen.getByRole('button', { name: 'ยกเลิกเลือกเมนู' }))
    expect(document.activeElement).toBe(trigger)
    expect(screen.queryByRole('region', { name: 'เลือกรายการย่อย' })).toBeNull()
    expect(submit.disabled).toBe(false)
    expect(await fixture.baskets.load(fixture.scope)).toEqual(saved)
  })

  it('keeps the guard through Topping and Back until Escape releases it', async () => {
    const { fixture, user, submit, trigger, saved } = await start()
    await user.click(screen.getByRole('radio', { name: /ไก่ชิ้น/ }))
    expect(submit.disabled).toBe(true)
    await user.click(screen.getByRole('button', { name: 'กลับไปเลือกรายการย่อย' }))
    expect(submit.disabled).toBe(true)
    await user.keyboard('{Escape}')
    expect(document.activeElement).toBe(trigger)
    expect(submit.disabled).toBe(false)
    expect(await fixture.baskets.load(fixture.scope)).toEqual(saved)
  })

  it('holds a new Topping selection across tabs and submits both lines once with the chosen fulfillment', async () => {
    const { fixture, user, submit, saved } = await start('ข้าวผัดกุ้ง')
    await user.click(screen.getByRole('radio', { name: bs.takeaway }))
    const egg = screen.getByRole('spinbutton', { name: 'จำนวน ไข่ดาว' })
    fireEvent.change(egg, { target: { value: '2' } })
    await user.click(screen.getByRole('tab', { name: 'ส่งแล้ว' }))
    expect(within(screen.getByRole('dialog')).getByText('กลับบ้าน')).toBeTruthy()
    await user.click(screen.getByRole('tab', { name: 'ตะกร้า (1)' }))
    expect(submit.disabled).toBe(true)
    await user.click(screen.getByRole('button', { name: 'ลงตะกร้า' }))
    await screen.findByRole('button', { name: 'ส่งออเดอร์ 2 รายการ' })
    const after = (await fixture.baskets.load(fixture.scope))!
    expect(after.revision).toBe(saved.revision + 1)
    expect(after.lines[0]).toEqual(saved.lines[0])
    expect(after.lines[1]).toMatchObject({ sellableItemId: 'DEMO-RICE', fulfillmentType: 'Takeaway', options: [{ sellableItemId: 'DEMO-EGG', quantity: 2 }] })
    expect(fixture.state.postedBodies).toHaveLength(0)
    await user.click(submit)
    await screen.findByRole('button', { name: 'ปิดข้อความรับออร์เดอร์' })
    expect(fixture.state.postedBodies).toHaveLength(1)
    expect(JSON.parse(fixture.state.postedBodies[0]).lines).toEqual(after.lines)
  })

  it('guards refresh, line, comment and price edits until the direct popover closes', async () => {
    const { user, submit } = await start('น้ำเปล่า')
    expect(submit.disabled).toBe(true)
    for (const name of [bs.refresh, 'เพิ่มจำนวน น้ำเปล่า', 'แก้ตัวเลือก น้ำเปล่า', 'ลบรายการ น้ำเปล่า']) {
      expect(screen.getByRole<HTMLButtonElement>('button', { name }).disabled).toBe(true)
    }
    await user.click(screen.getByText(bs.comment))
    const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'หมายเหตุ' })
    expect(field.disabled).toBe(true)
    const price = screen.getByRole<HTMLFieldSetElement>('group', { name: 'เปลี่ยนราคาสินค้าในตะกร้า' })
    expect(price.disabled).toBe(true)
    await user.click(screen.getByRole('button', { name: 'ปิดตัวเลือก Topping' }))
    expect(submit.disabled).toBe(false)
    expect(field.disabled).toBe(false)
    expect(price.disabled).toBe(false)
  })

  it('replacing the proposed menu item retains the guard without carrying its choices forward', async () => {
    const { user, fixture, submit, saved } = await start('ข้าวผัดกุ้ง')
    fireEvent.change(screen.getByRole('spinbutton', { name: 'จำนวน ไข่ดาว' }), { target: { value: '2' } })
    await user.click(screen.getByRole('button', { name: 'เลือกเมนู น้ำเปล่า' }))
    expect(submit.disabled).toBe(true)
    expect(screen.queryByRole('spinbutton', { name: 'จำนวน ไข่ดาว' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'ลงตะกร้า' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect((await fixture.baskets.load(fixture.scope))?.lines).toEqual([saved.lines[0], saved.lines[0]])
  })

  it('keeps a competing basket on failed addition and requires refresh after cancellation', async () => {
    const { user, fixture, submit, saved } = await start('น้ำเปล่า')
    const other = await fixture.baskets.save({ ...saved, lines: [{ ...saved.lines[0], quantity: 4 }] }, saved)
    await user.click(screen.getByRole('button', { name: 'ลงตะกร้า' }))
    await screen.findByText(editorIssueLabels.localWriteFailed)
    expect(submit.disabled).toBe(true)
    await user.click(screen.getByRole('button', { name: 'ปิดตัวเลือก Topping' }))
    expect(submit.disabled).toBe(true)
    await user.click(screen.getByRole('button', { name: bs.refresh }))
    await waitFor(() => expect(screen.getByLabelText('จำนวน น้ำเปล่า').textContent).toBe('4'))
    expect(await fixture.baskets.load(fixture.scope)).toEqual(other)
    expect(fixture.state.postedBodies).toHaveLength(0)
  })
})

it('a delayed successful add cannot close or refocus a newer selection of the same item', async () => {
  const user = userEvent.setup(), fixture = createOrderingPreview()
  let release!: () => void
  const waiting = new Promise<void>(resolve => { release = resolve })
  const create = editorModule.createBasketEditor
  vi.spyOn(editorModule, 'createBasketEditor').mockImplementation((...args) => {
    const editor = create(...args)
    return { ...editor, addLine: async (...params) => {
      const saved = await editor.addLine(...params)
      await waiting
      return saved
    } }
  })
  await open(user, fixture)
  const trigger = screen.getByRole('button', { name: 'เลือกเมนู น้ำเปล่า' })
  await user.click(trigger)
  await user.click(screen.getByRole('button', { name: 'ลงตะกร้า' }))
  await screen.findByRole('button', { name: 'ส่งออเดอร์ 1 รายการ' })
  await user.click(trigger)
  const second = screen.getByRole('dialog')
  await act(async () => { release(); await waiting })
  expect(screen.getByRole('dialog')).toBe(second)
  expect(document.activeElement).toBe(second)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'ส่งออเดอร์ 1 รายการ' }).disabled).toBe(true)
  await user.keyboard('{Escape}')
  expect((await fixture.baskets.load(fixture.scope))?.lines).toHaveLength(1)
  expect(fixture.state.postedBodies).toHaveLength(0)
})

it('keeps a proposed price across Sent, drops the PIN and resumes only after confirmation or discard', async () => {
  const user = userEvent.setup(), fixture = createOrderingPreview()
  await open(user, fixture)
  await addWater(user)
  const before = await fixture.baskets.load(fixture.scope)
  const value = 'ราคาใหม่รายการ 1', reason = 'เหตุผลราคาตะกร้ารายการ 1 (ไม่บังคับ)'
  const request = '🔑 ยืนยันราคาตะกร้ารายการ 1', pin = 'PIN ผู้อนุมัติราคาตะกร้า'
  await user.type(screen.getByLabelText(value), '0')
  await user.type(screen.getByLabelText(reason), 'sample')
  for (const name of ['เลือกเมนู น้ำเปล่า', 'แก้ตัวเลือก น้ำเปล่า', 'เพิ่มจำนวน น้ำเปล่า', 'ลบรายการ น้ำเปล่า', 'ส่งออเดอร์ 1 รายการ']) {
    expect(screen.getByRole<HTMLButtonElement>('button', { name }).disabled).toBe(true)
  }
  await user.click(screen.getByText(bs.comment))
  expect(screen.getByLabelText<HTMLInputElement>('หมายเหตุ').disabled).toBe(true)
  await user.click(screen.getByRole('button', { name: request }))
  await user.type(screen.getByLabelText(pin), '654321')
  await user.click(screen.getByRole('button', { name: 'กลับไปแก้ราคา รายการ 1' }))
  expect(document.activeElement).toBe(screen.getByLabelText(pin))
  await user.click(screen.getByRole('tab', { name: 'ส่งแล้ว' }))
  expect(screen.queryByLabelText(pin)).toBeNull()
  expect(screen.getByText('มีราคาที่ยังไม่ได้ยืนยันในแท็บตะกร้า รายการ 1')).toBeTruthy()
  await user.click(screen.getByRole('tab', { name: 'ตะกร้า (1)' }))
  expect(screen.getByLabelText<HTMLInputElement>(value).value).toBe('0')
  expect(screen.getByLabelText<HTMLInputElement>(reason).value).toBe('sample')
  await user.click(screen.getByRole('button', { name: request }))
  expect(screen.getByLabelText<HTMLInputElement>(pin).value).toBe('')
  await user.click(screen.getByRole('button', { name: 'ยกเลิก PIN ราคาตะกร้า' }))
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'ส่งออเดอร์ 1 รายการ' }).disabled).toBe(true)
  await user.click(screen.getByRole('button', { name: 'ยกเลิกแก้ราคา รายการ 1' }))
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'ส่งออเดอร์ 1 รายการ' }).disabled).toBe(false)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'เลือกเมนู น้ำเปล่า' }).disabled).toBe(false)
  expect(await fixture.baskets.load(fixture.scope)).toEqual(before)
  expect(fixture.state.postedBodies).toHaveLength(0)
})

describe('leaving order entry with unconfirmed changes', () => {
  const button = (name: string) => screen.getByRole('button', { name })
  const prompt = () => screen.getByRole('alertdialog', { name: 'มีรายการที่ยังไม่ได้ยืนยัน' })
  const unloadBlocked = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
  async function setup() {
    const user = userEvent.setup(), fixture = createOrderingPreview()
    const view = await open(user, fixture)
    await addWater(user)
    const saved = await fixture.baskets.load(fixture.scope)
    return { user, fixture, view, saved }
  }

  it('protects a new selection on Back, keeps options on Escape and discards only the proposal on leaving', async () => {
    const { user, fixture, saved } = await setup()
    await user.click(button('เลือกเมนู ผัดเปรี้ยวหวาน'))
    await user.click(screen.getByRole('radio', { name: /ไก่ชิ้น/ }))
    fireEvent.change(screen.getByRole('spinbutton', { name: 'จำนวน ไข่ดาว' }), { target: { value: '2' } })
    await user.click(button('กลับผังโต๊ะ'))
    expect(prompt().textContent).toContain('เมนูที่ยังไม่ได้ลงตะกร้า')
    expect(document.activeElement).toBe(button('อยู่หน้าเดิม'))
    expect(screen.queryByRole('dialog')).toBeNull()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'จำนวน ไข่ดาว' }).value).toBe('2')
    await user.click(button('กลับผังโต๊ะ'))
    await user.click(button('ทิ้งการแก้ไขและออก'))
    await user.click(button('เปิดหน้ารายการ'))
    await screen.findByRole('tab', { name: 'ตะกร้า (1)' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(await fixture.baskets.load(fixture.scope)).toEqual(saved)
    expect(fixture.state.postedBodies).toHaveLength(0)
  })

  it.each(['หน้าหลัก', 'ประวัติธุรกรรม', 'ร้านและกะ', 'รายงานปิด', 'สถานะระบบ'])('checks pending comments before navigating to %s', async destination => {
    const { user, fixture, saved } = await setup()
    await user.click(screen.getByText(bs.comment))
    await user.type(screen.getByLabelText('หมายเหตุ'), 'PRIVATE')
    await user.click(button(destination))
    expect(prompt().textContent).toContain(destination)
    expect(prompt().textContent).toContain('หมายเหตุ')
    expect(prompt().textContent).not.toContain('PRIVATE')
    await user.click(button('อยู่หน้าเดิม'))
    expect(screen.getByLabelText<HTMLInputElement>('หมายเหตุ').value).toBe('PRIVATE')
    await user.click(button(destination))
    await user.click(button('ทิ้งการแก้ไขและออก'))
    expect(button(destination).getAttribute('aria-current')).toBe('page')
    expect(await fixture.baskets.load(fixture.scope)).toEqual(saved)
    expect(fixture.state.postedBodies).toHaveLength(0)
    await user.click(button('โต๊ะ'))
    await screen.findByRole('tab', { name: 'ตะกร้า (1)' })
    expect(screen.queryByDisplayValue('PRIVATE')).toBeNull()
  })

  it('stays on Sent with the original proposal and uses the last destination only', async () => {
    const { user } = await setup()
    await user.click(button('เลือกเมนู น้ำเปล่า'))
    await user.click(screen.getByRole('tab', { name: 'ส่งแล้ว' }))
    await user.click(button('โต๊ะ'))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await user.click(button('หน้าหลัก'))
    await user.click(button('อยู่หน้าเดิม'))
    expect(screen.getByRole('tab', { name: 'ส่งแล้ว' }).getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'ส่งแล้ว' }))
    expect(screen.getByRole('dialog')).toBeDefined()
    await user.click(button('กลับผังโต๊ะ'))
    await user.click(button('สถานะระบบ'))
    expect(prompt().textContent).toContain('สถานะระบบ')
    await user.click(button('ทิ้งการแก้ไขและออก'))
    expect(button('สถานะระบบ').getAttribute('aria-current')).toBe('page')
    await user.click(button('โต๊ะ'))
    await screen.findByRole('tab', { name: 'ตะกร้า (1)' })
  })

  it('retains the proposed price but clears the PIN even when the cashier chooses to stay', async () => {
    const { user, fixture, saved } = await setup()
    await user.type(screen.getByLabelText('ราคาใหม่รายการ 1'), '0')
    await user.type(screen.getByLabelText('เหตุผลราคาตะกร้ารายการ 1 (ไม่บังคับ)'), 'PRIVATE')
    const request = '🔑 ยืนยันราคาตะกร้ารายการ 1', pin = 'PIN ผู้อนุมัติราคาตะกร้า'
    await user.click(button(request))
    await user.type(screen.getByLabelText(pin), '654321')
    await user.click(button('กลับผังโต๊ะ'))
    expect(prompt().textContent).toContain('ราคา')
    expect(prompt().textContent).not.toMatch(/654321|PRIVATE/)
    expect(screen.queryByLabelText(pin)).toBeNull()
    await user.click(button('อยู่หน้าเดิม'))
    expect(screen.getByLabelText<HTMLInputElement>('ราคาใหม่รายการ 1').value).toBe('0')
    await user.click(button(request))
    expect(screen.getByLabelText<HTMLInputElement>(pin).value).toBe('')
    expect(await fixture.baskets.load(fixture.scope)).toEqual(saved)
    expect(fixture.state.postedBodies).toHaveLength(0)
  })

  it('requests a browser warning only during unsaved input and removes the listener on unmount', async () => {
    const { user, view } = await setup()
    expect(unloadBlocked()).toBe(false)
    await user.click(button('เลือกเมนู น้ำเปล่า'))
    expect(unloadBlocked()).toBe(true)
    await user.keyboard('{Escape}')
    expect(unloadBlocked()).toBe(false)
    await user.click(screen.getByText(bs.comment))
    await user.type(screen.getByLabelText('หมายเหตุ'), 'sample')
    expect(unloadBlocked()).toBe(true)
    await user.click(button(bs.applyComment))
    await screen.findByText('หมายเหตุ: sample')
    expect(unloadBlocked()).toBe(false)
    await user.click(button('แก้ตัวเลือก น้ำเปล่า'))
    expect(unloadBlocked()).toBe(true)
    view.unmount()
    expect(unloadBlocked()).toBe(false)
  })

  it('locks immediately while confirming a departure and exposes no previous input', async () => {
    const { user, fixture, saved } = await setup()
    await user.click(screen.getByText(bs.comment))
    await user.type(screen.getByLabelText('หมายเหตุ'), 'PRIVATE')
    await user.click(button('หน้าหลัก'))
    expect(prompt()).toBeDefined()
    await user.click(button('ล็อกหน้าจอ'))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(screen.queryByRole('tab')).toBeNull()
    expect(screen.queryByDisplayValue('PRIVATE')).toBeNull()
    expect(unloadBlocked()).toBe(false)
    expect(await fixture.baskets.load(fixture.scope)).toEqual(saved)
    expect(fixture.state.postedBodies).toHaveLength(0)
  })

  it('never carries a pending departure to another employee on the same device', async () => {
    const { user, fixture, view } = await setup()
    await user.click(button('เลือกเมนู ผัดเปรี้ยวหวาน'))
    await user.click(button('ประวัติธุรกรรม'))
    expect(prompt()).toBeDefined()
    const next = createOrderingPreview({ factory: fixture.factory, employeeId: 'PREVIEW-OTHER' })
    view.rerender(<App client={next.client} ordering={{ factory: next.factory }} />)
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(unloadBlocked()).toBe(false)
    await user.click(await screen.findByRole('button', { name: /A04/ }))
    await user.click(await screen.findByRole('button', { name: 'เปิดหน้ารายการ' }))
    await screen.findByText(bs.empty)
    await user.click(button('หน้าหลัก'))
    expect(button('หน้าหลัก').getAttribute('aria-current')).toBe('page')
  })
})

describe('order acceptance notice isolation', () => {
  const notice = () => screen.queryByRole('button', { name: 'ปิดข้อความรับออร์เดอร์' })
  async function accept(user: ReturnType<typeof userEvent.setup>, fixture: Fixture) {
    const view = await open(user, fixture)
    await addWater(user)
    await user.click(screen.getByRole('button', { name: 'ส่งออเดอร์ 1 รายการ' }))
    await screen.findByRole('button', { name: 'ปิดข้อความรับออร์เดอร์' })
    await waitFor(() => expect(screen.getByRole('button', { name: 'รีเฟรชข้อมูล' }).hasAttribute('disabled')).toBe(false))
    return view
  }

  it('retires the previous notice immediately upon selecting another table, even when its detail fails', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    const other = previewDetail('S-A08', 'A08')
    const active = fixture.client.activeTables, read = fixture.client.sessionDetail
    vi.spyOn(fixture.client, 'activeTables').mockImplementation(async signal => {
      const result = await active(signal)
      if (result.kind !== 'ok') return result
      return { ...result, value: { ...result.value, sessions: [...result.value.sessions, other.session] } }
    })
    vi.spyOn(fixture.client, 'sessionDetail').mockImplementation((id, signal) =>
      id === other.session.tableSessionId ? Promise.reject(new Error('offline')) : read(id, signal))
    await accept(user, fixture)
    await user.click(screen.getByRole('button', { name: 'กลับผังโต๊ะ' }))
    expect(notice()).toBeTruthy()
    await user.click(await screen.findByRole('button', { name: /A08/ }))
    expect(notice()).toBeNull()
    await user.click(screen.getByRole('button', { name: /A04/ }))
    await screen.findByRole('button', { name: 'เปิดหน้ารายการ' })
    expect(notice()).toBeNull()
    expect(fixture.state.postedBodies).toHaveLength(1)
  })

  it('does not carry acceptance to a reopened table with the same display name', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    await accept(user, fixture)
    const replacement = previewDetail('NEXT-SESSION', 'A04')
    vi.spyOn(fixture.client, 'activeTables').mockResolvedValue({ kind: 'ok', value: {
      schemaVersion: 1, includesAvailableTables: false, sessions: [replacement.session],
    } })
    vi.spyOn(fixture.client, 'sessionDetail').mockResolvedValue({ kind: 'ok', value: replacement })
    await user.click(screen.getByRole('button', { name: 'รีเฟรชข้อมูล' }))
    const table = await screen.findByRole('button', { name: /A04/ })
    expect(notice()).toBeNull()
    await user.click(table)
    await screen.findByRole('button', { name: 'เปิดหน้ารายการ' })
    expect(notice()).toBeNull()
    expect(fixture.state.postedBodies).toHaveLength(1)
  })

  it('forgets acceptance when the basket store changes even if the same client and store later return', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    const view = await accept(user, fixture)
    for (const factory of [createOrderingPreview().factory, fixture.factory]) {
      view.rerender(<StrictMode><App client={fixture.client} ordering={{ factory }} preview /></StrictMode>)
      expect(notice()).toBeNull()
      expect(screen.queryByText(/DEMO-REQUEST-1/)).toBeNull()
    }
    expect(fixture.state.postedBodies).toHaveLength(1)
  })

  it('keeps confirmation through failed reads on the original selection and respects dismissal', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    await accept(user, fixture)
    fixture.state.failReads = true
    await user.click(screen.getByRole('button', { name: 'รีเฟรชข้อมูล' }))
    await user.click(screen.getByRole('tab', { name: 'ส่งแล้ว' }))
    await screen.findByRole('alert')
    await user.click(notice()!)
    fixture.state.failReads = false
    await user.click(screen.getByRole('button', { name: 'รีเฟรชข้อมูล' }))
    await screen.findByText('DEMO-BATCH-1')
    expect(notice()).toBeNull()
    expect(fixture.state.postedBodies).toHaveLength(1)
  })

  for (const behavior of ['reject', 'lostAfterAccept'] as const) {
    it('clears the last success for a subsequent ' + behavior + ' without replaying either order', async () => {
      const fixture = createOrderingPreview(), user = userEvent.setup()
      await accept(user, fixture)
      await user.click(screen.getByRole('button', { name: bs.refresh }))
      await addWater(user)
      fixture.state.postBehavior = behavior
      await user.click(screen.getByRole('button', { name: 'ส่งออเดอร์ 1 รายการ' }))
      await screen.findByText(behavior === 'reject' ? bs.rejected : bs.pending)
      expect(notice()).toBeNull()
      expect(screen.queryByText(/DEMO-REQUEST-1/)).toBeNull()
      if (behavior === 'lostAfterAccept') {
        await user.click(screen.getByRole('button', { name: bs.check }))
        await screen.findByRole('button', { name: 'ปิดข้อความรับออร์เดอร์' })
        expect(notice()?.parentElement?.textContent).toContain('DEMO-REQUEST-2')
      }
      expect(fixture.state.postedBodies).toHaveLength(2)
    })
  }
})

describe('payment locks observed while order entry remains open', () => {
  const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
  async function ready() {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    await open(user, fixture)
    await addWater(user)
    const saved = await fixture.baskets.load(fixture.scope)
    return { fixture, user, saved }
  }

  it('freezes basket commands when the table list locks even if detail cannot load', async () => {
    const { fixture, user, saved } = await ready()
    fixture.state.locked = true
    vi.spyOn(fixture.client, 'sessionDetail').mockRejectedValueOnce(new Error('offline'))
    await user.click(button('รีเฟรชข้อมูล'))
    await screen.findByText(editorIssueLabels.sessionLocked)
    for (const name of ['เลือกเมนู น้ำเปล่า', 'เพิ่มจำนวน น้ำเปล่า', 'ลบรายการ น้ำเปล่า', 'แก้ตัวเลือก น้ำเปล่า', 'ส่งออเดอร์ 1 รายการ']) {
      expect(button(name).disabled).toBe(true)
    }
    expect(screen.getByLabelText<HTMLSelectElement>('รับสินค้า น้ำเปล่า').disabled).toBe(true)
    await user.click(button('ส่งออเดอร์ 1 รายการ'))
    expect(await fixture.baskets.load(fixture.scope)).toEqual(saved)
    expect(fixture.state.postedBodies).toHaveLength(0)
  })

  it('observes a payment lock from Sent detail and requires a fresh basket read after cancellation', async () => {
    const { fixture, user, saved } = await ready()
    const read = fixture.client.sessionDetail
    let locked = true
    vi.spyOn(fixture.client, 'sessionDetail').mockImplementation(async (id, signal) => {
      const result = await read(id, signal)
      if (result.kind !== 'ok') return result
      return { ...result, value: { ...result.value, session: { ...result.value.session,
        status: locked ? 'PaymentPending' as const : 'Ordering' as const, tableVersion: locked ? 2 : 3,
      } } }
    })
    await user.click(screen.getByRole('tab', { name: 'ส่งแล้ว' }))
    await user.click(button('รีเฟรชข้อมูล'))
    await screen.findByRole('heading', { name: 'โต๊ะ: A04' })
    await user.click(screen.getByRole('tab', { name: 'ตะกร้า (1)' }))
    await screen.findByText(editorIssueLabels.sessionLocked)
    locked = false
    await user.click(button('รีเฟรชข้อมูล'))
    await waitFor(() => expect(button('รีเฟรชข้อมูล').disabled).toBe(false))
    expect(button('ส่งออเดอร์ 1 รายการ').disabled).toBe(true)
    await user.click(button(bs.refresh))
    await waitFor(() => expect(button('ส่งออเดอร์ 1 รายการ').disabled).toBe(false))
    expect(await fixture.baskets.load(fixture.scope)).toEqual(saved)
    expect(fixture.state.postedBodies).toHaveLength(0)
  })

  it('removes the approval PIN and allows discarding a blocked price without any command', async () => {
    const { fixture, user, saved } = await ready()
    await user.type(screen.getByLabelText('ราคาใหม่รายการ 1'), '25')
    await user.click(button('🔑 ยืนยันราคาตะกร้ารายการ 1'))
    await user.type(screen.getByLabelText('PIN ผู้อนุมัติราคาตะกร้า'), '654321')
    fixture.state.locked = true
    await user.click(button('รีเฟรชข้อมูล'))
    await screen.findByText(editorIssueLabels.sessionLocked)
    expect(screen.queryByLabelText('PIN ผู้อนุมัติราคาตะกร้า')).toBeNull()
    expect(button('🔑 ยืนยันราคาตะกร้ารายการ 1').disabled).toBe(true)
    await user.click(button('ยกเลิกแก้ราคา รายการ 1'))
    expect(button(bs.refresh).disabled).toBe(false)
    expect(button('ส่งออเดอร์ 1 รายการ').disabled).toBe(true)
    expect(await fixture.baskets.load(fixture.scope)).toEqual(saved)
    expect(fixture.state.postedBodies).toHaveLength(0)
  })

  for (const adding of [true, false]) {
    it('allows cancellation but no save in a locked ' + (adding ? 'new menu' : 'option edit'), async () => {
      const { fixture, user, saved } = await ready()
      await user.click(button(adding ? 'เลือกเมนู ข้าวผัดกุ้ง' : 'แก้ตัวเลือก น้ำเปล่า'))
      fixture.state.locked = true
      await user.click(button('รีเฟรชข้อมูล'))
      await screen.findByText(editorIssueLabels.sessionLocked)
      expect(button(adding ? 'ลงตะกร้า' : 'ยืนยันแก้ตัวเลือก').disabled).toBe(true)
      await user.click(button(adding ? 'ปิดตัวเลือก Topping' : 'ยกเลิกแก้ตัวเลือก'))
      expect(button('ส่งออเดอร์ 1 รายการ').disabled).toBe(true)
      expect(await fixture.baskets.load(fixture.scope)).toEqual(saved)
      expect(fixture.state.postedBodies).toHaveLength(0)
    })
  }

  it('keeps explicit GET recovery available when the payment lock follows a lost acknowledgement', async () => {
    const { fixture, user } = await ready()
    fixture.state.postBehavior = 'lostAfterAccept'
    await user.click(button('ส่งออเดอร์ 1 รายการ'))
    await screen.findByText(bs.pending)
    fixture.state.locked = true
    await user.click(button('รีเฟรชข้อมูล'))
    await user.click(button(bs.check))
    await screen.findByRole('button', { name: 'ปิดข้อความรับออร์เดอร์' })
    expect(fixture.state.postedBodies).toHaveLength(1)
    expect(await fixture.baskets.load(fixture.scope)).toBeNull()
  })
})

describe('review a moved table before sending', () => {
  const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
  async function setup() {
    const user = userEvent.setup(), fixture = createOrderingPreview()
    await open(user, fixture)
    await addWater(user)
    const saved = await fixture.baskets.load(fixture.scope)
    const read = fixture.client.sessionDetail
    const moved = { ...previewDetail(fixture.scope.tableSessionId, 'A08').session, tableVersion: 2 }
    vi.spyOn(fixture.client, 'sessionDetail').mockImplementation(async (id, signal) => {
      const result = await read(id, signal)
      if (result.kind !== 'ok') return result
      return { ...result, value: { ...result.value, session: moved } }
    })
    return { user, fixture, moved, saved }
  }

  it('a list-only move protects the original draft until the destination is read', async () => {
    const { user, fixture, moved, saved } = await setup()
    vi.spyOn(fixture.client, 'activeTables').mockResolvedValue({ kind: 'ok', value: {
      schemaVersion: 1, includesAvailableTables: false, sessions: [moved],
    } })
    vi.mocked(fixture.client.sessionDetail).mockRejectedValueOnce(new Error('offline'))
    await user.click(button('รีเฟรชข้อมูล'))
    await screen.findByText(editorIssueLabels.tableChanged)
    expect(screen.getByText('โต๊ะเดิม: A04')).toBeTruthy()
    for (const name of ['เลือกเมนู น้ำเปล่า', 'เพิ่มจำนวน น้ำเปล่า', 'ลบรายการ น้ำเปล่า', 'ส่งออเดอร์ 1 รายการ']) {
      expect(button(name).disabled).toBe(true)
    }
    await user.click(button(bs.refresh))
    await screen.findByText('โต๊ะ: A08')
    expect(button('ส่งออเดอร์ 1 รายการ').disabled).toBe(false)
    expect(await fixture.baskets.load(fixture.scope)).toEqual(saved)
    expect(fixture.state.postedBodies).toHaveLength(0)
  })

  it('a detail-only move blocks a proposed Topping and lets the cashier cancel without losing saved lines', async () => {
    const { user, fixture, saved } = await setup()
    await user.click(button('เลือกเมนู ข้าวผัดกุ้ง'))
    fireEvent.change(screen.getByLabelText('จำนวน ไข่ดาว'), { target: { value: '2' } })
    await user.click(button('รีเฟรชข้อมูล'))
    await screen.findByText(editorIssueLabels.tableChanged)
    expect(button('ลงตะกร้า').disabled).toBe(true)
    await user.click(button('ปิดตัวเลือก Topping'))
    await user.click(button(bs.refresh))
    await within(screen.getByRole('tabpanel', { name: 'ตะกร้า (1)' })).findByText('โต๊ะ: A08')
    expect(await fixture.baskets.load(fixture.scope)).toEqual(saved)
    expect(fixture.state.postedBodies).toHaveLength(0)
  })

  it('a move first seen during submit requires a new explicit send on the same session', async () => {
    const { user, fixture, saved } = await setup()
    await user.click(button('ส่งออเดอร์ 1 รายการ'))
    await screen.findByText(editorIssueLabels.tableChanged)
    await waitFor(() => expect(button(bs.refresh).disabled).toBe(false))
    expect(screen.getAllByText(editorIssueLabels.tableChanged)).toHaveLength(1)
    expect(button('ส่งออเดอร์ 1 รายการ').disabled).toBe(true)
    expect(fixture.state.postedBodies).toHaveLength(0)
    expect(await fixture.baskets.load(fixture.scope)).toEqual(saved)
    await user.click(button(bs.refresh))
    await screen.findByText('โต๊ะ: A08')
    expect(fixture.state.postedBodies).toHaveLength(0)
    await user.click(button('ส่งออเดอร์ 1 รายการ'))
    await screen.findByRole('button', { name: 'ปิดข้อความรับออร์เดอร์' })
    expect(fixture.state.postedBodies).toHaveLength(1)
    expect(JSON.parse(fixture.state.postedBodies[0]).context.tableSessionId).toBe(fixture.scope.tableSessionId)
  })

  it('allows checking a lost response while resend stays disabled after a move', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    await open(user, fixture)
    await addWater(user)
    fixture.state.postBehavior = 'lostAfterAccept'
    await user.click(button('ส่งออเดอร์ 1 รายการ'))
    await screen.findByText(bs.pending)
    const frozen = await fixture.baskets.load(fixture.scope)
    const moved = { ...previewDetail(fixture.scope.tableSessionId, 'A08').session, tableVersion: 3 }
    vi.spyOn(fixture.client, 'activeTables').mockResolvedValue({ kind: 'ok', value: {
      schemaVersion: 1, includesAvailableTables: false, sessions: [moved],
    } })
    await user.click(button('รีเฟรชข้อมูล'))
    await screen.findByText(editorIssueLabels.tableChanged)
    expect(button(bs.retry).disabled).toBe(true)
    expect(await fixture.baskets.load(fixture.scope)).toEqual(frozen)
    await user.click(button(bs.check))
    const notice = await screen.findByRole('button', { name: 'ปิดข้อความรับออร์เดอร์' })
    expect(notice.parentElement?.textContent).toContain(frozen!.pendingRequestId)
    expect(fixture.state.postedBodies).toHaveLength(1)
    expect(await fixture.baskets.load(fixture.scope)).toBeNull()
  })

  it('an observed move drops an open approval PIN without repricing or posting', async () => {
    const { user, fixture, saved } = await setup()
    await user.type(screen.getByLabelText('ราคาใหม่รายการ 1'), '25')
    await user.click(button('🔑 ยืนยันราคาตะกร้ารายการ 1'))
    await user.type(screen.getByLabelText('PIN ผู้อนุมัติราคาตะกร้า'), '654321')
    await user.click(button('รีเฟรชข้อมูล'))
    await screen.findByText(editorIssueLabels.tableChanged)
    expect(screen.queryByLabelText('PIN ผู้อนุมัติราคาตะกร้า')).toBeNull()
    expect(button('🔑 ยืนยันราคาตะกร้ารายการ 1').disabled).toBe(true)
    await user.click(button('ยกเลิกแก้ราคา รายการ 1'))
    expect(button(bs.refresh).disabled).toBe(false)
    expect(await fixture.baskets.load(fixture.scope)).toEqual(saved)
    expect(fixture.state.postedBodies).toHaveLength(0)
  })
})

describe('incomplete quantity input in the option picker', () => {
  // jsdom does not model the browser's intermediate number strings (for example "1e").
  function incomplete(field: HTMLInputElement) {
    const validity = vi.spyOn(field.validity, 'badInput', 'get').mockReturnValue(true)
    fireEvent.input(field, { target: { value: '' } })
    validity.mockRestore()
  }
  const field = (name: string) => screen.getByRole('spinbutton', { name }) as HTMLInputElement
  const add = () => screen.getByRole('button', { name: 'ลงตะกร้า' }) as HTMLButtonElement
  const next = () => screen.getByRole('button', { name: 'เลือก Topping' }) as HTMLButtonElement

  it('blocks an optional Topping even when the browser reports an empty value twice, then accepts an intentional clear', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    await open(user, fixture)
    await user.click(screen.getByRole('button', { name: 'เลือกเมนู ข้าวผัดกุ้ง' }))
    const egg = field('จำนวน ไข่ดาว')
    fireEvent.change(egg, { target: { value: '2' } })
    incomplete(egg)
    expect(egg.getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByText('ไข่ดาว · กรอกจำนวนเต็มที่มากกว่า 0')).toBeTruthy()
    expect(screen.getByText(/เลือกแล้ว —/)).toBeTruthy()
    expect(add().disabled).toBe(true)
    await user.click(add())
    expect(await fixture.baskets.load(fixture.scope)).toBeNull()
    fireEvent.input(egg, { target: { value: '' } })
    expect(add().disabled).toBe(false)
    await user.click(add())
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect((await fixture.baskets.load(fixture.scope))?.lines[0].options).toEqual([])
  })

  it('keeps incomplete SubItems independent even when the group minimum is already met', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    Object.assign(fixture.state.menu.items[1].optionGroups[0], { allowRepeatedOption: true, maxSelections: 3, maxQuantityPerOption: 2 })
    await open(user, fixture)
    await user.click(screen.getByRole('button', { name: 'เลือกเมนู ผัดเปรี้ยวหวาน' }))
    const tofu = field('จำนวน เต้าหู้'), chicken = field('จำนวน ไก่ชิ้น')
    incomplete(tofu)
    incomplete(chicken)
    fireEvent.input(tofu, { target: { value: '1' } })
    expect(next().disabled).toBe(true)
    expect(chicken.getAttribute('aria-invalid')).toBe('true')
    fireEvent.input(chicken, { target: { value: '2' } })
    expect(next().disabled).toBe(false)
    await user.click(next())
    await user.click(add())
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect((await fixture.baskets.load(fixture.scope))?.lines[0].options?.map(option => option.quantity)).toEqual([1, 2])
  })

  it('retains an incomplete Topping across picker navigation until the group is explicitly cleared', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    await open(user, fixture)
    await user.click(screen.getByRole('button', { name: 'เลือกเมนู ผัดเปรี้ยวหวาน' }))
    await user.click(screen.getByRole('radio', { name: /เต้าหู้/ }))
    incomplete(field('จำนวน ไข่ดาว'))
    await user.click(screen.getByRole('button', { name: 'กลับไปเลือกรายการย่อย' }))
    await user.click(next())
    expect(add().disabled).toBe(true)
    await user.click(screen.getByRole('button', { name: 'ล้างตัวเลือกกลุ่มนี้' }))
    expect(field('จำนวน ไข่ดาว').value).toBe('0')
    expect(add().disabled).toBe(false)
    await user.click(add())
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect((await fixture.baskets.load(fixture.scope))?.lines[0].options).toEqual([
      { optionGroupId: 'DEMO-SUB', sellableItemId: 'DEMO-TOFU', quantity: 1 },
    ])
  })
})
