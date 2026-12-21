import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { base, pixels } from './browser.mjs'
import { hasGarage } from './demo-assets.mjs'

// Display RGB for gray and satin white at the upper face of each sphere.
// A common target per room allows small changes from spatial lighting and GPU filtering.
const references = {
  alpine: {
    day: [
      [85, 94, 106],
      [183, 196, 213],
    ],
    night: [
      [96, 104, 116],
      [207, 216, 226],
    ],
  },
  rotunda: {
    day: [
      [91, 90, 91],
      [192, 191, 193],
    ],
    night: [
      [66, 59, 54],
      [158, 145, 131],
    ],
  },
  vector: {
    day: [
      [66, 65, 84],
      [148, 144, 172],
    ],
    night: [
      [72, 72, 96],
      [169, 165, 193],
    ],
  },
  garage: {
    day: [
      [70, 75, 80],
      [156, 163, 171],
    ],
    night: [
      [59, 61, 65],
      [144, 144, 145],
    ],
  },
}

function patch({ data, width }, x, y) {
  const rgb = [0, 0, 0]
  for (let j = y - 9; j <= y + 9; j++)
    for (let i = x - 9; i <= x + 9; i++)
      for (let c = 0; c < 3; c++) rgb[c] += data[4 * (j * width + i) + c] / 361
  return rgb.map(Math.round)
}
function difference(a, b) {
  return Math.max(...a.map((v, i) => Math.abs(v - b[i])))
}

// Chrome should resolve both dark surroundings and bright fixtures. Inspect
// a disk inside the silhouette to avoid counting lights in the background.
function chrome({ data, width }, x, y, name) {
  let bright = 0,
    dark = 0,
    cyan = 0,
    pink = 0
  for (let j = -80; j <= 80; j++)
    for (let i = -80; i <= 80; i++) {
      if (i * i + j * j > 6400) continue
      const k = 4 * ((y + j) * width + x + i)
      const r = data[k],
        g = data[k + 1],
        b = data[k + 2]
      if (Math.max(r, g, b) > 220) bright++
      if (Math.max(r, g, b) < 60) dark++
      if (b > 180 && g > 130 && r < 145) cyan++
      if (r > 180 && g < 145 && b > 50) pink++
    }
  assert(bright > 80 && dark > 80, name + ' lost chrome contrast')
  if (name.startsWith('vector')) assert(cyan > 20 && pink > 20, name + ' lost neon reflections')
}

const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1080, height: 960 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.goto(base + 'tests/calibration.html')
  await page.addStyleTag({ content: 'canvas{width:960px;height:540px}' })
  const ready = () =>
    page.waitForFunction(() => document.querySelector('output').textContent === 'Ready')
  await ready()
  const canvas = page.locator('canvas')
  async function select(id, value) {
    if ((await page.inputValue('#' + id)) === value) return
    await page.selectOption('#' + id, value)
    await ready()
  }
  const rooms = ['alpine', 'rotunda', 'vector', ...(hasGarage ? ['garage'] : [])]
  for (const room of rooms) {
    await select('room', room)
    for (const light of ['day', 'night']) {
      await select('light', light)
      for (const finish of ['gray', 'white', 'chrome']) {
        await select('finish', finish)
        const name = [room, light, finish].join('-')
        const frame = await pixels(
          page,
          'screenshots/calibration-' + name + '.png',
          await canvas.boundingBox(),
        )
        const readings = []
        for (const x of [173, 480, 787]) {
          const label = name + ' at x=' + x
          if (finish === 'chrome') chrome(frame, x, 270, label)
          else {
            const sample = patch(frame, x, 228)
            const expected = references[room][light][finish === 'gray' ? 0 : 1]
            assert(
              difference(sample, expected) <= 10,
              label + ' RGB ' + sample + ' expected near ' + expected,
            )
            readings.push(sample.join('/'))
          }
        }
        console.log(name, ...readings)
      }
    }
  }

  // A real finish change should affect the car while leaving the distant wall alone.
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto(base + '?capture=1&car=model-y&hall=alpine')
  const settle = (room) =>
    page.waitForFunction((h) => window.__app?.hall === h && window.__app.settled, room)
  await settle('alpine')
  await page.evaluate(() =>
    window.__app.applyShot({
      state: { id: 'calibration' },
      camera: { position: [5.3, 1.48, 6.8], target: [0, 0.78, 0], fov: 26 },
    }),
  )
  for (const room of rooms) {
    // Capture mode hides the header and its hall selector.
    await page.selectOption('#hall', room, { force: true })
    await settle(room)
    const frames = []
    for (const paint of ['Pearl White Multi-Coat', 'Solid Black']) {
      await page.evaluate(
        (title) => document.querySelector('#colors [title="' + title + '"]').click(),
        paint,
      )
      await settle(room)
      frames.push(await pixels(page))
    }
    const delta = (x, y) => difference(...frames.map((frame) => patch(frame, x, y)))
    assert(delta(385, 364) > 30, room + ' finish did not change')
    assert(delta(120, 300) < 4 && delta(1160, 300) < 4, room + ' background changed with paint')
    console.log(room, 'paint exposure passed')
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
