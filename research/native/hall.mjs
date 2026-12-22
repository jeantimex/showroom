import { createServer } from 'vite'
import { chromium } from 'playwright'
import { existsSync, writeFileSync } from 'node:fs'
import { URL, fileURLToPath } from 'node:url'

// Run the production builder in a DOM for its canvas shadow mask, image
// decoding and fixture loader. Only immutable mesh and texture data leave it.
const root = fileURLToPath(new URL('../../', import.meta.url))
const server = await createServer({
  root,
  cacheDir: 'node_modules/.vite-native',
  configFile: false,
  server: { host: '127.0.0.1', port: 0, open: false, hmr: false },
})
let browser
try {
  await server.listen()
  browser = await chromium.launch(
    existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' },
  )
  const page = await browser.newPage()
  await page.route('**/native-export', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
  )
  await page.route('**/native-asset/*', async (route) => {
    const request = route.request()
    const name = new URL(request.url()).pathname.split('/').pop()
    if (!['hall', 'landscape', 'concrete', 'floor'].includes(name)) throw Error('Unexpected asset')
    const bytes = request.postDataBuffer()
    const part = Number(new URL(request.url()).searchParams.get('row'))
    writeFileSync(new URL('./out/' + name + '.bin', import.meta.url), bytes, {
      flag: part ? 'a' : 'w',
    })
    globalThis.console.log(name, bytes.length)
    await route.fulfill({ status: 204 })
  })
  await page.goto(new URL('native-export', server.resolvedUrls.local[0]).href)
  await page.evaluate(async () => {
    const T = await import('/node_modules/three/build/three.module.js')
    const { architecture } = await import('/showroom/halls/halls.js')
    const { hallLibrary } = await import('/showroom/halls/library.js')
    const maps = await hallLibrary('/halls/', new globalThis.AbortController().signal).get('alpine')
    const { room } = architecture('alpine', maps)
    async function save(name, body) {
      const res = await globalThis.fetch('/native-asset/' + name, { method: 'POST', body })
      if (!res.ok) throw Error(name)
    }
    async function texture(name, map, width, height) {
      const canvas = globalThis.document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(map.image, 0, 0, width, height)
      // Bound the transient Playwright protocol payload for the 8K panorama.
      for (let row = 0; row < height; row += 512)
        await save(
          name + '?row=' + row,
          ctx.getImageData(0, row, width, Math.min(512, height - row)).data,
        )
    }
    await texture('landscape', maps.sky, 8192, 3072)
    await texture('concrete', maps.stone.map, 1024, 1024)
    await texture('floor', maps.floor.map, 1024, 1024)
    const vertices = [],
      indices = []
    let base = 0,
      count = 0
    for (const mesh of room.children) {
      const g = mesh.geometry
      const { position, normal, color, uv } = g.attributes
      const type = mesh.isInstancedMesh
        ? 5
        : Number(mesh.material.customProgramCacheKey().split('-').pop())
      if (!Number.isFinite(type)) throw Error('Unknown hall material')
      const matrix = new T.Matrix4()
      const v = new T.Vector3()
      for (let k = 0; k < (mesh.isInstancedMesh ? mesh.count : 1); k++) {
        if (mesh.isInstancedMesh) mesh.getMatrixAt(k, matrix)
        const data = new Float32Array(position.count * 13)
        for (let i = 0; i < position.count; i++) {
          const offset = 13 * i
          v.fromBufferAttribute(position, i).applyMatrix4(matrix).toArray(data, offset)
          v.fromBufferAttribute(normal, i)
            .transformDirection(matrix)
            .toArray(data, offset + 3)
          if (color) v.fromBufferAttribute(color, i).toArray(data, offset + 6)
          else mesh.material.color.toArray(data, offset + 6)
          data[offset + 9] = uv.getX(i)
          data[offset + 10] = uv.getY(i)
          data[offset + 11] = type
          data[offset + 12] = mesh.material.emissive.r
        }
        const ids = Uint32Array.from(
          g.index?.array ?? { length: position.count },
          (_, i) => base + (g.index ? g.index.getX(i) : i),
        )
        vertices.push(data)
        indices.push(ids)
        count += ids.length
        base += position.count
      }
    }
    await save(
      'hall',
      new globalThis.Blob([new Uint32Array([0x324d5653, base, count]), ...vertices, ...indices]),
    )
  })
} finally {
  await browser?.close()
  await server.close()
}
