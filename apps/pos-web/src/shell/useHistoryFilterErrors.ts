import { useLayoutEffect, useRef, useState } from 'react'

export function useHistoryFilterErrors() {
  const form = useRef<HTMLFormElement>(null)
  const [attempt, setAttempt] = useState(0)

  // A repeated submit should also bring the cashier back to the first error.
  useLayoutEffect(() => {
    if (attempt) form.current?.querySelector<HTMLInputElement>('input[aria-invalid="true"]')?.focus()
  }, [attempt])

  return {
    form,
    invalid: attempt > 0,
    reject: () => setAttempt(n => n + 1),
    clearErrors: () => setAttempt(0),
  }
}
