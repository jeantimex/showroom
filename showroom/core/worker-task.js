// A one-shot job owns its worker. Closing the viewer can interrupt a CPU-bound
// loop immediately. Keep the source data intact for browsers that block workers.
export async function runWorker(create, input, signal) {
  signal?.throwIfAborted()
  if (typeof Worker === 'undefined') return null
  let worker, abort
  try {
    worker = create()
    return await new Promise((resolve, reject) => {
      abort = () => reject(signal.reason)
      signal?.addEventListener('abort', abort, { once: true })
      worker.onmessage = (e) => resolve(e.data)
      worker.onerror = (e) => {
        e.preventDefault()
        reject(new Error(e.message || 'Worker unavailable'))
      }
      worker.onmessageerror = () => reject(new Error('Invalid worker response'))
      worker.postMessage(input)
    })
  } catch (error) {
    signal?.throwIfAborted()
    console.warn('Worker failed, retrying on the main thread', error)
    return null
  } finally {
    if (abort) signal?.removeEventListener('abort', abort)
    worker?.terminate()
  }
}
