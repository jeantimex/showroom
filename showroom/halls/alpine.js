// Build four glazed bays around a common origin. Project the same pier geometry onto the floor so
// its shadow follows layout changes.
import * as T from 'three'
import { stone, metal, light, glass, dark, ash, white, silver, tau } from './palette.js'
const { sin, cos } = Math
// Project the static piers once along the same sun ray as the ceiling grid.
// Store two blur radii in one world-space mask so the floor can widen the
// penumbra away from the base without extra texture reads during a drag.
function projectPiers(piers, sun) {
  const size = 1536,
    span = 24
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  const path = new Path2D()
  for (const g of piers) {
    const p = g.attributes.position
    const points = Array.from({ length: p.count }, (_, i) => {
      const y = Math.max(0, p.getY(i))
      return [(p.getX(i) - sun.x * y) / span + 0.5, (p.getZ(i) - sun.y * y) / span + 0.5]
    })
    const indices = g.index.array
    for (let i = 0; i < indices.length; i += 3) {
      const [x, y] = points[indices[i]],
        [u, v] = points[indices[i + 1]],
        [a, b] = points[indices[i + 2]]
      // Keep one winding so the back faces cannot cancel the silhouette.
      if ((u - x) * (b - y) <= (a - x) * (v - y)) continue
      path.moveTo(x * size, y * size)
      path.lineTo(u * size, v * size)
      path.lineTo(a * size, b * size)
      path.closePath()
    }
  }
  ctx.fillStyle = 'black'
  ctx.fillRect(0, 0, size, size)
  ctx.globalCompositeOperation = 'lighter'
  for (const [channel, metres] of [
    ['#f00', 0.075],
    ['#0f0', 0.21],
  ]) {
    ctx.fillStyle = channel
    ctx.filter = `blur(${(metres * size) / span}px)`
    ctx.fill(path)
  }
  const texture = new T.CanvasTexture(canvas)
  texture.flipY = false
  texture.anisotropy = 4
  return { texture, sun, span }
}
export function alpine({ box, radial }) {
  const piers = []
  // Glass curtain wall, mullions, split piers and coffered roof.
  for (let j = 0; j < 4; j++) {
    const a = (j * tau) / 4
    const bay = (x, y, w, h, d, r, c, k, roll = 0) =>
      box(x * cos(a) + r * sin(a), y, r * cos(a) - x * sin(a), w, h, d, c, k, a, roll)
    for (let n = -6; n <= 6; n++) {
      bay(n * 1.8, 2.33, 0.052, 4.7, 0.115, 10.8, dark, metal)
      if (n < 6) bay(n * 1.8 + 0.9, 2.35, 1.75, 4.65, 0.012, 10.8, [0.8, 0.9, 1], glass)
    }
    for (const y of [0.16, 3.65, 4.55]) bay(0, y, 21.6, 0.065, 0.12, 10.8, dark, metal)
    bay(0, 0.065, 21.6, 0.13, 0.28, 10.7, ash)
    bay(0, 4.48, 21.6, 0.32, 0.82, 10.4, ash)
    bay(0, 4.29, 20.8, 0.035, 0.065, 10.08, white, light)
    for (const x of [-5.4, 0, 5.4]) {
      for (const s of [-1, 1])
        piers.push(bay(x + 0.94 * s, 2.3, 0.32, 5.03, 0.46, 8.4, silver, stone, -s * 0.38))
      piers.push(bay(x, 0.115, 0.64, 0.23, 0.69, 8.4, ash))
      bay(x, 0.245, 0.57, 0.035, 0.58, 8.4, dark, metal)
    }
  }
  const shadows = projectPiers(piers, new T.Vector2(-1.23, 0.37))
  for (let n = -6; n <= 6; n++) {
    for (const a of [0, tau / 4]) {
      radial(a, n * 1.8, 4.73, 21.8, 0.32, 0.14, silver, stone)
      radial(a, n * 1.8, 4.56, 21.8, 0.028, 0.17, ash, metal)
      radial(a, n * 1.8 + 0.9, 4.92, 21.6, 0.07, 0.04, dark, metal)
    }
  }
  // Continuous show lights recessed along the two inner roof beams.
  for (const x of [-1.8, 1.8]) box(x, 4.54, 0, 0.127, 0.016, 8.9, [8, 8.1, 8.25], light)
  box(0, 4.96, 0, 21.8, 0.012, 21.8, [0.8, 0.9, 1], glass)
  return shadows
}
