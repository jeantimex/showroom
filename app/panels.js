// Older Safari versions throw on the :popover-open selector. Keep closed
// panels out of hit testing there, including the panel beside the swatches.
const native = 'showPopover' in HTMLElement.prototype
export function isOpen(panel) {
  return native ? panel.matches(':popover-open') : panel.hasAttribute('data-open')
}
export function closePanel(panel) {
  if (native) {
    if (isOpen(panel)) panel.hidePopover()
  } else panel.removeAttribute('data-open')
}

if (!native) {
  document.documentElement.classList.add('legacy-panels')
  const current = () => document.querySelector('[popover][data-open]')
  document.addEventListener('click', (event) => {
    const trigger = event.target.closest('[popovertarget]')
    const open = current()
    if (!trigger && open?.contains(event.target)) return
    if (open) closePanel(open)
    if (!trigger || trigger.getAttribute('popovertargetaction') === 'hide') return
    const panel = document.getElementById(trigger.getAttribute('popovertarget'))
    if (panel !== open) panel.setAttribute('data-open', '')
  })
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') current()?.removeAttribute('data-open')
  })
}
