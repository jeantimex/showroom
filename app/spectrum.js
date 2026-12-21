import tapURL from './spectrum.worklet.js?url&no-inline'
import { bands, spectrumPainter } from './spectrum-draw.js'

// Keep native audio playback independent of the optional visualization.
export async function bindSpectrum(canvas, audio, gain) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let output
  const context = gain.context
  if (canvas.transferControlToOffscreen && context.audioWorklet && window.Worker) {
    try {
      await context.audioWorklet.addModule(tapURL)
      const tap = new AudioWorkletNode(context, 'spectrum-tap', {
        numberOfOutputs: 0,
        channelCount: 1,
        channelCountMode: 'explicit',
      })
      const worker = new Worker(new URL('./spectrum.worker.js', import.meta.url), {
        type: 'module',
      })
      const surface = canvas.transferControlToOffscreen()
      worker.postMessage({ canvas: surface, port: tap.port, rate: context.sampleRate }, [
        surface,
        tap.port,
      ])
      const motion = () => worker.postMessage({ reduced: reduced.matches })
      motion()
      reduced.addEventListener('change', motion)
      output = { start: () => gain.connect(tap), stop: () => gain.disconnect(tap) }
    } catch {
      // Insecure origins and older browsers may not support the worklet.
    }
  }
  output ??= localSpectrum(canvas, gain, reduced)
  let running = false
  function sync() {
    const visible = !document.hidden && !audio.paused && audio.readyState >= audio.HAVE_FUTURE_DATA
    if (running === visible) return
    running = visible
    canvas.hidden = !running
    if (running) output.start()
    else output.stop()
  }
  for (const event of ['playing', 'pause', 'waiting', 'emptied', 'error'])
    audio.addEventListener(event, sync)
  document.addEventListener('visibilitychange', sync)
  sync()
}

// A native analyser keeps the same layout when off-thread drawing is unavailable.
function localSpectrum(canvas, gain, reduced) {
  const draw = spectrumPainter(canvas)
  const analyser = gain.context.createAnalyser()
  analyser.fftSize = 2048
  const bins = new Uint8Array(analyser.frequencyBinCount)
  const levels = new Float32Array(bands)
  const edges = [1]
  for (let i = 1; i <= bands; i++) {
    const hz = 40 * 350 ** (i / bands)
    edges.push(
      Math.min(
        bins.length,
        Math.max(edges[i - 1] + 1, Math.round((hz * analyser.fftSize) / gain.context.sampleRate)),
      ),
    )
  }
  let frame,
    last = -Infinity
  function tick(now) {
    frame = requestAnimationFrame(tick)
    if (now - last < (reduced.matches ? 200 : 32) || canvas.parentElement.hidden) return
    last = now
    analyser.getByteFrequencyData(bins)
    for (let i = 0; i < bands; i++) {
      let peak = 0
      for (let j = edges[i]; j < edges[i + 1]; j++) peak = Math.max(peak, bins[j])
      levels[i] = peak / 255
    }
    draw(levels)
  }
  return {
    start() {
      gain.connect(analyser)
      frame = requestAnimationFrame(tick)
    },
    stop() {
      gain.disconnect(analyser)
      cancelAnimationFrame(frame)
    },
  }
}
