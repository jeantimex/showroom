// Construct the circular timber room in metres. Generate board UVs before placing each board
// around the central axis.
import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { stone, metal, light, wood, gold, ash, warm, tau } from './palette.js'
const { sin, cos } = Math
export function rotunda({ ring, disk, add }) {
  // Mill the boards in local space so the grain follows each length,
  // including the radial ceiling beams. Offset each cut on the veneer.
  function board(i, count, r, y, w, h, d, ceiling = false) {
    const a = (tau * i) / count
    const g = new RoundedBoxGeometry(w, h, d, 1, 0.009)
    const { uv, position } = g.attributes
    for (let j = 0; j < uv.count; j++) {
      const u = (position.getX(j) + position.getZ(j)) / 0.92 + i * 0.618034
      uv.setXY(j, u, position.getY(j) / 2.4 + i * 0.381966)
    }
    if (!g.index) g.setIndex(Array.from({ length: uv.count }, (_, j) => j))
    if (ceiling) g.rotateX(Math.PI / 2)
    g.translate(0, y, r).rotateY(a)
    const tone = 0.88 + 0.12 * sin(i * 45.17)
    add(g, [0.87 * tone, 0.64 * tone, 0.42 * tone], wood, true)
  }
  // Turn the trim and rounded opal diffuser from a shared cross-section.
  function fixture(r, y, h, x = 0, z = 0) {
    const sign = r > 1 ? -1 : 1
    const lathe = (section, c, k) => {
      const path = section.map(([u, v]) => new T.Vector2(r + u * sign, y + v))
      add(new T.LatheGeometry(path, r > 1 ? 288 : 80).translate(x, 0, z), c, k, true)
    }
    for (const side of [-1, 1]) {
      lathe(
        [
          [-0.027, 0],
          [0.003, 0],
          [0.007, 0.004],
          [0.007, 0.014],
          [0.004, 0.018],
          [-0.027, 0.018],
        ].map(([u, v]) => [u, side * (h + v)]),
        gold,
        metal,
      )
    }
    lathe(
      [
        [0, -h],
        [0.003, -h * 0.76],
        [0.004, 0],
        [0.003, h * 0.76],
        [0, h],
      ],
      warm,
      light,
    )
  }
  ring(11, 2.45, 5, [0.15, 0.095, 0.055], wood)
  ring(10.78, 0.14, 0.28, [0.24, 0.13, 0.06], metal)
  fixture(10.72, 0.29, 0.015)
  fixture(10.72, 4.17, 0.031)
  ring(10.7, 4.55, 0.66, ash, stone)
  for (let i = 0; i < 288; i++) board(i, 288, 10.86, 2.23, 0.146, 3.79, 0.22)
  for (let i = 0; i < 12; i++) {
    const a = (tau * (i + 0.5)) / 12,
      x = sin(a) * 8.25,
      z = cos(a) * 8.25
    const column = new T.CylinderGeometry(0.34, 0.34, 3.84, 80, 1, true)
    const uv = column.attributes.uv
    for (let j = 0; j < uv.count; j++) uv.setXY(j, uv.getX(j) + i * 0.25, uv.getY(j))
    add(column.rotateY(a).translate(x, 2.2, z), [0.78, 0.77, 0.75], stone, true)
    for (const y of [0.145, 4.23]) {
      add(new T.CylinderGeometry(0.35, 0.35, 0.29, 80).translate(x, y, z), gold, metal)
      for (const offset of [-0.105, 0.105]) {
        add(
          new T.CylinderGeometry(0.352, 0.352, 0.009, 80).translate(x, y + offset, z),
          [0.15, 0.08, 0.04],
          metal,
        )
      }
    }
    fixture(0.351, 0.304, 0.01, x, z)
  }
  for (let i = 0; i < 120; i++) board(i, 120, 7.65, 4.46, 0.14, 6.65, 0.26, true)
  disk(4.21, 11.2, 4.61, ash, stone)
  ring(4.27, 4.55, 0.52, gold, metal)
  disk(4.08, 4.32, 4.28, [0.44, 0.36, 0.29], stone)
  fixture(4.08, 4.36, 0.055)
  ring(4.18, 5.06, 1.33, [0.65, 0.61, 0.53], stone)
  // Broad daylight above the warm perimeter. The fixture shader restores
  // the warmer lamp color at night without breaking the merged light batch.
  disk(0, 4.22, 5.7, [1.52, 1.57, 1.62], light)
  for (const r of [5.3, 9.8]) {
    disk(r - 0.015, r + 0.053, 4.31, gold, metal)
    disk(r, r + 0.038, 4.307, warm, light)
  }
}
