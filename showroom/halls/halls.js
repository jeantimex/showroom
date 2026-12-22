// Batch geometry by material so the main view and reflection passes reuse it.
import { underground } from './garage.js'
import { alpine } from './alpine.js'
import { rotunda } from './rotunda.js'
import { vector } from './vector.js'
import { stone, wood } from './palette.js'
import { neonSurface } from './neon.js'
import { projectUV, surface } from './hall-materials.js'
import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

export const defaultHall = 'alpine'
export const halls = [defaultHall, 'rotunda', 'vector', 'garage']
const { sin, cos } = Math
const builders = { alpine, rotunda, vector }
// Merge architectural elements once. The same surfaces are drawn into the
// room probe, the floor reflector and the main view.
export function architecture(id, maps) {
  if (id === 'garage') return underground(maps)

  const room = new T.Group(),
    parts = []
  const night = { value: 0 },
    probe = { value: 0 },
    sunlight = { value: 0 }

  function add(g, c, k = stone, customUV = false) {
    if (!customUV) projectUV(g, k === wood, id === 'alpine' && k === stone)
    const a = new Float32Array(g.attributes.position.count * 3)
    for (let i = 0; i < a.length; i += 3) a.set(c, i)
    g.setAttribute('color', new T.BufferAttribute(a, 3))
    parts[k] ??= []
    parts[k].push(g)
  }
  function box(x, y, z, w, h, d, c, k, yaw = 0, roll = 0) {
    const g = new T.BoxGeometry(w, h, d).rotateZ(roll).rotateY(yaw).translate(x, y, z)
    add(g, c, k)
    return g
  }
  function ring(r, y, h, c, k) {
    add(new T.CylinderGeometry(r, r, h, 144, 1, true).translate(0, y, 0), c, k)
  }
  function disk(inner, outer, y, c, k) {
    add(new T.RingGeometry(inner, outer, 144).rotateX(-Math.PI / 2).translate(0, y, 0), c, k)
  }
  function radial(a, r, y, w, h, d, c, k, roll = 0) {
    box(sin(a) * r, y, cos(a) * r, w, h, d, c, k, a, roll)
  }
  const shadows = builders[id]({
    box,
    radial,
    ring,
    disk,
    add,
    room,
    night,
    probe,
    fixture: maps.fixture,
  })
  parts.forEach((batch, k) => {
    const mesh = new T.Mesh(
      mergeGeometries(batch),
      k >= 6
        ? neonSurface(k, night, probe)
        : surface(k, maps, night, probe, id, sunlight, shadows?.sun),
    )
    room.add(mesh)
    batch.forEach((g) => g.dispose())
  })
  return {
    room,
    light: maps.light,
    night,
    probe,
    sunlight,
    shadows,
    dispose() {
      shadows?.texture.dispose()
      for (const mesh of room.children) {
        mesh.dispose?.()
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
    },
  }
}
