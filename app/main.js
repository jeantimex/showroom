// Mount one viewer per selected car. Keep history navigation and hall changes independent so
// switching rooms preserves the current finish.
import { beginLoading, showError } from './loading.js'
import { setupShortcuts } from './shortcuts.js'
import { setupMusic } from './music.js'
import { enableCapture } from './capture.js'
import {
  $,
  adjacentView,
  buttons,
  controls,
  showVehicle,
  showFinishes,
  updateControls,
  setupToolbar,
} from './ui.js'
import {
  createIcons,
  SlidersHorizontal,
  Rotate3d,
  Maximize,
  Music,
  Sun,
  CarFront,
  Warehouse,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  Info,
  X,
} from 'lucide'
import {
  createShowroom,
  createShowroomCache,
  views,
  halls,
  defaultHall,
} from '../showroom/index.js'
import { catalog } from '../vehicles/catalog.js'

createIcons({
  icons: {
    SlidersHorizontal,
    Rotate3d,
    Maximize,
    Music,
    Sun,
    CarFront,
    Warehouse,
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    Ellipsis,
    Info,
    X,
  },
})
const initialView = () => (location.hash === '#roof' ? 'roof' : 'overview')
let app
const canvas = $('canvas')
const compactMemory = navigator.deviceMemory <= 4 || matchMedia('(pointer: coarse)').matches
const cache = createShowroomCache(
  canvas,
  import.meta.env.BASE_URL + 'halls/',
  compactMemory ? 2 : 5,
  import.meta.env.HALL_BYTES,
)
const music = setupMusic($('#music'), $('#soundtrack'), $('#spectrum'))
const fastReflections = $('#fastReflections')
fastReflections.checked = new URLSearchParams(location.search).get('reflection') === 'fast'
const hallPicker = $('#hall')
if (import.meta.env.HAS_GARAGE) {
  hallPicker.add(new Option('Underground', 'garage'))
  $('#garage-credit').hidden = false
  if (!catalog.bugatti) $('#garage-credit a').href = '?hall=garage'
}
const availableHalls = halls.filter((id) => id !== 'garage' || import.meta.env.HAS_GARAGE)
// Resolve the hall independently so older links keep their selected vehicle.
function selectedHall() {
  const id = new URL(location.href).searchParams.get('hall')
  return availableHalls.includes(id) ? id : defaultHall
}
// The overlay on screen, and the soundtrack request it waits for.
let loading, song
const hallName = (id) => Array.from(hallPicker.options).find((o) => o.value === id)?.text ?? id
function loadSong(id) {
  const current = loading
  // Music is optional. A failed download falls back to streaming.
  song = music
    .load(id, (bytes) => current.report('music', hallName(id), bytes))
    .catch((error) => {
      if (error.name === 'AbortError') return
      console.warn('Soundtrack unavailable', error)
      current.skip('music')
    })
  return song
}
async function changeHall() {
  // While the first room is pending, ready still owns the vehicle overlay.
  const id = hallPicker.value
  const transition = app.hall && (loading = beginLoading('hall', hallName(id)))
  if (app.hall !== id) music.leave()
  const soundtrack = loadSong(id)
  try {
    await app.setHall(id)
    // After a failed switch the old room and its music stay.
    if (app.hall === id) await soundtrack
  } finally {
    transition?.finish(() => music.sync(app.hall))
  }
}
hallPicker.onchange = () => {
  const url = new URL(location.href)
  url.searchParams.set('hall', hallPicker.value)
  history.pushState(null, '', url)
  changeHall()
}
const picker = $('#model')
for (const [id, item] of Object.entries(catalog)) picker.add(new Option(item.label, id))
setupToolbar(picker, catalog)
function mount(id) {
  const { vehicle, label } = catalog[id]
  const initialCamera = app?.cameraState
  const first = !app
  const overlay = (loading = beginLoading(first ? 'intro' : 'vehicle', label))
  if (app?.hall && app.hall !== selectedHall()) music.leave()
  app?.dispose()
  picker.value = id
  hallPicker.value = selectedHall()
  showVehicle(catalog[id])
  const reportCar = (fraction) => {
    const total = vehicle.modelBytes ?? 0
    overlay.report('car', label, { loaded: fraction * total, total })
  }
  if (!cache.has(vehicle)) reportCar(0)
  app = createShowroom(canvas, {
    cache,
    initialCamera,
    vehicle,
    initialView: initialView(),
    initialHall: hallPicker.value,
    fastReflections: fastReflections.checked,
    cinematic: $('#cinematic').checked,
    sunny: $('#sun').getAttribute('aria-pressed') === 'true',
    probeSize: compactMemory ? 512 : 1024,
    onHallError(error, current) {
      // The renderer kept the previous room. Repair this history entry so Back
      // does not immediately retry the failed download.
      console.warn('Hall assets unavailable', error)
      hallPicker.value = current
      const url = new URL(location.href)
      url.searchParams.set('hall', current)
      history.replaceState(null, '', url)
      showError('Hall unavailable. Please try again.')
    },
    onProgress: reportCar,
    // Follow the overlay on screen. A later room change brings its own.
    onHallProgress: ({ hall, ...bytes }) => loading.report('hall', hallName(hall), bytes),
    onChange(state) {
      updateControls(app, state)
    },
  })
  showFinishes(app)
  loadSong(hallPicker.value)
  // Each mount reuses the same loading label. A slow response from the previous
  // vehicle must never hide the new label or replace it with an error.
  const mounted = app
  app.ready
    .then(async (ok) => {
      if (!ok || app !== mounted) return
      $('#doors').hidden = catalog[id].brand !== 'Lamborghini' || !app.hasDoors
      await song
      if (app !== mounted) return
      // Only the first visit can be silent. Later changes follow a click.
      if (first && (await music.blocked())) {
        if (app !== mounted) return
        await overlay.enter(() => music.sync(mounted.hall))
      }
      if (app !== mounted) return
      overlay.finish(() => music.sync(mounted.hall))
    })
    .catch((error) => {
      if (app !== mounted) return
      console.error(error)
      overlay.fail()
    })
  enableCapture(app)
}
function selected() {
  const key = new URL(location.href).searchParams.get('car')
  return key in catalog ? key : 'aventador'
}
picker.onchange = () => {
  const url = new URL(location.href)
  url.searchParams.set('car', picker.value)
  history.pushState(null, '', url)
  mount(picker.value)
}
window.addEventListener('popstate', () => {
  // Mount reads both URL parameters. A hall-only change can reuse the loaded car.
  if (picker.value !== selected()) mount(selected())
  else if (hallPicker.value !== selectedHall()) {
    hallPicker.value = selectedHall()
    changeHall()
  }
})
mount(selected())
buttons.forEach((el, i) => {
  const key = String((i + 1) % 10)
  el.setAttribute('aria-keyshortcuts', key)
  el.onclick = () => app.view(views[i])
})
$('#previous-view').onclick = () => app.view(adjacentView(-1))
$('#next-view').onclick = () => app.view(adjacentView(1))
setupShortcuts({
  picker,
  hallPicker,
  buttons,
  colors: $('#colors'),
  turn: (x, y) => app.turn(x, y),
  zoom: (direction) => app.zoom(direction, true),
})
window.addEventListener('hashchange', () => app.view(initialView()))
const toggle = (e) => e.currentTarget.getAttribute('aria-pressed') !== 'true'
$('#emit').onclick = (e) => app.setEffects({ emit: toggle(e) })
$('#sun').onclick = (e) => app.setEffects({ sunny: toggle(e) })
$('#effects').onchange = () => {
  fastReflections.disabled = !$('#mirror').checked
  app.setEffects(Object.fromEntries(controls.map((el) => [el.id, el.checked])))
}
$('#spin').onclick = (e) => app.setSpin(toggle(e))
$('#doors').onclick = (e) => app.setDoors(toggle(e))
$('#full').onclick = () =>
  document.fullscreenElement
    ? document.exitFullscreen()
    : document.documentElement.requestFullscreen()
