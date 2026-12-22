// Stream a file and report the decoded bytes. Servers may compress a response, so the caller can
// supply the real size. Content-Length is only a fallback.
export async function download(url, { signal, bytes, onProgress } = {}) {
  const response = await fetch(url, { signal })
  if (!response.ok) throw Error('Missing asset ' + url)
  const type = response.headers.get('content-type') ?? ''
  const total = bytes || Number(response.headers.get('content-length')) || 0
  const chunks = []
  let loaded = 0
  if (response.body) {
    const reader = response.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      loaded += value.length
      // Keep the last step for completion, even when the size was an estimate.
      if (loaded < total) onProgress?.(loaded, total)
    }
  } else chunks.push(await response.arrayBuffer())
  const blob = new Blob(chunks, { type })
  onProgress?.(blob.size, blob.size)
  return blob
}
