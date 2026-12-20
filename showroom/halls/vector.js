// Build the tunnel ribs, neon sleeves and ceiling fixtures. Concentric tube meshes share one path
// through each bend.
import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { fluorescentFixtures } from './fluorescent.js'
import { neonTube } from './neon.js'
import { metal, dark, wall, silver, tau } from './palette.js'
export function vector({ box, add, room, night, probe }) {
  // Chamfered ribs form a continuous light line over both shoulders.
  const ice = [0.025, 0.47, 1],
    red = [1, 0.019, 0.075]
  function tube(points, color, radius = 0.035) {
    const path = neonTube(points)
    for (const [k, scale, sides] of [
      [6, 0.63, 12],
      [7, 1, 16],
      [8, 4.6, 12],
    ]) {
      add(new T.TubeGeometry(path, path.rings.length - 1, radius * scale, sides), color, k)
    }
  }
  for (const s of [-1, 1]) {
    box(s * 7.6, 2.65, 0, 0.2, 5.3, 34, [0.028, 0.04, 0.075], wall)
    box(0, 2.65, s * 16, 15.4, 5.3, 0.2, dark, wall)
    for (const y of [0.2, 0.32, 2.88])
      tube(
        [
          [s * 7.41, y, -15.8],
          [s * 7.41, y, 15.8],
        ],
        y < 0.3 ? red : ice,
        0.023,
      )
    for (let i = 0; i < 6; i++) {
      const y = 0.14 + i * 0.1
      tube(
        [
          [-7, y, s * 15.85],
          [7, y, s * 15.85],
        ],
        i === 0 ? red : ice,
        0.013,
      )
    }
  }
  box(0, 5.34, 0, 15.5, 0.1, 33, dark, wall)
  for (let i = -6; i <= 6; i++) {
    const z = i * 2.55
    {
      const x = 7.12,
        y = 4.99,
        b = 1.37,
        d = 0.34,
        c = [0.084, 0.098, 0.14],
        k = metal
      for (const s of [-1, 1]) {
        box(s * x, (y - b) / 2, z, d, y - b + 0.03, d * 1.2, c, k)
        box(
          s * (x - b / 2),
          y - b / 2,
          z,
          d,
          b * Math.SQRT2 + 0.025,
          d * 1.2,
          c,
          k,
          0,
          (s * tau) / 8,
        )
      }
      box(0, y, z, 2 * (x - b) + 0.035, d, d * 1.2, c, k)
    }
    const x = 6.865,
      y = 4.735,
      b = 1.26
    tube(
      [
        [-x, 0.212, z],
        [-x, y - b, z],
        [b - x, y, z],
        [x - b, y, z],
        [x, y - b, z],
        [x, 0.212, z],
      ],
      i % 3 === 0 ? red : ice,
      0.046,
    )
    for (const s of [-1, 1]) {
      // A stepped steel shoe spans the upright and the glass tube.
      const base = (w, h, d, cy, c) => {
        const g = new RoundedBoxGeometry(w, h, d, 1, 0.009)
        if (!g.index) g.setIndex(Array.from({ length: g.attributes.position.count }, (_, j) => j))
        add(g.translate(s * 7.02, cy, z), c, metal)
      }
      base(0.69, 0.04, 0.56, 0.018, [0.25, 0.28, 0.33])
      base(0.62, 0.122, 0.49, 0.097, [0.58, 0.62, 0.7])
      const ring = (r, h, cy, c) =>
        add(new T.CylinderGeometry(r, r, h, 32).translate(s * x, cy, z), c, metal)
      ring(0.083, 0.066, 0.187, silver)
      ring(0.089, 0.013, 0.218, [0.85, 0.88, 0.95])
      ring(0.057, 0.014, 0.229, dark)
      for (const dz of [-0.175, 0.175]) {
        add(
          new T.CylinderGeometry(0.019, 0.019, 0.014, 6).translate(s * 6.79, 0.162, z + dz),
          silver,
          metal,
        )
      }
    }
  }
  fluorescentFixtures(room, night, probe)
}
