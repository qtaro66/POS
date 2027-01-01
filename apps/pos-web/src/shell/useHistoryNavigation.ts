import { useLayoutEffect, useRef, useState } from 'react'

// Each search owns its row references. Only explicit selection moves focus,
// never a late reply, loading more rows, or refreshing a child panel.
export function useHistoryNavigation() {
  const origin = useRef<HTMLButtonElement | null>(null)
  const heading = useRef<HTMLHeadingElement | null>(null)
  const [opening, setOpening] = useState(0)

  useLayoutEffect(() => {
    if (opening > 0) heading.current?.focus()
  }, [opening])

  function open(row: HTMLButtonElement) {
    origin.current = row
    setOpening(value => value + 1)
  }

  function returnToRow() {
    if (origin.current?.isConnected) origin.current.focus()
    origin.current = null
  }

  return { heading, open, returnToRow }
}
