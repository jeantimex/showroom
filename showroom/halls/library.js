// Cache decoded assets per viewer across hall switches. Evict failed requests so the next
// selection can retry the download.
import { projectUV } from './hall-materials.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import * as T from 'three'

import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'

const environments = {
  alpine: 'alps_field',
  rotunda: 'wooden_lounge',
  vector: 'parking_garage',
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
export function hallLibrary(base) {
  const cache = new Map(),
    loader = new T.TextureLoader()
  let disposed = false
  function load(file) {
    if (!cache.has(file)) {
      if (file.endsWith('.glb')) {
        const task = new GLTFLoader()
          .loadAsync(base + file)
          .then(({ scene }) => {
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
      const task = (hdr ? new HDRLoader() : loader)
        .loadAsync(base + file)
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
  async function maps(key) {
    const [map, normalMap, arm] = await Promise.all(
      ['Diffuse', 'nor_gl', 'arm'].map((type) => load(names[key] + '_' + type + '.jpg')),
    )
    return { map, normalMap, roughnessMap: arm, aoMap: arm, metalnessMap: arm }
  }
  return {
    async get(id) {
      if (id === 'studio') return
      const [floor, metal, stone, wood, sky, light, garage] = await Promise.all([
        maps('floor'),
        id !== 'rotunda' && maps('metal'),
        id !== 'vector' && maps(id === 'rotunda' ? 'marble' : 'stone'),
        id === 'rotunda' && maps('wood'),
        id === 'alpine' && load('alps_field_8k.webp'),
        load(environments[id] + '_1k.hdr'),
        id === 'garage' &&
          Promise.all(['garage.glb', 'garage-wall.jpg', 'garage-floor.jpg'].map(load)),
      ])
      return { floor, metal, stone, wood, sky, light, garage }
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
