// Prepare shader attributes for highlights along hard paint edges without changing the body
// silhouette.
import { Vector3, Float32BufferAttribute } from 'three'

// Static body panels only. Find hard edges across UV splits, then carry the
// distance to the dominant crease and the neighbouring normal into the shader.
export function bevelPanels(root, paints) {
  root.updateMatrixWorld(true)
  root.traverse((mesh) => {
    if (!mesh.isMesh || !paints.has(mesh.material) || mesh.isSkinnedMesh || mesh.isInstancedMesh)
      return
    const src = mesh.geometry
    if (!src.attributes.normal || src.morphAttributes.position) return
    const geo = src.index ? src.toNonIndexed() : src.clone()
    const { position, normal } = geo.attributes
    const ids = new Map(),
      welded = []
    const scale = new Vector3().setFromMatrixScale(mesh.matrixWorld)
    const point = (i) => new Vector3().fromBufferAttribute(position, i)
    const direction = (i) => new Vector3().fromBufferAttribute(normal, i)
    for (let i = 0; i < position.count; i++) {
      const key = point(i).multiply(scale).multiplyScalar(100000).round().toArray().join(',')
      if (!ids.has(key)) ids.set(key, ids.size)
      welded.push(ids.get(key))
    }
    const edges = new Map()
    const data = new Float32Array(position.count * 4)
    const scores = new Float32Array(position.count / 3)
    function join(a, b) {
      const m = direction(a.i),
        n = direction(b.j)
      const p = direction(a.j),
        q = direction(b.i)
      const score = 1 - (m.dot(n) + p.dot(q)) * 0.5
      if (score < 0.065 || score > 1.7 || score <= scores[a.face]) return
      const edge = point(a.j).sub(point(a.i)).multiply(scale)
      const across = point(a.k).sub(point(a.i)).multiply(scale)
      const altitude = across.cross(edge).length() / edge.length()
      if (!(altitude > 0.00035)) return
      scores[a.face] = score
      const delta = n.add(q).sub(m).sub(p).multiplyScalar(0.25)
      for (const index of [a.i, a.j, a.k]) {
        delta.toArray(data, index * 4)
        data[index * 4 + 3] = index === a.k ? altitude : 0
      }
    }
    for (let t = 0; t < position.count; t += 3) {
      for (let side = 0; side < 3; side++) {
        const i = t + side,
          j = t + ((side + 1) % 3),
          k = t + ((side + 2) % 3)
        const a = welded[i],
          b = welded[j]
        if (a === b) continue
        const half = { i, j, k, face: t / 3 }
        const other = edges.get(b * ids.size + a)
        if (other) {
          join(half, other)
          join(other, half)
        } else edges.set(a * ids.size + b, half)
      }
    }
    geo.setAttribute('panelEdge', new Float32BufferAttribute(data, 4))
    mesh.geometry = geo
    mesh.material.defines.PANEL_BEVEL = 1
  })
}
