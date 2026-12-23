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
  let hall,
    space,
    sunPhase = 0
  const probes = new Map()
  const blend = probeBlend(renderer)
  function setSun(level) {
    original.uniforms.sunlight.value = level
    root.userData.roomProjection.sunlight.value = level
    if (hall?.sunlight) hall.sunlight.value = level
  }
  function clearProbes() {
    blend.reset()
    for (const probe of probes.values()) probe.dispose()
    probes.clear()
  }
  function clearRoom() {
    clearProbes()
    if (hall) {
      scene.remove(hall.room)
      hall.dispose()
      floor.material.dispose()
      floor.material = original
      hall = null
    }
  }
  // The two daylight endpoints are independent of paint and camera position.
  // Keep them immutable so a direction change never requires another capture.
  function roomProbe(night, sunny) {
    const state = night ? 'night' : sunny ? 'sunny' : 'day'
    if (!probes.has(state)) {
      const previous = hall.sunlight?.value
      if (hall.sunlight) hall.sunlight.value = Number(sunny)
      try {
        probes.set(state, capture(night, sunny))
      } finally {
        if (hall.sunlight) hall.sunlight.value = previous
      }
    }
    return probes.get(state)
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
    blend.reset()
    sunPhase = Number(sunny)
    original.uniforms.lampsOn.value = emit
    shadow.update(space, hall?.shadows?.sun, night, boxes)
    projection(boxes ? space : null, !night && hall?.shadows?.sun)
    setSun(sunPhase)
    // Balance the panorama's integrated irradiance for neutral paint, then
    // dim and cool it for the night rig.
    if (space === 'garage') {
      root.userData.roomProjection.ambienceGain.value.set(
        ...(night ? [0.22, 0.23, 0.34] : [0.51, 0.51, 0.69]),
      )
    }
    scene.environment = flat.texture
    original.uniforms.dark.value = Number(night)
    original.uniforms.strength.value = Number(mirror)
    scene.environmentIntensity = night ? 2.27 : 1
    if (hall) {
      if (hall.night.value !== Number(night)) clearProbes()
      hall.night.value = Number(night)
      if (boxes) {
        scene.environment = roomProbe(night, sunny).texture
        scene.environmentIntensity =
          { alpine: 0.85, rotunda: 0.73, vector: 1.5, garage: 0.88 }[space] * (night ? 1.78 : 1)
      }
    }
  }
  // Move along the same 300 ms curve in either direction. A reversal
  // retraces only the portion already shown and preserves the current light.
  update.stepSun = (sunny, dt) => {
    sunPhase = Math.min(1, Math.max(0, sunPhase + (sunny ? dt : -dt) / 0.3))
    const level = sunPhase * sunPhase * (3 - 2 * sunPhase)
    setSun(level)
    if (sunPhase === Number(sunny)) {
      scene.environment = roomProbe(false, sunny).texture
      blend.reset()
      return false
    }
    scene.environment = blend.draw(roomProbe(false, false), roomProbe(false, true), level)
    return true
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
