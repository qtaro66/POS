import { useCallback, useLayoutEffect, useRef, useState } from 'react'

// Each search owns its row references. Only explicit selection moves focus,
// never a late reply, loading more rows, or refreshing a child panel.
export function useHistoryNavigation(linkedSelection = false) {
  const origin = useRef<HTMLButtonElement | null>(null)
  const heading = useRef<HTMLHeadingElement | null>(null)
  const revealRow = useRef(false)
  const [opening, setOpening] = useState(0)

  useLayoutEffect(() => {
    // On an adjacent bill jump the selected button ref has moved to the new row.
    if (revealRow.current) {
      revealRow.current = false
      origin.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    }
    // An explicit receipt link may finish after the operator has started editing filters.
    if (opening > 0 || (linkedSelection && document.activeElement?.matches('main.ordering-main'))) heading.current?.focus()
  }, [opening, linkedSelection])

  function open(row: HTMLButtonElement) {
    origin.current = row
    setOpening(value => value + 1)
  }

  function moveToBill() {
    revealRow.current = true
    setOpening(value => value + 1)
  }

  function returnToRow() {
    if (origin.current?.isConnected) origin.current.focus()
    origin.current = null
  }

  function focusHeading() {
    heading.current?.focus()
  }

  return { origin, heading, open, moveToBill, returnToRow, focusHeading }
}

// Remount a nested result when either reader changes, including A -> B -> A.
// The parent keeps the applied filters and the cashier's unsubmitted edits.
export function useOrderReaderRevision(list: unknown, detail: unknown) {
  const [source, setSource] = useState({ list, detail, revision: 0 })
  if (source.list !== list || source.detail !== detail) {
    setSource({ list, detail, revision: source.revision + 1 })
  }
  return source.revision
}

export type InspectOrderLine = (lineId: string, origin: HTMLButtonElement) => void

export type OrderLineFocus = {
  orderLineId: string
  revision: number
  returnToLine?: () => boolean
}

export function restoreHistoryOrigin(origin: HTMLButtonElement) {
  if (!origin.isConnected) return false
  const disclosure = origin.closest('details')
  if (disclosure) disclosure.open = true
  origin.focus()
  return document.activeElement === origin
}

export function useOrderLineLink() {
  const [focus, setFocus] = useState<OrderLineFocus>()
  function inspectLine(orderLineId: string, origin: HTMLButtonElement) {
    setFocus(previous => ({
      orderLineId,
      revision: (previous?.revision ?? 0) + 1,
      returnToLine: () => restoreHistoryOrigin(origin),
    }))
  }
  const clearLine = useCallback(() => setFocus(undefined), [])
  return { focus, inspectLine, clearLine }
}
