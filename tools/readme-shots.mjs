// Capture the actual production renderer after all subpixel samples have settled.
// Keep these reviewed README images separate from temporary regression captures.
import { chromium } from 'playwright'
import { preview } from 'vite'
import { mkdir } from 'node:fs/promises'

const shots = [
  {
    name: 'aventador-alpine',
    car: 'aventador',
    hall: 'alpine',
    camera: { position: [4.65, 0.89, 5.3], target: [0, 0.58, 0.46], fov: 25 },
  },
  {
    name: 'sf26-alpine',
    car: 'sf26',
    hall: 'alpine',
    camera: { position: [4.5, 1.57, 6.3], target: [0, 0.52, 0.36], fov: 24 },
  },
  {
    name: 'db5-alpine',
    car: 'db5',
    hall: 'alpine',
    camera: { position: [3.8, 1.12, 5.6], target: [0, 0.64, 0.38], fov: 25 },
  },
  {
    name: 'centenario-rotunda',
    car: 'centenario',
    hall: 'rotunda',
    camera: { position: [-4.25, 1, 5.65], target: [0, 0.78, 0.24], fov: 30 },
  },
  {
    name: 'model-y-tunnel',
    car: 'model-y',
    hall: 'vector',
    night: true,
    camera: { position: [3.4, 0.96, 6.3], target: [0, 0.89, 0.35], fov: 33 },
  },
  {
    name: 'aventador-wheel',
    car: 'aventador',
    hall: 'alpine',
    camera: { position: [2.45, 0.53, 2.12], target: [0.9, 0.37, 1.24], fov: 31 },
  },
  { name: 'showroom-controls', car: 'aventador', hall: 'alpine', ui: true },
]
await mkdir('docs', { recursive: true })
const server = await preview({ preview: { host: '127.0.0.1', open: false } })
let browser
try {
  browser = await chromium.launch({ channel: 'chrome' })
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (!r.ok() && r.status() >= 400) errors.push(r.url())
  })
  for (const { name, car, hall, camera, view = 'overview', night = false, ui } of shots) {
    const url = new URL(server.resolvedUrls.local[0])
    url.search = new URLSearchParams({ car, hall, capture: '1' })
    await page.goto(url.href)
    await page.waitForFunction((h) => window.__app?.hall === h && window.__app.settled, hall)
    await page.evaluate(
      ({ camera, view, night, ui }) => {
        window.__app.applyShot({ state: { id: camera ? 'custom' : view, night }, camera })
        if (ui) {
          document
            .querySelectorAll('header,footer,.title')
            .forEach((el) => el.style.removeProperty('display'))
          document.body.classList.add('gallery')
        }
      },
      { camera, view, night, ui },
    )
    await page.waitForFunction(() => window.__app.settled)
    if (errors.length) throw new Error(errors.join('\n'))
    await page.screenshot({ path: 'docs/' + name + '.jpg', type: 'jpeg', quality: 93 })
    console.log(name)
  }
} finally {
  await browser?.close()
  await server.close()
}
