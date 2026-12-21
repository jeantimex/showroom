// Reuse index buffers across cached mounts. Never transfer the original vertex
// data to the worker, since the main view still needs it while we simplify.
import { BufferAttribute, BufferGeometry } from 'three'
import { runWorker } from '../core/worker-task.js'

const cache = new WeakMap()
function packed(a) {
  return { array: a.array, stride: a.data?.stride ?? 3, offset: a.offset ?? 0, count: a.count }
}

export function reflectionDetail(root, signal) {
  let parts = cache.get(root)
  async function prepare() {
    const groups = new Map()
    root.traverse((mesh) => {
      if (!mesh.isMesh || mesh.isSkinnedMesh || mesh.isInstancedMesh || mesh.isBatchedMesh) return
      const g = mesh.geometry
      const { position, normal } = g.attributes
      // Only complete static triangle lists can share a replacement index.
      if (
        !g.index ||
        g.index.count < 6000 ||
        g.index.count % 3 ||
        g.groups.length ||
        Object.keys(g.morphAttributes).length ||
        g.drawRange.start ||
        g.drawRange.count !== Infinity ||
        !(g.index.array instanceof Uint16Array || g.index.array instanceof Uint32Array) ||
        [position, normal].some(
          (a) => !a || a.itemSize !== 3 || a.isFloat16BufferAttribute || !a.array,
        )
      )
        return
      if (!groups.has(g)) groups.set(g, [])
      groups.get(g).push(mesh)
    })
    if (!groups.size) return
    const inputs = Array.from(groups.keys(), (g) => ({
      index: g.index.array,
      position: packed(g.attributes.position),
      normal: packed(g.attributes.normal),
    }))
    const indices = await runWorker(
      () => new Worker(new URL('./reflection.worker.js', import.meta.url), { type: 'module' }),
      inputs,
      signal,
    )
    if (!indices || signal.aborted) return
    const reduced = []
    let i = 0
    for (const [full, meshes] of groups) {
      const index = indices[i++]
      if (!index) continue
      const light = new BufferGeometry()
      light.attributes = full.attributes
      light.boundingSphere = full.boundingSphere
      light.setIndex(new BufferAttribute(index, 1))
      reduced.push({ meshes, full, light })
    }
    parts = reduced
    cache.set(root, parts)
  }
  // Defer the worker message until the viewer has begun drawing. A blocked
  // worker or unavailable WebAssembly leaves the original geometry active.
  const timer = parts
    ? null
    : setTimeout(
        () =>
          prepare().catch((error) => {
            if (!signal.aborted) console.warn('Using full reflection detail', error)
          }),
        0,
      )
  return {
    get ready() {
      return !!parts?.length
    },
    draw(render) {
      try {
        for (const { meshes, light } of parts) for (const mesh of meshes) mesh.geometry = light
        render()
      } finally {
        for (const { meshes, full } of parts) for (const mesh of meshes) mesh.geometry = full
      }
    },
    dispose() {
      clearTimeout(timer)
      for (const { light } of parts ?? []) light.dispose()
    },
  }
}
