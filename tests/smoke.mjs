// Fail on external network requests and browser errors while exercising the main navigation and
// responsive layout.
import { chromium } from 'playwright'
import { base, snapshot } from './browser.mjs'
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
try {
  const p = await browser.newPage({ viewport: { width: 1200, height: 760 } })
  p.on('console', (m) => console.log(m.text().slice(0, 1400)))
  p.on('pageerror', (e) => {
    console.error(e)
    process.exitCode = 1
  })
  p.on('console', (m) => {
    if (m.type() === 'error' || m.text().includes('INVALID_OPERATION')) process.exitCode = 1
  })
  const origin = new URL(base).origin
  await p.route(/^https?:/, (route) => {
    const url = new URL(route.request().url())
    if (url.origin === origin) return route.continue()
    console.error('External dependency:', url.href)
    process.exitCode = 1
    return route.abort()
  })
  const model = p.waitForResponse((r) => r.url() === origin + '/models/model-y.glb' && r.ok())
  await Promise.all([p.goto(origin), model])
  console.log('Loaded local Model Y model')
  await p.waitForSelector('#loading', { state: 'detached', timeout: 18000 })
  await p.waitForTimeout(1600)
  await snapshot(p, 'screenshots/test.png')
  await p.getByText('Roof').click()
  await p.waitForTimeout(1450)
  await snapshot(p, 'screenshots/roof.png')
  await p.getByTitle('Ultra Red').click()
  await p.getByText('Detail').click()
  await p.waitForTimeout(1600)
  await snapshot(p, 'screenshots/closeup.png')
  if (await p.locator('#doors').isVisible()) throw Error('Unexpected door control on Model Y')
  await p.getByText('Rear').click()
  await p.waitForTimeout(2000)
  await snapshot(p, 'screenshots/rear.png')
  await p.setViewportSize({ width: 390, height: 844 })
  await p.getByText('Roof').click()
  await p.waitForTimeout(1450)
  await snapshot(p, 'screenshots/mobile-roof.png')
  await p.getByText('Overview').click()
  await p.waitForTimeout(1800)
  await snapshot(p, 'screenshots/mobile.png')
  await p.setViewportSize({ width: 1280, height: 720 })
  await p.getByText('Detail').click()
  await p.getByTitle('Night lighting').click()
  await p.waitForTimeout(1700)
  await snapshot(p, 'screenshots/detail.png')
  await p.locator('#lab').click()
  for (const id of ['boxes', 'coat', 'ao', 'mirror', 'lenses', 'emit'])
    await p.locator('#' + id).uncheck()
  await p.waitForTimeout(500)
  await snapshot(p, 'screenshots/lab.png')
  for (const id of ['boxes', 'coat', 'ao', 'mirror', 'lenses', 'emit'])
    await p.locator('#' + id).check()
  await p.keyboard.press('Escape')
  await p.getByText('Profile').click()
  await p.waitForTimeout(1200)
  await p.locator('#spin').click()
  await p.waitForTimeout(500)
} finally {
  await browser.close()
}
