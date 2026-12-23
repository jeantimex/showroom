// Cache decoded assets per viewer across hall switches. Evict failed requests so the next
// selection can retry the download.
import { projectUV } from './hall-materials.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import * as T from 'three'

import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'

import { download } from '../core/download.js'
import { resources } from '../core/resources.js'
import { runWorker } from '../core/worker-task.js'

async function loadHDR(blob, signal) {
  const bytes = await blob.arrayBuffer()
  const image =
    (await runWorker(
      () => new Worker(new URL('./hdr.worker.js', import.meta.url), { type: 'module' }),
      bytes,
      signal,
    )) ?? new HDRLoader().parse(bytes)
  const { data, width, height, type, colorSpace, minFilter, magFilter, flipY, generateMipmaps } =
    image
  const texture = new T.DataTexture(data, width, height, T.RGBAFormat, type)
  Object.assign(texture, { colorSpace, minFilter, magFilter, flipY, generateMipmaps })
  texture.needsUpdate = true
  return texture
}

const environments = {
  alpine: 'alps_field',
  rotunda: 'wooden_lounge',
  vector: 'neon_photostudio',
  garage: 'parking_garage',
}
const names = {
  stone: 'concrete_wall_008',
  wood: 'white_oak_veneer',
  marble: 'marble_01',
  metal: 'metal_plate_02',
  floor: 'smooth_concrete_floor',
}

// Keep only one request per file, including during a rapid sequence of changes.
// Optional file sizes let a room report its total before the first response arrives.
export function hallLibrary(base, signal, sizes = {}) {
  const cache = new Map(),
    transfers = new Map(),
    watchers = new Set(),
    loader = new T.TextureLoader()
  let disposed = false
  function fetchFile(file) {
    const transfer = { loaded: 0, total: sizes[file] ?? 0 }
    transfers.set(file, transfer)
    return download(base + file, {
      signal,
      bytes: sizes[file],
      onProgress(loaded, total) {
        Object.assign(transfer, { loaded, total })
        for (const report of watchers) report()
      },
    })
  }
  async function loadTexture(blob) {
    const url = URL.createObjectURL(blob)
    try {
      return await loader.loadAsync(url)
    } finally {
      URL.revokeObjectURL(url)
    }
  }
  function request(file) {
    if (!cache.has(file)) {
      if (file.endsWith('.glb')) {
        const task = fetchFile(file)
          .then((blob) => blob.arrayBuffer())
          .then((bytes) => new GLTFLoader().parseAsync(bytes, base))
          .then(({ scene }) => {
            // Only the garage uses projected UVs. Keep the fixture's authored
            // materials and UV atlas alive across room switches.
            if (file === 'alpine-fixture.glb') {
              const owner = resources()
              owner.track(scene)
              if (disposed) return owner.dispose()
              return { scene, dispose: owner.dispose }
            }
            const assets = []
            scene.traverse((mesh) => {
              if (!mesh.isMesh) return
              mesh.material.dispose()
              const g = mesh.geometry
              g.setAttribute(
                'uv',
                new T.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2),
              )
              projectUV(g, false)
              assets.push({ name: mesh.name, geometry: g })
            })
            const result = {
              assets,
              dispose() {
                assets.forEach((a) => a.geometry.dispose())
              },
            }
            if (disposed) result.dispose()
            else return result
          })
          .catch((error) => {
            cache.delete(file)
            throw error
          })
        cache.set(file, task)
        return task
      }
      const hdr = file.endsWith('.hdr')
      const task = fetchFile(file)
        .then((blob) => (hdr ? loadHDR(blob, signal) : loadTexture(blob)))
        .then((texture) => {
          if (disposed) {
            texture.dispose()
            return
          }
          texture.wrapS = T.RepeatWrapping
          if (hdr) texture.mapping = T.EquirectangularReflectionMapping
          else if (!file.endsWith('.webp')) texture.wrapT = T.RepeatWrapping
          if (file.startsWith('garage-')) texture.wrapS = texture.wrapT = T.ClampToEdgeWrapping
          if (file.startsWith('garage-') || file.includes('Diffuse') || file.endsWith('.webp'))
            texture.colorSpace = T.SRGBColorSpace
          texture.anisotropy = 4
          return texture
        })
        .catch((error) => {
          cache.delete(file)
          throw error
        })
      cache.set(file, task)
    }
    return cache.get(file)
  }
  return {
    async get(id, onProgress) {
      // Every file is requested before the first await, so the list is complete
      // when the first report goes out.
      const files = new Set()
      const load = (file) => {
        files.add(file)
        return request(file)
      }
      const maps = async (key) => {
        const [map, normalMap, arm] = await Promise.all(
          ['Diffuse', 'nor_gl', 'arm'].map((type) => load(names[key] + '_' + type + '.jpg')),
        )
        return { map, normalMap, roughnessMap: arm, aoMap: arm, metalnessMap: arm }
      }
      const report = () => {
        let loaded = 0,
          total = 0
        for (const file of files) {
          loaded += transfers.get(file).loaded
          total += transfers.get(file).total
        }
        onProgress({ loaded, total })
      }
      const task = Promise.all([
        maps('floor'),
        id !== 'rotunda' && maps('metal'),
        id !== 'vector' && maps(id === 'rotunda' ? 'marble' : 'stone'),
        id === 'rotunda' && maps('wood'),
        id === 'alpine' && load('alps_field_8k.webp'),
        load(environments[id] + '_1k.hdr'),
        id === 'garage' &&
          Promise.all(['garage.glb', 'garage-wall.jpg', 'garage-floor.jpg'].map(load)),
        id === 'alpine' && load('alpine-fixture.glb'),
      ])
      if (onProgress) {
        watchers.add(report)
        report()
      }
      try {
        const [floor, metal, stone, wood, sky, light, garage, fixture] = await task
        return { floor, metal, stone, wood, sky, light, garage, fixture }
      } finally {
        watchers.delete(report)
      }
    },
    dispose() {
      disposed = true
      for (const task of cache.values())
        task.then(
          (t) => t?.dispose(),
          () => {},
        )
      cache.clear()
    },
  }
}
