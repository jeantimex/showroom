// Prefixes work as a short sequence or a chord. Read the live picker order so
// builds with optional assets and cars with different palettes stay in sync.
import { isOpen } from './panels.js'
export function setupShortcuts({ picker, hallPicker, buttons, colors, turn, zoom }) {
  let prefix, deadline
  function reset() {
    prefix = undefined
  }
  function select(picker, index) {
    if (!picker.options[index] || picker.selectedIndex === index) return
    picker.selectedIndex = index
    picker.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const arrows = new Set()
  function updateTurn() {
    turn(
      Number(arrows.has('ArrowRight')) - Number(arrows.has('ArrowLeft')),
      Number(arrows.has('ArrowDown')) - Number(arrows.has('ArrowUp')),
    )
  }
  let held
  function release() {
    if (held) zoom(0)
    held = undefined
  }
  function cancelKeys() {
    arrows.clear()
    updateTurn()
    reset()
    release()
  }
  window.addEventListener('blur', cancelKeys)
  window.addEventListener('keyup', (event) => {
    if (arrows.delete(event.key)) updateTurn()
    if (held === event.code) release()
  })
  window.addEventListener('pointerdown', cancelKeys)
  window.addEventListener('keydown', (event) => {
    if (
      event.defaultPrevented ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      event.isComposing ||
      event.target.isContentEditable ||
      event.target.closest('input, textarea, select, [role=textbox]') ||
      isOpen(document.querySelector('#about'))
    )
      return reset()
    const key = event.key.toLowerCase()
    if (['v', 'r', 'c'].includes(key)) {
      if (!event.repeat) {
        prefix = key
        deadline = performance.now() + 1500
      }
      return
    }
    const mode = performance.now() < deadline ? prefix : undefined
    reset()
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault()
      if (!event.repeat) {
        arrows.add(event.key)
        updateTurn()
      }
      return
    }
    if (key === '[' || key === ']') {
      event.preventDefault()
      if (!event.repeat) {
        held = event.code
        zoom(key === '[' ? 1 : -1)
      }
      return
    }
    if (!/^[0-9]$/.test(key) || event.repeat) return
    event.preventDefault()
    cancelKeys()
    const index = (Number(key) + 9) % 10
    if (mode === 'v') select(picker, index)
    else if (mode === 'r') select(hallPicker, index)
    else if (mode === 'c') colors.children[index]?.click()
    else buttons[index].click()
  })
}
