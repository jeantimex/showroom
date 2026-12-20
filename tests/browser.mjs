// Share capture policy across browser suites. Only explicit visual runs should leave files on
// disk.
import { PNG } from 'pngjs'
export const base = process.env.SHOWROOM_URL || 'http://localhost:5173/'
const saveImages = process.argv.includes('--save-images')

// Keep pixel assertions active in CI. A filename only affects optional output.
export async function pixels(page, path, clip) {
  return PNG.sync.read(await page.screenshot({ path: saveImages ? path : undefined, clip }))
}
export async function snapshot(page, path) {
  if (saveImages) await page.screenshot({ path })
}
