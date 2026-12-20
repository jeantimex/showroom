// Register imported resources before adapting the mesh. A model can finish downloading after its
// viewer has already been disposed.
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { Group } from 'three'
export async function loadModel({ vehicle, scene, assets, isDisposed, onProgress }) {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  const model = vehicle.create
    ? await vehicle.create()
    : (
        await loader.loadAsync(vehicle.url, (e) => {
          const total = vehicle.modelBytes ?? e.total
          if (!isDisposed() && total > 0) onProgress?.(Math.min(1, e.loaded / total))
        })
      ).scene
  assets.track(model)
  if (isDisposed()) {
    assets.dispose()
    return false
  }
  const root = new Group()
  root.rotation.y = vehicle.yaw ?? 0
  root.add(model)
  scene.add(root)
  let bake
  if (vehicle.aoUrl) {
    const response = await fetch(vehicle.aoUrl)
    if (!response.ok) throw Error('Missing vehicle AO data')
    bake = new Uint8Array(await response.arrayBuffer())
    if (isDisposed()) return false
  }
  return { root, bake }
}
