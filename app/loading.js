// Each selection owns its callbacks. An older request (or its exit animation)
// can finish after a newer selection without removing the current overlay.
const overlay = document.querySelector('#loading')
const status = overlay.querySelector('[role=status]')
const value = overlay.querySelector('.load-value')
const rows = Object.fromEntries(
  Array.from(overlay.querySelectorAll('[data-item]'), (row) => [row.dataset.item, row]),
)
const megabytes = (bytes) => (bytes / 1e6).toFixed(1)
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
let active, exit

export function beginLoading(mode, name) {
  const ticket = Symbol()
  active = ticket
  exit?.cancel()
  overlay.dataset.mode = mode
  overlay.removeAttribute('data-measured')
  status.textContent = 'Loading ' + name
  value.textContent = ''
  for (const row of Object.values(rows)) row.hidden = true
  const items = {}
  if (!overlay.isConnected) document.querySelector('canvas').after(overlay)

  return {
    // Report one download in bytes. Assets that are already in memory get no row.
    report(item, label, { loaded, total }) {
      if (active !== ticket) return
      const row = rows[item]
      const done = total > 0 && loaded >= total
      if (row.hidden && done) return
      items[item] = { loaded, total, done }
      row.hidden = false
      row.toggleAttribute('data-done', done)
      row.style.setProperty('--progress', total ? loaded / total : 0)
      row.querySelector('span').textContent = label
      row.querySelector('output').textContent = done
        ? megabytes(total) + ' MB ✓'
        : megabytes(loaded) + (total ? ' / ' + megabytes(total) : '') + ' MB'
      // Download size says nothing about decoding or environment preparation.
      const all = Object.values(items)
      const sum = (key) => all.reduce((n, entry) => n + entry[key], 0)
      const pending = all.some((entry) => !entry.done)
      const known = all.every((entry) => entry.total)
      const fraction = known ? sum('loaded') / sum('total') : 0
      overlay.toggleAttribute('data-measured', pending && known)
      overlay.style.setProperty('--progress', fraction)
      value.textContent = pending && known ? Math.floor(100 * fraction) + '%' : ''
      const text = (pending ? 'Loading ' : 'Preparing ') + name
      if (status.textContent !== text) status.textContent = text
    },
    // Drop an optional download that failed, so that it cannot hold up the total.
    skip(item) {
      if (active !== ticket) return
      delete items[item]
      rows[item].hidden = true
    },
    finish(onReveal) {
      // The viewer schedules the first draw before resolving ready.
      requestAnimationFrame(() => {
        if (active !== ticket) return
        onReveal?.()
        if (reduced.matches || window.__app) return overlay.remove()
        exit = overlay.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: mode === 'intro' ? 480 : 300,
          easing: 'ease-out',
        })
        exit.onfinish = () => {
          if (active === ticket) overlay.remove()
        }
      })
    },
    fail() {
      if (active !== ticket) return
      overlay.remove()
      showError('Model unavailable. Select another vehicle.')
    },
  }
}

export function showError(text) {
  const message = document.createElement('div')
  message.setAttribute('role', 'status')
  message.className = 'hall-error'
  message.textContent = text
  document.body.append(message)
  setTimeout(() => message.remove(), 3500)
}
