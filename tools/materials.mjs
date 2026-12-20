// Capture matching Lamborghini views for manual material comparisons. This explicit tool writes
// to the ignored screenshots directory.
import { chromium } from 'playwright'
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const p = await browser.newPage({ viewport: { width: 1100, height: 680 } })
  p.on('pageerror', (e) => {
    console.error(e)
    process.exitCode = 1
  })
  p.on('console', (m) => {
    if (m.type() === 'error') {
      console.error(m.text().slice(0, 800))
      process.exitCode = 1
    }
  })
  for (const id of ['aventador', 'centenario']) {
    await p.goto((process.env.SHOWROOM_URL || 'http://localhost:5173/') + '?capture=1&car=' + id)
    await p.waitForFunction(() => window.__app?.settled)
    for (const view of ['overview', 'detail', 'rear']) {
      await p.evaluate(
        (view) => window.__app.applyShot({ state: { id: view, night: false } }),
        view,
      )
      await p.waitForFunction(() => window.__app.settled)
      await p.screenshot({ path: 'screenshots/' + id + '-' + view + '-current.png' })
    }
  }
} finally {
  await browser.close()
}
