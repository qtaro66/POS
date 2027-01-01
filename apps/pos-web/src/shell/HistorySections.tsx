import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

type Section = { label: string; content: ReactNode }

export function HistorySections({ label, sections }: { label: string; sections: Section[] }) {
  const available = sections.filter(section => section.content)
  const [jump, setJump] = useState<{ label: string; origin: HTMLButtonElement } | null>(null)
  const destination = useRef<HTMLButtonElement>(null)

  // Keep every evidence panel mounted. Only a deliberate jump moves focus.
  useLayoutEffect(() => {
    if (!jump) return
    destination.current?.focus({ preventScroll: true })
    destination.current?.scrollIntoView?.({ block: 'center', inline: 'nearest' })
  }, [jump])

  function returnToIndex() {
    if (jump?.origin.isConnected) {
      jump.origin.focus({ preventScroll: true })
      jump.origin.scrollIntoView?.({ block: 'center', inline: 'nearest' })
    }
    setJump(null)
  }

  const showIndex = available.length > 1
  return <>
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
  </>
}
