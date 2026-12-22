// Check lighting, reflection stability and input behavior in real browser frames after the
// requested room has loaded.
import { chiron, hasGarage } from './demo-assets.mjs'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'

import { base, pixels } from './browser.mjs'
const browser = await chromium.launch({ channel: 'chrome' })
const errors = []
try {
  const p = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  p.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url())
  })
  const settle = (hall) =>
    p.waitForFunction((h) => window.__app?.hall === h && window.__app.settled, hall)
  const switchTo = async (hall) => {
    await p.evaluate((h) => {
      const picker = document.querySelector('#hall')
      picker.value = h
      picker.dispatchEvent(new Event('change'))
    }, hall)
    await settle(hall)
  }
  const capture = async (path) => {
    const { data } = await pixels(p, path)
    let dark = 0,
      bright = 0
    for (let i = 1; i < data.length; i += 4) {
      if (data[i] < 85) dark++
      if (data[i] > 130) bright++
    }
    assert(dark > 1000 && bright > 1000, 'Missing light or shadow in frame')
    return data
  }
  // Old bookmarks must keep the requested car and open the default room.
  await p.goto(base + '?capture=1&car=aventador&hall=studio')
  await settle('alpine')
  assert.equal(await p.inputValue('#model'), 'aventador')
  // Reverse an active fade, then toggle twice in one frame. The button must
  // acknowledge every click and return to the original sunny probe.
  const weather = await p.evaluate(async () => {
    const app = window.__app
    const sun = document.querySelector('#sun')
    const original = app.scene.environment.uuid
    const states = []
    const toggle = () => {
      sun.click()
      states.push(sun.getAttribute('aria-pressed'))
    }
    toggle()
    await new Promise(requestAnimationFrame)
    await new Promise(requestAnimationFrame)
    const blending = app.scene.environment.uuid !== original && !app.settled
    toggle()
    toggle()
    toggle()
    return { original, states, blending }
  })
  assert.deepEqual(weather.states, ['false', 'true', 'false', 'true'])
  assert(weather.blending, 'Expected a partial daylight transition')
  await settle('alpine')
  assert.equal(await p.evaluate(() => window.__app.scene.environment.uuid), weather.original)
  const fixtures = await p.evaluate(() => {
    const parts = []
    window.__app.scene.traverse((mesh) => {
      if (mesh.isInstancedMesh && mesh.material.name.startsWith('mounted_fluorescent_lights'))
        parts.push([mesh.count, Boolean(mesh.material.emissiveMap)])
    })
    return parts
  })
  assert.deepEqual(fixtures, [
    [10, false],
    [10, true],
  ])
  assert.equal(await p.locator('#garage-credit').evaluate((el) => !el.hidden), hasGarage)
  assert.deepEqual(
    await p.locator('#hall option').evaluateAll((options) => options.map((option) => option.value)),
    ['alpine', 'rotunda', 'vector', ...(hasGarage ? ['garage'] : [])],
  )
  await p.setViewportSize({ width: 960, height: 540 })
  await p.goto(base + '?capture=1&car=model-y&hall=rotunda')
  await settle('rotunda')
  // Use the same Pearl White panels for both indoor lighting checks.
  async function daylight(hall) {
    await p.evaluate(() =>
      window.__app.applyShot({
        state: { id: 'daylight' },
        camera: { position: [5.3, 1.48, 6.8], target: [0, 0.78, 0], fov: 26 },
      }),
    )
    await settle(hall)
    return capture(
      hall === 'rotunda' ? 'screenshots/oak-daylight.png' : 'screenshots/garage-daylight.png',
    )
  }
  function patch(frame, x, y) {
    const rgb = [0, 0, 0]
    for (let j = y; j < y + 15; j++)
      for (let i = x; i < x + 20; i++)
        for (let c = 0; c < 3; c++) rgb[c] += frame[4 * (960 * j + i) + c] / 300
    return rgb
  }
  const oak = await daylight('rotunda')
  const hood = patch(oak, 277, 266)
  const wall = patch(oak, 100, 105)
  assert(Math.min(...hood) > 190 && Math.max(...hood) < 248, 'Oak hood exposure ' + hood)
  assert(Math.max(...hood) - Math.min(...hood) < 15, 'Oak hood color cast ' + hood)
  assert(wall[0] - wall[2] > 30, 'Missing warmth in Oak Rotunda ' + wall)

  // The mirror blocks the overhead key across the white door. Sample
  // below the baked contact patch, away from the handle and shoulder crease.
  await p.evaluate(() =>
    window.__app.applyShot({
      state: { id: 'mirror-shadow' },
      camera: { position: [2.5, 1.27, 1.5], target: [0.84, 1.03, 0.62], fov: 23 },
    }),
  )
  await settle('rotunda')
  const door = await capture('screenshots/mirror-shadow.png')
  function doorLight(x) {
    let sum = 0
    for (let y = 322; y < 352; y++)
      for (let i = x; i < x + 20; i++) sum += door[4 * (960 * y + i) + 1]
    return sum / 600
  }
  const contrast = (doorLight(300) + doorLight(510)) / 2 - doorLight(410)
  assert(contrast > 15 && contrast < 48, 'Mirror shadow contrast ' + contrast)
  if (hasGarage) {
    await switchTo('garage')
    const garage = await daylight('garage')
    const paint = patch(garage, 277, 266)
    const floor = patch(garage, 578, 413)
    assert(paint[2] - paint[0] > 3 && paint[2] - paint[0] < 24, 'Garage hood tint ' + paint)
    assert(floor[1] > 100 && paint[1] - floor[1] > 40, 'Garage floor balance ' + floor)

    // Looking up at several rows of tubes used to wash out even the dark
    // columns and ceiling gaps far from any lamp.
    await p.setViewportSize({ width: 1280, height: 720 })
    await p.evaluate(() =>
      window.__app.applyShot({
        state: { id: 'garage-low' },
        camera: { position: [2, 0.42, 5.9], target: [0, 1.14, 0.1], fov: 37 },
      }),
    )
    await settle('garage')
    const low = await capture('screenshots/garage-low.png')
    let shadows = 0
    for (let i = 1; i < low.length / 2; i += 4) if (low[i] < 22) shadows++
    assert(shadows > (low.length / 8) * 0.08, 'Garage bloom washed out the ceiling')
  }
  // The upright on the SF-26 nose casts a narrow shadow to the right.
  // Compare two strips on the same paint, clear of the panel seam and decals.
  await p.setViewportSize({ width: 800, height: 420 })
  await p.goto(base + '?capture=1&car=sf26&hall=alpine')
  await settle('alpine')
  await p.evaluate(() =>
    window.__app.applyShot({
      state: { id: 'mast' },
      camera: { position: [0.03, 1.67, 1.67], target: [0.04, 0.59, 1.58], fov: 21 },
    }),
  )
  await settle('alpine')
  const mast = await capture('screenshots/sf26-mast.png')
  function noseRed(y) {
    let sum = 0
    for (let x = 420; x < 443; x++) for (let j = y; j < y + 6; j++) sum += mast[4 * (800 * j + x)]
    return sum / (23 * 6)
  }
  const mastContrast = noseRed(166) - noseRed(198)
  assert(mastContrast > 26 && mastContrast < 62, 'SF-26 nose shadow contrast ' + mastContrast)
  await p.setViewportSize({ width: 1280, height: 720 })
  // Low three-quarter cameras for comparison with the London and Geneva photos.
  for (const [car, position] of [
    ...(chiron ? [['bugatti', [3.7, 0.57, 5.7]]] : []),
    ['aventador', [4.65, 0.89, 5.3]],
  ]) {
    await p.goto(base + '?capture=1&car=' + car + '&hall=alpine')
    await settle('alpine')
    await p.evaluate(
      (position) =>
        window.__app.applyShot({
          state: { id: 'exhibition' },
          camera: { position, target: [0, 0.58, 0.46], fov: 25 },
        }),
      position,
    )
    await settle('alpine')
    await capture('screenshots/exhibition-' + car + '.png')
    if (car === 'bugatti') {
      await p.evaluate(() => window.__app.applyShot({ state: { id: 'detail' } }))
      await settle('alpine')
      const detail = await capture('screenshots/bugatti-detail.png')
      let leds = 0
      for (let y = 230; y < 450; y++)
        for (let x = 700; x < 1100; x++) {
          const i = 4 * (1280 * y + x)
          if (Math.min(detail[i], detail[i + 1], detail[i + 2]) > 235) leds++
        }
      assert(leds > 150, 'Missing Chiron running lights')
      await switchTo('rotunda')
      await p.evaluate(() =>
        window.__app.applyShot({
          state: { id: 'catalog' },
          camera: { position: [3.7, 0.65, 5.7], target: [0, 0.58, 0.46], fov: 23 },
        }),
      )
      await settle('rotunda')
      await capture('screenshots/bugatti-rotunda.png')
      if (hasGarage) {
        await switchTo('garage')
        await p.evaluate(() => window.__app.applyShot({ state: { id: 'overview' } }))
        await settle('garage')
        await capture('screenshots/hall-garage.png')
        const projected = () =>
          p.evaluate(() => {
            let bounds
            window.__app.scene.traverse((o) => {
              const projection = o.userData.roomProjection
              if (projection) bounds = [projection.roomMax.value.y, projection.roomRadius.value]
            })
            return bounds
          })
        assert.deepEqual(await projected(), [3.02, 0], 'Garage projection missing')
        await p.evaluate(() => window.__app.applyShot({ state: { id: 'profile' } }))
        await settle('garage')
        const pixels = await capture('screenshots/garage-tubes.png')
        let white = 0
        for (let i = 0; i < pixels.length / 3; i += 4) {
          if (Math.min(pixels[i], pixels[i + 1], pixels[i + 2]) > 245) white++
        }
        assert(white > 5000, 'Garage tubes dim or tinted')
        for (const id of ['rear', 'detail', 'roof']) {
          await p.evaluate((id) => window.__app.applyShot({ state: { id } }), id)
          await settle('garage')
          await capture(id === 'detail' ? 'screenshots/garage-detail.png' : undefined)
        }
        await switchTo('rotunda')
        assert.deepEqual(await projected(), [4.36, 10.72], 'Garage reflections leaked into rotunda')
      }
      await switchTo('vector')
      await p.evaluate(() => window.__app.applyShot({ state: { id: 'rear' } }))
      await settle('vector')
      await capture('screenshots/bugatti-rear.png')
    }
  }
  for (const [car, hero] of [
    ['aventador', 'alpine'],
    ['centenario', 'rotunda'],
    ['sf26', 'alpine'],
    ['model-y', 'vector'],
  ]) {
    await p.goto(base + '?capture=1&car=' + car + '&hall=' + hero)
    await settle(hero)
    const day = await capture('screenshots/hall-' + hero + '-' + car + '.png')
    // Changing paint must not change the illumination or regenerate the probe.
    const finishes = await p.evaluate(async () => {
      const { scene } = window.__app
      const probe = scene.environment,
        intensity = scene.environmentIntensity
      const colors = [...document.querySelectorAll('#colors button')]
      const original = colors.find((button) => button.getAttribute('aria-pressed') === 'true')
      for (const button of [...colors.filter((button) => button !== original), original]) {
        button.click()
        await new Promise(requestAnimationFrame)
        if (scene.environment !== probe || scene.environmentIntensity !== intensity)
          throw Error('Lighting changed with finish ' + button.title)
      }
      return colors.length
    })
    assert(finishes > 1)
    await settle(hero)
    if (hero === 'vector') {
      let cyan = 0,
        pink = 0
      for (let i = 0; i < day.length / 3; i += 4) {
        const [r, g, b] = day.subarray(i, i + 3)
        if (b > 215 && g > 145 && r < 135) cyan++
        if (r > 220 && g < 135 && b > 50) pink++
      }
      assert(cyan > 300 && pink > 300, 'Missing neon glow in the upper tunnel')
    }

    await p.evaluate((id) => {
      const z = id === 'model-y' ? 1.48 : id === 'sf26' ? 1.5 : 1.26
      window.__app.applyShot({
        state: { id: 'wheel' },
        camera: { position: [2.45, 0.53, z + 0.88], target: [0.9, 0.37, z], fov: 31 },
      })
    }, car)
    await settle(hero)
    await capture('screenshots/wheel-' + car + '.png')
    if (hero === 'alpine') {
      await p.evaluate(() =>
        window.__app.applyShot({
          state: { id: 'piers' },
          camera: { position: [0.2, 2.25, 3.6], target: [-6.7, 0.9, 0], fov: 56 },
        }),
      )
      await settle(hero)
      await capture('screenshots/hall-alpine-piers.png')
    }
    if (hero === 'vector') {
      for (const [id, camera] of [
        ['tubes', { position: [0, 3.68, 3.5], target: [2.1, 3.68, 1.275], fov: 49 }],
        ['base', { position: [4.95, 1, 2.1], target: [6.84, 0.32, 0], fov: 31 }],
      ]) {
        await p.evaluate(
          (camera) => window.__app.applyShot({ state: { id: 'custom' }, camera }),
          camera,
        )
        await settle(hero)
        const pixels = await capture('screenshots/hall-vector-' + id + '.png')
        if (id === 'tubes') {
          let white = 0
          for (let j = 0; j < pixels.length / 2; j += 4) {
            if (Math.min(pixels[j], pixels[j + 1], pixels[j + 2]) > 245) white++
          }
          assert(white > 2000, 'Missing white fluorescent tubes')
        }
      }
    }
    if (hero === 'rotunda') {
      await p.evaluate(() =>
        window.__app.applyShot({
          state: { id: 'column' },
          camera: { position: [0.35, 1.2, 5.8], target: [2.8, 0.45, 8], fov: 42 },
        }),
      )
      await settle(hero)
      await capture('screenshots/hall-rotunda-column.png')
    }
    await p.evaluate(() => window.__app.applyShot({ state: { id: 'roof' } }))
    await settle(hero)
    await capture()
    await p.evaluate(() => window.__app.applyShot({ state: { id: 'overview' } }))
    for (const hall of ['alpine', 'rotunda', 'vector'].filter((h) => h !== hero)) {
      await switchTo(hall)
      await capture()
    }
    if (hasGarage) {
      await switchTo('garage')
      await capture()
    }
    assert.deepEqual(errors, [])
    console.log(car, 'passed')
  }
  // A stale door command must leave the Model Y in its closed rest pose.
  await p.setViewportSize({ width: 800, height: 480 })
  await p.goto(base + '?capture=1&car=model-y&hall=alpine')
  await settle('alpine')
  const doorPose = () =>
    p.evaluate(() =>
      ['lf', 'rf', 'lr', 'rr'].map((side) =>
        window.__app.scene.getObjectByName('door_' + side + '_dummy').quaternion.toArray(),
      ),
    )
  const closed = await doorPose()
  for (const hall of ['alpine', 'rotunda']) {
    await switchTo(hall)
    await p.evaluate(() => {
      window.__app.applyShot({ state: { id: 'profile' } })
      document.querySelector('#doors').click()
    })
    await settle(hall)
    assert.equal(await p.getAttribute('#doors', 'aria-pressed'), 'false')
    assert.deepEqual(await doorPose(), closed, hall + ' moved a Model Y door')
  }
  // Look along -X with the panorama wrap inside a pair of fragment columns.
  // An unwrapped derivative selects the coarsest mip and paints a bright stripe.
  await p.setViewportSize({ width: 960, height: 540 })
  await switchTo('alpine')
  await p.evaluate(() =>
    window.__app.applyShot({
      state: { id: 'panorama-seam' },
      camera: { position: [7, 1.55, 2.65], target: [0, 1.28, 2.656], fov: 26 },
    }),
  )
  await settle('alpine')
  const pane = await capture('screenshots/alpine-panorama.png')
  function forest(x) {
    let sum = 0
    for (let y = 94; y < 170; y++) sum += pane[4 * (960 * y + x) + 1]
    return sum / 76
  }
  const seam = (forest(480) + forest(481) - forest(477) - forest(484)) / 2
  assert(Math.abs(seam) < 15, 'Alpine panorama seam ' + seam)
  await p.setViewportSize({ width: 1100, height: 650 })
  // An interior view near a corner must not trigger the exterior cutaway.
  await p.evaluate(() =>
    window.__app.applyShot({
      state: { id: 'window-corner' },
      camera: { position: [-9.4, 3.9, -9.4], target: [-10.7, 3.61, -10.7], fov: 35 },
    }),
  )
  await settle('alpine')
  const corner = await capture('screenshots/alpine-window-corner.png')
  for (const x of [7, 1092])
    assert(greenPatch(corner, x, 367) < 75, 'Window rail clipped at the frame edge')
  // The bar at x = -4.5 projects to x = -4.5 + 4.92 * 1.23 on the floor.
  await p.evaluate(() =>
    window.__app.applyShot({
      state: { id: 'floor-shadow' },
      camera: { position: [1.552, 3, 4.15], target: [1.552, 0, 3.15], fov: 40 },
    }),
  )
  await settle('alpine')
  const slab = (await pixels(p, 'screenshots/alpine-bar-shadow.png')).data
  const center = greenPatch(slab, 550, 325)
  for (const x of [470, 630])
    assert(greenPatch(slab, x, 325) > center + 12, 'Missing glazing bar shadow on floor')
  // Sample the same concrete face above and below the diagonal shadow
  // cast by the crossing beam. Subtract soft daylight to isolate direct sun.
  await p.evaluate(() =>
    window.__app.applyShot({
      state: { id: 'beam' },
      camera: { position: [3.2, 3.9, 3.2], target: [-2, 3.76, -2], fov: 36 },
    }),
  )
  await settle('alpine')
  const sunnyRoof = await capture('screenshots/alpine-beam-sun.png')
  await p.evaluate(() => document.querySelector('#sun').click())
  await settle('alpine')
  const softRoof = await capture('screenshots/alpine-beam-soft.png')
  function greenPatch(frame, x, y) {
    let sum = 0
    for (let j = y - 3; j <= y + 3; j++)
      for (let i = x - 3; i <= x + 3; i++) sum += frame[4 * (1100 * j + i) + 1]
    return sum / 49
  }
  const gain = (x, y) => greenPatch(sunnyRoof, x, y) - greenPatch(softRoof, x, y)
  assert(gain(580, 100) > gain(580, 125) + 6, 'Missing diagonal beam shadow')
  assert(gain(620, 125) > gain(580, 125) + 6, 'Beam shadow covers the whole face')
  assert(
    greenPatch(softRoof, 620, 125) > greenPatch(softRoof, 551, 125) + 20,
    'Missing soft occlusion at beam junction',
  )
  // The bearing plate shades the top of the same leg in both light modes.
  await p.evaluate(() =>
    window.__app.applyShot({
      state: { id: 'bearing' },
      camera: { position: [6.1, 3.94, 0.45], target: [8.4, 3.92, 1.8], fov: 38 },
    }),
  )
  for (const mode of ['soft', 'sun']) {
    if (mode === 'sun') await p.evaluate(() => document.querySelector('#sun').click())
    await settle('alpine')
    const head = await capture('screenshots/alpine-bearing-' + mode + '.png')
    assert(
      greenPatch(head, 580, 182) + 15 < greenPatch(head, 580, 210),
      'Missing bearing plate contact shadow in ' + mode,
    )
  }
  // Isolate the perimeter strip's reflection from the moving floor texture.
  await p.setViewportSize({ width: 1440, height: 900 })
  await p.goto(base + '?capture=1&car=model-y&hall=rotunda')
  await settle('rotunda')
  const floor = async () =>
    (await pixels(p, undefined, { x: 10, y: 544, width: 266, height: 39 })).data
  const toggleMirror = () => p.evaluate(() => document.querySelector('#mirror').click())
  await p.mouse.move(700, 450)
  await p.mouse.down()
  const deltas = []
  let previous,
    peak = 0
  for (let i = 0; i < 8; i++) {
    await p.mouse.move(700 + i * 3, 450 + i)
    await settle('rotunda')
    const on = await floor()
    await toggleMirror()
    await settle('rotunda')
    const off = await floor()
    await toggleMirror()
    const current = []
    for (let j = 1; j < on.length; j += 4) {
      const reflection = on[j] - off[j]
      peak = Math.max(peak, reflection)
      if (previous) deltas.push(Math.abs(reflection - previous[current.length]))
      current.push(reflection)
    }
    previous = current
  }
  await p.mouse.up()
  deltas.sort((a, b) => a - b)
  const p99 = deltas[Math.floor(0.99 * deltas.length)]
  assert(peak > 8 && p99 < 26, `Rotunda reflection peak ${peak}, p99 change ${p99}`)
  assert.deepEqual(errors, [])
  console.log('Rotunda drag passed, peak', peak, 'p99 change', p99)

  // A flick should coast, a held drag should stop, and presets cancel a flick.
  const position = () => p.evaluate(() => window.__app.camera.position.toArray())
  const drag = async () => {
    await p.mouse.move(530, 420)
    await p.mouse.down()
    await p.mouse.move(650, 420, { steps: 8 })
  }
  await drag()
  const release = await position()
  await p.mouse.up()
  await settle('rotunda')
  const rest = await position()
  assert(Math.hypot(...rest.map((v, i) => v - release[i])) > 0.01, 'No inertia after flick')
  await drag()
  await p.waitForTimeout(220)
  const hold = await position()
  await p.mouse.up()
  await settle('rotunda')
  assert.deepEqual(await position(), hold, 'Camera drifted after paused drag')
  const preset = async () => {
    await p.evaluate(() => window.__app.applyShot({ state: { id: 'profile' } }))
    await settle('rotunda')
    return position()
  }
  const profile = await preset()
  await drag()
  await p.mouse.up()
  assert.deepEqual(await preset(), profile, 'Inertia carried into a preset')
  console.log('Camera inertia passed')

  // Exercise the WebKit path in Chrome too. The left V projects a nearly
  // horizontal shadow here, clear of the roof grid at its upper edge.
  await p.addInitScript(() => {
    delete CanvasRenderingContext2D.prototype.filter
  })
  await p.setViewportSize({ width: 844, height: 390 })
  await p.goto(base + '?capture=1&car=aventador&hall=alpine')
  await settle('alpine')
  await p.evaluate(() =>
    window.__app.applyShot({
      state: { id: 'pier-shadow' },
      camera: { position: [-3.8, 2.8, 3.5], target: [-6.4, 0.1, -0.5], fov: 46 },
    }),
  )
  await settle('alpine')
  const pier = await pixels(p, 'screenshots/alpine-pier-shadow.png')
  const edge = Array.from({ length: 19 }, (_, row) => {
    let green = 0
    for (let x = 554; x <= 566; x++) green += pier.data[((160 + row) * pier.width + x) * 4 + 1]
    return green / 13
  })
  assert(edge[0] - edge.at(-1) > 50, 'Missing pier shadow')
  for (let i = 1; i < edge.length; i++)
    assert(Math.abs(edge[i] - edge[i - 1]) < 30, 'Hard pier shadow without canvas filters')
  assert.deepEqual(errors, [])
  console.log('Pier shadow without canvas filters passed')
} finally {
  await browser.close()
}
