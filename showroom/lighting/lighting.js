// Coordinate lighting and floor state across hall transitions. Release room-specific GPU
// resources before installing the next room.
import { selfShadow } from './self-shadow.js'
import { roomProjection } from './projection.js'
import { projectCar } from './car-shadow.js'
import { hallFloor } from './hall-floor.js'
import { architecture } from '../halls/halls.js'
import { lightingMaps } from './softboxes.js'
import { floorReflector } from './reflector.js'
import { captureRoom } from './probe.js'
import { probeBlend } from './probe-blend.js'
import { panoramaIrradiance } from './ambience.js'
export function createLighting(
  renderer,
  scene,
  footprint,
  lowProfile,
  root,
  doors = [],
  headlamps = [],
  probeSize = 1024,
) {
  const { evening, flat } = lightingMaps(renderer, lowProfile)
  const { floor, original, mirror, beginSample } = floorReflector(scene, footprint)
  original.uniforms.headlamps = {
    value: headlamps.map(({ origin: [x, y, z], width, power }) => ({
      origin: { x, y, z },
      width,
      power,
    })),
  }
  original.uniforms.lampsOn = { value: false }
  original.uniforms.sunlight = { value: 0 }
  let contact, cast
  let hall, space, map, baked, fade
  const blend = probeBlend(renderer)
  function setSun(level) {
    original.uniforms.sunlight.value = level
    root.userData.roomProjection.sunlight.value = level
    if (hall?.sunlight) hall.sunlight.value = level
  }
  // An interrupted fade leaves a mixed probe, so the next update captures anew.
  function dropFade() {
    if (!fade) return
    fade.next.dispose()
    fade = baked = undefined
  }
  function clearRoom() {
    dropFade()
    if (hall) {
      scene.remove(hall.room)
      hall.dispose()
      floor.material.dispose()
      floor.material = original
      map?.dispose()
      hall = map = null
    }
  }
  function bakeRoom(night, sunny) {
    // The probe captures the room from the car's position. Orbiting the camera
    // or changing paint leaves it valid. clearRoom() discards it on hall changes.
    const state = night ? 'night' : sunny ? 'sunny' : 'day'
    if (map && baked === state) return
    const next = capture(night, sunny)
    map?.dispose()
    map = next
    baked = state
  }
  function capture(night, sunny) {
    return captureRoom({
      renderer,
      scene,
      hall,
      space,
      night,
      sunny,
      evening,
      footprint: original.uniforms.carSize.value,
      size: probeSize,
    })
  }
  const shadow = selfShadow(renderer, root)
  const projection = roomProjection(root)
  function update(night, boxes, mirror, emit, sunlight) {
    // Only a room with a roof open to the sun can be sunny.
    const sunny = Boolean(sunlight && boxes && !night && hall?.shadows)
    dropFade()
    original.uniforms.lampsOn.value = emit
    shadow.update(space, hall?.shadows?.sun, night, boxes)
    projection(boxes ? space : null, !night && hall?.shadows?.sun)
    setSun(Number(sunny))
    // The panorama is a slightly green daytime exposure. Balance it so white
    // paint stays neutral, then dim and cool it for the night rig.
    root.userData.roomProjection.ambienceGain.value.set(
      ...(night ? [0.452, 0.445, 0.504] : [1.055, 0.982, 1.033]),
    )
    scene.environment = flat.texture
    original.uniforms.dark.value = Number(night)
    original.uniforms.strength.value = Number(mirror)
    scene.environmentIntensity = night ? 2.27 : 1
    if (hall) {
      hall.night.value = Number(night)
      if (boxes) {
        bakeRoom(night, sunny)
        scene.environment = map.texture
        scene.environmentIntensity =
          { alpine: 0.85, rotunda: 0.73, vector: 1.5, garage: 0.88 }[space] * (night ? 1.78 : 1)
      }
    }
  }
  // Fade the sun in the current daylight room. Each step mixes the finished
  // probe into the one on the car, starting from whatever is on screen.
  update.fadeSun = (sunny) => {
    if (!map || !hall?.shadows || hall.night.value) return false
    dropFade()
    const from = original.uniforms.sunlight.value
    setSun(Number(sunny))
    fade = { from, to: Number(sunny), next: capture(false, sunny), mixed: 0 }
    setSun(from)
    return true
  }
  update.stepSun = (progress) => {
    if (!fade) return
    const { from, to, next, mixed } = fade
    setSun(from + (to - from) * progress)
    if (progress < 1) {
      blend.draw(map, next, (progress - mixed) / (1 - mixed))
      fade.mixed = progress
      return
    }
    map.dispose()
    map = next
    baked = to ? 'sunny' : 'day'
    fade = undefined
    scene.environment = map.texture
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
    refreshFloor()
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
    if (id === 'garage')
      root.userData.roomProjection.ambience.value = panoramaIrradiance(maps.light)
  }
  update.refreshShadow = () => {
    shadow.refresh()
    refreshFloor()
  }
  function refreshFloor() {
    contact ??= projectCar(renderer, root, doors)
    contact.refresh()
    if (hall?.shadows) {
      cast ??= projectCar(renderer, root, doors, hall.shadows.sun)
      cast.refresh()
    }
  }
  update.dispose = () => {
    clearRoom()
    blend.dispose()
    shadow.dispose()
    contact?.dispose()
    cast?.dispose()
    for (const target of [evening, flat, mirror]) target.dispose()
    scene.environment = null
  }
  return update
}
