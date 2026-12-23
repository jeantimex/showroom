import { PNG } from 'pngjs'
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { argv } from 'node:process'
import { URL, fileURLToPath } from 'node:url'
import { PerspectiveCamera, Vector3 } from 'three'

const width = 1280,
  height = 720,
  count = width * height
const out = new URL('./out/', import.meta.url)
const modes = ['--smoke', '--capture']
const quality = argv.includes('--dlss')
const dlaa = quality || argv.includes('--dlaa')
if (argv.includes('--streamline') || dlaa) modes.unshift('--streamline')
if (dlaa) modes.push('--capture-dlaa')
if (quality) modes.push('--capture-dlss')
for (const mode of modes)
  execFileSync(fileURLToPath(new URL('showroom.exe', out)), [mode], { stdio: 'inherit' })

const statusArgs = quality ? ['--dlss'] : dlaa ? ['--dlaa'] : []
execFileSync(fileURLToPath(new URL('showroom.exe', out)), [...statusArgs, '--capture-status'], {
  stdio: 'inherit',
})

function read(name, ext, Type, channels) {
  const raw = readFileSync(new URL(name + '.' + ext, out))
  assert.equal(raw.length, count * channels * Type.BYTES_PER_ELEMENT)
  return new Type(raw.buffer, raw.byteOffset, count * channels)
}

// Sample the solid part of each mode button, away from antialiased text.
function checkStatus(name, active) {
  const data = read(name, 'rgba', Uint8Array, 4)
  for (const [i, x] of [42, 167, 253].entries()) {
    const offset = 4 * (width * 61 + x)
    const lit = data[offset + 1] > 220 && data[offset + 2] < 150
    assert.equal(lit, i === active, name + ' incorrect indicator ' + i)
  }
  writeFileSync(new URL(name + '.png', out), PNG.sync.write({ width, height, data }))
}
checkStatus('status', quality ? 0 : dlaa ? 1 : 2)
checkStatus('statusHidden', -1)
checkStatus('statusDepth', -1)
checkStatus('statusTaa', 2)
if (dlaa) checkStatus('statusDlaa', 1)
if (quality) checkStatus('statusQuality', 0)

// Independent reference for floor motion. Intersect the pixel ray with y=0
// and project that point into the previous pose, without reading GPU depth.
function camera(yaw, radius) {
  const cam = new PerspectiveCamera(27, width / height, 0.05, 100)
  cam.position.setFromSphericalCoords(radius, Math.PI / 2 - 0.14, yaw)
  cam.position.y += 0.68
  cam.lookAt(0, 0.68, 0)
  cam.updateMatrixWorld()
  return cam
}
const start = camera(0.76, 7.05),
  orbit = camera(0.785, 7.05),
  zoom = camera(0.785, 6.85)
function checkFloor(current, previous, depth, velocity) {
  let max = 0
  for (const x of [80, 500, 1030, 1190]) {
    const y = 680
    const id = x + y * width
    const u = (x + 0.5) / width,
      v = (y + 0.5) / height
    const ray = new Vector3(2 * u - 1, 1 - 2 * v, 0).unproject(current).sub(current.position)
    const point = current.position.clone().addScaledVector(ray, -current.position.y / ray.y)
    const expected = point.clone().project(current).z * 0.5 + 0.5
    assert(Math.abs(expected - depth[id]) < 0.000005, 'Unexpected floor depth')
    const prev = point.project(previous)
    const dx = ((prev.x + 1) * 0.5 - u) * width,
      dy = ((1 - prev.y) * 0.5 - v) * height
    max = Math.max(max, Math.hypot(dx - velocity[2 * id], dy - velocity[2 * id + 1]))
  }
  assert(max < 0.1, 'Floor reprojection error ' + max)
  return max
}
// Track a patch inside the orange door, away from edges and moving softbox
// highlights. Use the strongest channel to avoid noise in near-black blue.
function checkPaint(previous, current, motion) {
  const changes = []
  for (let y = 401; y < 433; y++) {
    for (let x = 724; x < 785; x++) {
      const i = y * width + x
      const u = x + motion[2 * i]
      const v = y + motion[2 * i + 1]
      const j = Math.floor(v) * width + Math.floor(u)
      const row = (p) => previous[4 * p] * (1 - (u % 1)) + previous[4 * (p + 1)] * (u % 1)
      const old = row(j) * (1 - (v % 1)) + row(j + width) * (v % 1)
      changes.push(Math.abs(current[4 * i] - old) / old)
    }
  }
  changes.sort((a, b) => a - b)
  const p95 = changes[Math.floor(changes.length * 0.95)]
  assert(p95 < 0.03, 'Unstable door paint during camera movement ' + p95)
}
function checkHall(data, depth) {
  // The mullion is closer than the adjacent glass in the web hero view.
  const row = 120 * width
  assert(depth[row + 164] < depth[row + 220], 'Missing Alpine window frame')
  // Across the windscreen we should see multiple reflected roof bays.
  let transitions = 0
  for (let x = 500; x < 650; x++) {
    const green = (275 * width + x) * 4 + 1
    if (data[green] > 90 && data[green - 4] <= 90) transitions++
  }
  assert(transitions >= 2, 'Missing reflected roof grid')
  // The lamp guide and cups should remain visible through the cover without
  // clipping the whole cluster to white. Intake liners should stay dark.
  function greenRange(left, top, w, h) {
    let sum = 0,
      peak = 0
    for (let y = top; y < top + h; y++)
      for (let x = left; x < left + w; x++) {
        const value = data[(y * width + x) * 4 + 1]
        sum += value
        peak = Math.max(peak, value)
      }
    return { mean: sum / (w * h), peak }
  }
  const lamp = greenRange(436, 371, 27, 17)
  assert(lamp.mean > 85 && lamp.mean < 195 && lamp.peak > 200, 'Lost headlamp detail')
  assert(greenRange(983, 348, 14, 30).mean < 35, 'Bright side intake')

  // In the fixed hero shot the floor under the door picks up orange paint.
  // Compare its red-green difference with exposed floor at the same height.
  function warmth(left) {
    let sum = 0
    for (let y = 555; y < 585; y++)
      for (let x = left; x < left + 60; x++) {
        const i = (y * width + x) * 4
        sum += data[i] - data[i + 1]
      }
    return sum / (30 * 60)
  }
  assert(warmth(840) > warmth(1150) + 12, 'Missing planar paint reflection')
  // Check both tyre contact lines against the adjacent floor.
  for (const [x, y] of [
    [660, 551],
    [1060, 481],
  ]) {
    const green = (offset) => data[((y + offset) * width + x) * 4 + 1]
    assert(green(0) + 30 < green(18), 'Missing contact shadow at x=' + x)
  }
}

let first, previousHDR
for (const name of ['front', 'hdr', 'orbit', 'zoom', 'still', 'rear', 'hero', 'ao', 'cabin']) {
  const data = read(name, 'rgba', Uint8Array, 4)
  const hdr = read(name, 'hdr16', Float16Array, 4)
  const depth = read(name, 'depth32', Float32Array, 1)
  const motion = read(name, 'motion16', Float16Array, 2)
  let peak = 0,
    near = 1,
    far = 0,
    speed = 0,
    paint = 0
  for (let j = 0; j < count; j++) {
    const i = 4 * j
    if (data[i] > 120 && data[i] > data[i + 1] * 1.45) paint++
    peak = Math.max(peak, hdr[i], hdr[i + 1], hdr[i + 2])
    near = Math.min(near, depth[j])
    far = Math.max(far, depth[j])
    speed = Math.max(speed, Math.hypot(motion[2 * j], motion[2 * j + 1]))
  }
  assert(
    Number.isFinite(peak) && peak > 1 && hdr.every((x) => x >= 0),
    'Expected linear HDR highlights',
  )
  if (name === 'cabin') {
    // Transparent glass must preserve the depths of the seat, opposite
    // door panel and hall beyond the two windows in this close-up.
    const metres = (x, y) => 5 / (100 - 99.95 * depth[y * width + x])
    assert(
      near > 0 && near < 0.97 && far < 1 && metres(750, 240) > 10,
      'Blocked view through side panes',
    )
    assert(metres(580, 380) > 3 && metres(1080, 380) < 2.5, 'Lost cabin depth')
  } else assert(near > 0 && near < 0.995 && far > 0.997 && far < 1, 'Invalid device depth')
  if (name === 'hero') checkHall(data, depth)
  if (name === 'ao') {
    assert(
      hdr.every((v, i) => v === previousHDR[i]),
      'AO preview changed the HDR guide',
    )
    const visibility = (x, y) => data[(y * width + x) * 4]
    assert(visibility(680, 348) < 180, 'Missing front wheel arch occlusion')
    assert(visibility(420, 540) < 150, 'Missing underbody occlusion')
    assert(visibility(680, 650) > 248 && visibility(680, 100) > 248, 'Dark open areas')
    for (let i = 0; i < data.length; i += 4)
      assert(data[i] === data[i + 1] && data[i] === data[i + 2], 'Expected grayscale visibility')
  }
  if (name === 'front' || name === 'rear' || name === 'hero')
    assert(paint > 25000 && paint < 520000, 'Paint coverage ' + paint)
  if (name === 'front') first = data
  else assert(!data.every((x, i) => x === first[i]), 'Duplicate display ' + name)
  let error = 0
  if (name === 'orbit' || name === 'zoom') {
    assert(speed > 1 && speed < 100, 'Invalid camera speed')
    checkPaint(previousHDR, hdr, motion)
    error =
      name === 'orbit'
        ? checkFloor(orbit, start, depth, motion)
        : checkFloor(zoom, orbit, depth, motion)
  } else assert.equal(speed, 0, name + ' should have zero motion')
  previousHDR = hdr
  writeFileSync(new URL(name + '.png', out), PNG.sync.write({ width, height, data }))
  globalThis.console.log(name, { peak, speed, error })
}

// Check temporal presentation separately so the fixed guide comparisons
// above still use the original, unjittered 4x MSAA frames.
function highlightDetail(data) {
  let detail = 0
  // Bright lines along the front fender in the fixed hero camera.
  for (let y = 310; y < 340; y++)
    for (let x = 490; x < 648; x++) {
      const i = (y * width + x) * 4 + 1
      const neighbours = data[i - 4] + data[i + 4] + data[i - width * 4] + data[i + width * 4]
      detail += Math.abs(data[i] - neighbours / 4)
    }
  return detail / (158 * 30)
}

for (const [name, reference, moving] of [
  ['taaCut', 'hero', false],
  ['taaHero', 'hero', false],
  ['taaOrbit', 'orbitColor', true],
  ['taaZoom', 'zoomColor', true],
  ['taaStill', 'zoomColor', false],
]) {
  const data = read(name, 'rgba', Uint8Array, 4)
  const baseline = read(reference, 'rgba', Uint8Array, 4)
  const motion = read(name, 'motion16', Float16Array, 2)
  assert(motion.every(Number.isFinite) && motion.some((v) => v !== 0) === moving, name)
  let error = 0
  for (let i = 0; i < data.length; i++) {
    const delta = Math.abs(data[i] - baseline[i])
    if (name === 'taaCut') assert(delta <= 1, 'Stale history after camera cut')
    error += delta
  }
  const mae = error / (3 * count)
  assert(mae < 4, name + ' diverged from the same-pose reference')
  if (name === 'taaHero') {
    const original = read('taaUnsharpened', 'rgba', Uint8Array, 4)
    const gain = highlightDetail(data) / highlightDetail(original)
    assert(gain > 1.05 && gain < 1.5, 'Unexpected sharpening gain ' + gain)
    const raw = read('taaUnsharpened', 'hdr16', Float16Array, 4)
    const hdr = read(name, 'hdr16', Float16Array, 4)
    assert(
      raw.every((v, i) => v === hdr[i]),
      'Sharpening changed the HDR guide',
    )
    writeFileSync(
      new URL('taaUnsharpened.png', out),
      PNG.sync.write({ width, height, data: original }),
    )
    const ratio = highlightDetail(data) / highlightDetail(baseline)
    assert(ratio > 0.4 && ratio < 0.9, 'Unexpected fender detail ratio ' + ratio)
    globalThis.console.log('Fender high-frequency ratio', ratio)
  }
  writeFileSync(new URL(name + '.png', out), PNG.sync.write({ width, height, data }))
  globalThis.console.log(name, { mae })
}

// Green-channel deviation from the two adjacent frames during an identical
// constant-speed orbit. This includes real motion so compare like for like.
function orbitVariation(mode) {
  const frames = Array.from({ length: 9 }, (_, i) => read('slow' + mode + i, 'rgba', Uint8Array, 4))
  let total = 0
  for (let f = 1; f < frames.length - 1; f++) {
    for (let y = 225; y < 515; y++)
      for (let x = 200; x < 1050; x++) {
        const i = 4 * (y * width + x) + 1
        total += Math.abs(frames[f][i] - (frames[f - 1][i] + frames[f + 1][i]) / 2)
      }
  }
  return total / (850 * 290 * (frames.length - 2))
}
const msaa = orbitVariation('MSAA')
const taa = orbitVariation('TAA')
globalThis.console.log('Slow orbit variation', { msaa, taa })
assert(taa > 0 && taa < 0.85 * msaa, 'Unstable temporal resolve during slow orbit')

function checkStreamline(mode) {
  const sr = mode === 'DLSS'
  for (const [pose, reference] of [
    ['Hero', 'hero'],
    ['Orbit', 'orbitColor'],
    ['Zoom', 'zoomColor'],
  ]) {
    const name = mode.toLowerCase() + pose
    const data = read(name, 'rgba', Uint8Array, 4)
    const baseline = read(reference, 'rgba', Uint8Array, 4)
    let error = 0
    for (let i = 0; i < data.length; i++) error += Math.abs(data[i] - baseline[i])
    const mae = error / (3 * count)
    assert(mae > 0 && mae < 5, name + ' missing or diverged from reference')
    if (pose === 'Hero') {
      const comparison = read(sr ? 'dlaaHero' : 'taaHero', 'rgba', Uint8Array, 4)
      const ratio = highlightDetail(data) / highlightDetail(baseline)
      assert(ratio > (sr ? 0.3 : 0.4) && ratio < 0.9, mode + ' fender detail ratio ' + ratio)
      assert(!data.every((v, i) => v === comparison[i]), mode + ' duplicated another mode')
      // A subrect or display viewport error can leave the right or bottom
      // of the swap chain stale even if most of the image looks correct.
      for (const [x, y] of [
        [1260, 360],
        [640, 700],
        [1260, 700],
      ]) {
        const i = (y * width + x) * 4
        assert(Math.abs(data[i + 1] - baseline[i + 1]) < 35, mode + ' incomplete output')
      }
    }
    writeFileSync(new URL(name + '.png', out), PNG.sync.write({ width, height, data }))
    globalThis.console.log(name, { mae })
  }
  const variation = orbitVariation(mode)
  globalThis.console.log(mode + ' slow orbit variation', variation)
  assert(variation > 0 && variation < 0.85 * msaa, 'Unstable ' + mode + ' slow orbit')
}
if (dlaa) checkStreamline('DLAA')
if (quality) checkStreamline('DLSS')
