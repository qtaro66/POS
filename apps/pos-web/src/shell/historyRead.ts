import { systemRead } from './systemReadDeadline.ts'

/** A deadline cancels just this GET. Only replacement or disposal cancels its UI owner. */
export async function historyRead<T>(owner: AbortSignal, read: (signal: AbortSignal) => Promise<T>): Promise<T> {
  owner.throwIfAborted()
  const request = new AbortController()
  const cancel = () => request.abort()
  owner.addEventListener('abort', cancel, { once: true })
  try {
    return await systemRead(request, () => read(request.signal))
  } finally {
    owner.removeEventListener('abort', cancel)
  }
}
