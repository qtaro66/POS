'use strict'

const focused = locator => locator.evaluate(node => {
  const rect = node.getBoundingClientRect()
  return document.activeElement === node && rect.bottom > 0 && rect.top < window.innerHeight &&
    node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
})

async function checkAppendedBills({ list, rows, start, total, check }) {
  await list.getByText('โหลดแล้ว ' + total + ' บิล · สิ้นสุดรายการ', { exact: true }).waitFor()
  check(await focused(rows.nth(start)), 'first-appended-bill-in-view')
  check(await rows.count() === total && await list.locator('button[aria-pressed="true"]').count() === 0,
    'paging-does-not-open-a-bill')
}

// Run after paging to the last record. Both views must return to the
// original button even when the detail and the list scroll independently.
async function checkHistoryNavigation({ page, list, detail, row, closeName, firstPageSize, check }) {
  const viewport = page.viewportSize()
  const title = detail.locator(':scope > header > h3')
  const close = detail.getByRole('button', { name: closeName, exact: true })
  const origin = await row.textContent()
  const checkSections = async () => {
    const menu = detail.getByRole('navigation')
    await menu.waitFor()
    const shortcuts = menu.getByRole('button')
    const last = shortcuts.last()
    const label = await last.innerText()
    const url = page.url()
    const scroll = await list.evaluate(el => el.scrollTop)
    check(await shortcuts.count() >= 3 && await menu.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'section-index-fits')
    await last.press('Enter')
    const back = detail.getByRole('button', { name: 'กลับไปเลือกหัวข้อ · ' + label, exact: true })
    await back.waitFor()
    await detail.getByRole('status').filter({ hasText: /กำลัง/ }).first().waitFor({ state: 'hidden' })
    // Check the final layout after pending evidence and resize observations settle.
    await back.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    check(await focused(back), 'section-destination-in-view')
    check(await back.evaluate(el => !!el.nextElementSibling?.matches('section')), 'destination-precedes-evidence')
    await back.press('Enter')
    check(await focused(last) && await back.count() === 0, 'focus-returns-to-shortcut')

    // All initial panels have mounted. Jumping through the index must reuse them.
    const requests = []
    const record = request => {
      if (new URL(request.url()).pathname.includes('/transaction-history/')) requests.push(request)
    }
    page.on('request', record)
    try {
      const count = await shortcuts.count()
      for (let i = 0; i < count; i++) {
        const shortcut = shortcuts.nth(i)
        const name = await shortcut.innerText()
        await shortcut.press('Enter')
        const destination = detail.getByRole('button', { name: 'กลับไปเลือกหัวข้อ · ' + name, exact: true })
        await destination.waitFor()
        check(await focused(destination) && await shortcut.getAttribute('aria-current') === 'location', 'section-active-' + i)
        check(await destination.evaluate((el, id) => el.parentElement.id === id, await shortcut.getAttribute('aria-controls')), 'section-associated-' + i)
        await destination.press('Enter')
        check(await focused(shortcut) && await menu.locator('[aria-current]').count() === 0, 'section-return-' + i)
      }
      await menu.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
      check(requests.length === 0, 'section-jumps-do-not-read-history')
    } finally {
      page.off('request', record)
    }
    check(page.url() === url && await row.getAttribute('aria-pressed') === 'true', 'section-preserves-url-and-selection')
    check(await list.evaluate(el => el.scrollTop) === scroll, 'section-preserves-list-scroll')
  }
  const browseLoaded = async crossPage => {
    const rows = list.locator('ol > li > button[aria-pressed]')
    const count = await rows.count()
    const controls = detail.getByRole('group', { name: 'เลือกบิลจากรายการที่โหลดแล้ว', exact: true })
    const previous = controls.getByRole('button', { name: 'บิลก่อนหน้า', exact: true })
    const next = controls.getByRole('button', { name: 'บิลถัดไป', exact: true })
    await controls.waitFor()
    check(await next.isDisabled() && await previous.isEnabled(), 'loaded-bills-end-boundary')
    check(await controls.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'loaded-bill-controls-fit')
    const verify = async position => {
      await controls.getByText('บิลที่ ' + position + ' จาก ' + count + ' ที่โหลดแล้ว', { exact: true }).waitFor()
      await detail.getByRole('navigation').waitFor()
      check(await focused(title), 'adjacent-bill-heading-focus')
      check(await rows.nth(position - 1).getAttribute('aria-pressed') === 'true' &&
        await list.locator('button[aria-pressed="true"]').count() === 1, 'adjacent-bill-selected')
    }
    check(firstPageSize > 0 && count > firstPageSize, 'loaded-bills-span-pages')
    const stop = crossPage ? firstPageSize : count - 1
    for (let position = count - 1; position >= stop; position--) {
      await previous.press('Enter')
      await verify(position)
    }
    for (let position = stop + 1; position <= count; position++) {
      await next.press('Enter')
      await verify(position)
    }
    check(await next.isDisabled() && await row.textContent() === origin, 'loaded-bills-return-to-end')
  }
  const returnToRow = async () => {
    await checkSections()
    await close.press('Enter')
    await detail.waitFor({ state: 'detached' })
    check(await focused(row) && await row.textContent() === origin, 'focus-returns-to-visible-source')
    check(await row.getAttribute('aria-pressed') === 'false', 'closed-row-not-selected')
  }
  await title.waitFor()
  const left = await list.boundingBox(), right = await detail.boundingBox()
  check(await detail.evaluate(el => {
    const panel = el.closest('.cash-history-workspace, .cancelled-history-workspace')
    return panel.clientHeight >= el.clientHeight && panel.scrollHeight <= panel.clientHeight + 1
  }), 'history-panel-does-not-collapse')
  check(left.x + left.width <= right.x && Math.abs(left.y - right.y) <= 1, 'wide-history-side-by-side')
  check(await list.evaluate(node => node.scrollHeight > node.clientHeight && node.scrollTop > 0), 'long-list-is-scrolled')
  check(await focused(title) && await row.getAttribute('aria-pressed') === 'true', 'wide-selection-focus')
  await browseLoaded(true)
  await returnToRow()
  try {
    await page.setViewportSize({ width: 620, height: 800 })
    await row.press('Enter')
    await title.waitFor()
    const above = await list.boundingBox(), below = await detail.boundingBox()
    check(above.y + above.height <= below.y && Math.abs(above.x - below.x) <= 1, 'narrow-history-stacked')
    check(await focused(title), 'narrow-heading-in-view')
    await browseLoaded(false)
    check(await list.evaluate(node => node.scrollWidth <= node.clientWidth + 1), 'no-horizontal-list-clipping')
    await returnToRow()
  } finally {
    await page.setViewportSize(viewport)
  }
}

// Exercise the browser's real length handling. A valid prefix must not
// silently replace the cashier's full draft on a rejected search.
async function checkLongHistoryFilter({ input, value, submit, check, name }) {
  await input.fill(value)
  check(await input.inputValue() === value, name + '-preserves-overlong-draft')
  await submit.click()
  check(await input.evaluate(el => {
    const hint = document.getElementById(el.getAttribute('aria-describedby'))
    return document.activeElement === el && el.getAttribute('aria-invalid') === 'true' &&
      !!hint && !!hint.innerText.trim() && hint.getClientRects().length > 0
  }), name + '-focus-and-visible-hint')
  await input.fill('')
  check(await input.evaluate(el => !el.hasAttribute('aria-invalid') && !el.hasAttribute('aria-describedby')),
    name + '-clears-error-on-edit')
}

module.exports = { checkLongHistoryFilter, checkHistoryNavigation, checkAppendedBills }
