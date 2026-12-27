/** A local read deadline, not a device/network health verdict or permission to retry. */
export const SYSTEM_READ_TIMEOUT_MS = 10_000

export async function systemRead<T>(controller: AbortController, read: () => Promise<T>): Promise<T> {
  if (controller.signal.aborted) throw new DOMException('Read cancelled.', 'AbortError')
  let rejectAbort!: (error: DOMException) => void
  const onAbort = () => rejectAbort(new DOMException('Read cancelled.', 'AbortError'))
  const cancelled = new Promise<never>((_, reject) => { rejectAbort = reject })
  controller.signal.addEventListener('abort', onAbort, { once: true })
  const deadline = setTimeout(() => controller.abort(), SYSTEM_READ_TIMEOUT_MS)
  try { return await Promise.race([new Promise<T>(resolve => resolve(read())), cancelled]) }
  finally { clearTimeout(deadline); controller.signal.removeEventListener('abort', onAbort) }
}

/** A deadline cancels just this read. Only replacement or disposal cancels its UI owner. */
export async function boundedRead<T>(owner: AbortSignal | undefined, read: (signal: AbortSignal) => Promise<T>): Promise<T> {
  owner?.throwIfAborted()
  const request = new AbortController()
  const cancel = () => request.abort()
  owner?.addEventListener('abort', cancel, { once: true })
  try {
    return await systemRead(request, () => read(request.signal))
  } finally {
    owner?.removeEventListener('abort', cancel)
  }
}
