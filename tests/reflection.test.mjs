// Compare the moving floor pass and its full-detail refresh at identical poses.
// Surfaces use real viewer controls. No changes to production shaders are needed.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { base } from './browser.mjs'
import { hasGarage } from './demo-assets.mjs'

const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  const hall = hasGarage ? 'garage' : 'alpine'
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  for (const car of ['model-y', 'sf26', 'aventador']) {
    await page.goto(base + '?capture=1&car=' + car + '&hall=' + hall)
    await page.waitForFunction((h) => window.__app?.hall === h && window.__app.settled, hall)
    const results = await page.evaluate(async (car) => {
      const app = window.__app
      const floor = app.scene.children.find((o) => o.isReflector)
      const draw = floor.onBeforeRender
      const frame = () => new Promise(requestAnimationFrame)
      const rows = []
      let gl, timer
      floor.onBeforeRender = function (renderer, ...args) {
        if (!gl) {
          gl = renderer.getContext()
          timer = gl.getExtension('EXT_disjoint_timer_query_webgl2')
          renderer.info.autoReset = false
        }
        const stats = renderer.info.render
        const { calls, triangles } = stats
        const q = timer && gl.createQuery()
        if (q) gl.beginQuery(timer.TIME_ELAPSED_EXT, q)
        draw.call(this, renderer, ...args)
        if (q) gl.endQuery(timer.TIME_ELAPSED_EXT)
        if (stats.calls > calls)
          rows.push({ q, calls: stats.calls - calls, triangles: stats.triangles - triangles })
        else if (q) gl.deleteQuery(q)
      }
      const pose = (a) =>
        app.applyShot({
          state: { id: 'orbit-test' },
          camera: {
            position: [8.6 * Math.sin(a), 1.48, 8.6 * Math.cos(a)],
            target: [0, car === 'sf26' ? 0.5 : 0.78, 0],
            fov: 26,
          },
        })
      pose(0.5)
      await frame()
      const baseline = rows[0].triangles
      const fast = document.querySelector('#fastReflections')
      if (fast.checked) throw Error('Fast floor reflections must start unchecked')
      fast.click()
      const start = performance.now()
      while (rows.at(-1).triangles === baseline && performance.now() - start < 6000) {
        pose(0.501)
        await frame()
      }
      const warmup = rows.length
      const pairs = []
      while (!app.settled) await frame()
      for (let i = 0; i < 100; i++) {
        pose(0.5 + 0.005 * i)
        await frame()
        const original = rows.at(-1)
        // Repeat this exact pose as a second dirty frame, then release it.
        pose(0.5 + 0.005 * i)
        await frame()
        const moving = rows.at(-1)
        await frame()
        const still = rows.at(-1)
        await frame()
        if (i >= 10) pairs.push([moving, still, original])
      }
      while (!app.settled) await frame()
      fast.click()
      while (!app.settled) await frame()
      pose(0.5)
      await frame()
      pose(0.5)
      await frame()
      if (rows.at(-1).triangles !== baseline) throw Error('Full detail did not return on uncheck')
      floor.onBeforeRender = draw
      const valid = timer && !gl.getParameter(timer.GPU_DISJOINT_EXT)
      function summarize(i) {
        const frames = pairs.map((p) => p[i])
        const times = valid
          ? frames
              .filter((f) => gl.getQueryParameter(f.q, gl.QUERY_RESULT_AVAILABLE))
              .map((f) => gl.getQueryParameter(f.q, gl.QUERY_RESULT) / 1e6)
              .sort((a, b) => a - b)
          : []
        return {
          triangles: frames[0].triangles,
          calls: frames[0].calls,
          samples: times.length,
          median: times[Math.floor(times.length * 0.5)],
          p95: times[Math.floor(times.length * 0.95)],
        }
      }
      const summary = {
        warmup,
        moving: summarize(0),
        still: summarize(1),
        restored: pairs.every(
          ([m, s, o]) => m.triangles < s.triangles && s.triangles === o.triangles,
        ),
      }
      for (const { q } of rows) if (q) gl.deleteQuery(q)
      return summary
    }, car)
    console.log(car, hall, results)
    assert(results.restored, car + ' did not reduce and restore reflected geometry')
    assert.deepEqual(errors, [])
  }
} finally {
  await browser.close()
}
