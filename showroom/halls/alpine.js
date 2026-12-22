// Build four glazed bays around a common origin. Project the same pier geometry onto the floor so
// its shadow follows layout changes.
import * as T from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { stone, metal, light, glass, dark, ash, white, silver, tau } from './palette.js'
const { sin, cos } = Math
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

// Round only the four long edges. The beam ends sit beyond the curtain wall.
// Extrude once and reuse the indexed profile for both directions of the grid.
function roofBeam() {
  const w = 0.07,
    h = 0.16,
    r = 0.01
  const section = new T.Shape()
  section.moveTo(w - r, h)
  section.lineTo(-w + r, h).quadraticCurveTo(-w, h, -w, h - r)
  section.lineTo(-w, -h + r).quadraticCurveTo(-w, -h, -w + r, -h)
  section.lineTo(w - r, -h).quadraticCurveTo(w, -h, w, -h + r)
  section.lineTo(w, h - r).quadraticCurveTo(w, h, w - r, h)
  const beam = new T.ExtrudeGeometry(section, {
    depth: 21.8,
    bevelEnabled: false,
    curveSegments: 2,
  })
  return mergeVertices(beam.translate(0, 0, -10.9).rotateY(tau / 4))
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
        lights.setMatrixAt(i++, mount.setPosition(x, 4.546, bay * 1.8))
    room.add(lights)
  })
}

export function alpine({ box, radial, add, room, fixture, night, probe }) {
  const piers = []
  // Glass curtain wall, mullions, split piers and coffered roof.
  for (let j = 0; j < 4; j++) {
    const a = (j * tau) / 4
    const bay = (x, y, w, h, d, r, c, k, roll = 0) =>
      box(x * cos(a) + r * sin(a), y, r * cos(a) - x * sin(a), w, h, d, c, k, a, roll)
    for (let n = -6; n <= 6; n++) {
      bay(n * 1.8, 2.33, 0.052, 4.7, 0.115, 10.8, dark, metal)
      if (n < 6) bay(n * 1.8 + 0.9, 2.35, 1.75, 4.65, 0.012, 10.8, [0.8, 0.9, 1], glass)
    }
    for (const y of [0.16, 3.65, 4.55]) bay(0, y, 21.6, 0.065, 0.12, 10.8, dark, metal)
    bay(0, 0.065, 21.6, 0.13, 0.28, 10.7, ash)
    bay(0, 4.48, 21.6, 0.32, 0.82, 10.4, ash)
    bay(0, 4.29, 20.8, 0.035, 0.065, 10.08, white, light)
    for (const x of [-5.4, 0, 5.4]) {
      for (const s of [-1, 1])
        piers.push(bay(x + 0.94 * s, 2.3, 0.32, 5.03, 0.46, 8.4, silver, stone, -s * 0.38))
      piers.push(bay(x, 0.115, 0.64, 0.23, 0.69, 8.4, ash))
      bay(x, 0.245, 0.57, 0.035, 0.58, 8.4, dark, metal)
    }
  }
  const shadows = projectPiers(piers, new T.Vector2(-1.23, 0.37))
  const beam = roofBeam()
  for (let n = -6; n <= 6; n++) {
    for (const a of [0, tau / 4]) {
      add(
        beam
          .clone()
          .rotateY(a)
          .translate(sin(a) * n * 1.8, 4.73, cos(a) * n * 1.8),
        silver,
        stone,
      )
      radial(a, n * 1.8, 4.56, 21.8, 0.028, 0.17, ash, metal)
      radial(a, n * 1.8 + 0.9, 4.92, 21.6, 0.07, 0.04, dark, metal)
    }
  }
  mountLights(room, fixture, night, probe)
  box(0, 4.96, 0, 21.8, 0.012, 21.8, [0.8, 0.9, 1], glass)
  return shadows
}
