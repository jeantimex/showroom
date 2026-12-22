// Fail on external network requests and browser errors while exercising the main navigation and
// responsive layout.
import { catalog } from './catalog.mjs'
import { hasGarage } from './demo-assets.mjs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { base, snapshot } from './browser.mjs'
const browser = await chromium.launch({
  channel: 'chrome',
  args: [
    '--enable-unsafe-swiftshader',
    '--mute-audio',
    '--autoplay-policy=document-user-activation-required',
  ],
})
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
  const count = Object.keys(catalog).length
  const model = p.waitForResponse(
    (r) => r.url() === new URL('models/aventador-lp700.glb', base).href && r.ok(),
  )
  // Playwright queries can unlock autoplay. Observe the automatic reveal
  // before making any queries that could count as user activation.
  await p.addInitScript(() => {
    const observer = new MutationObserver(() => {
      const audio = document.querySelector('#soundtrack[data-track]')
      if (audio && !document.querySelector('#loading')) {
        observer.disconnect()
        console.log('Showroom opened automatically')
      }
    })
    observer.observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-track'],
    })
  })
  const entrance = p.waitForEvent('console', {
    predicate: (m) => m.text() === 'Showroom opened automatically',
    timeout: 18000,
  })
  await Promise.all([p.goto(base), model, entrance])
  assert.equal(await p.locator('#loading, .load-enter').count(), 0)
  assert.ok(await p.locator('#soundtrack').evaluate((audio) => audio.paused))
  // Even when the browser blocks sound, request playback before any interaction.
  assert.equal(await p.getAttribute('#soundtrack', 'data-track'), 'alpine-hall.mp3')
  assert.equal(await p.inputValue('#model'), 'aventador')
  assert.equal(await p.locator('#model option').first().getAttribute('value'), 'aventador')
  // The landing scene is Alpine Hall on a sunny day.
  assert.equal(await p.getAttribute('#sun', 'aria-pressed'), 'true')
  assert.equal(await p.inputValue('#hall'), 'alpine')
  assert.ok(await p.locator('body.alpine').count())
  const doors = p.getByRole('button', { name: 'Scissor doors' })
  assert(await p.locator('#viewer-tools #doors + #emit').isVisible())
  await doors.click()
  assert.equal(await doors.getAttribute('aria-pressed'), 'true')
  assert.equal(await doors.getAttribute('title'), 'Close doors')
  await doors.click()
  assert.equal(await doors.getAttribute('aria-pressed'), 'false')
  const canonical = 'https://jeantimex.github.io/showroom/'
  assert.equal(await p.getAttribute('link[rel=canonical]', 'href'), canonical)
  assert.equal(
    JSON.parse(await p.locator('script[type="application/ld+json"]').textContent()).url,
    canonical,
  )
  assert.equal(await p.getAttribute('.links a', 'href'), 'https://github.com/jeantimex/showroom')
  assert.ok(await p.locator('.links img').evaluate((img) => img.naturalWidth > 0))
  await p.getByRole('button', { name: 'About the showroom' }).click()
  assert.equal(await p.locator('#asset-credits li').count(), count)
  assert.equal(await p.locator('#asset-credits a').count(), 2 * count)
  for (const path of ['LICENSE.txt', 'ASSETS.md.txt', 'THIRD_PARTY_NOTICES.md.txt']) {
    const response = await p.request.get(new URL(path, base).href)
    assert.ok(response.ok() && (await response.text()).includes('MIT'), path)
  }
  await p.keyboard.press('Escape')
  console.log('Loaded', await p.inputValue('#model'), 'in Alpine Hall')
  const music = p.locator('#music')
  const playing = (file) =>
    p.waitForFunction((track) => {
      const audio = document.querySelector('#soundtrack')
      return (
        audio.dataset.track === track + '.mp3' &&
        !audio.paused &&
        audio.currentTime > 0 &&
        !document.querySelector('#spectrum').hidden
      )
    }, file)
  assert.equal(await music.getAttribute('aria-pressed'), 'true')
  await playing('alpine-hall')
  for (const [hall, file] of [
    ['rotunda', 'oak-rotunda'],
    ['vector', 'light-tunnel'],
    ...(hasGarage ? [['garage', 'underground']] : []),
    ['alpine', 'alpine-hall'],
  ]) {
    const room = ['alpine', 'rotunda', 'vector', 'garage'].indexOf(hall) + 1
    await p.keyboard.type('r' + room)
    assert.equal(await p.inputValue('#hall'), hall)
    await playing(file)
    await p.waitForSelector('#loading', { state: 'detached' })
    // Only Alpine has a roof open to the sun.
    assert.equal(await p.locator('#sun').isVisible(), hall === 'alpine')
  }
  await music.click()
  await p.waitForSelector('#spectrum.releasing:visible')
  await music.click()
  await playing('alpine-hall')
  await p.locator('#sun').click()
  assert.equal(await p.getAttribute('#sun', 'aria-pressed'), 'false')
  // Keep the Model Y paint and door checks independent of the landing defaults.
  // A vehicle selection supersedes an in-flight room transition.
  await p.selectOption('#hall', 'rotunda')
  assert.equal(await p.getAttribute('#loading', 'data-mode'), 'hall')
  await p.selectOption('#hall', 'alpine')
  await p.evaluate(() => document.activeElement.blur())
  await p.keyboard.type('v2')
  assert.equal(await p.inputValue('#model'), 'model-y')
  assert.equal(await p.getAttribute('#loading', 'data-mode'), 'vehicle')
  await p.waitForSelector('#loading', { state: 'detached', timeout: 18000 })
  // The weather survives a car change.
  assert.equal(await p.getAttribute('#sun', 'aria-pressed'), 'false')
  await p.locator('#sun').click()
  assert.equal(await p.getAttribute('#sun', 'aria-pressed'), 'true')
  await p.waitForTimeout(1600)
  await snapshot(p, 'screenshots/test.png')
  await p.getByText('Roof').click()
  await p.waitForTimeout(1450)
  await snapshot(p, 'screenshots/roof.png')
  await p.keyboard.type('c2')
  assert.equal(await p.locator('#finish').textContent(), 'Ultra Red')
  assert.equal(await p.getByText('Roof').getAttribute('aria-pressed'), 'true')
  await p.getByText('Detail').click()
  await p.waitForTimeout(1600)
  await snapshot(p, 'screenshots/closeup.png')
  if (await p.locator('#doors').isVisible()) throw Error('Unexpected door control on Model Y')
  await p.getByText('Rear').click()
  await p.waitForTimeout(2000)
  await snapshot(p, 'screenshots/rear.png')
  // Every frame shown during a resize must contain the scene, not a cleared canvas.
  const darkest = await p.evaluate(async () => {
    const canvas = document.querySelector('body > canvas')
    const sample = Object.assign(document.createElement('canvas'), { width: 16, height: 9 })
    const context = sample.getContext('2d', { willReadFrequently: true })
    const levels = []
    const observer = new ResizeObserver(() => {
      context.clearRect(0, 0, 16, 9)
      context.drawImage(canvas, 0, 0, 16, 9)
      const { data } = context.getImageData(0, 0, 16, 9)
      levels.push(data.reduce((sum, n, i) => sum + (i % 4 === 3 ? 0 : n), 0) / (16 * 9 * 3))
    })
    const frame = () => new Promise(requestAnimationFrame)
    const width = canvas.clientWidth
    observer.observe(canvas)
    await frame()
    await frame()
    levels.length = 0
    for (let i = 1; i <= 8; i++) {
      canvas.style.width = width - i * 12 + 'px'
      await frame()
    }
    await frame()
    observer.disconnect()
    canvas.style.removeProperty('width')
    return levels.length >= 7 ? Math.min(...levels) : -1
  })
  assert.ok(darkest > 20, 'Blank canvas while resizing: ' + darkest)
  for (const viewport of [
    { width: 393, height: 659 },
    { width: 734, height: 343 },
  ]) {
    await p.setViewportSize(viewport)
    // Step through every view with the arrows. The strip must follow, and both
    // ends must wrap around.
    const current = () => p.locator('#views [aria-pressed=true]').textContent()
    const centred = () =>
      p.waitForFunction(() => {
        const views = document.querySelector('#views')
        const strip = views.getBoundingClientRect()
        const view = views.querySelector('[aria-pressed=true]').getBoundingClientRect()
        const offset = (view.left + view.right - strip.left - strip.right) / 2
        const atStart = views.scrollLeft < 1
        const atEnd = views.scrollWidth - views.clientWidth - views.scrollLeft < 2
        // Views near either end stop at the edge of the strip.
        return (
          view.left >= strip.left - 1 &&
          view.right <= strip.right + 1 &&
          (Math.abs(offset) < 2 || (atStart && offset < 0) || (atEnd && offset > 0))
        )
      })
    await p.locator('#views').getByRole('button', { name: 'Overview' }).click()
    const order = await p.locator('#views button').allTextContents()
    assert.equal(order.length, 10)
    for (const name of [...order.slice(1), order[0]]) {
      await p.click('#next-view')
      assert.equal(await current(), name)
      await centred()
    }
    await p.click('#previous-view')
    assert.equal(await current(), order.at(-1))
    await centred()
    await p.locator('#views').getByRole('button', { name: 'Front wheel' }).click()
    assert.equal(await current(), 'Front wheel')
    await p.click('#tool-toggle')
    await p.click('#sun')
    assert.equal(await p.getAttribute('#sun', 'aria-pressed'), 'false')
    assert(await p.isVisible('#viewer-tools:popover-open'))
    await p.click('#sun')
    assert.equal(await p.getAttribute('#sun', 'aria-pressed'), 'true')
    await music.click()
    if (viewport.width === 393) {
      await p.waitForFunction(
        () =>
          document.querySelector('#soundtrack').paused &&
          document.querySelector('#spectrum').hidden,
      )
    } else await playing('alpine-hall')
    await p.click('#tool-toggle')
    await p.click('#lab')
    await p.waitForSelector('#effects:popover-open')
    await p.keyboard.press('Escape')
    assert(await p.locator('#viewer-tools').isHidden())
    const layout = await p.evaluate(() => {
      const rect = (selector) => document.querySelector(selector).getBoundingClientRect()
      return (
        rect('.selectors').right <= rect('#tool-toggle').left &&
        rect('#colors').bottom <= rect('nav').top &&
        rect('nav').bottom <= innerHeight
      )
    })
    assert(layout, 'Overlapping controls at width ' + viewport.width)
  }
  await p.setViewportSize({ width: 390, height: 844 })
  await p.getByText('Roof').click()
  await p.waitForTimeout(1450)
  await snapshot(p, 'screenshots/mobile-roof.png')
  await p.getByText('Overview').click()
  await p.waitForTimeout(1800)
  await snapshot(p, 'screenshots/mobile.png')
  await p.setViewportSize({ width: 1280, height: 720 })
  await p.getByText('Detail').click()
  const lamps = p.getByTitle('Vehicle lights')
  await lamps.click()
  assert.equal(await lamps.getAttribute('aria-pressed'), 'false')
  await lamps.click()
  assert.equal(await lamps.getAttribute('aria-pressed'), 'true')
  await p.waitForTimeout(1700)
  await snapshot(p, 'screenshots/detail.png')
  await p.locator('#lab').click()
  const fast = p.getByRole('checkbox', { name: 'Fast floor reflections' })
  assert.equal(await fast.isChecked(), false)
  await fast.check()
  for (const id of ['boxes', 'coat', 'ao', 'mirror', 'lenses']) await p.locator('#' + id).uncheck()
  assert.ok(await fast.isDisabled())
  await p.waitForTimeout(500)
  await snapshot(p, 'screenshots/lab.png')
  for (const id of ['boxes', 'coat', 'ao', 'mirror', 'lenses']) await p.locator('#' + id).check()
  assert.ok(await fast.isEnabled())
  assert.ok(await fast.isChecked())
  await fast.uncheck()
  await p.keyboard.press('Escape')
  await p.getByText('Profile').click()
  await p.waitForTimeout(1200)
  await p.locator('#spin').click()
  await p.waitForTimeout(500)
} finally {
  await browser.close()
}
