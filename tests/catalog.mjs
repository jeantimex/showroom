// Discover definitions independently of Vite so a missing dropdown entry fails the browser suite.
import { chiron } from './demo-assets.mjs'
import { globSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { createCatalog } from '../vehicles/registry.js'

const files = globSync('vehicles/*/*/index.js').sort()
const cars = await Promise.all(
  files.map(async (file) => (await import(pathToFileURL(file))).default),
)
export const catalog = createCatalog(cars, 'public/models/', {}, chiron)
