// Refine the Model Y topology before attaching baked occlusion. Rebuild the AO file when changing
// vertex order or subdivision.
import {
  BufferAttribute,
  BufferGeometry,
  Float32BufferAttribute,
  Vector3,
  Matrix4,
  MathUtils,
} from 'three'

// Model Y roof cross-sections measured on the glass seam (metres, front to rear).
// Interpolate the crest while retaining the original section widths and gaps.
const roof = [
  [-1.06, 1.11],
  [-0.767, 1.29],
  [-0.522, 1.433],
  [-0.36, 1.507],
  [-0.192, 1.565],
  [0.038, 1.597],
  [0.27, 1.615],
  [0.5, 1.619],
  [0.73, 1.601],
  [0.96, 1.574],
  [1.143, 1.542],
  [1.325, 1.503],
  [1.53, 1.44],
]
function crest(z) {
  const i = MathUtils.clamp(roof.findIndex((row) => row[0] >= z) - 1, 0, roof.length - 2)
  const [a, h] = roof[i],
    [b, k] = roof[i + 1]
  const left = roof[Math.max(0, i - 1)],
    right = roof[Math.min(i + 2, roof.length - 1)]
  const t = (z - a) / (b - a)
  const m = (k - left[1]) / (b - left[0]),
    n = (right[1] - h) / (right[0] - a)
  return MathUtils.lerp(h, k, t * t * (3 - 2 * t)) + (b - a) * t * (1 - t) * ((1 - t) * m - t * n)
}

// Shared by the offline baker and viewer. Their vertex order must match.
export function refineModelY(root, dispatch) {
  const meshes = []
  root.position.y -= 0.00035
  root.updateMatrixWorld(true)
  root.traverse((mesh) => {
    if (!mesh.isMesh) return
    // Seat the imported plaque parallel to the hatch. Its lower edge floated
    // nearly 5 mm out while the upper edge cut through the paint.
    if (mesh.name === 'boot_dummy_mesh_1') {
      const src = mesh.geometry.attributes.position
      const xyz = new Float32Array(src.count * 3)
      const inv = mesh.matrixWorld.clone().invert()
      const p = new Vector3()
      for (let i = 0; i < src.count; i++) {
        p.fromBufferAttribute(src, i).applyMatrix4(mesh.matrixWorld)
        p.z += 0.00085 - 0.1 * (p.y - 0.8)
        p.applyMatrix4(inv).toArray(xyz, 3 * i)
      }
      mesh.geometry.setAttribute('position', new Float32BufferAttribute(xyz, 3))
      mesh.geometry.computeVertexNormals()
      mesh.geometry.computeBoundingSphere()
      mesh.geometry.computeBoundingBox()
    }
    const trim = /^(body_mesh_1[12]|door_.._dummy_mesh_[345])$/.test(mesh.name)
    const lamps = mesh.name === 'body_mesh_4' || mesh.material.name === 'front_white_light'
    if (mesh.material.name === 'paint' || mesh.material.userData.pane || trim || lamps)
      meshes.push(mesh)
  })
  // Preserve decoded values (including normalized integer attributes) and
  // traversal order so the browser and offline baker generate the same vertices.
  function unpack(attr) {
    const out = new Float64Array(attr.count * 3)
    const v = new Vector3()
    for (let i = 0; i < attr.count; i++) v.fromBufferAttribute(attr, i).toArray(out, i * 3)
    return out
  }
  const panels = meshes.map(({ name, material, geometry, matrixWorld }) => ({
    name,
    paint: material.name === 'paint',
    pane: !!material.userData.pane,
    lamp: material.name === 'front_white_light',
    matrix: matrixWorld.toArray(),
    positions: unpack(geometry.attributes.position),
    directions: unpack(geometry.attributes.normal),
    index: geometry.index.array,
  }))
  function apply(results) {
    results ??= panels.map(refinePanel)
    meshes.forEach((mesh, i) => {
      const { position, normal, index } = results[i]
      const g = new BufferGeometry()
      g.setIndex(new BufferAttribute(index, 1))
      g.setAttribute('position', new BufferAttribute(position, 3))
      g.setAttribute('normal', new BufferAttribute(normal, 3))
      if (panels[i].paint) {
        mesh.material.defines.SMOOTH_PANEL = 1
        mesh.material.clearcoatRoughness = 0.078
      }
      mesh.geometry = g
    })
  }
  return dispatch ? dispatch(panels).then(apply) : apply()
}

// Shared curvature fields in metres. Subtract the chord at each split to
// preserve panel endpoints and apply the same bend to glass, trim and LEDs.
function nose(x) {
  const t = x * x
  return -t * (0.065 + t * (0.31 + 0.46 * t))
}
function hood(z) {
  return -0.25 * Math.max(0, z - 1.47) ** 2
}

export function refinePanel({ name, paint, pane, lamp, matrix, positions, directions, index }) {
  const polish = paint || name === 'body_mesh_1' || name === 'body_mesh_3'
  const matrixWorld = new Matrix4().fromArray(matrix)
  const position = new BufferAttribute(positions, 3)
  const normal = new BufferAttribute(directions, 3)
  const points = [],
    normals = [],
    faces = [],
    splits = new Map()
  const scale = new Vector3().setFromMatrixScale(matrixWorld)
  const toWorld = matrixWorld
    .clone()
    .multiply(new Matrix4().makeScale(1 / scale.x, 1 / scale.y, 1 / scale.z))
  const local = toWorld.clone().invert()
  const up = new Vector3(0, 1, 0).transformDirection(local)
  const forward = new Vector3(0, 0, 1).transformDirection(local)
  const across = new Vector3(1, 0, 0).transformDirection(local)
  const sideGlass = pane && name.startsWith('door_')
  const fender = paint || name === 'body_mesh_11'
  const front = fender || name === 'body_mesh_4' || lamp
  const bonnet = name === 'bonnet_dummy_mesh'
  function nearArch(p) {
    return Math.abs(p.x) > 0.8 && p.y > 0.34 && p.y < 0.95 && Math.abs(Math.abs(p.z) - 1.45) < 0.6
  }
  const world = []
  for (let i = 0; i < position.count; i++) {
    points.push(new Vector3().fromBufferAttribute(position, i).multiply(scale))
    world.push(points[i].clone().applyMatrix4(toWorld))
    normals.push(new Vector3().fromBufferAttribute(normal, i).normalize())
  }
  // Resolve the narrow contact band behind the plate and the light recesses.
  function bumperStep(p) {
    if (p.z > 1.86 && p.y > 0.695 && p.y < 0.865 && Math.abs(p.z - 2.3 - nose(p.x)) < 0.055)
      return 0.009
    if (p.z < 2.04 || p.y > 0.81) return 0.046
    return Math.abs(p.x) < 0.31 && p.y > 0.29 && p.y < 0.64 ? 0.008 : 0.019
  }
  // The rear emblem is only 49 mm tall. A single 46 mm triangle spreads its
  // contact shadow onto the surrounding hatch. Sample the receiving paint
  // more densely near small attachments, leaving broad panels unchanged.
  function contactStep({ x, y, z }) {
    if (z < -2.13) {
      if (Math.abs(x + 0.489) < 0.081 && Math.abs(y - 0.801) < 0.05) return 0.0025
      if (y > 1.145 && y < 1.245) return 0.008
    }
    if (Math.abs(x) > 0.78 && y > 0.91 && y < 1.12 && Math.abs(z - 0.66) < 0.19) return 0.009
    return Infinity
  }
  const pending = []
  function edge(a, b) {
    const p = world[a],
      q = world[b]
    const upper = Math.max(p.y, q.y) > 1.16
    const quarter =
      upper &&
      Math.min(p.z, q.z) < -1.12 &&
      Math.max(p.z, q.z) > -1.74 &&
      Math.min(p.y, q.y) < 1.43 &&
      Math.max(Math.abs(p.x), Math.abs(q.x)) > 0.59
    const arch = fender && (nearArch(p) || nearArch(q))
    const lamp =
      front && Math.max(p.z, q.z) > 1.85 && Math.max(p.y, q.y) > 0.67 && Math.min(p.y, q.y) < 0.9
    if (!paint && !upper && !arch && !lamp) return 0
    const panelStep = arch
      ? 0.028
      : quarter
        ? 0.012
        : upper
          ? 0.031
          : bonnet
            ? 0.018
            : Math.min(bumperStep(p), bumperStep(q))
    const limit = paint ? Math.min(panelStep, contactStep(p), contactStep(q)) : panelStep
    const length = points[a].distanceToSquared(points[b])
    return length > limit ** 2 ? length : 0
  }
  function split(a, b, c) {
    if (!edge(a, b) && !edge(b, c) && !edge(c, a)) {
      pending.push(a, b, c)
      return
    }
    const ab = points[a].distanceToSquared(points[b])
    const bc = points[b].distanceToSquared(points[c])
    const ca = points[c].distanceToSquared(points[a])
    const longest = Math.max(ab, bc, ca)
    if (longest === bc) [a, b, c] = [b, c, a]
    else if (longest === ca) [a, b, c] = [c, a, b]
    const key = Math.min(a, b) * 1e6 + Math.max(a, b)
    let m = splits.get(key)
    if (m === undefined) {
      m = points.length
      splits.set(key, m)
      points.push(points[a].clone().lerp(points[b], 0.5))
      const q = world[a].clone().lerp(world[b], 0.5)
      world.push(q)
      const z0 = -world[a].z,
        z1 = -world[b].z
      // The rear quarter window kicks up and rolls in towards the roof.
      // Bend both seals, the glass and the shoulder along the same arc.
      if (
        -q.z > 1.07 &&
        -q.z < 1.76 &&
        q.y > 1.1 &&
        Math.abs(q.x) > 0.57 &&
        Math.abs(z0 - z1) < 0.27
      ) {
        const fade = MathUtils.smoothstep
        const t = -q.z - 1.23
        const waist = 1.197 + 0.083 * t + 0.81 * t * t
        const w =
          fade(t, -0.16, 0.04) *
          (1 - fade(t, 0.36, 0.53)) *
          (1 - fade(Math.abs(q.y - waist), 0.031, 0.095)) *
          fade(Math.abs(q.x), 0.57, 0.62)
        const dy = -0.81 * 0.25 * (z0 - z1) ** 2 * w
        const dx = -Math.sign(q.x) * 0.38 * dy
        points[m].addScaledVector(up, dy).addScaledVector(across, dx)
        q.y += dy
        q.x += dx
      }
      if (front && q.y > 0.62 && q.z > 1.1) {
        const fade = MathUtils.smoothstep
        const depth = q.z - 2.3 - nose(q.x)
        const edge =
          (1 - fade(Math.abs(depth), 0.055, 0.14)) *
          fade(q.y, 0.62, 0.71) *
          (1 - fade(Math.abs(q.x), 0.84, 0.91))
        const dz = edge * (nose(q.x) - 0.5 * (nose(world[a].x) + nose(world[b].x)))
        const crown =
          fade(q.y, 0.757, 0.782) *
          (1 - fade(Math.abs(q.x), 0.67, 0.82)) *
          (1 + 0.76 * fade(Math.abs(q.x), 0.24, 0.59)) *
          (1 - fade(depth, -0.006, 0.035))
        const dy = crown * (hood(q.z) - 0.5 * (hood(-z0) + hood(-z1)))
        points[m].addScaledVector(up, dy).addScaledVector(forward, dz)
        q.y += dy
        q.z += dz
      }
      // Interpolate the radius instead of cutting chords across the wheel
      // openings. Match the plastic liner to the painted lip on both axles.
      if (fender && nearArch(q) && longest < 0.19 ** 2) {
        const axle = q.z > 0 ? 1.48 : -1.42
        const radius = (p) => Math.hypot(p.y - 0.36, p.z - axle)
        const r = radius(q)
        const blend =
          MathUtils.smoothstep(q.y, 0.36, 0.55) *
          MathUtils.smoothstep(Math.abs(q.x), 0.81, 0.88) *
          (1 - MathUtils.smoothstep(Math.abs(r - 0.455), 0.044, 0.102))
        if (blend > 0) {
          const delta = blend * (((radius(world[a]) + radius(world[b])) * 0.5) / r - 1)
          const dy = (q.y - 0.36) * delta,
            dz = (q.z - axle) * delta
          points[m].addScaledVector(up, dy).addScaledVector(forward, dz)
          q.y += dy
          q.z += dz
        }
      }
      if (
        q.y > 1.16 &&
        Math.min(z0, z1) > -1.06 &&
        Math.max(z0, z1) < 1.53 &&
        Math.abs(z0 - z1) < 0.32
      ) {
        const h = crest(-q.z)
        const weight = MathUtils.smoothstep(q.y - h, -0.16, -0.045)
        const lift = weight * (h - 0.5 * (crest(z0) + crest(z1)))
        points[m].addScaledVector(up, lift)
        q.y += lift
      }
      normals.push(normals[a].clone().lerp(normals[b], 0.5).normalize())
    }
    split(a, m, c)
    split(m, b, c)
  }
  // The original light strips fork into a wedge at the outer corners.
  // Span the measured lower and upper rim with two continuous diffusers.
  // Each pair references the unmodified GLB, ordered from grille to fender.
  let indices = index
  if (/^headlight_[lr]$/.test(name) && position.count === 69) {
    // Leave the importer's black divider behind the lit surface. The cover
    // sits 6-9 mm ahead of the diffuser at the outer corner.
    for (let i = 0; i < points.length; i++) {
      const lift = 0.0024 * MathUtils.smoothstep(Math.abs(world[i].x), 0.66, 0.78)
      points[i].addScaledVector(forward, lift)
      world[i].z += lift
    }
    const left = name === 'headlight_l'
    const bottom = left
      ? [38, 34, 32, 29, 26, 27, 28, 21, 19]
      : [67, 68, 62, 30, 29, 26, 25, 22, 20]
    const top = left ? [44, 47, 54, 55, 56, 57, 60, 62, 64] : [55, 51, 49, 48, 47, 46, 45, 43, 44]
    indices = []
    let previous
    for (let i = 0; i < bottom.length; i++) {
      const a = bottom[i],
        b = top[i]
      const halfGap = 0.00032 / points[a].distanceTo(points[b])
      const row = [a]
      for (const fraction of [0.56 - halfGap, 0.56 + halfGap]) {
        row.push(points.length)
        points.push(points[a].clone().lerp(points[b], fraction))
        world.push(world[a].clone().lerp(world[b], fraction))
        normals.push(normals[a].clone().lerp(normals[b], fraction).normalize())
      }
      row.push(b)
      if (previous)
        for (const j of [0, 2]) {
          const quad = [previous[j], row[j], row[j + 1], previous[j], row[j + 1], previous[j + 1]]
          indices.push(...(left ? quad : quad.reverse()))
        }
      previous = row
    }
  }
  for (let i = 0; i < indices.length; i += 3) split(indices[i], indices[i + 1], indices[i + 2])

  // Stitch any shared edges split only from the denser side of a patch.
  function stitch(a, b, c) {
    for (let i = 0; i < 3; i++) {
      const m = splits.get(Math.min(a, b) * 1e6 + Math.max(a, b))
      if (m !== undefined) {
        stitch(a, m, c)
        stitch(m, b, c)
        return
      }
      ;[a, b, c] = [b, c, a]
    }
    faces.push(a, b, c)
  }
  for (let i = 0; i < pending.length; i += 3) stitch(pending[i], pending[i + 1], pending[i + 2])

  // Weight by surface area so dense edge loops do not pull the highlight.
  const area = new Float32Array(points.length)
  const u = new Vector3(),
    v = new Vector3()
  if (polish)
    for (let i = 0; i < faces.length; i += 3) {
      const a = faces[i],
        b = faces[i + 1],
        c = faces[i + 2]
      const w = u
        .subVectors(points[b], points[a])
        .cross(v.subVectors(points[c], points[a]))
        .length()
      area[a] += w
      area[b] += w
      area[c] += w
    }
  const radius = name.startsWith('bonnet') ? 0.18 : name === 'body_mesh_2' ? 0.145 : 0.118
  const grid = new Map(),
    clusters = new Map()
  const cell = (p) =>
    Math.floor(p.x / radius) + Math.floor(p.y / radius) * 128 + Math.floor(p.z / radius) * 16384
  // Merge nearby samples on the same smooth surface for the broad highlight
  // filter only. Keep the full vertex density for contours and baked shadows.
  const samples = []
  if (polish)
    points.forEach((p, i) => {
      if (!area[i]) return
      const n = normals[i]
      if (bonnet || name === 'body_mesh_2') {
        const key = Math.floor(p.x * 50) + Math.floor(p.y * 50) * 256 + Math.floor(p.z * 50) * 65536
        if (!clusters.has(key)) clusters.set(key, [])
        const bucket = clusters.get(key)
        for (const s of bucket) {
          if (n.dot(s.n) < 0.9992) continue
          s.weight += area[i]
          const t = area[i] / s.weight
          s.p.lerp(p, t)
          s.n.lerp(n, t).normalize()
          return
        }
        const sample = { p: p.clone(), n: n.clone(), weight: area[i] }
        bucket.push(sample)
        samples.push(sample)
      } else samples.push({ p, n, weight: area[i] })
    })
  for (const sample of samples) {
    const k = cell(sample.p)
    if (!grid.has(k)) grid.set(k, [])
    grid.get(k).push(sample)
  }
  const xyz = new Float32Array(points.length * 3),
    smooth = new Float32Array(xyz.length)
  const sum = new Vector3()
  points.forEach((p, i) => {
    u.copy(p)
      .divide(scale)
      .toArray(xyz, 3 * i)
    const k = cell(p),
      n = normals[i]
    const pillar =
      name === 'body_mesh_3' &&
      Math.abs(world[i].x) > 0.63 &&
      Math.abs(world[i].z + 0.33) < 0.12 &&
      world[i].y > 1.05 &&
      world[i].y < 1.59
    if (sideGlass || pillar) {
      // Fit the main pane to the measured rake and bow, keeping the
      // opposite winding of the inner pane through the seal.
      const { x, y, z } = world[i]
      u.set(
        Math.sign(x),
        0.21 + 0.63 * (y - 1.15),
        pillar ? -0.02 : z < -0.33 ? 0.105 * z - 0.008 : 0.018 + 0.023 * z,
      ).transformDirection(local)
      if (u.dot(n) < 0) u.negate()
      n.copy(u)
    }
    if (!polish || pillar) {
      n.toArray(smooth, 3 * i)
      return
    }
    sum.set(0, 0, 0)
    const shoulder =
      MathUtils.smoothstep(-world[i].z, 0.88, 1.23) *
      (1 - MathUtils.smoothstep(-world[i].z, 1.65, 1.88)) *
      MathUtils.smoothstep(world[i].y, 1.035, 1.115) *
      (1 - MathUtils.smoothstep(world[i].y, 1.22, 1.38))
    const tolerance = world[i].z > 2.09 && world[i].y < 0.75 ? 0.055 : 0.022 + 0.16 * shoulder
    for (let x = -1; x <= 1; x++)
      for (let y = -1; y <= 1; y++)
        for (let z = -1; z <= 1; z++) {
          const bucket = grid.get(k + x + y * 128 + z * 16384)
          if (!bucket) continue
          for (const s of bucket) {
            const angle = (1 - n.dot(s.n)) / tolerance
            if (angle >= 1) continue
            const d = p.distanceToSquared(s.p) / (radius * radius)
            if (d >= 1) continue
            sum.addScaledVector(s.n, s.weight * (1 - d) ** 2 * (1 - angle) ** 2)
          }
        }
    if (!sum.lengthSq()) sum.copy(n)
    sum.normalize().toArray(smooth, 3 * i)
  })
  const g = new BufferGeometry()
  g.setIndex(faces)
  return { position: new Float32Array(xyz), normal: new Float32Array(smooth), index: g.index.array }
}
