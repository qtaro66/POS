import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

type Section = { label: string; content: ReactNode }

export function HistorySections({ label, sections }: { label: string; sections: Section[] }) {
  const available = sections.filter(section => section.content)
  const [jump, setJump] = useState<{ label: string; origin: HTMLButtonElement } | null>(null)
  const destination = useRef<HTMLButtonElement>(null)
  const contents = useRef<HTMLDivElement>(null)

  // Keep every evidence panel mounted. Only a deliberate jump moves focus.
  useLayoutEffect(() => {
    const target = destination.current
    if (!jump || !target) return
    const reveal = () => target.scrollIntoView?.({ block: 'center', inline: 'nearest' })
    target.focus({ preventScroll: true })
    reveal()

    // Earlier panels can grow as their independent reads finish. Stop following
    // the destination when the cashier moves on or starts scrolling manually.
    if (!contents.current || typeof ResizeObserver === 'undefined') return
    let offset = target.offsetTop
    const lifetime = new AbortController()
    const observer = new ResizeObserver(() => {
      if (lifetime.signal.aborted || document.activeElement !== target || offset === target.offsetTop) return
      offset = target.offsetTop
      reveal()
    })
    observer.observe(contents.current)
    const stop = () => {
      observer.disconnect()
      lifetime.abort()
    }
    const options = { signal: lifetime.signal, passive: true }
    target.addEventListener('blur', stop, options)
    target.addEventListener('keydown', stop, options)
    contents.current.addEventListener('wheel', stop, options)
    contents.current.addEventListener('touchstart', stop, options)
    return stop
  }, [jump])

  function returnToIndex() {
    if (jump?.origin.isConnected) {
      jump.origin.focus({ preventScroll: true })
      jump.origin.scrollIntoView?.({ block: 'center', inline: 'nearest' })
    }
    setJump(null)
  }

  const showIndex = available.length > 1
  return <div ref={contents}>
    {showIndex && <nav className="history-section-index" aria-label={label}>
      <strong>ไปยังหัวข้อ</strong>
      {available.map(section => <button key={section.label} type="button"
        onClick={event => setJump({ label: section.label, origin: event.currentTarget })}>
        {section.label}
      </button>)}
    </nav>}
    {available.map(section => <div className="history-section" key={section.label}>
      {showIndex && jump?.label === section.label && <button type="button" ref={destination}
        className="history-section-return" onClick={returnToIndex}>
        กลับไปเลือกหัวข้อ · {section.label}
      </button>}
      {section.content}
    </div>)}
  </div>
}
