import { PNG } from 'pngjs'
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { URL, fileURLToPath } from 'node:url'
import { PerspectiveCamera, Vector3 } from 'three'

const width = 1280,
  height = 720,
  count = width * height
const out = new URL('./out/', import.meta.url)
for (const mode of ['--smoke', '--capture'])
  execFileSync(fileURLToPath(new URL('showroom.exe', out)), [mode], { stdio: 'inherit' })

function read(name, ext, Type, channels) {
  const raw = readFileSync(new URL(name + '.' + ext, out))
  assert.equal(raw.length, count * channels * Type.BYTES_PER_ELEMENT)
  return new Type(raw.buffer, raw.byteOffset, count * channels)
}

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
let first
for (const name of ['front', 'hdr', 'orbit', 'zoom', 'still', 'rear']) {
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
  assert(near > 0 && near < 0.995 && far === 1, 'Invalid device depth')
  if (name === 'front' || name === 'rear')
    assert(paint > 25000 && paint < 520000, 'Paint coverage ' + paint)
  if (name === 'front') first = data
  else assert(!data.every((x, i) => x === first[i]), 'Duplicate display ' + name)
  let error = 0
  if (name === 'orbit' || name === 'zoom') {
    assert(speed > 1 && speed < 100, 'Invalid camera speed')
    error =
      name === 'orbit'
        ? checkFloor(orbit, start, depth, motion)
        : checkFloor(zoom, orbit, depth, motion)
  } else assert.equal(speed, 0, name + ' should have zero motion')
  writeFileSync(new URL(name + '.png', out), PNG.sync.write({ width, height, data }))
  globalThis.console.log(name, { peak, speed, error })
}
