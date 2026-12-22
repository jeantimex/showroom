import { readFileSync, writeFileSync } from 'node:fs'
import { URL } from 'node:url'
import { FloatType } from 'three'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'

const bytes = readFileSync(new URL('../../public/halls/alps_field_1k.hdr', import.meta.url))
const { width, height, data } = new HDRLoader()
  .setDataType(FloatType)
  .parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
if (width !== 1024 || height !== 512) throw new Error('Unexpected Alps Field dimensions')
// Keep sky and cloud detail. A separate key light represents direct sunlight.
for (let i = 0; i < data.length; i += 4) {
  const scale = 8 / Math.max(8, data[i], data[i + 1], data[i + 2])
  for (let c = 0; c < 3; c++) data[i + c] *= scale
}

const tau = 2 * Math.PI
// GGX half vectors with the view aligned to the normal. Reflect into
// local light directions and discard samples below the horizon.
function kernel(roughness, count) {
  const taps = []
  let total = 0
  for (let i = 0; i < count; i++) {
    let turns = 0
    for (let j = i, bit = 0.5; j; j >>= 1, bit *= 0.5) turns += (j & 1) * bit
    const phi = tau * turns
    const u = (i + 0.5) / count
    const z = (2 * (1 - u)) / (1 + (roughness ** 4 - 1) * u) - 1
    if (z <= 0) continue
    const radius = Math.sqrt(1 - z * z)
    taps.push([radius * Math.cos(phi), radius * Math.sin(phi), z])
    total += z
  }
  return { taps, total }
}

// At roughness 1 the reflected directions are uniform on the hemisphere.
// The cosine-weighted average then also gives irradiance divided by pi.
const counts = [32, 96, 256, 1024, 4096]
let size = data.length
for (let mip = 1; mip <= counts.length; mip++) size += 4 * (width >> mip) * (height >> mip)
const result = new Float16Array(size)
result.set(data)
let index = data.length
for (let mip = 1; mip <= counts.length; mip++) {
  const w = width >> mip,
    h = height >> mip
  const { taps, total } = kernel(mip / counts.length, counts[mip - 1])
  for (let y = 0; y < h; y++) {
    const latitude = (0.5 - (y + 0.5) / h) * Math.PI
    const s = Math.sin(latitude),
      c = Math.cos(latitude)
    for (let x = 0; x < w; x++) {
      const longitude = ((x + 0.5) / w - 0.5) * tau
      const a = Math.cos(longitude),
        b = Math.sin(longitude)
      let red = 0,
        green = 0,
        blue = 0
      for (const [east, north, up] of taps) {
        const horizontal = c * up - s * north
        const u = 0.5 + Math.atan2(b * horizontal + a * east, a * horizontal - b * east) / tau
        const v = 0.5 - Math.asin(Math.max(-1, Math.min(1, s * up + c * north))) / Math.PI
        const source =
          4 *
          (Math.min(height - 1, Math.floor(v * height)) * width + (Math.floor(u * width) % width))
        red += data[source] * up
        green += data[source + 1] * up
        blue += data[source + 2] * up
      }
      result[index++] = red / total
      result[index++] = green / total
      result[index++] = blue / total
      result[index++] = 1
    }
  }
}
if (index !== size || !result.every(Number.isFinite))
  throw new Error('Invalid environment mip chain')
writeFileSync(new URL('out/alps.bin', import.meta.url), result)
