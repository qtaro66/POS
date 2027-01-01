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
  const returnToRow = async () => {
    await close.press('Enter')
    await detail.waitFor({ state: 'detached' })
    check(await focused(row) && await row.textContent() === origin, 'focus-returns-to-visible-source')
    check(await row.getAttribute('aria-pressed') === 'false', 'closed-row-not-selected')
  }
  await title.waitFor()
  const left = await list.boundingBox(), right = await detail.boundingBox()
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
