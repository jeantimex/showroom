import * as T from 'three'
import { motionPass } from './pass.js'

// At z=-4 a 64 px viewport with 90 degree vertical FOV gives 8 px per unit.
// The larger static plane behind it exercises depth testing and per-draw uniforms.
export function fixture(canvas) {
  const pass = motionPass(canvas)
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(90, 1, 0.1, 100)
  const front = new T.Mesh(new T.PlaneGeometry(3, 3))
  const back = new T.Mesh(new T.PlaneGeometry(20, 20))
  front.position.z = -4
  back.position.z = -8
  scene.add(front, back)
  function frame(size = 64) {
    scene.updateMatrixWorld()
    camera.updateMatrixWorld()
    pass.draw(scene, camera, size, size)
    return [...pass.read(size / 2, size / 2)]
  }
  try {
    const first = frame()
    front.position.set(0.5, 0.25, -4)
    const object = frame()
    const background = [...pass.read(4, 4)]
    camera.position.set(0.25, -0.125, 0)
    const cameraOnly = frame()
    const still = frame()
    front.position.x += 1 / 32
    const fractional = frame()
    front.position.x = 0
    pass.reset()
    const cut = frame()
    front.position.y = 0
    const resized = frame(96)
    return { first, object, background, cameraOnly, still, fractional, cut, resized }
  } finally {
    pass.dispose()
    for (const mesh of [front, back]) {
      mesh.geometry.dispose()
      mesh.material.dispose()
    }
  }
}
