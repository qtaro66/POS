import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from '../App.tsx'
import type { OrderLine } from '../api/orderingContracts.ts'
import { createOrderingPreview } from './orderingPreview.ts'
import { basketPanelStrings as bs, editorIssueLabels } from './basketPanelStrings.ts'
import { basketsStore, createOrderingDatabase } from './orderingDatabase.ts'
import * as editorModule from './basketEditor.ts'
type Fixture = ReturnType<typeof createOrderingPreview>
const rice: OrderLine = { sellableItemId: 'DEMO-RICE', quantity: 3, fulfillmentType: 'Takeaway', comment: 'ไม่เผ็ด', options: [{ optionGroupId: 'DEMO-TOPPING', sellableItemId: 'DEMO-EGG', quantity: 1 }] }
async function seed(fixture: Fixture, lines: readonly OrderLine[] = [rice]) {
  return fixture.baskets.save({ ...fixture.scope, sessionMasterDataVersion: fixture.state.menu.masterDataVersion, lines }, null)
}
async function open(user: ReturnType<typeof userEvent.setup>, fixture: Fixture) {
  const view = render(<App client={fixture.client} ordering={{ factory: fixture.factory }} />)
  await user.click(await screen.findByRole('button', { name: /A04/ }))
  await user.click(await screen.findByRole('button', { name: 'เปิดหน้ารายการ' }))
  await screen.findAllByRole('article')
  return view
}
const apply = () => within(screen.getByRole('dialog')).getByRole('button', { name: 'ยืนยันแก้ตัวเลือก' })
afterEach(() => vi.restoreAllMocks())

describe('persistent draft option editing', () => {
  it('a late save from a replaced storage adapter cannot close or refocus a newer option editor', async () => {
    const first = createOrderingPreview(), next = createOrderingPreview(), user = userEvent.setup()
    await seed(first); await seed(next)
    let release!: () => void
    const waiting = new Promise<void>(resolve => { release = resolve })
    const create = editorModule.createBasketEditor
    vi.spyOn(editorModule, 'createBasketEditor').mockImplementation((client, session, factory) => {
      const editor = create(client, session, factory)
      return factory !== first.factory ? editor : { ...editor, replaceLine: async (...args) => {
        const saved = await editor.replaceLine(...args); await waiting; return saved
      } }
    })
    const view = await open(user, first)
    await user.click(screen.getByRole('button', { name: 'แก้ตัวเลือก ข้าวผัดกุ้ง' }))
    await user.click(apply())
    await screen.findByText('ตะกร้าหรือข้อมูลเมนูเปลี่ยนแล้ว กรุณายกเลิกและเลือกแก้รายการใหม่')
    view.rerender(<App client={first.client} ordering={{ factory: next.factory }} />)
    await waitFor(() => expect((screen.getByRole('button', { name: 'แก้ตัวเลือก ข้าวผัดกุ้ง' }) as HTMLButtonElement).disabled).toBe(false))
    await user.click(screen.getByRole('button', { name: 'แก้ตัวเลือก ข้าวผัดกุ้ง' }))
    const dialog = screen.getByRole('dialog')
    await act(async () => { release(); await waiting })
    expect(screen.getByRole('dialog')).toBe(dialog)
    expect(document.activeElement).toBe(dialog)
    expect((apply() as HTMLButtonElement).disabled).toBe(false)
    expect((await next.baskets.load(next.scope))?.revision).toBe(1)
  })

  it('replaces SubItem/Topping in place, preserving quantity, comment, fulfillment and basket identity', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    const line: OrderLine = { ...rice, sellableItemId: 'DEMO-STIR', options: [
      { optionGroupId: 'DEMO-SUB', sellableItemId: 'DEMO-CHICKEN', quantity: 1 }, ...rice.options!,
    ] }
    const before = await seed(fixture, [line]); await open(user, fixture)
    const trigger = screen.getByRole('button', { name: 'แก้ตัวเลือก ผัดเปรี้ยวหวาน' })
    await user.click(trigger)
    expect((screen.getByRole('radio', { name: /ไก่ชิ้น/ }) as HTMLInputElement).checked).toBe(true)
    expect((screen.getByRole('button', { name: 'ส่งออเดอร์ 1 รายการ' }) as HTMLButtonElement).disabled).toBe(true)
    await user.click(screen.getByRole('radio', { name: /เต้าหู้/ }))
    const popover = within(screen.getByRole('dialog'))
    expect((popover.getByRole('spinbutton', { name: 'จำนวน ไข่ดาว' }) as HTMLInputElement).value).toBe('1')
    await user.clear(popover.getByRole('spinbutton', { name: 'จำนวน ไข่ดาว' })); await user.type(popover.getByRole('spinbutton', { name: 'จำนวน ไข่ดาว' }), '2')
    await user.click(apply())
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const after = await fixture.baskets.load(fixture.scope)
    expect(after?.basketId).toBe(before.basketId)
    expect(after?.revision).toBe(before.revision + 1)
    expect(after?.lines).toEqual([{ ...line, options: [
      { optionGroupId: 'DEMO-SUB', sellableItemId: 'DEMO-TOFU', quantity: 1 },
      { optionGroupId: 'DEMO-TOPPING', sellableItemId: 'DEMO-EGG', quantity: 2 },
    ] }])
    expect(document.activeElement).toBe(trigger)
    await user.click(screen.getByRole('button', { name: 'ส่งออเดอร์ 1 รายการ' }))
    await screen.findByRole('button', { name: 'ปิดข้อความรับออร์เดอร์' })
    expect(JSON.parse(fixture.state.postedBodies[0]).lines).toEqual(after!.lines)
    await user.click(screen.getByRole('tab', { name: 'ส่งแล้ว' }))
    expect(within(screen.getByRole('tabpanel', { name: 'ส่งแล้ว' })).queryByRole('button', { name: /แก้ตัวเลือก/ })).toBeNull()
  })

  it('cancel and Escape never save speculative changes and restore the edit trigger', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    const before = await seed(fixture); await open(user, fixture)
    const trigger = screen.getByRole('button', { name: 'แก้ตัวเลือก ข้าวผัดกุ้ง' })
    await user.click(trigger)
    await user.clear(screen.getByRole('spinbutton', { name: 'จำนวน ไข่ดาว' })); await user.type(screen.getByRole('spinbutton', { name: 'จำนวน ไข่ดาว' }), '2')
    await user.keyboard('{Escape}')
    expect(await fixture.baskets.load(fixture.scope)).toEqual(before)
    expect(document.activeElement).toBe(trigger)
    expect((screen.getByRole('button', { name: 'ส่งออเดอร์ 1 รายการ' }) as HTMLButtonElement).disabled).toBe(false)
    await user.click(trigger)
    expect((screen.getByRole('spinbutton', { name: 'จำนวน ไข่ดาว' }) as HTMLInputElement).value).toBe('1')
    await user.click(screen.getByRole('button', { name: 'ยกเลิกแก้ตัวเลือก' }))
    expect(await fixture.baskets.load(fixture.scope)).toEqual(before)
  })

  it('can remove optional toppings and persists the edit across navigation and remount', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    await seed(fixture); const view = await open(user, fixture)
    await user.click(screen.getByRole('button', { name: 'แก้ตัวเลือก ข้าวผัดกุ้ง' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'ล้างตัวเลือกกลุ่มนี้' }))
    await user.click(apply()); await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const saved = await fixture.baskets.load(fixture.scope)
    expect(saved?.lines).toEqual([{ ...rice, options: [] }])
    view.unmount(); await open(user, fixture)
    await user.click(screen.getByRole('button', { name: 'แก้ตัวเลือก ข้าวผัดกุ้ง' }))
    expect((screen.getByRole('spinbutton', { name: 'จำนวน ไข่ดาว' }) as HTMLInputElement).value).toBe('0')
    expect(fixture.state.postedBodies).toHaveLength(0)
  })

  it('a quantity edit invalidates the option snapshot instead of overwriting newer line data', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    await seed(fixture); await open(user, fixture)
    await user.click(screen.getByRole('button', { name: 'แก้ตัวเลือก ข้าวผัดกุ้ง' }))
    await user.click(screen.getByRole('button', { name: 'เพิ่มจำนวน ข้าวผัดกุ้ง' }))
    await screen.findByText('ตะกร้าหรือข้อมูลเมนูเปลี่ยนแล้ว กรุณายกเลิกและเลือกแก้รายการใหม่')
    expect((apply() as HTMLButtonElement).disabled).toBe(true)
    expect((await fixture.baskets.load(fixture.scope))?.lines).toEqual([{ ...rice, quantity: 4 }])
    await user.click(screen.getByRole('button', { name: 'ยกเลิกแก้ตัวเลือก' }))
    await user.click(screen.getByRole('button', { name: 'แก้ตัวเลือก ข้าวผัดกุ้ง' }))
    expect((apply() as HTMLButtonElement).disabled).toBe(false)
  })

  it('removing an earlier row cannot retarget an open option edit to the wrong index', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    await seed(fixture, [{ sellableItemId: 'DEMO-WATER', quantity: 1, fulfillmentType: 'DineIn', comment: null, options: [] }, rice])
    await open(user, fixture)
    await user.click(screen.getByRole('button', { name: 'แก้ตัวเลือก ข้าวผัดกุ้ง' }))
    await user.click(screen.getByRole('button', { name: 'ลบรายการ น้ำเปล่า' }))
    await screen.findByText('ตะกร้าหรือข้อมูลเมนูเปลี่ยนแล้ว กรุณายกเลิกและเลือกแก้รายการใหม่')
    expect((apply() as HTMLButtonElement).disabled).toBe(true)
    expect((await fixture.baskets.load(fixture.scope))?.lines).toEqual([rice])
    await user.click(screen.getByRole('button', { name: 'ยกเลิกแก้ตัวเลือก' }))
    expect(document.activeElement).toBe(screen.getByRole('region', { name: 'ตะกร้าและรายการที่ส่งแล้ว' }))
  })

  it('preserves a changed basket at the same revision and requires a fresh edit after reload', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    const before = await seed(fixture); await open(user, fixture)
    const edit = () => screen.findByRole('button', { name: 'แก้ตัวเลือก ข้าวผัดกุ้ง' })
    await user.click(await edit())
    const eggs = () => screen.getByRole('spinbutton', { name: 'จำนวน ไข่ดาว' }) as HTMLInputElement
    fireEvent.change(eggs(), { target: { value: '2' } })
    const other = { ...before, lines: [{ ...before.lines[0], quantity: 8, comment: 'Changed' }] }
    await createOrderingDatabase(fixture.factory)([basketsStore], 'readwrite', tx => { tx.objectStore(basketsStore).put(other) })
    await user.click(apply())
    await screen.findByText(editorIssueLabels.localWriteFailed)
    expect(await fixture.baskets.load(fixture.scope)).toEqual(other)
    await user.click(screen.getByRole('button', { name: bs.refresh }))
    await screen.findByText('ตะกร้าหรือข้อมูลเมนูเปลี่ยนแล้ว กรุณายกเลิกและเลือกแก้รายการใหม่')
    await user.click(screen.getByRole('button', { name: 'ยกเลิกแก้ตัวเลือก' }))
    await user.click(await edit())
    expect(eggs().value).toBe('1')
    fireEvent.change(eggs(), { target: { value: '2' } })
    await user.click(apply())
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(await fixture.baskets.load(fixture.scope)).toEqual({
      ...other, revision: before.revision + 1,
      lines: [{ ...other.lines[0], options: [{ ...rice.options![0], quantity: 2 }] }],
    })
    expect(fixture.state.postedBodies).toHaveLength(0)
  })

  it('external-tab compare-and-swap failure preserves the other tab edit and reports a failed save', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    const before = await seed(fixture); await open(user, fixture)
    await user.click(screen.getByRole('button', { name: 'แก้ตัวเลือก ข้าวผัดกุ้ง' }))
    const other = await fixture.baskets.save({ ...fixture.scope, sessionMasterDataVersion: before.sessionMasterDataVersion, lines: [{ ...rice, quantity: 9 }] }, before)
    await user.click(apply())
    await screen.findByText(editorIssueLabels.localWriteFailed)
    expect(await fixture.baskets.load(fixture.scope)).toEqual(other)
    expect(fixture.state.postedBodies).toHaveLength(0)
  })

  it('refreshing the menu while editing invalidates the unsaved selection rather than silently resetting it', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    const before = await seed(fixture); await open(user, fixture)
    await user.click(screen.getByRole('button', { name: 'แก้ตัวเลือก ข้าวผัดกุ้ง' }))
    await user.click(screen.getByRole('button', { name: bs.refresh }))
    await screen.findByText('ตะกร้าหรือข้อมูลเมนูเปลี่ยนแล้ว กรุณายกเลิกและเลือกแก้รายการใหม่')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(await fixture.baskets.load(fixture.scope)).toEqual(before)
    await user.click(screen.getByRole('button', { name: 'ยกเลิกแก้ตัวเลือก' }))
    await user.click(screen.getByRole('button', { name: 'แก้ตัวเลือก ข้าวผัดกุ้ง' }))
    expect((screen.getByRole('spinbutton', { name: 'จำนวน ไข่ดาว' }) as HTMLInputElement).value).toBe('1')
  })

  it('can explicitly remove a now-unavailable required topping and select an available replacement', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    fixture.state.menu = { ...fixture.state.menu, items: fixture.state.menu.items.map(item => item.sellableItemId !== 'DEMO-RICE' ? item : {
      ...item, optionGroups: item.optionGroups.map(group => ({ ...group, minSelections: 1, options: [
        { ...group.options[0], availability: { ...group.options[0].availability, soldOut: true } },
        { ...group.options[0], sellableItemId: 'DEMO-CHEESE', displayName: 'ชีส', unitPrice: 20 },
      ] })),
    }) }
    await seed(fixture); await open(user, fixture)
    await user.click(screen.getByRole('button', { name: 'แก้ตัวเลือก ข้าวผัดกุ้ง' }))
    const popover = within(screen.getByRole('dialog'))
    expect((apply() as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(popover.getByRole('spinbutton', { name: 'จำนวน ไข่ดาว' }), { target: { value: '-1' } })
    expect((popover.getByRole('spinbutton', { name: 'จำนวน ไข่ดาว' }) as HTMLInputElement).value).toBe('1')
    await user.clear(popover.getByRole('spinbutton', { name: 'จำนวน ไข่ดาว' }))
    expect((popover.getByRole('spinbutton', { name: 'จำนวน ไข่ดาว' }) as HTMLInputElement).disabled).toBe(true)
    await user.clear(popover.getByRole('spinbutton', { name: 'จำนวน ชีส' })); await user.type(popover.getByRole('spinbutton', { name: 'จำนวน ชีส' }), '1')
    await user.click(apply()); await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect((await fixture.baskets.load(fixture.scope))?.lines).toEqual([{ ...rice, options: [{ optionGroupId: 'DEMO-TOPPING', sellableItemId: 'DEMO-CHEESE', quantity: 1 }] }])
  })

  it('pending submission freezes option editing and does not create a replacement command', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    fixture.state.postBehavior = 'unavailable'
    await seed(fixture); await open(user, fixture)
    await user.click(screen.getByRole('button', { name: 'ส่งออเดอร์ 1 รายการ' }))
    await screen.findByText(bs.pending)
    expect((screen.getByRole('button', { name: 'แก้ตัวเลือก ข้าวผัดกุ้ง' }) as HTMLButtonElement).disabled).toBe(true)
    expect(fixture.state.postedBodies).toHaveLength(1)
  })

  it('leaving an unsaved edit preserves committed options and replacement clients cannot inherit it', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    const before = await seed(fixture); const view = await open(user, fixture)
    await user.click(screen.getByRole('button', { name: 'แก้ตัวเลือก ข้าวผัดกุ้ง' }))
    await user.click(screen.getByRole('button', { name: 'กลับผังโต๊ะ' }))
    expect(screen.getByRole('alertdialog').textContent).toContain('ตัวเลือกของรายการเดิม')
    await user.click(screen.getByRole('button', { name: 'ทิ้งการแก้ไขและออก' }))
    expect(await fixture.baskets.load(fixture.scope)).toEqual(before)
    await user.click(screen.getByRole('button', { name: 'เปิดหน้ารายการ' }))
    await user.click(await screen.findByRole('button', { name: 'แก้ตัวเลือก ข้าวผัดกุ้ง' }))
    const next = createOrderingPreview({ factory: fixture.factory, employeeId: 'PREVIEW-OTHER' })
    view.rerender(<App client={next.client} ordering={{ factory: next.factory }} />)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByText('กำลังแก้ตัวเลือกรายการเดิม')).toBeNull()
    expect(await next.baskets.load(next.scope)).toBeNull()
  })
})

describe('repairing saved options before confirmation', () => {
  const egg = rice.options![0]
  const missing = { ...egg, sellableItemId: 'PREVIOUS' }
  const chicken = { optionGroupId: 'DEMO-SUB', sellableItemId: 'DEMO-CHICKEN', quantity: 1 }
  const stir = { ...rice, sellableItemId: 'DEMO-STIR', options: [chicken, egg] }
  const review = () => screen.getByRole('region', { name: 'ตรวจตัวเลือกเดิม' })
  const remove = (position: number) => within(review()).getByRole('button', { name: 'นำตัวเลือกที่ ' + position + ' ออก' })
  const edit = (name = 'ข้าวผัดกุ้ง') => screen.getByRole('button', { name: 'แก้ตัวเลือก ' + name })
  const savedLine = async (fixture: Fixture) => (await fixture.baskets.load(fixture.scope))!.lines[0]

  for (const missingGroup of [false, true]) {
    it('explicitly removes a missing ' + (missingGroup ? 'group' : 'member') + ' without losing other choices', async () => {
      const fixture = createOrderingPreview(), user = userEvent.setup()
      const before = await seed(fixture, [{ ...rice, options: [egg, { ...missing, optionGroupId: missingGroup ? 'OLD' : egg.optionGroupId }] }])
      await open(user, fixture); await user.click(edit())
      expect(document.activeElement).toBe(review())
      expect(within(review()).getByText(/PREVIOUS/)).toBeTruthy()
      expect(screen.queryByRole('dialog')).toBeNull()
      await user.click(remove(2))
      expect(await fixture.baskets.load(fixture.scope)).toEqual(before)
      expect((screen.getByRole('spinbutton', { name: 'จำนวน ไข่ดาว' }) as HTMLInputElement).value).toBe('1')
      await user.click(apply())
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(await fixture.baskets.load(fixture.scope)).toEqual({ ...before, revision: before.revision + 1, lines: [rice] })
      expect(fixture.state.postedBodies).toHaveLength(0)
    })
  }

  for (const position of [1, 2]) {
    it('lets the employee remove just duplicate occurrence ' + position, async () => {
      const fixture = createOrderingPreview(), user = userEvent.setup()
      const before = await seed(fixture, [{ ...rice, options: [egg, { ...egg, quantity: 2 }] }])
      await open(user, fixture); await user.click(edit())
      expect(within(review()).getAllByRole('button')).toHaveLength(2)
      await user.click(remove(position))
      expect(await fixture.baskets.load(fixture.scope)).toEqual(before)
      await user.click(apply())
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(await savedLine(fixture)).toEqual({ ...rice, options: [{ ...egg, quantity: position === 1 ? 2 : 1 }] })
    })
  }

  it('does not turn a removed required SubItem into a default or discard its Topping', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    const before = await seed(fixture, [{ ...stir, options: [{ ...chicken, sellableItemId: 'PREVIOUS' }, egg] }])
    await open(user, fixture); await user.click(edit('ผัดเปรี้ยวหวาน'))
    await user.click(remove(1))
    expect((screen.getByRole('button', { name: 'เลือก Topping' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByRole('dialog')).toBeNull()
    await user.click(screen.getByRole('radio', { name: /เต้าหู้/ }))
    expect((screen.getByRole('spinbutton', { name: 'จำนวน ไข่ดาว' }) as HTMLInputElement).value).toBe('1')
    expect(await fixture.baskets.load(fixture.scope)).toEqual(before)
    await user.click(apply())
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect((await savedLine(fixture)).options).toEqual([egg, { ...chicken, sellableItemId: 'DEMO-TOFU' }])
  })

  it('blocks a sold-out required SubItem even when its count matches the minimum', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    Object.assign(fixture.state.menu.items[1].optionGroups[0].options[0], { availability: { ...fixture.state.menu.items[1].availability, soldOut: true } })
    const before = await seed(fixture, [stir])
    await open(user, fixture); await user.click(edit('ผัดเปรี้ยวหวาน'))
    const column = within(screen.getByRole('region', { name: 'เลือกรายการย่อย' }))
    expect((column.getByRole('button', { name: 'เลือก Topping' }) as HTMLButtonElement).disabled).toBe(true)
    expect(column.getByText(/ไก่ชิ้น · หมดแล้ว/)).toBeTruthy()
    await user.click(column.getByRole('radio', { name: /เต้าหู้/ }))
    expect((apply() as HTMLButtonElement).disabled).toBe(false)
    await user.keyboard('{Escape}')
    expect(await fixture.baskets.load(fixture.scope)).toEqual(before)
  })

  it('keeps removals speculative across Escape, cancel and reopening', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    const before = await seed(fixture, [{ ...rice, options: [missing, { ...missing, sellableItemId: 'OLD' }] }])
    await open(user, fixture); await user.click(edit())
    await user.click(remove(1))
    expect(within(review()).getAllByRole('button')).toHaveLength(1)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('region', { name: 'ตรวจตัวเลือกเดิม' })).toBeNull()
    expect(document.activeElement).toBe(edit())
    await user.click(edit())
    expect(within(review()).getAllByRole('button')).toHaveLength(2)
    await user.click(remove(2)); await user.click(remove(1))
    await user.keyboard('{Escape}')
    expect(await fixture.baskets.load(fixture.scope)).toEqual(before)
    expect(fixture.state.postedBodies).toHaveLength(0)
  })

  it('blocks repairs after a concurrent line edit and preserves the committed change', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    const before = await seed(fixture, [{ ...rice, options: [missing] }])
    await open(user, fixture); await user.click(edit())
    await user.click(remove(1))
    const newer = await fixture.baskets.save({ ...before, lines: [{ ...rice, quantity: 7 }] }, before)
    await user.click(apply())
    await screen.findByText(editorIssueLabels.localWriteFailed)
    expect(await fixture.baskets.load(fixture.scope)).toEqual(newer)
    expect(fixture.state.postedBodies).toHaveLength(0)
  })

  it('allows clearing a malformed required radio quantity but requires valid reselection', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    const before = await seed(fixture, [{ ...stir, options: [{ ...chicken, quantity: 2 }, egg] }])
    await open(user, fixture); await user.click(edit('ผัดเปรี้ยวหวาน'))
    const column = within(screen.getByRole('region', { name: 'เลือกรายการย่อย' }))
    await user.click(column.getByRole('button', { name: 'ล้างตัวเลือกกลุ่มนี้' }))
    expect((column.getByRole('button', { name: 'เลือก Topping' }) as HTMLButtonElement).disabled).toBe(true)
    expect(await fixture.baskets.load(fixture.scope)).toEqual(before)
    await user.click(column.getByRole('radio', { name: /ไก่ชิ้น/ }))
    await user.click(apply())
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect((await savedLine(fixture)).options).toEqual([egg, chicken])
  })

  it('disables removal when the original line has been edited while reviewing', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    const before = await seed(fixture, [{ ...rice, options: [missing] }, rice])
    await open(user, fixture)
    await user.click(screen.getAllByRole('button', { name: 'แก้ตัวเลือก ข้าวผัดกุ้ง' })[0])
    await user.click(screen.getAllByRole('button', { name: 'ลบรายการ ข้าวผัดกุ้ง' })[1])
    await screen.findByText('ตะกร้าหรือข้อมูลเมนูเปลี่ยนแล้ว กรุณายกเลิกและเลือกแก้รายการใหม่')
    expect((remove(1) as HTMLButtonElement).disabled).toBe(true)
    expect(await savedLine(fixture)).toEqual(before.lines[0])
    expect(fixture.state.postedBodies).toHaveLength(0)
  })
})

describe('exclusive saved-line option editing', () => {
  const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement
  const riceEdit = () => button('แก้ตัวเลือก ข้าวผัดกุ้ง')
  const resume = () => button('กลับไปแก้ตัวเลือก')
  const egg = () => screen.getByRole('spinbutton', { name: 'จำนวน ไข่ดาว' }) as HTMLInputElement

  it('repeated activation cannot reset a proposed Topping before saving once', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    const before = await seed(fixture)
    await open(user, fixture)
    const trigger = riceEdit()
    await user.click(trigger)
    fireEvent.change(egg(), { target: { value: '2' } })
    await user.click(trigger)
    expect(egg().value).toBe('2')
    expect(trigger.disabled).toBe(true)
    expect(await fixture.baskets.load(fixture.scope)).toEqual(before)
    await user.click(resume())
    expect(document.activeElement).toBe(screen.getByRole('dialog'))
    await user.click(apply())
    await waitFor(() => expect(trigger.disabled).toBe(false))
    expect(document.activeElement).toBe(trigger)
    const saved = await fixture.baskets.load(fixture.scope)
    expect(saved?.revision).toBe(before.revision + 1)
    expect(saved?.lines).toEqual([{ ...rice, options: [{ ...rice.options![0], quantity: 2 }] }])
    expect(fixture.state.postedBodies).toHaveLength(0)
  })

  it('keeps the original duplicate line through Sent, a competing click and confirmation', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    const second = { ...rice, comment: 'อีกจาน' }
    await seed(fixture, [rice, second])
    await open(user, fixture)
    const [first, next] = screen.getAllByRole('button', { name: 'แก้ตัวเลือก ข้าวผัดกุ้ง' }) as HTMLButtonElement[]
    await user.click(next)
    fireEvent.change(egg(), { target: { value: '2' } })
    await user.click(screen.getByRole('tab', { name: 'ส่งแล้ว' }))
    await user.click(screen.getByRole('tab', { name: 'ตะกร้า (2)' }))
    await user.click(first)
    expect(first.disabled && next.disabled).toBe(true)
    expect(egg().value).toBe('2')
    expect(button('ส่งออเดอร์ 2 รายการ').disabled).toBe(true)
    await user.click(apply())
    await waitFor(() => expect(first.disabled).toBe(false))
    expect((await fixture.baskets.load(fixture.scope))?.lines).toEqual([
      rice, { ...second, options: [{ ...rice.options![0], quantity: 2 }] },
    ])
    expect(document.activeElement).toBe(next)
    expect(fixture.state.postedBodies).toHaveLength(0)
  })

  it('returns to SubItem selection and permits another row only after explicit cancellation', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    const stir = { ...rice, sellableItemId: 'DEMO-STIR', options: [
      { optionGroupId: 'DEMO-SUB', sellableItemId: 'DEMO-CHICKEN', quantity: 1 }, ...rice.options!,
    ] }
    const before = await seed(fixture, [stir, rice])
    await open(user, fixture)
    const trigger = button('แก้ตัวเลือก ผัดเปรี้ยวหวาน')
    await user.click(trigger)
    await user.click(screen.getByRole('radio', { name: /เต้าหู้/ }))
    await user.click(button('กลับไปเลือกรายการย่อย'))
    await user.click(riceEdit())
    expect(riceEdit().disabled).toBe(true)
    resume().focus()
    await user.keyboard('{Enter}')
    expect(document.activeElement).toBe(screen.getByRole('region', { name: 'เลือกรายการย่อย' }))
    expect((screen.getByRole('radio', { name: /เต้าหู้/ }) as HTMLInputElement).checked).toBe(true)
    await user.keyboard('{Escape}')
    expect(document.activeElement).toBe(trigger)
    await user.click(riceEdit())
    expect(egg().value).toBe('1')
    expect(await fixture.baskets.load(fixture.scope)).toEqual(before)
    expect(fixture.state.postedBodies).toHaveLength(0)
  })

  it('resumes conflict review without resurrecting a discarded invalid option', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    const old = { ...rice.options![0], sellableItemId: 'PREVIOUS' }
    const before = await seed(fixture, [{ ...rice, options: [old, { ...old, sellableItemId: 'OLDER' }] }])
    await open(user, fixture)
    await user.click(riceEdit())
    await user.click(button('นำตัวเลือกที่ 1 ออก'))
    await user.click(riceEdit())
    await user.click(resume())
    const review = screen.getByRole('region', { name: 'ตรวจตัวเลือกเดิม' })
    expect(document.activeElement).toBe(review)
    expect(within(review).getAllByRole('button', { name: /นำตัวเลือก/ })).toHaveLength(1)
    await user.keyboard('{Escape}')
    expect(await fixture.baskets.load(fixture.scope)).toEqual(before)
    expect(document.activeElement).toBe(riceEdit())
  })

  it('points to cancellation after refresh invalidates the target and keeps row edits blocked', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    const before = await seed(fixture)
    await open(user, fixture)
    await user.click(riceEdit())
    fireEvent.change(egg(), { target: { value: '2' } })
    await user.click(button(bs.refresh))
    await screen.findByText('ตะกร้าหรือข้อมูลเมนูเปลี่ยนแล้ว กรุณายกเลิกและเลือกแก้รายการใหม่')
    await waitFor(() => expect(button(bs.refresh).disabled).toBe(false))
    expect(riceEdit().disabled).toBe(true)
    await user.click(resume())
    const cancel = button('ยกเลิกแก้ตัวเลือก')
    expect(document.activeElement).toBe(cancel)
    await user.click(cancel)
    expect(riceEdit().disabled).toBe(false)
    expect(await fixture.baskets.load(fixture.scope)).toEqual(before)
    expect(fixture.state.postedBodies).toHaveLength(0)
  })
})

it('does not focus a different line reusing the trigger after the original row is removed', async () => {
  const fixture = createOrderingPreview(), user = userEvent.setup()
  await seed(fixture, [rice, { ...rice, comment: 'อีกจาน' }])
  await open(user, fixture)
  const first = within(screen.getByRole('article', { name: 'รายการ 1: ข้าวผัดกุ้ง' }))
  await user.click(first.getByRole('button', { name: 'แก้ตัวเลือก ข้าวผัดกุ้ง' }))
  await user.click(first.getByRole('button', { name: 'ลบรายการ ข้าวผัดกุ้ง' }))
  await screen.findByText('ตะกร้าหรือข้อมูลเมนูเปลี่ยนแล้ว กรุณายกเลิกและเลือกแก้รายการใหม่')
  await user.click(screen.getByRole('button', { name: 'กลับไปแก้ตัวเลือก' }))
  await user.click(screen.getByRole('button', { name: 'ยกเลิกแก้ตัวเลือก' }))
  expect(document.activeElement).toBe(screen.getByRole('region', { name: 'ตะกร้าและรายการที่ส่งแล้ว' }))
  expect((await fixture.baskets.load(fixture.scope))?.lines).toEqual([{ ...rice, comment: 'อีกจาน' }])
  expect(fixture.state.postedBodies).toHaveLength(0)
})

it('returns focus to Sent instead of a hidden row when cancelling from the other tab', async () => {
  const fixture = createOrderingPreview(), user = userEvent.setup()
  const before = await seed(fixture)
  await open(user, fixture)
  await user.click(screen.getByRole('button', { name: 'แก้ตัวเลือก ข้าวผัดกุ้ง' }))
  const sent = screen.getByRole('tab', { name: 'ส่งแล้ว' })
  await user.click(sent)
  await user.click(screen.getByRole('button', { name: 'ยกเลิกแก้ตัวเลือก' }))
  expect(document.activeElement).toBe(sent)
  expect(sent.getAttribute('aria-selected')).toBe('true')
  expect(await fixture.baskets.load(fixture.scope)).toEqual(before)
  expect(fixture.state.postedBodies).toHaveLength(0)
})

describe('incomplete quantity input in saved options', () => {
  it('allows a single-choice replacement for an incomplete sold-out quantity without leaving a blocked field', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    fixture.state.menu = { ...fixture.state.menu, items: fixture.state.menu.items.map(item => item.sellableItemId !== 'DEMO-RICE' ? item : {
      ...item, optionGroups: item.optionGroups.map(group => ({ ...group, minSelections: 1, maxSelections: 1, options: [
        { ...group.options[0], availability: { ...group.options[0].availability, soldOut: true } },
        { ...group.options[0], sellableItemId: 'DEMO-CHEESE', displayName: 'ชีส', unitPrice: 20 },
      ] })),
    }) }
    await seed(fixture)
    await open(user, fixture)
    await user.click(screen.getByRole('button', { name: 'แก้ตัวเลือก ข้าวผัดกุ้ง' }))
    const egg = screen.getByRole('spinbutton', { name: 'จำนวน ไข่ดาว' }) as HTMLInputElement
    const validity = vi.spyOn(egg.validity, 'badInput', 'get').mockReturnValue(true)
    fireEvent.input(egg, { target: { value: '' } })
    validity.mockRestore()
    expect(egg.disabled).toBe(false)
    expect((apply() as HTMLButtonElement).disabled).toBe(true)
    fireEvent.input(screen.getByRole('spinbutton', { name: 'จำนวน ชีส' }), { target: { value: '1' } })
    expect(egg.disabled).toBe(true)
    expect(egg.value).toBe('0')
    expect((apply() as HTMLButtonElement).disabled).toBe(false)
    await user.click(apply())
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect((await fixture.baskets.load(fixture.scope))?.lines[0].options).toEqual([
      { optionGroupId: 'DEMO-TOPPING', sellableItemId: 'DEMO-CHEESE', quantity: 1 },
    ])
  })

  it('protects the saved line and revision until the employee corrects and confirms', async () => {
    const fixture = createOrderingPreview(), user = userEvent.setup()
    await seed(fixture)
    const original = await fixture.baskets.load(fixture.scope)
    await open(user, fixture)
    const edit = screen.getByRole('button', { name: 'แก้ตัวเลือก ข้าวผัดกุ้ง' })
    await user.click(edit)
    const egg = () => screen.getByRole('spinbutton', { name: 'จำนวน ไข่ดาว' }) as HTMLInputElement
    const validity = vi.spyOn(egg().validity, 'badInput', 'get').mockReturnValue(true)
    fireEvent.input(egg(), { target: { value: '' } })
    validity.mockRestore()
    expect((apply() as HTMLButtonElement).disabled).toBe(true)
    await user.click(apply())
    await user.click(screen.getByRole('button', { name: 'ยกเลิกแก้ตัวเลือก' }))
    expect(await fixture.baskets.load(fixture.scope)).toEqual(original)
    await user.click(edit)
    expect(egg().value).toBe('1')
    fireEvent.input(egg(), { target: { value: '2' } })
    await user.click(apply())
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const saved = await fixture.baskets.load(fixture.scope)
    expect(saved?.revision).toBe(original!.revision + 1)
    expect(saved?.lines).toEqual([{ ...rice, options: [{ ...rice.options![0], quantity: 2 }] }])
    expect(fixture.state.postedBodies).toHaveLength(0)
  })
})
