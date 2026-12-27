import { useEffect, useMemo, useState } from 'react'
import type { QueryResult } from '../api/orderingClient.ts'
import { systemRead } from './systemReadDeadline.ts'

type Read<T> = (signal: AbortSignal) => Promise<QueryResult<T>>

/** A deadline ends the current observation. Disposal must publish nothing, even on failure. */
export function observeHomeRead<T, V>(read: Read<T>, project: (source: T) => V, publish: (value: V | null) => void) {
  const controller = new AbortController()
  let active = true
  void (async () => {
    let value: V | null = null
    try {
      const result = await systemRead(controller, () => read(controller.signal))
      if (!active) return
      if (result.kind === 'ok') value = project(result.value)
    } catch {
      // Transport and projection failures both leave this panel without evidence.
    }
    if (active) publish(value)
  })()
  return () => { active = false; controller.abort() }
}

/** Keep reader and projection stable across renders. A returning observation gets a fresh identity. */
export function useHomeObservation<T, V>(read: Read<T>, observation: unknown, project: (source: T) => V) {
  const [revision, setRevision] = useState(0)
  const request = useMemo(() => ({ read, observation, project, revision }), [read, observation, project, revision])
  const [snapshot, setSnapshot] = useState<{ request: typeof request; value: V | null }>()
  useEffect(() => observeHomeRead(request.read, request.project, value => setSnapshot({ request, value })), [request])
  const current = snapshot?.request === request
  return { value: current ? snapshot.value : undefined, loading: !current, refresh: () => setRevision(n => n + 1) }
}
