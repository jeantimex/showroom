// Run against the local server with Playwright WebKit and Chrome installed.
// Check real pixels too. Forced dark mode can alter a chip without changing
// its computed styles, accessible label or the WebGL material.
import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright'
import { catalog } from './catalog.mjs'
import { base, pixels } from './browser.mjs'

for (const engine of [webkit, chromium]) {
  const browser = await engine.launch(engine === chromium ? { channel: 'chrome' } : {})
  try {
    const page = await browser.newPage({
      hasTouch: true,
      isMobile: true,
      viewport: { width: 393, height: 852 },
      reducedMotion: 'reduce',
    })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    const forced = engine === chromium
    if (forced) {
      const session = await page.context().newCDPSession(page)
      await session.send('Emulation.setAutoDarkModeOverride', { enabled: true })
    }
    const finishes = catalog.aventador.vehicle.finishes
    await page.goto(base + '?capture=1&car=aventador')
    const settle = () => page.waitForFunction(() => window.__app?.settled)
    await settle()
    await page.evaluate(() => {
      for (const el of document.querySelectorAll('footer,.title'))
        el.style.removeProperty('display')
    })
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme })
      for (const i of [3, 5]) {
        const [name, hex] = finishes[i]
        const { x, y, width, height } = await page.locator('#colors button').nth(i).boundingBox()
        const cx = Math.round(x + width / 2),
          cy = Math.round(y + height / 2)
        await page.touchscreen.tap(cx, cy + 6)
        await settle()
        assert.equal(await page.locator('#colors [aria-pressed=true]').getAttribute('title'), name)
        assert.equal(await page.textContent('#finish'), name)
        const colors = await page.evaluate(() => {
          const values = new Set()
          window.__app.scene.traverse(({ material }) => {
            if (material?.defines?.SHOWROOM_PAINT) values.add('#' + material.color.getHexString())
          })
          return [...values]
        })
        assert.deepEqual(colors, [hex])
        const image = await pixels(page)
        const pixel = (x, y) => image.data[(y * image.width + x) * 4 + 1]
        const label = await page.locator('#finish').boundingBox()
        for (const value of [
          pixel(cx, cy + 6),
          pixel(Math.round(label.x + 6), Math.round(label.y + label.height / 2)),
        ]) {
          assert(name === 'Bianco' ? value > 150 : value < 70, name + ' sample was ' + value)
        }
      }
    }
    assert.deepEqual(errors, [])
    console.log(engine.name(), 'Aventador swatches passed', forced ? 'with forced dark mode' : '')
  } finally {
    await browser.close()
  }
}
