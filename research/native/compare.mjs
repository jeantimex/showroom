import './check.mjs'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath, URL } from 'node:url'
import { chromium } from 'playwright'
import { PNG } from 'pngjs'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('../../', import.meta.url))
const out = (name) => fileURLToPath(new URL('./out/' + name, import.meta.url))
const width = 1280,
  height = 720

// Use the same reference pixels for all renderers, including when one of
// them fails to render the expected paint colour.
function measure(native, web, select, expectedPixels) {
  let count = 0,
    error = 0
  const a = [0, 0, 0],
    b = [0, 0, 0]
  for (let i = 0; i < web.length; i += 4) {
    if (!select(i)) continue
    for (let c = 0; c < 3; c++) {
      a[c] += native[i + c]
      b[c] += web[i + c]
      error += Math.abs(native[i + c] - web[i + c])
    }
    count++
  }
  if (expectedPixels) assert.equal(count, expectedPixels, 'Incomplete reference region')
  else assert(count > 25000, 'Reference region missing')
  const rgb = (sum) => sum.map((x) => Math.round(x / count))
  return {
    pixels: count,
    native: rgb(a),
    web: rgb(b),
    mae: Number((error / (3 * count)).toFixed(2)),
  }
}

function patch(native, web, left, top, w, h) {
  return measure(
    native,
    web,
    (i) => {
      const x = (i / 4) % width,
        y = Math.floor(i / (4 * width))
      return x >= left && x < left + w && y >= top && y < top + h
    },
    w * h,
  )
}
function camera(name) {
  if (name === 'cabin') return { position: [2.45, 1.12, 0.48], target: [0, 0.84, 0.1], fov: 18 }
  if (name === 'hero') return { position: [4.65, 0.89, 5.3], target: [0, 0.58, 0.46], fov: 25 }
  const yaw = 0.76 + (name === 'rear' ? Math.PI : 0),
    radius = 7.05 * Math.cos(0.14)
  return {
    position: [radius * Math.sin(yaw), 0.68 + 7.05 * Math.sin(0.14), radius * Math.cos(yaw)],
    target: [0, 0.68, 0],
    fov: 27,
  }
}

const server = await createServer({
  root,
  cacheDir: 'node_modules/.vite-native-compare',
  server: { host: '127.0.0.1', port: 0, open: false, hmr: false },
})
let browser
try {
  await server.listen()
  browser = await chromium.launch({
    ...(existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' }),
    args: ['--mute-audio'],
  })
  const page = await browser.newPage({ viewport: { width, height } })
  const ready = () => page.waitForFunction(() => globalThis.__app?.settled)
  await page.goto(new URL('?capture&car=aventador&hall=alpine', server.resolvedUrls.local[0]).href)
  await ready()
  await page.waitForSelector('#loading', { state: 'detached' })
  await page.evaluate(() => {
    const sun = globalThis.document.querySelector('#sun')
    if (sun.getAttribute('aria-pressed') === 'true') sun.click()
  })
  await ready()
  const report = {}
  for (const name of ['hero', 'front', 'rear', 'cabin']) {
    await page.evaluate(
      (camera) => globalThis.__app.applyShot({ state: { id: 'inspect' }, camera }),
      camera(name),
    )
    await ready()
    const web = PNG.sync.read(await page.screenshot({ path: out('web-' + name + '.png') })).data
    const native = readFileSync(out(name + '.rgba'))
    assert.equal(web.length, native.length)
    if (name === 'cabin') {
      report[name] = { window: patch(native, web, 360, 310, 740, 125) }
      continue
    }
    report[name] = {
      floor: patch(native, web, 0, height - 100, width, 100),
      orange: measure(
        native,
        web,
        (i) => web[i] > 100 && web[i] > 1.65 * web[i + 1] && web[i + 1] > 1.2 * web[i + 2],
      ),
    }
    if (name === 'hero') {
      report[name].windshield = patch(native, web, 460, 264, 190, 38)
      // Separate the reflected sky on the hood from the shaded door pigment.
      report[name].hood = patch(native, web, 335, 336, 75, 28)
      report[name].door = patch(native, web, 790, 360, 107, 54)
    }
  }
  writeFileSync(out('comparison.json'), JSON.stringify(report, null, 2) + '\n')
  globalThis.console.log(report)
  for (const [name, regions] of Object.entries(report)) {
    if (name === 'cabin') {
      assert(regions.window.mae < 14, 'Side window differs from web')
      continue
    }
    if (name === 'hero') {
      assert(regions.windshield.mae < 13, 'Windshield differs from web')
      // The complete patch includes the bright reflected roof grid, which
      // falls outside the orange selection. Before tuning it measured 10.20.
      assert(regions.hood.mae < 10, 'Hood reflections differ from web')
      assert(regions.door.mae < 5, 'Door pigment differs from web')
    }
    assert(regions.floor.mae < 10, name + ' floor differs from web')
    assert(regions.orange.mae < 11, name + ' paint differs from web')
  }
} finally {
  await browser?.close()
  await server.close()
}
