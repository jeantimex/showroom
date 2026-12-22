import { createShowroom } from '../../showroom/index.js'
import { catalog } from '../../vehicles/catalog.js'
import { motionPass } from './pass.js'

const { document, requestAnimationFrame, cancelAnimationFrame } = globalThis
const get = (id) => document.getElementById(id)
const color = get('beauty'),
  vectors = get('vectors'),
  status = get('status')
const orbit = get('orbit'),
  doors = get('doors'),
  hold = get('hold'),
  range = get('range')
let viewer,
  pass,
  frame,
  held = false,
  idle = false,
  wasSettled = false,
  open = false
function draw() {
  frame = requestAnimationFrame(draw)
  // One extra stationary frame clears the last displacement before sleeping.
  if (
    held ||
    (idle && viewer.settled && vectors.width === color.width && vectors.height === color.height)
  )
    return
  const { width, height } = color
  pass.draw(viewer.scene, viewer.camera, width, height)
  pass.present(+range.value)
  const settled = viewer.settled
  idle = settled && wasSettled
  wasSettled = settled
  status.value = settled ? 'Still' : 'Live'
  get('resolution').textContent = width + ' x ' + height + '   /   RGBA16F'
}
function resetHistory() {
  idle = false
  wasSettled = false
  pass.reset()
}
async function start() {
  pass = motionPass(vectors)
  viewer = createShowroom(color, {
    vehicle: catalog.aventador.vehicle,
    sunny: true,
    onChange({ spin, open: raised }) {
      orbit.setAttribute('aria-pressed', spin)
      open = raised
      doors.setAttribute('aria-pressed', open)
      doors.textContent = open ? 'Close doors' : 'Open doors'
    },
  })
  if (!(await viewer.ready)) return
  document.addEventListener('visibilitychange', resetHistory)
  for (const button of document.querySelectorAll('button')) button.disabled = false
  orbit.onclick = () => viewer.setSpin(orbit.getAttribute('aria-pressed') !== 'true')
  doors.onclick = () => viewer.setDoors(!open)
  function freeze(value) {
    held = value
    hold.setAttribute('aria-pressed', held)
    hold.textContent = held ? 'Resume vectors' : 'Hold vectors'
    if (held) status.value = 'Held'
    else resetHistory()
  }
  hold.onclick = () => freeze(!held)
  get('reset').onclick = () => {
    viewer.setSpin(false)
    viewer.view('overview', true)
    freeze(false)
  }
  range.oninput = () => {
    get('scale').value = range.value + ' px'
    pass.present(+range.value)
  }
  vectors.onpointermove = (e) => {
    const rect = vectors.getBoundingClientRect()
    const x = Math.floor(((e.clientX - rect.left) * vectors.width) / rect.width)
    const y = Math.floor(((e.clientY - rect.top) * vectors.height) / rect.height)
    if (x < 0 || x >= vectors.width || y < 0 || y >= vectors.height) return
    const [dx, dy, , valid] = pass.read(x, y)
    get('pixel').value = valid
      ? '(' + x + ', ' + y + ')   dx ' + dx.toFixed(2) + '   dy ' + dy.toFixed(2) + ' px'
      : 'No surface'
  }
  // Only this standalone page exposes the buffer to the research tests.
  globalThis.lab = { viewer, pass }
  frame = requestAnimationFrame(draw)
}
start().catch((error) => {
  status.value = error.message
  globalThis.console.error(error)
})
globalThis.addEventListener('pagehide', (event) => {
  if (event.persisted) return
  document.removeEventListener('visibilitychange', resetHistory)
  cancelAnimationFrame(frame)
  pass?.dispose()
  viewer?.dispose()
})
