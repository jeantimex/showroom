// Coordinate lighting and floor state across hall transitions. Release room-specific GPU
// resources before installing the next room.
import { projectCar } from './car-shadow.js'
import { hallFloor } from './hall-floor.js'
import { architecture } from '../halls/halls.js'
import { lightingMaps } from './softboxes.js'
import { floorReflector } from './reflector.js'
import { captureRoom } from './probe.js'
export function createLighting(renderer, scene, footprint, lowProfile, root, doors = []) {
  const { evening, flat } = lightingMaps(renderer, lowProfile)
  const { floor, original, mirror, beginSample } = floorReflector(scene, footprint)
  let contact, cast
  let hall, space, map, bakedNight
  function clearRoom() {
    if (hall) {
      scene.remove(hall.room)
      hall.dispose()
      floor.material.dispose()
      floor.material = original
      map?.dispose()
      hall = map = null
    }
  }
  function bakeRoom(night) {
    // The probe captures the room from the car's position. Orbiting the camera
    // or changing paint leaves it valid. clearRoom() discards it on hall changes.
    if (map && bakedNight === night) return
    const next = captureRoom({
      renderer,
      scene,
      hall,
      space,
      night,
      evening,
      footprint: original.uniforms.carSize.value,
    })
    map?.dispose()
    map = next
    bakedNight = night
  }
  let localProbe = false
  function update(night, boxes, mirror) {
    const project = space === 'garage' && boxes
    if (localProbe !== project) {
      localProbe = project
      const materials = new Set()
      root.traverse((node) => {
        if (node.isMesh) for (const mat of [node.material].flat()) materials.add(mat)
      })
      for (const mat of materials) {
        if (!mat.isMeshStandardMaterial) continue
        if (project) mat.defines.GARAGE_PROBE = 1
        else delete mat.defines.GARAGE_PROBE
        mat.needsUpdate = true
      }
    }
    scene.environment = flat.texture
    original.uniforms.dark.value = Number(night)
    original.uniforms.strength.value = Number(mirror)
    scene.environmentIntensity = night ? 2.27 : 1
    if (hall) {
      hall.night.value = Number(night)
      if (boxes) {
        bakeRoom(night)
        scene.environment = map.texture
        scene.environmentIntensity =
          { alpine: 0.93, rotunda: 0.94, vector: 1.68, garage: 0.92 }[space] * (night ? 1.78 : 1)
      }
    }
  }
  // Suppress only the floor reflection while drawing the side mirrors. Hiding
  // the whole floor would also remove its contact shadows from their view.
  update.drawMirrors = (mirrors, camera) => {
    const strength = original.uniforms.strength
    const previous = strength.value
    strength.value = 0
    try {
      mirrors.draw(renderer, scene, camera)
    } finally {
      strength.value = previous
    }
  }
  update.beginSample = beginSample
  update.setHall = (id, maps) => {
    if (space === id) return
    const next = architecture(id, maps)
    clearRoom()
    hall = next
    space = id
    update.refreshShadow()
    floor.material = hallFloor(
      maps.floor,
      original.uniforms,
      hall.shadows,
      id,
      contact,
      cast,
      maps.garage?.[2],
    )
    scene.add(hall.room)
  }
  update.refreshShadow = () => {
    contact ??= projectCar(renderer, root, doors)
    contact.refresh()
    if (hall?.shadows) {
      cast ??= projectCar(renderer, root, doors, hall.shadows.sun)
      cast.refresh()
    }
  }
  update.dispose = () => {
    clearRoom()
    contact?.dispose()
    cast?.dispose()
    for (const target of [evening, flat, mirror]) target.dispose()
    scene.environment = null
  }
  return update
}
