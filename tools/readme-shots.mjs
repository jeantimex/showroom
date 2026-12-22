// Capture the actual production renderer after all subpixel samples have settled.
// Keep these reviewed README images separate from temporary regression captures.
import { chromium } from 'playwright'
import { preview } from 'vite'
import { mkdir } from 'node:fs/promises'

const shots = [
  {
    name: 'aventador-doors',
    car: 'aventador',
    hall: 'alpine',
    doors: true,
    camera: { position: [4.3, 1.22, 5.8], target: [0, 0.94, 0.38], fov: 24 },
  },
  {
    name: 'centenario-doors',
    car: 'centenario',
    hall: 'vector',
    finish: 'Bianco',
    doors: true,
    camera: { position: [-5.3, 1.48, 5.8], target: [0, 0.86, 0.34], fov: 23 },
  },
  {
    name: 'aventador-alpine-hero',
    car: 'aventador',
    hall: 'alpine',
    doors: true,
    camera: { position: [4.65, 0.89, 5.3], target: [0, 0.84, 0.46], fov: 25 },
  },
  {
    name: 'aventador-rosso-mars',
    car: 'aventador',
    hall: 'alpine',
    finish: 'Rosso Mars',
    camera: { position: [-5, 1.45, -4.5], target: [0, 0.61, -0.22], fov: 27 },
  },
  {
    name: 'sf26-alpine',
    car: 'sf26',
    hall: 'alpine',
    camera: { position: [4, 6.8, 1.3], target: [0, 0.28, 0], fov: 27 },
  },
  {
    name: 'centenario-rotunda',
    car: 'centenario',
    hall: 'rotunda',
    camera: { position: [-3.3, 3.35, -5.75], target: [0, 0.6, -0.29], fov: 28 },
  },
  {
    name: 'model-y-tunnel',
    car: 'model-y',
    hall: 'vector',
    camera: { position: [0, 0.77, 7.6], target: [0, 0.94, 0.35], fov: 30 },
  },
  {
    name: 'aventador-wheel',
    car: 'aventador',
    hall: 'alpine',
    camera: { position: [2.45, 0.53, 2.12], target: [0.9, 0.37, 1.24], fov: 31 },
  },
  {
    name: 'model-y-front',
    car: 'model-y',
    hall: 'alpine',
    camera: { position: [4.6, 1.15, 5.6], target: [0, 0.72, 0.2], fov: 26 },
  },
  {
    name: 'model-y-rear',
    car: 'model-y',
    hall: 'alpine',
    camera: { position: [-4.9, 1.5, -5.0], target: [0, 0.75, -0.2], fov: 27 },
  },
  {
    name: 'model-y-profile',
    car: 'model-y',
    hall: 'alpine',
    camera: { position: [7.6, 1.05, 0.2], target: [0, 0.78, 0], fov: 27 },
  },
  {
    name: 'sf26-front',
    car: 'sf26',
    hall: 'alpine',
    camera: { position: [4.4, 1.0, 5.8], target: [0, 0.48, 0.2], fov: 26 },
  },
  {
    name: 'sf26-rear',
    car: 'sf26',
    hall: 'alpine',
    camera: { position: [-4.3, 1.35, -5.4], target: [0, 0.5, -0.2], fov: 27 },
  },
  {
    name: 'sf26-cockpit',
    car: 'sf26',
    hall: 'alpine',
    camera: { position: [2.6, 1.7, 2.6], target: [0, 0.55, 0.2], fov: 34 },
  },
  { name: 'showroom-controls', car: 'aventador', hall: 'alpine', view: 'profile', ui: true },
]
// Keep the default command usable in a checkout without the optional models.
if (process.argv.includes('--licensed')) {
  const camera = { position: [3.7, 0.65, 5.7], target: [0, 0.58, 0.46], fov: 25 }
  shots.push(
    {
      name: 'chiron-alpine',
      car: 'bugatti',
      hall: 'alpine',
      camera: { position: [-6.9, 1.45, 1.7], target: [0, 0.64, 0], fov: 26 },
    },
    { name: 'chiron-garage', car: 'bugatti', hall: 'garage', camera },
    {
      name: 'model-y-garage',
      car: 'model-y',
      hall: 'garage',
      camera: { position: [4.2, 0.85, 5.8], target: [0, 0.75, 0.3], fov: 27 },
    },
    {
      name: 'sf26-garage',
      car: 'sf26',
      hall: 'garage',
      camera: { position: [3.9, 0.75, 5.9], target: [0, 0.48, 0.3], fov: 27 },
    },
    { name: 'chiron-lamps', car: 'bugatti', hall: 'alpine', view: 'detail' },
  )
}
await mkdir('docs/alpine', { recursive: true })
const server = await preview({ preview: { host: '127.0.0.1', open: false } })
let browser
try {
  browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (!r.ok() && r.status() >= 400) errors.push(r.url())
  })
  for (const { name, car, hall, finish, camera, view = 'overview', ui, doors } of shots) {
    if (process.argv.includes('--doors') && !doors) continue
    const url = new URL(server.resolvedUrls.local[0])
    url.search = new URLSearchParams({ car, hall, capture: '1' })
    await page.goto(url.href)
    await page.waitForFunction((h) => window.__app?.hall === h && window.__app.settled, hall)
    if ((await page.inputValue('#model')) !== car) throw Error('Unexpected model for ' + name)
    if (finish) await page.getByTitle(finish, { exact: true }).evaluate((button) => button.click())
    if (doors) {
      await page.locator('#doors').evaluate((button) => button.click())
      if ((await page.getAttribute('#doors', 'aria-pressed')) !== 'true')
        throw Error('Doors did not open for ' + name)
    }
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
    if (ui) {
      await page.evaluate(() => document.fonts.ready.then(() => true))
      await page.click('#music')
      await page.waitForFunction(
        () =>
          document.querySelector('#soundtrack').currentTime > 2 &&
          !document.querySelector('#spectrum').hidden,
      )
    }
    if (errors.length) throw new Error(errors.join('\n'))
    const folder = hall === 'alpine' ? 'docs/alpine/' : 'docs/'
    await page.screenshot({ path: folder + name + '.jpg', type: 'jpeg', quality: 93 })
    console.log(name)
  }
} finally {
  await browser?.close()
  await server.close()
}
