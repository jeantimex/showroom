// Build four glazed bays around a common origin. Project the same pier geometry onto the floor so
// its shadow follows layout changes.
import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { stone, metal, light, glass, dark, ash, white, silver, tau } from './palette.js'
const { sin, cos } = Math
const girderSoffit = 4.546
const crossSoffit = 4.612

// Project the static piers once along the same sun ray as the ceiling grid.
// Store two blur radii in one world-space mask so the floor can widen the
// penumbra away from the base without extra texture reads during a drag.
function projectPiers(piers, sun) {
  const size = 1536,
    span = 24
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  const path = new Path2D()
  for (const g of piers) {
    const p = g.attributes.position
    const points = Array.from({ length: p.count }, (_, i) => {
      const y = Math.max(0, p.getY(i))
      return [(p.getX(i) - sun.x * y) / span + 0.5, (p.getZ(i) - sun.y * y) / span + 0.5]
    })
    const indices = g.index.array
    for (let i = 0; i < indices.length; i += 3) {
      const [x, y] = points[indices[i]],
        [u, v] = points[indices[i + 1]],
        [a, b] = points[indices[i + 2]]
      // Keep one winding so the back faces cannot cancel the silhouette.
      if ((u - x) * (b - y) <= (a - x) * (v - y)) continue
      path.moveTo(x * size, y * size)
      path.lineTo(u * size, v * size)
      path.lineTo(a * size, b * size)
      path.closePath()
    }
  }
  ctx.fillStyle = 'black'
  ctx.fillRect(0, 0, size, size)
  ctx.globalCompositeOperation = 'lighter'
  for (const [channel, metres] of [
    ['#f00', 0.075],
    ['#0f0', 0.21],
  ]) {
    ctx.fillStyle = channel
    ctx.filter = `blur(${(metres * size) / span}px)`
    ctx.fill(path)
  }
  const texture = new T.CanvasTexture(canvas)
  texture.flipY = false
  texture.anisotropy = 4
  return { texture, sun, span }
}

// Round only the long edges. Leave flat ends for the bearing faces.
function roofBeam(length, height) {
  const w = 0.07,
    h = height / 2,
    r = 0.01
  const section = new T.Shape()
  section.moveTo(w - r, h)
  section.lineTo(-w + r, h).quadraticCurveTo(-w, h, -w, h - r)
  section.lineTo(-w, -h + r).quadraticCurveTo(-w, -h, -w + r, -h)
  section.lineTo(w - r, -h).quadraticCurveTo(w, -h, w, -h + r)
  section.lineTo(w, h - r).quadraticCurveTo(w, h, w - r, h)
  const beam = new T.ExtrudeGeometry(section, {
    depth: length,
    bevelEnabled: false,
    curveSegments: 2,
  })
  return mergeVertices(beam.translate(0, 0, -length / 2))
}

function roofGrid(add, box, radial) {
  // Continuous north-south girders carry the lights. Cross beams share
  // their top datum at 4.89 m, with 60 mm of clearance below for seats.
  const pitch = 1.8
  const span = pitch - 0.14
  const girder = roofBeam(21.8, 0.32)
  const cross = roofBeam(span, 0.26).rotateY(tau / 4)
  for (let n = -6; n <= 6; n++) {
    const axis = n * pitch
    add(girder.clone().translate(axis, 4.73, 0), silver, stone)
    box(axis, girderSoffit + 0.014, 0, 0.17, 0.028, 21.8, ash, metal)
    for (let bay = -6; bay < 6; bay++) {
      const x = (bay + 0.5) * pitch
      add(cross.clone().translate(x, 4.76, axis), silver, stone)
      box(x, crossSoffit + 0.009, axis, span, 0.018, 0.14, ash, metal)
      // A short steel angle supports each end above the main flange.
      for (const side of [-1, 1]) {
        const end = x + (side * span) / 2
        box(end - side * 0.055, 4.604, axis, 0.11, 0.016, 0.16, ash, metal)
        box(end - side * 0.0075, 4.585, axis, 0.015, 0.022, 0.16, ash, metal)
      }
    }
    if (n < 6)
      for (const a of [0, tau / 4]) radial(a, axis + pitch / 2, 4.92, 21.6, 0.07, 0.04, dark, metal)
  }
}

// Poly Haven's mounted_fluorescent_lights_b. The mounting face is at local
// Y=0 and the tubes run along X. Centre one unit on each beam intersection.
function mountLights(room, fixture, night, probe) {
  fixture.scene.traverse((part) => {
    if (!part.isMesh) return
    const mat = part.material.clone()
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, { night, probe })
      shader.fragmentShader =
        'uniform float night,probe;\n' +
        shader.fragmentShader
          .replace(
            '#include <clipping_planes_fragment>',
            `
          #include <clipping_planes_fragment>
          if(probe<.5 && cameraPosition.y>4.1)discard;
        `,
          )
          .replace(
            '#include <emissivemap_fragment>',
            `
          #include <emissivemap_fragment>
          float face=abs(dot(normal,normalize(vViewPosition)));
          totalEmissiveRadiance*=vec3(1.,1.015,1.035)*mix(2.,6.,face)
            *mix(1.,.4,night)*mix(1.,10.,probe);
          if(cameraPosition.y<0.)totalEmissiveRadiance*=.35;
        `,
          )
    }
    const lights = new T.InstancedMesh(part.geometry.clone(), mat, 10)
    const mount = new T.Matrix4().makeRotationY(tau / 4).scale(new T.Vector3().setScalar(1.84))
    let i = 0
    for (const x of [-1.8, 1.8])
      for (let bay = -2; bay <= 2; bay++)
        lights.setMatrixAt(i++, mount.setPosition(x, girderSoffit, bay * 1.8))
    room.add(lights)
  })
}

// A tapered member with horizontal bearing faces, in curtain-wall coordinates.
function taperedMember(x0, y0, w0, x1, y1, w1, depth) {
  const g = new T.BoxGeometry(1, 1, depth)
  const p = g.attributes.position
  for (let i = 0; i < p.count; i++) {
    const top = p.getY(i) > 0
    p.setX(i, (top ? x1 : x0) + p.getX(i) * (top ? w1 : w0))
    p.setY(i, top ? y1 : y0)
  }
  g.computeVertexNormals()
  return g
}

const legOffset = (y) => 0.94 + (y - 2.3) * Math.tan(0.38)

// Cast both legs as one profile so there are no overlapping faces at the fork.
function concreteV() {
  const foot = 0.27,
    top = 4.31
  const half = 0.16 / cos(0.38)
  const base = legOffset(foot) + half
  const inner = legOffset(top) - half
  const outer = legOffset(top) + half
  const fork = top - inner / Math.tan(0.38)
  const section = new T.Shape()
  section.moveTo(-base, foot)
  section.lineTo(base, foot)
  section.lineTo(outer, top)
  section.lineTo(inner, top)
  section.lineTo(0, fork)
  section.lineTo(-inner, top)
  section.lineTo(-outer, top)
  section.closePath()
  const r = 0.012
  const g = new T.ExtrudeGeometry(section, {
    depth: 0.46 - 2 * r,
    bevelOffset: -r,
    bevelSize: r,
    bevelThickness: r,
    bevelSegments: 2,
  })
  return mergeVertices(g.translate(0, 0, r - 0.23))
}

function supportHead(add, bay, piers, angle, x, side, soffit) {
  const member = (g, offset, color, type) => {
    g.translate(0, 0, 8.4 + offset).rotateY(angle)
    add(g, color, type)
    piers.push(g)
  }
  const plate = (center, y, w, h, d, color) =>
    piers.push(bay(center, y, w, h, d, 8.4, color, metal))
  const head = x + side * legOffset(4.31)
  const axis = x + side * 1.8

  // Paired steel ribs flare from the sloping leg to the beam centreline.
  plate(head, 4.325, 0.39, 0.03, 0.5, silver)
  for (const dx of [-0.13, 0.13])
    for (const dz of [-0.212, 0.212]) {
      const nut = new T.CylinderGeometry(0.021, 0.021, 0.02, 6)
      nut.translate(head + dx, 4.35, 8.4 + dz).rotateY(angle)
      add(nut, silver, metal)
    }
  const top = soffit - 0.05
  for (const offset of [-0.17, 0.17])
    member(taperedMember(head, 4.34, 0.27, axis, top, 0.48, 0.028), offset, silver, metal)
  member(taperedMember(head, 4.34, 0.028, axis, top, 0.028, 0.312), 0, dark, metal)
  plate(axis, top + 0.016, 0.53, 0.032, 0.52, silver)
  plate(axis, soffit - 0.009, 0.14, 0.018, 0.44, dark)
}

export function alpine({ box, radial, add, room, fixture, night, probe }) {
  const piers = []
  const legs = concreteV()
  const plinth = mergeVertices(new RoundedBoxGeometry(0.64, 0.23, 0.69, 1, 0.008))
  const plate = mergeVertices(new RoundedBoxGeometry(0.626, 0.032, 0.64, 1, 0.003))
  const washer = new T.CylinderGeometry(0.036, 0.036, 0.005, 20)
  // A narrow chamfer catches the light on the hexagonal nut.
  const hex = new T.LatheGeometry(
    [
      new T.Vector2(0.026, 0),
      new T.Vector2(0.026, 0.02),
      new T.Vector2(0.023, 0.023),
      new T.Vector2(0.013, 0.023),
    ],
    6,
  ).toNonIndexed()
  hex.computeVertexNormals()
  const nut = mergeVertices(hex)
  const stud = new T.CylinderGeometry(0.014, 0.014, 0.011, 12)
  const zinc = [0.94, 0.96, 1]
  // Glass curtain wall, mullions, split piers and coffered roof.
  for (let j = 0; j < 4; j++) {
    const a = (j * tau) / 4
    const bay = (x, y, w, h, d, r, c, k) =>
      box(x * cos(a) + r * sin(a), y, r * cos(a) - x * sin(a), w, h, d, c, k, a)
    for (let n = -6; n <= 6; n++) {
      bay(n * 1.8, 2.33, 0.052, 4.7, 0.115, 10.8, dark, metal)
      if (n < 6) bay(n * 1.8 + 0.9, 2.35, 1.75, 4.65, 0.012, 10.8, [0.8, 0.9, 1], glass)
    }
    for (const y of [0.16, 3.65, 4.55]) bay(0, y, 21.6, 0.065, 0.12, 10.8, dark, metal)
    bay(0, 0.065, 21.6, 0.13, 0.28, 10.7, ash)
    bay(0, 4.48, 21.6, 0.32, 0.82, 10.4, ash)
    bay(0, 4.29, 20.8, 0.035, 0.065, 10.08, white, light)
    for (const x of [-5.4, 0, 5.4]) {
      const place = (g, y, color, type, dx = 0, dz = 0) => {
        const part = g
          .clone()
          .translate(x + dx, y, 8.4 + dz)
          .rotateY(a)
        add(part, color, type)
        return part
      }
      piers.push(place(legs, 0, silver, stone), place(plinth, 0.115, ash, stone))
      bay(x, 0.234, 0.61, 0.008, 0.62, 8.4, dark, metal)
      piers.push(place(plate, 0.254, silver, metal))
      for (const dx of [-0.22, 0.22])
        for (const dz of [-0.275, 0.275]) {
          place(washer, 0.2725, zinc, metal, dx, dz)
          place(nut, 0.275, zinc, metal, dx, dz)
          place(stud, 0.3035, zinc, metal, dx, dz)
        }
      for (const s of [-1, 1])
        supportHead(add, bay, piers, a, x, s, j % 2 ? crossSoffit : girderSoffit)
    }
  }
  const shadows = projectPiers(piers, new T.Vector2(-1.23, 0.37))
  roofGrid(add, box, radial)
  mountLights(room, fixture, night, probe)
  box(0, 4.96, 0, 21.8, 0.012, 21.8, [0.8, 0.9, 1], glass)
  return shadows
}
