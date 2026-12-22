// Match the front and rear photo framing. Measure the painted outer tips above
// the roofline, where reflections on the floor and lamps cannot affect the test.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { base, pixels } from './browser.mjs'

const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage()
  await page.goto(base + '?capture&car=aventador&hall=alpine')
  const settle = () => page.waitForFunction(() => window.__app?.settled)
  await settle()
  await page.waitForSelector('#loading', { state: 'detached' })
  await page.evaluate(() => {
    document.querySelector('#sun').click()
    document.querySelector('#doors').click()
  })
  await settle()
  const shots = [
    {
      name: 'front',
      width: 736,
      height: 542,
      z: 14,
      y: 0.99,
      fov: 11.8,
      tips: [102, 634],
      top: 115,
    },
    {
      name: 'rear',
      width: 640,
      height: 427,
      z: -7.6,
      y: 0.83,
      fov: 19.85,
      tips: [112, 529],
      top: 60,
    },
  ]
  for (const shot of shots) {
    const { name, width, height, tips, top } = shot
    await page.setViewportSize({ width, height })
    await page.evaluate(({ name, z, y, fov }) => {
      if (name === 'rear') document.querySelector('#colors button[title="Rosso Mars"]').click()
      window.__app.applyShot({
        state: { emit: true },
        camera: { position: [0, y + 0.03, z], target: [0, y, 0], fov },
      })
    }, shot)
    await settle()
    const { data } = await pixels(page, 'screenshots/aventador-' + name + '-test.png')
    // The tips can match while the panels still face sideways. Check each
    // painted flank between the shoulder crease and the mirror separately.
    if (name === 'front') {
      for (const left of [90, width - 180]) {
        let paint = 0
        for (let y = 200; y < 265; y++) {
          for (let x = left; x < left + 90; x++) {
            const i = (y * width + x) * 4
            if (data[i] > 100 && data[i] > 1.6 * Math.max(data[i + 1], data[i + 2])) paint++
          }
        }
        assert(paint > 3200, 'Door facing edge-on at x=' + left + ', paint pixels=' + paint)
      }
    }
    for (const tip of tips) {
      let count = 0
      for (let y = top - 14; y < top + 24; y++) {
        for (let x = tip - 16; x <= tip + 16; x++) {
          const i = (y * width + x) * 4
          if (data[i] > 35 && data[i] > 1.6 * Math.max(data[i + 1], data[i + 2])) count++
        }
      }
      assert(count > 65, name + ' missing raised door near x=' + tip + ', red pixels=' + count)
    }
  }
} finally {
  await browser.close()
}
