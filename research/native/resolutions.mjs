import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { argv } from 'node:process'
import { fileURLToPath, URL } from 'node:url'
import { PNG } from 'pngjs'

const out = new URL('./out/', import.meta.url)
const executable = fileURLToPath(new URL('showroom.exe', out))
const dxr = argv.includes('--dxr')
const modes = ['taa']
if (argv.includes('--dlaa') || argv.includes('--dlss')) modes.push('dlaa')
if (argv.includes('--dlss')) modes.push('dlss')

function readFrame(mode, height, panel = false) {
  const width = (height * 16) / 9
  const name = 'resolution-' + mode + '-' + (panel ? 'panel' : height)
  const data = readFileSync(new URL(name + '.rgba', out))
  assert.equal(data.length, width * height * 4, name + ' dimensions')
  writeFileSync(new URL(name + '.png', out), PNG.sync.write({ data, width, height }))
  return data
}

for (const mode of modes) {
  const args = mode === 'taa' ? [] : ['--' + mode]
  if (dxr) args.push('--dxr')
  execFileSync(executable, [...args, '--capture-sizes'], { stdio: 'inherit' })
  // The last capture returns to 720p after the 4K frame, testing both
  // directions of a resize on a single device and swap chain.
  const key = dxr ? 'dxr-' + mode : mode
  const reference = readFrame(key, 720)
  if (dxr) {
    const off = readFileSync(new URL('resolution-' + key + '-off.rgba', out))
    assert.equal(off.length, reference.length)
    let changed = 0
    for (let i = 0; i < off.length; i += 4) {
      if (Math.abs(reference[i] - off[i]) > 10) changed++
    }
    assert(changed > 1000 && changed < 150000, 'Unexpected DXR reflection coverage')
  }
  for (const height of [1080, 1440, 2160]) {
    const frame = readFrame(key, height)
    const scale = height / 720
    const width = 1280 * scale
    let error = 0
    let paint = 0
    for (let y = 0; y < 720; y++) {
      for (let x = 0; x < 1280; x++) {
        const i = 4 * (y * 1280 + x)
        const j = 4 * (Math.floor((y + 0.5) * scale) * width + Math.floor((x + 0.5) * scale))
        for (let c = 0; c < 3; c++) error += Math.abs(reference[i + c] - frame[j + c])
        if (frame[j] > 120 && frame[j] > 1.45 * frame[j + 1]) paint++
      }
    }
    const mae = error / (1280 * 720 * 3)
    assert(paint > 25000 && paint < 520000, 'Unexpected paint coverage')
    assert(mae < 10, 'Framing or lighting changed on resize')
    globalThis.console.log({ mode, width, height, mae })
    if (height === 2160) {
      const panel = readFrame(key, height, true)
      let lit = 0
      for (let i = 0; i < 800 * width * 4; i += 4)
        if (panel[i + 1] > 220 && panel[i + 2] < 150) lit++
      assert(lit > 500, 'Missing 4K status panel')
    }
  }
}
