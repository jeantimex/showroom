// Capture the actual production renderer after all subpixel samples have settled.
// Keep these reviewed README images separate from temporary regression captures.
import { chromium } from 'playwright'
import { preview } from 'vite'
import { mkdir } from 'node:fs/promises'

const aventadorCamera = { position: [4.65, 0.89, 5.3], target: [0, 0.58, 0.46], fov: 25 }
const shots = [
  {
    name: 'aventador-alpine',
    car: 'aventador',
    hall: 'alpine',
    camera: aventadorCamera,
  },
  {
    name: 'aventador-rosso-mars',
    car: 'aventador',
    hall: 'alpine',
    finish: 'Rosso Mars',
    camera: aventadorCamera,
  },
  {
    name: 'sf26-alpine',
    car: 'sf26',
    hall: 'alpine',
    camera: { position: [4.5, 1.57, 6.3], target: [0, 0.52, 0.36], fov: 24 },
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
// Keep the default command usable in a checkout without the optional models.
if (process.argv.includes('--licensed')) {
  const camera = { position: [3.7, 0.65, 5.7], target: [0, 0.58, 0.46], fov: 25 }
  shots.push(
    { name: 'chiron-alpine', car: 'bugatti', hall: 'alpine', camera },
    { name: 'chiron-garage', car: 'bugatti', hall: 'garage', camera },
    { name: 'chiron-lamps', car: 'bugatti', hall: 'alpine', view: 'detail' },
  )
}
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
  for (const { name, car, hall, finish, camera, view = 'overview', ui } of shots) {
    const url = new URL(server.resolvedUrls.local[0])
    url.search = new URLSearchParams({ car, hall, capture: '1' })
    await page.goto(url.href)
    await page.waitForFunction((h) => window.__app?.hall === h && window.__app.settled, hall)
    if ((await page.inputValue('#model')) !== car) throw Error('Unexpected model for ' + name)
    if (finish) await page.getByTitle(finish, { exact: true }).evaluate((button) => button.click())
    await page.evaluate(
      ({ camera, view, ui }) => {
        window.__app.applyShot({ state: { id: camera ? 'custom' : view }, camera })
        if (ui) {
          document
            .querySelectorAll('header,footer,.title')
            .forEach((el) => el.style.removeProperty('display'))
          document.body.classList.add('gallery')
        }
      },
      { camera, view, ui },
    )
    await page.waitForFunction(() => window.__app.settled)
    if (ui) await page.evaluate(() => document.fonts.ready.then(() => true))
    if (errors.length) throw new Error(errors.join('\n'))
    await page.screenshot({ path: 'docs/' + name + '.jpg', type: 'jpeg', quality: 93 })
    console.log(name)
  }
} finally {
  await browser?.close()
  await server.close()
}
