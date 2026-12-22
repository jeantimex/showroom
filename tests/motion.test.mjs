import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const server = await createServer({ server: { host: '127.0.0.1', port: 5192, open: false } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ channel: 'chrome' })
  const p = await browser.newPage({
    viewport: { width: 1200, height: 840 },
    reducedMotion: 'no-preference',
  })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await p.goto(new URL('research/motion/', server.resolvedUrls.local[0]).href)
  await p.waitForFunction(() => window.lab?.viewer.settled)
  const samples = await p.evaluate(async () => {
    const { fixture } = await import('/research/motion/fixture.js')
    return fixture(document.createElement('canvas'))
  })
  for (const [key, data] of Object.entries(samples)) {
    const [dx, dy] = { object: [-4, 2], cameraOnly: [2, 1], fractional: [-0.25, 0] }[key] ?? [0, 0]
    const expected = [dx, dy, key === 'background' ? 8 : 4, 1]
    assert(
      data.every((x, i) => Math.abs(x - expected[i]) < 0.01),
      key + ' ' + data,
    )
  }
  console.log('Camera, object, occlusion, idle, reset and resize passed', samples)
  async function fraction() {
    return p.evaluate(() => {
      const { width, height } = document.querySelector('#vectors')
      const pixels = window.lab.pass.read(0, 0, width, height)
      let moving = 0
      for (let i = 0; i < pixels.length; i += 4) {
        const speed = Math.hypot(pixels[i], pixels[i + 1])
        if (!Number.isFinite(speed)) throw Error('Invalid vector')
        if (speed > 0.001) moving++
      }
      return moving / (width * height)
    })
  }
  assert.equal(await fraction(), 0)
  for (const action of ['doors', 'orbit']) {
    await p.click('#' + action)
    // Freeze during motion, even on slower GPUs.
    await p.waitForFunction(() => document.querySelector('#status').value === 'Live')
    await p.evaluate(
      () =>
        new Promise((resolve) => {
          let frames = 0
          function tick() {
            if (++frames === 5) resolve()
            else requestAnimationFrame(tick)
          }
          requestAnimationFrame(tick)
        }),
    )
    await p.click('#hold')
    const n = await fraction()
    console.log(action, n)
    if (action === 'doors') assert(n > 0.002 && n < 0.15)
    else assert(n > 0.75)
    if (process.argv.includes('--save-images'))
      await p.screenshot({ path: 'screenshots/research-' + action + '.png' })
    await p.click('#reset')
    await p.waitForFunction(() => window.lab.viewer.settled)
    assert.equal(await fraction(), 0)
  }
  await p.setViewportSize({ width: 390, height: 844 })
  await p.waitForFunction(() => {
    const color = document.querySelector('#beauty')
    const motion = document.querySelector('#vectors')
    return (
      color.width < 390 &&
      color.width === motion.width &&
      color.height === motion.height &&
      window.lab.viewer.settled
    )
  })
  assert.equal(await fraction(), 0)
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server.close()
}
