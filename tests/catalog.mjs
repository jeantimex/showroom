// Discover definitions independently of Vite so a missing dropdown entry fails the browser suite.
import { globSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { createCatalog } from '../vehicles/registry.js'

const files = globSync('vehicles/*/*/index.js').sort()
const cars = await Promise.all(
  files.map(async (file) => (await import(pathToFileURL(file))).default),
)
export const catalog = createCatalog(
  cars,
  'public/models/',
  {},
  process.env.SHOWROOM_CHIRON === '1',
)
