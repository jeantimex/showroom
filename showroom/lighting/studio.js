// Coordinate lighting and floor state across hall transitions. Release room-specific GPU
// resources before installing the next room.
import { projectCar } from './car-shadow.js'
import { hallFloor } from './hall-floor.js'
import { architecture, halls } from '../halls/halls.js'
import * as T from 'three'
import { studioMaps } from './softboxes.js'
import { studioFloor } from './reflector.js'
import { captureRoom } from './probe.js'
export function studio(renderer, scene, footprint, lowProfile, hdr, root, doors = []) {
  const { lights, evening, flat } = studioMaps(renderer, lowProfile, hdr)
  const wall = new T.Mesh(
    new T.CylinderGeometry(42, 42, 80, 128, 1, true),
    new T.ShaderMaterial({
      side: T.BackSide,
      uniforms: { night: { value: 0 } },
      vertexShader: `varying vec3 v;
      void main(){ v=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: `varying vec3 v;uniform float night;
      void main(){
        float glow=exp(-pow(max(0.,v.y/2.4),1.35))*(.62+.38*dot(normalize(v.xz),vec2(.7833,.6216)));
        vec3 c=vec3(.006,.0065,.008)*mix(1.,.55,night)+glow*mix(vec3(.36,.396,.45),vec3(.034,.06,.135),night);
        gl_FragColor=vec4(c,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    }),
  )
  scene.add(wall)
  const lines = new T.Group()
  const lineMaterial = new T.MeshBasicMaterial({
    color: new T.Color(5.8, 6.5, 7.5),
    transparent: true,
    blending: T.AdditiveBlending,
    depthWrite: false,
    side: T.FrontSide,
  })
  for (const x of [-2.9, 0, 2.9]) {
    const bar = new T.Mesh(new T.PlaneGeometry(x ? 0.07 : 0.1, x ? 15 : 13), lineMaterial)
    bar.rotation.x = Math.PI / 2
    bar.position.set(x, x ? 3.7 : 5.55, x ? 0.2 : 0.3)
    lines.add(bar)
  }
  scene.add(lines)
  const { floor, original, mirror, beginSample } = studioFloor(scene, footprint, lowProfile, hdr)
  let contact, cast
  let hall,
    space = 'studio',
    map,
    bakedNight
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
    lines.visible = !hall && night && boxes
    wall.visible = !hall
    scene.environment = (boxes ? (night ? evening : lights) : flat).texture
    original.uniforms.dark.value = Number(night)
    original.uniforms.strength.value = Number(mirror)
    original.uniforms.horizon.value.setRGB(...(night ? [0.034, 0.06, 0.135] : [0.36, 0.396, 0.45]))
    wall.material.uniforms.night.value = Number(night)
    original.uniforms.color.value.setRGB(
      ...(night ? [0.055, 0.059, 0.065] : [0.024, 0.0245, 0.026]),
    )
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
  // Hall reflections are already filtered. Keep the central sample and its
  // projection together until the camera, vehicle or lighting changes.
  // Preserve the floor and its shadows, without recursively reflecting the mirrors.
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
    const next = id === 'studio' ? null : architecture(id, maps)
    clearRoom()
    hall = next
    space = id
    // Thin mullions and recessed light strips can cover less than a pixel
    // in the half-size mirror. Resolve their coverage before generating mips.
    const samples = hall ? 4 : 0
    if (mirror.samples !== samples) {
      mirror.dispose()
      mirror.samples = samples
    }
    original.uniforms.hall.value = halls.indexOf(id)
    if (hall) {
      update.refreshShadow(original.uniforms.opening.value)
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
  }
  update.refreshShadow = (opening) => {
    original.uniforms.opening.value = opening
    contact ??= projectCar(renderer, root, doors)
    contact.refresh()
    original.uniforms.doorMask.value = contact.texture
    if (hall?.shadows) {
      cast ??= projectCar(renderer, root, doors, hall.shadows.sun)
      cast.refresh()
    }
  }
  update.dispose = () => {
    clearRoom()
    contact?.dispose()
    cast?.dispose()
    for (const target of [lights, evening, flat, mirror]) target.dispose()
    scene.environment = null
  }
  return update
}
