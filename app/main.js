// Mount one viewer per selected car. Keep history navigation and hall changes independent so
// switching rooms preserves the current finish.
import { enableCapture } from './capture.js'
import { $, buttons, controls, showVehicle, showFinishes, updateControls } from './ui.js'
import {
  createIcons,
  SlidersHorizontal,
  Rotate3d,
  Moon,
  Maximize,
  CarFront,
  Warehouse,
  ChevronDown,
} from 'lucide'
import { createShowroom, views, halls } from '../showroom/index.js'
import { catalog } from '../vehicles/catalog.js'

createIcons({
  icons: { SlidersHorizontal, Rotate3d, Moon, Maximize, CarFront, Warehouse, ChevronDown },
})
const initialView = () => (location.hash === '#roof' ? 'roof' : 'overview')
let app
const hallPicker = $('#hall')
function selectedHall() {
  const id = new URL(location.href).searchParams.get('hall')
  return halls.includes(id) ? id : 'studio'
}
hallPicker.onchange = async () => {
  const url = new URL(location.href)
  url.searchParams.set('hall', hallPicker.value)
  history.pushState(null, '', url)
  await app.setHall(hallPicker.value)
}
const picker = $('#model')
for (const [id, item] of Object.entries(catalog))
  picker.add(new Option(item.label ?? item.model + ' ' + item.trim, id))
const loading = $('#loading')
function mount(id) {
  app?.dispose()
  picker.value = id
  hallPicker.value = selectedHall()
  const { vehicle, model } = catalog[id]
  showVehicle(catalog[id])
  loading.textContent = 'Loading ' + model
  document.body.append(loading)
  app = createShowroom($('canvas'), {
    vehicle,
    initialView: initialView(),
    initialHall: hallPicker.value,
    hallAssets: import.meta.env.BASE_URL + 'halls/',
    onHallError(error, current) {
      console.warn('Hall assets unavailable', error)
      hallPicker.value = current
      const url = new URL(location.href)
      url.searchParams.set('hall', current)
      history.replaceState(null, '', url)
      const message = document.createElement('div')
      message.setAttribute('role', 'status')
      message.className = 'hall-error'
      message.textContent = 'Hall unavailable. Please try again.'
      document.body.append(message)
      setTimeout(() => message.remove(), 3500)
    },
    onProgress: (value) =>
      (loading.textContent = 'Loading ' + model + ' · ' + Math.round(100 * value) + '%'),
    onChange: (state) => updateControls(app, state),
  })
  showFinishes(app)
  const mounted = app
  app.ready
    .then((ok) => {
      if (!ok || app !== mounted) return
      loading.remove()
      $('#doors').hidden = !app.hasDoors
    })
    .catch((error) => {
      if (app !== mounted) return
      console.error(error)
      loading.textContent = 'Model unavailable. Select another vehicle.'
    })
  enableCapture(app)
}
function selected() {
  const key = new URL(location.href).searchParams.get('car')
  return Object.hasOwn(catalog, key) ? key : 'model-y'
}
picker.onchange = () => {
  const url = new URL(location.href)
  url.searchParams.set('car', picker.value)
  history.pushState(null, '', url)
  mount(picker.value)
}
window.addEventListener('popstate', () => {
  if (picker.value !== selected()) mount(selected())
  else if (hallPicker.value !== selectedHall()) {
    hallPicker.value = selectedHall()
    app.setHall(hallPicker.value)
  }
})
mount(selected())
buttons.forEach((el, i) => (el.onclick = () => app.view(views[i])))
window.addEventListener('hashchange', () => app.view(initialView()))
const toggle = (e) => e.currentTarget.getAttribute('aria-pressed') !== 'true'
$('#night').onclick = (e) => app.setEffects({ night: toggle(e) })
$('#effects').onchange = () =>
  app.setEffects(Object.fromEntries(controls.map((el) => [el.id, el.checked])))
$('#spin').onclick = (e) => app.setSpin(toggle(e))
$('#doors').onclick = (e) => app.setDoors(toggle(e))
$('#full').onclick = () =>
  document.fullscreenElement
    ? document.exitFullscreen()
    : document.documentElement.requestFullscreen()
