'use strict'

// Run after paging to the last record. Both views must return to the
// original button even when the detail and the list scroll independently.
async function checkHistoryNavigation({ page, list, detail, row, closeName, check }) {
  const viewport = page.viewportSize()
  const focused = locator => locator.evaluate(node => {
    const rect = node.getBoundingClientRect()
    return document.activeElement === node && rect.bottom > 0 && rect.top < window.innerHeight &&
      node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
  })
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
  await returnToRow()
  try {
    await page.setViewportSize({ width: 620, height: 800 })
    await row.press('Enter')
    await title.waitFor()
    const above = await list.boundingBox(), below = await detail.boundingBox()
    check(above.y + above.height <= below.y && Math.abs(above.x - below.x) <= 1, 'narrow-history-stacked')
    check(await focused(title), 'narrow-heading-in-view')
    check(await list.evaluate(node => node.scrollWidth <= node.clientWidth + 1), 'no-horizontal-list-clipping')
    await returnToRow()
  } finally {
    await page.setViewportSize(viewport)
  }
}

module.exports = { checkHistoryNavigation }
