import { useEffect, useMemo, useRef, useState } from 'react'
import { boundedRead } from '../shell/systemReadDeadline.ts'

/** An explicit evidence read belongs to one visit to a selection, including its retry cursor. */
export function useTransferRead<T, Input = void>(
  client: object, selection: unknown, read: (signal: AbortSignal, input: Input) => Promise<T>,
) {
  const owner = useMemo(() => ({ client, selection }), [client, selection])
  const [view, setView] = useState<{ owner: typeof owner; input: Input; loading: boolean; failed?: boolean; result?: T }>()
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => { pending.current?.abort() }, [owner])

  async function run(input: Input) {
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    setView({ owner, input, loading: true })
    try {
      const result = await boundedRead(controller.signal, signal => read(signal, input))
      if (!controller.signal.aborted) setView({ owner, input, loading: false, result })
    } catch {
      if (!controller.signal.aborted) setView({ owner, input, loading: false, failed: true })
    } finally {
      if (pending.current === controller) pending.current = null
    }
  }

  return { current: view?.owner === owner ? view : undefined, run }
}
