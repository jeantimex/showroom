export async function exportCar(id) {
  const { catalog } = await import('/vehicles/catalog.js')
  const { loadModel } = await import('/showroom/core/load-model.js')
  const T = await import('/node_modules/three/build/three.module.js')
  const vehicle = catalog[id].vehicle
  const signal = new globalThis.AbortController().signal
  const { root, bake } = await loadModel({
    vehicle,
    signal,
    scene: new T.Scene(),
    assets: { track() {} },
    isDisposed: () => false,
  })
  const car = await vehicle.prepare(root, bake, signal)
  car.color(vehicle.initialFinish)
  car.optics(false, true, true)
  root.updateMatrixWorld(true)
  const meshes = []
  root.traverseVisible((m) => {
    if (m.isMesh && m.material.visible) meshes.push(m)
  })
  const textures = new Map()
  for (const { material: m } of meshes) {
    if (!m.map || !m.map.image || textures.has(m.map.image)) continue
    const size = /sf25_decals$|CSR2_Interior/.test(m.name)
      ? 2048
      : /sf25_paints|sf25_details|sf25_decals2|tyre_sides|CSR2_Wheel1A_Rim|CSR2_Light|CRBN_JANTE|Material.003/.test(
            m.name,
          )
        ? 1024
        : 512
    textures.set(m.map.image, { size })
  }
  const side = 4096
  const canvas = globalThis.document.createElement('canvas')
  canvas.width = canvas.height = side
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.imageSmoothingQuality = 'high'
  // Allocate largest first on a power-of-two grid. Each tile keeps its own
  // repeating UV domain even when several materials share an image.
  const used = new Set()
  for (const [image, tile] of [...textures].sort((a, b) => b[1].size - a[1].size)) {
    const size = tile.size
    const span = size / 512
    for (let y = 0; y < 8 && tile.cell === undefined; y += span) {
      for (let x = 0; x < 8; x += span) {
        if (used.has(y * 8 + x)) continue
        tile.cell = y * 8 + x
        for (let j = 0; j < span; j++)
          for (let i = 0; i < span; i++) used.add(tile.cell + j * 8 + i)
        ctx.drawImage(image, x * 512, y * 512, size, size)
        break
      }
    }
    if (tile.cell === undefined) throw Error('Atlas overflow ' + id)
  }
  const count = meshes.reduce((n, m) => n + m.geometry.attributes.position.count, 0)
  const data = new Float32Array(count * 13)
  const mapping = new Float32Array((count + 1) * 4)
  const [track, front, rear = front] = car.footprint.slice(2)
  mapping.set([
    track,
    front,
    rear,
    id === 'model-y' ? 0.26 : id === 'sf26' ? 0.84 : id === 'bugatti' ? 0.45 : 0.65,
  ])
  const groups = [[], [], [], []]
  const p = new T.Vector3(),
    n = new T.Vector3(),
    q = new T.Vector2()
  let base = 0
  for (const { geometry: g, material: m, matrixWorld } of meshes) {
    const { position, normal, studioAO, uv } = g.attributes
    const paint = m.userData.paint
    const pane = m.userData.pane
    const lens = !pane && m.blending === T.CustomBlending
    const decal = m.transparent && m.map
    const tile = paint && !m.defines?.SF26_LIVERY ? undefined : textures.get(m.map?.image)
    const rotation = new T.Matrix3().getNormalMatrix(matrixWorld)
    const sign = matrixWorld.determinant() < 0
    // Values above one select the fine-flake BRDF in studio.hlsl.
    const tag = paint
      ? m.defines.FINE_FLAKES
        ? 2
        : 0.72
      : decal
        ? -6
        : /tyre|Tire|Rubber_Rough|pneu/.test(m.name)
          ? -4
          : m.clearcoat
            ? -m.clearcoatRoughness
            : 0
    const glow = m.emissive?.clone().multiplyScalar(m.emissiveIntensity)
    const emitting = glow && glow.r + glow.g + glow.b > 0.01
    const color = emitting ? glow : m.color
    if (!normal || !studioAO) throw Error('Missing surface attributes ' + m.name)
    m.map?.updateMatrix()
    for (let i = 0; i < position.count; i++) {
      const j = (base + i) * 13
      p.fromBufferAttribute(position, i).applyMatrix4(matrixWorld).toArray(data, j)
      n.fromBufferAttribute(normal, i)
        .applyMatrix3(rotation)
        .normalize()
        .toArray(data, j + 3)
      color.toArray(data, j + 6)
      data[j + 9] = studioAO.getX(i)
      data[j + 10] = Math.max(0.05, m.roughness)
      data[j + 11] = emitting ? -1 : m.metalness
      data[j + 12] = tag
      if (tile && uv) {
        q.fromBufferAttribute(uv, i).applyMatrix3(m.map.matrix)
        const k = (base + i + 1) * 4
        mapping[k] = q.x
        mapping[k + 1] = m.map.flipY ? 1 - q.y : q.y
        mapping[k + 2] = tile.cell
        mapping[k + 3] = tile.size / side
      }
    }
    const dest = groups[pane ? 3 : lens ? 2 : decal ? 1 : 0]
    const index = g.index?.array
    for (let i = 0; i < (index?.length ?? position.count); i += 3) {
      for (const corner of sign ? [0, 2, 1] : [0, 1, 2])
        dest.push(base + (index ? index[i + corner] : i + corner))
    }
    base += position.count
  }
  if (!data.every(Number.isFinite) || !mapping.every(Number.isFinite) || !groups[3].length)
    throw Error('Invalid mesh ' + id)
  const indices = groups.map((list) => new Uint32Array(list))
  const header = new Uint32Array([
    0x354d5653,
    base,
    indices.reduce((n, a) => n + a.length, 0),
    groups[2].length,
    groups[3].length,
    groups[1].length,
  ])
  async function save(name, parts) {
    const bytes = new globalThis.Blob(parts)
    const chunk = 4 * 1024 * 1024
    for (let offset = 0; offset < bytes.size; offset += chunk) {
      const res = await globalThis.fetch('/native-asset/' + id + name + '?row=' + offset, {
        method: 'POST',
        body: bytes.slice(offset, offset + chunk),
      })
      if (!res.ok) throw Error(id)
    }
  }
  await save('', [header, data, ...indices, mapping])
  const levels = []
  for (let size = side; size >= 256; size /= 2) {
    if (size < side) ctx.drawImage(canvas, 0, 0, size * 2, size * 2, 0, 0, size, size)
    levels.push(ctx.getImageData(0, 0, size, size).data)
  }
  await save('-atlas', levels)
  return [id, base, header[2] / 3]
}
