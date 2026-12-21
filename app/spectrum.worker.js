// The worklet's port feeds this worker directly, even while the page is
// synchronously preparing geometry, shaders or a room reflection probe.
import { bands, spectrumPainter } from './spectrum-draw.js'

let reduced = false
self.onmessage = ({ data }) => {
  if (!data.canvas) {
    reduced = data.reduced
    return
  }
  const { canvas, port, rate } = data
  const draw = spectrumPainter(canvas)
  const levels = new Float32Array(bands)
  const peaks = new Float32Array(bands)
  const windowed = new Float32Array(1536)
  const weights = windowed.map(
    (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (windowed.length - 1)),
  )
  // Goertzel evaluates just the frequencies we display. Probe three points
  // per logarithmic band to catch notes between the centre frequencies.
  const coefficients = new Float64Array(bands * 3).map((_, i, array) => {
    const hz = 40 * 350 ** ((i + 0.5) / array.length)
    return 2 * Math.cos((2 * Math.PI * hz) / rate)
  })
  let last = -Infinity
  port.onmessage = ({ data: samples }) => {
    const now = performance.now()
    if (now - last < (reduced ? 200 : 16)) return
    const decay = Math.exp(-(now - last) / 120)
    last = now
    for (let i = 0; i < samples.length; i++) windowed[i] = samples[i] * weights[i]
    for (let i = 0; i < bands; i++) {
      let power = 0
      for (let k = 3 * i; k < 3 * i + 3; k++) {
        const c = coefficients[k]
        let a = 0,
          b = 0
        for (let j = 0; j < windowed.length; j++) {
          const next = windowed[j] + c * a - b
          b = a
          a = next
        }
        power = Math.max(power, a * a + b * b - c * a * b)
      }
      const amplitude = Math.sqrt(power) / windowed.length
      peaks[i] = peaks[i] * decay + amplitude * (1 - decay)
      const db = 20 * Math.log10(peaks[i] + 1e-7)
      levels[i] = Math.max(0, Math.min(1, (db + 100) / 70))
    }
    draw(levels)
  }
}
