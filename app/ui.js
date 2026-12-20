// Reflect viewer state in the controls. The order of the navigation buttons follows the public
// views array.
import { views } from '../showroom/index.js'
const $ = (s) => document.querySelector(s)
const pressed = (el, on) => el.setAttribute('aria-pressed', on)
const buttons = [...document.querySelectorAll('nav button')]
const controls = [...document.querySelectorAll('#effects input')]
export { $, buttons, controls }
export function updateControls(app, { view, spin, open, finish, night, hall }) {
  document.body.classList.toggle('gallery', hall !== 'studio' && !window.__app)
  document.body.classList.toggle('alpine', hall === 'alpine')
  document.body.classList.toggle('tunnel', hall === 'vector')
  if (view) $('.title').hidden = view === 'detail' || view === 'roof'
  buttons.forEach((b, i) => pressed(b, views[i] === view))
  pressed($('#spin'), spin)
  pressed($('#doors'), open)
  pressed($('#night'), night)
  $('#doors span').textContent = open ? 'Close doors' : 'Open doors'
  $('#finish').textContent = app.finishes[finish]?.[0] ?? ''
  $('#finish').style.setProperty('--paint', app.finishes[finish]?.[1] ?? 'transparent')
  Array.from($('#colors').children).forEach((b, j) => pressed(b, finish === j))
}
export function showVehicle({ model, brand, trim, year, source, artist, license, nonCommercial }) {
  document.title = 'Forma Studio · ' + model + ' ' + trim
  $('canvas').setAttribute('aria-label', model + ' 3D view. Drag to orbit and scroll to zoom.')
  $('.label').textContent = year ? brand + '  /  ' + year : brand
  $('h1').replaceChildren(
    model + ' ',
    Object.assign(document.createElement('span'), { textContent: trim }),
  )
  $('#artist').textContent = artist
  $('#artist').href = source
  $('#license').textContent = license ?? (nonCommercial ? 'CC BY-NC 4.0' : 'CC BY 4.0')
  $('#license').href = license
    ? source
    : 'https://creativecommons.org/licenses/by' + (nonCommercial ? '-nc' : '') + '/4.0/'
  $('#colors').replaceChildren()
  $('#doors').hidden = true
  for (const el of controls) el.checked = true
}
export function showFinishes(app) {
  app.finishes.forEach(([name, hex], i) => {
    const b = document.createElement('button')
    b.title = name
    b.setAttribute('aria-label', name)
    b.style.setProperty('--paint', hex)
    b.onclick = () => app.setColor(i)
    $('#colors').append(b)
  })
}
