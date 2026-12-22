// Recover smooth normals from 8-bit exports without changing vertex order or authored creases.
import { BufferAttribute, Vector3 } from 'three'

/**
 * Byte normals land on a grid about half a degree apart. Glossy panels magnify
 * that error into bent reflections. Relax each normal toward its neighbours
 * while keeping every component inside the interval that rounds to its source.
 */
export function dequantizeNormals(mesh, iterations = 60) {
  const { geometry: g, matrixWorld } = mesh
  const { position, normal } = g.attributes
  if (!(normal.array instanceof Int8Array) || !g.index) return
  const count = position.count
  const scale = new Vector3().setFromMatrixScale(matrixWorld)
  const v = new Vector3()
  const source = new Float32Array(count * 3)
  const points = new Float32Array(count * 3)
  // Weld UV and material splits only where both sides share a smooth normal.
  const ids = new Map()
  const group = new Uint32Array(count)
  for (let i = 0; i < count; i++) {
    v.fromBufferAttribute(normal, i).toArray(source, i * 3)
    v.fromBufferAttribute(position, i)
      .multiply(scale)
      .toArray(points, i * 3)
    const key = [0, 1, 2]
      .map((c) => Math.round(points[i * 3 + c] * 1e5))
      .concat([0, 1, 2].map((c) => Math.round(source[i * 3 + c] * 127)))
      .join()
    if (!ids.has(key)) ids.set(key, i)
    group[i] = ids.get(key)
  }
  // Closer neighbours constrain the surface more. Skip links across a crease.
  const { array: index } = g.index
  const ends = new Uint32Array(index.length * 2)
  const weights = new Float32Array(index.length)
  const totals = new Float32Array(count)
  let links = 0
  for (let t = 0; t < index.length; t += 3)
    for (let s = 0; s < 3; s++) {
      const a = group[index[t + s]],
        b = group[index[t + ((s + 1) % 3)]]
      if (a === b) continue
      let dot = 0,
        d2 = 0
      for (let c = 0; c < 3; c++) {
        dot += source[a * 3 + c] * source[b * 3 + c]
        d2 += (points[a * 3 + c] - points[b * 3 + c]) ** 2
      }
      if (dot < 0.94) continue
      const weight = 1 / Math.max(0.001, Math.sqrt(d2))
      ends[links * 2] = a
      ends[links * 2 + 1] = b
      weights[links++] = weight
      totals[a] += weight
      totals[b] += weight
    }
  const half = 0.5 / 127
  const current = source.slice()
  const sum = new Float32Array(count * 3)
  for (let pass = 0; pass < iterations; pass++) {
    sum.fill(0)
    for (let e = 0; e < links; e++) {
      const a = ends[e * 2] * 3,
        b = ends[e * 2 + 1] * 3,
        weight = weights[e]
      for (let c = 0; c < 3; c++) {
        sum[a + c] += current[b + c] * weight
        sum[b + c] += current[a + c] * weight
      }
    }
    for (let i = 0; i < count; i++) {
      if (!totals[i]) continue
      for (let k = i * 3; k < i * 3 + 3; k++) {
        const target = 0.5 * (current[k] + sum[k] / totals[i])
        current[k] = Math.min(source[k] + half, Math.max(source[k] - half, target))
      }
    }
  }
  const out = new Float32Array(count * 3)
  for (let i = 0; i < count; i++)
    v.fromArray(current, group[i] * 3)
      .normalize()
      .toArray(out, i * 3)
  g.setAttribute('normal', new BufferAttribute(out, 3))
}
