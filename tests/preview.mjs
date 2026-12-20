// Run suites sequentially against the production build so concurrent WebGL contexts do not
// compete for GPU memory.
import { preview } from 'vite'
const server = await preview({ preview: { host: '127.0.0.1', open: false } })
try {
  process.env.SHOWROOM_URL = server.resolvedUrls.local[0]
  await import('./smoke.mjs')
  await import('./vehicles.test.mjs')
  await import('./halls.test.mjs')
} finally {
  await server.close()
}
