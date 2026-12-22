// One audio graph survives vehicle changes. Switch tracks only after the renderer
// commits a hall, so a failed load leaves the previous soundtrack intact.
import { showError } from './loading.js'
import { bindSpectrum } from './spectrum.js'
import { download } from '../showroom/core/download.js'

const tracks = {
  alpine: 'alpine-hall.mp3',
  vector: 'light-tunnel.mp3',
  rotunda: 'oak-rotunda.mp3',
  garage: 'underground.mp3',
}

export function setupMusic(button, audio, canvas) {
  const Audio = window.AudioContext ?? window.webkitAudioContext
  if (!Audio) {
    button.hidden = true
    return { sync() {}, leave() {}, async load() {}, async blocked() {} }
  }
  const context = new Audio()
  const gain = context.createGain()
  gain.gain.value = 0
  context.createMediaElementSource(audio).connect(gain)
  gain.connect(context.destination)
  bindSpectrum(canvas, audio, gain)

  // Whole tracks, kept as object URLs. A track that was not downloaded, or that
  // failed, still streams from its own address.
  const songs = new Map()
  let pending
  async function load(id, onProgress) {
    if (!enabled) return
    const bytes = import.meta.env.MUSIC_BYTES[tracks[id]]
    if (songs.has(id)) return onProgress?.({ loaded: bytes, total: bytes })
    if (pending?.id !== id) {
      // Only the newest room needs its track.
      pending?.controller.abort()
      const controller = new AbortController()
      const entry = { id, controller, loaded: 0 }
      pending = entry
      entry.task = download(address(id), {
        signal: controller.signal,
        bytes,
        onProgress(loaded) {
          entry.loaded = loaded
          entry.report?.({ loaded, total: bytes })
        },
      })
        .then((blob) => songs.set(id, URL.createObjectURL(blob)))
        .finally(() => {
          if (pending === entry) pending = undefined
        })
    }
    pending.report = onProgress
    onProgress?.({ loaded: pending.loaded, total: bytes })
    await pending.task
  }
  const address = (id) => import.meta.env.BASE_URL + 'music/' + tracks[id]

  let hall
  let enabled = !new URLSearchParams(location.search).has('capture')
  let pauseTimer
  let request = 0
  const gestures = ['pointerdown', 'touchend', 'keydown']
  button.setAttribute('aria-pressed', enabled)

  // A fresh browser may block both Web Audio and media autoplay. Retry in
  // the first user gesture, excluding the button that has its own handler.
  function unlock(event) {
    if (!button.contains(event.target) && enabled && hall) play()
  }
  function listen(active) {
    for (const type of gestures) {
      if (active) document.addEventListener(type, unlock)
      else document.removeEventListener(type, unlock)
    }
  }

  const rise = 2,
    fall = 0.8
  function fade(volume) {
    const seconds = volume ? rise : fall
    // Restart at the instantaneous gain when the user reverses a fade.
    const now = context.currentTime
    const level = gain.gain.value
    gain.gain.cancelScheduledValues(now)
    gain.gain.setValueAtTime(level, now)
    // Approximate smoothstep with short audio-clock ramps, even on busy frames.
    for (let i = 1; i <= 20; i++) {
      const t = i / 20
      const eased = t * t * (3 - 2 * t)
      gain.gain.linearRampToValueAtTime(level + (volume - level) * eased, now + seconds * t)
    }
    canvas.classList.toggle('releasing', volume === 0)
  }

  // Leaving a room lets its track fall silent before the next one starts.
  let leaving = false,
    silentAt = 0
  function leave() {
    if (!hall || !enabled || leaving) return
    leaving = true
    request++
    listen(false)
    fade(0)
    silentAt = performance.now() + fall * 1000
  }

  async function play() {
    const id = ++request
    clearTimeout(pauseTimer)
    if (leaving && audio.dataset.track !== tracks[hall] && !audio.paused) {
      await new Promise((resolve) => setTimeout(resolve, silentAt - performance.now()))
      if (id !== request) return
    }
    leaving = false
    // resume() can stay pending under autoplay restrictions. Keep a gesture
    // handler until both the audio graph and the track have started.
    listen(context.state !== 'running')
    if (audio.dataset.track !== tracks[hall]) {
      audio.src = songs.get(hall) ?? address(hall)
      audio.dataset.track = tracks[hall]
    }
    try {
      await Promise.all([context.resume(), audio.play()])
      if (id !== request) return
      listen(false)
      fade(0.35)
    } catch (error) {
      if (id !== request) return
      if (error.name === 'NotAllowedError') return listen(true)
      toggle(false)
      audio.removeAttribute('src')
      delete audio.dataset.track
      showError('Music unavailable. Please try again.')
    }
  }

  function toggle(on) {
    enabled = on
    button.setAttribute('aria-pressed', on)
    if (on) return play()
    request++
    listen(false)
    fade(0)
    pauseTimer = setTimeout(() => audio.pause(), fall * 1000 + 50)
  }

  button.onclick = () => toggle(!enabled)
  return {
    load,
    leave,
    // Browsers keep a page silent until its first click or key press, unless
    // the visitor already plays media here often.
    async blocked() {
      if (!enabled) return false
      const wait = new Promise((resolve) => setTimeout(resolve, 200))
      await Promise.race([context.resume().catch(() => {}), wait])
      return context.state !== 'running'
    },
    sync(current) {
      // A failed room change returns to the track that was fading out.
      if (!current || (hall === current && !leaving)) return
      hall = current
      button.disabled = false
      if (enabled) play()
    },
  }
}
