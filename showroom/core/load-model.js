// Register imported resources before adapting the mesh. A model can finish downloading after its
// viewer has already been disposed.
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { Group } from 'three'
async function loadBake(url, signal) {
  if (!url) return
  const response = await fetch(url, { signal })
  if (!response.ok) throw Error('Missing vehicle AO data')
  return new Uint8Array(await response.arrayBuffer())
}

export async function loadModel({ signal, vehicle, scene, assets, isDisposed, onProgress }) {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  async function loadGeometry() {
    const model = vehicle.create
      ? await vehicle.create()
      : (
          await loader.loadAsync(vehicle.url, (e) => {
            const total = vehicle.modelBytes ?? e.total
            if (!isDisposed() && total > 0) onProgress?.(Math.min(1, e.loaded / total))
          })
        ).scene
    assets.track(model)
    if (isDisposed()) assets.dispose()
    return model
  }
  const [model, bake] = await Promise.all([loadGeometry(), loadBake(vehicle.aoUrl, signal)])
  if (isDisposed()) return false
  const root = new Group()
  root.rotation.y = vehicle.yaw ?? 0
  root.add(model)
  scene.add(root)
  return { root, bake }
}
