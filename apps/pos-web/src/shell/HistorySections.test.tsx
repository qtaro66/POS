import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { HistorySections } from './HistorySections.tsx'

function view(labels: string[], title = 'bill') {
  return <HistorySections label={title} sections={labels.map(label => ({
    label, content: <section aria-label={label}><input aria-label={title + '-' + label} /></section>,
  }))} />
}
const shortcut = (name: string) => screen.getByRole('button', { name })
const back = () => screen.getByRole('button', { name: /กลับไปเลือกหัวข้อ/ })
const all = ['items', 'orders', 'events']
afterEach(() => vi.unstubAllGlobals())

it('associates each shortcut with only its own panel across simultaneously mounted bills', () => {
  render(<>{view(all, 'cash')}{view(all, 'cancelled')}</>)
  const ids = new Set<string>()
  for (const title of ['cash', 'cancelled']) {
    const menu = within(screen.getByRole('navigation', { name: title }))
    for (const label of all) {
      const id = menu.getByRole('button', { name: label }).getAttribute('aria-controls')!
      expect(document.getElementById(id)?.contains(screen.getByLabelText(title + '-' + label))).toBe(true)
      ids.add(id)
    }
  }
  expect(ids.size).toBe(6)
})

it.each([['target', ['items', 'orders']], ['index', ['events']], ['all panels', []]] as const)(
  'forgets the jump after losing the %s even when the same labels return', (_, remaining) => {
    const { rerender } = render(view(all))
    fireEvent.click(shortcut('events'))
    expect(document.activeElement).toBe(back())
    rerender(view([...remaining]))
    expect(screen.queryByRole('button', { name: /กลับไปเลือกหัวข้อ/ })).toBeNull()
    rerender(view(all))
    expect(screen.queryByRole('button', { name: /กลับไปเลือกหัวข้อ/ })).toBeNull()
    expect(shortcut('events').hasAttribute('aria-current')).toBe(false)
    fireEvent.click(shortcut('events'))
    fireEvent.click(back())
    expect(document.activeElement).toBe(shortcut('events'))
  })

it('keeps the selected panel and draft focus when another section disappears', () => {
  const { rerender } = render(view(all))
  fireEvent.click(shortcut('events'))
  const target = back()
  const draft = screen.getByLabelText('bill-events')
  draft.focus()
  fireEvent.change(draft, { target: { value: 'draft' } })
  rerender(view(['items', 'events']))
  expect(document.activeElement).toBe(draft)
  expect(screen.getByDisplayValue('draft')).toBe(draft)
  expect(back()).toBe(target)
  expect(back().parentElement?.id).toBe(shortcut('events').getAttribute('aria-controls'))
  fireEvent.click(back())
  expect(document.activeElement).toBe(shortcut('events'))
})

function observe() {
  const callbacks: Array<() => void> = []
  const watched = new Set<Element>()
  const disconnect = vi.fn()
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { callbacks.push(callback) }
    observe(node: Element) { watched.add(node) }
    disconnect = disconnect
  })
  return { callbacks, watched, disconnect }
}

it('observes earlier panels even if their height changes cancel out at the container', () => {
  const { callbacks, watched } = observe()
  render(view(all))
  fireEvent.click(shortcut('orders'))
  const earlier = screen.getByRole('region', { name: 'items' }).parentElement!
  expect(watched.has(earlier)).toBe(true)
  const target = back(), move = vi.fn()
  Object.defineProperty(target, 'scrollIntoView', { value: move })
  Object.defineProperty(target, 'offsetTop', { value: 170 })
  callbacks[0]()
  callbacks[0]()
  expect(move).toHaveBeenCalledOnce()
})

it.each(['wheel', 'touchstart', 'keydown', 'blur'])('stops following after %s and ignores an already queued resize', event => {
  const { callbacks, disconnect } = observe()
  render(view(all))
  fireEvent.click(shortcut('events'))
  const target = back(), move = vi.fn()
  Object.defineProperty(target, 'scrollIntoView', { value: move })
  fireEvent(target, new Event(event, { bubbles: true }))
  expect(disconnect).toHaveBeenCalled()
  Object.defineProperty(target, 'offsetTop', { value: 100 })
  callbacks[0]()
  expect(move).not.toHaveBeenCalled()
})

it('disconnects observers on removal and unmount without following a restored destination', () => {
  const { callbacks, disconnect } = observe()
  const { rerender, unmount } = render(view(all))
  fireEvent.click(shortcut('events'))
  rerender(view(['items', 'orders']))
  expect(disconnect).toHaveBeenCalled()
  rerender(view(all))
  fireEvent.click(shortcut('events'))
  const target = back(), move = vi.fn()
  Object.defineProperty(target, 'scrollIntoView', { value: move })
  Object.defineProperty(target, 'offsetTop', { value: 90 })
  callbacks[0]()
  expect(move).not.toHaveBeenCalled()
  disconnect.mockClear()
  unmount()
  expect(disconnect).toHaveBeenCalled()
})
