/**
 * withTimeout — races a promise against a deadline.
 *
 * If the deadline expires first, throws a TimeoutError and the caller
 * regains control (and can release the process lock). The underlying
 * operation keeps running in the Node.js event loop — there is no way to
 * truly cancel a Promise in JavaScript — but since Timoro exits on
 * timeout the process is cleaned up anyway.
 *
 * Always clears the timer in both success and failure paths to avoid
 * keeping the event loop alive after the promise settles.
 */

export class TimeoutError extends Error {
  readonly ms: number
  readonly label: string

  constructor(label: string, ms: number) {
    super(`Timed out after ${(ms / 1000).toFixed(0)}s: ${label}`)
    this.name = 'TimeoutError'
    this.ms = ms
    this.label = label
  }
}

export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError(label, ms)), ms)
    promise.then(
      (value) => { clearTimeout(timer); resolve(value) },
      (error) => { clearTimeout(timer); reject(error) },
    )
  })
}
