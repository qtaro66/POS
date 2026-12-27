import { useEffect, useMemo, useState } from 'react'
import { boundedRead } from '../shell/systemReadDeadline.ts'

/** A returned table or destination must belong to the current visit, even after A → B → A. */
export function useTableChoices<T>(read: (signal: AbortSignal) => Promise<T>, selection: string | number | null) {
  const [revision, setRevision] = useState(0)
  const request = useMemo(() => ({ read, selection, revision }), [read, selection, revision])
  const [choice, setChoice] = useState<{ request: typeof request; id: string }>()
  const [snapshot, setSnapshot] = useState<{ request: typeof request; value: T | null }>()
  useEffect(() => {
    if (request.selection === null) return
    const owner = new AbortController()
    void boundedRead(owner.signal, request.read).then(value => {
      if (!owner.signal.aborted) setSnapshot({ request, value })
    }).catch(() => {
      if (!owner.signal.aborted) setSnapshot({ request, value: null })
    })
    return () => owner.abort()
  }, [request])
  return {
    destination: choice?.request === request ? choice.id : '',
    select: (id: string) => setChoice({ request, id }),
    value: snapshot?.request === request ? snapshot.value : undefined,
    refresh: () => setRevision(value => value + 1),
  }
}
