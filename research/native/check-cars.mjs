import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { argv } from 'node:process'
import { fileURLToPath, URL } from 'node:url'
import { PNG } from 'pngjs'

const out = new URL('./out/', import.meta.url)
const ids = readFileSync(new URL('vehicles.txt', out), 'utf8').trim().split(/\s+/)
assert.deepEqual(ids.slice(0, 4), ['aventador', 'model-y', 'centenario', 'sf26'])
const args = argv.slice(2)
const prefix = args.includes('--dxr') ? 'dxr-' : ''
execFileSync(fileURLToPath(new URL('showroom.exe', out)), [...args, '--capture-cars'], {
  stdio: 'inherit',
})
const width = 1280,
  height = 720
function read(name) {
  const data = readFileSync(new URL(name + '.rgba', out))
  assert.equal(data.length, width * height * 4)
  writeFileSync(new URL(name + '.png', out), PNG.sync.write({ width, height, data }))
  return data
}

function difference(a, b) {
  let total = 0
  for (let i = 0; i < a.length; i++) total += Math.abs(a[i] - b[i])
  return total / a.length
}

const frames = []
for (const id of ids) {
  const image = read(prefix + id)
  for (const other of frames) assert(difference(image, other) > 2, 'Duplicate car ' + id)
  frames.push(image)
}
assert(difference(frames[0], read(prefix + 'aventador-return')) < 1, 'Stale state on return')
const panel = read('selector')
assert(difference(frames[0], panel) > 1, 'Missing selector')
globalThis.console.log('Vehicle selection passed', ids)
