// Mirror logarithmic bands around the bass frequencies, with a short reflection.
// Sample after the volume envelope so the display fades along with the music.
export function bindSpectrum(canvas, audio, gain) {
  const ctx = canvas.getContext('2d')
  const analyser = gain.context.createAnalyser()
  gain.connect(analyser)
  analyser.fftSize = 2048
  const bins = new Uint8Array(analyser.frequencyBinCount)
  const bands = 28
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
  const gradient = ctx.createLinearGradient(0, 0, 0, 52)
  gradient.addColorStop(0, '#d9fc78')
  gradient.addColorStop(1, '#fff')
  ctx.fillStyle = gradient
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let frame,
    last = -Infinity
  function draw(now) {
    frame = requestAnimationFrame(draw)
    if (now - last < (reduced.matches ? 200 : 32) || canvas.parentElement.hidden) return
    last = now
    analyser.getByteFrequencyData(bins)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    const half = canvas.width / 2
    const step = half / bands
    for (let i = 0; i < bands; i++) {
      let peak = 0
      for (let j = edges[i]; j < edges[i + 1]; j++) peak = Math.max(peak, bins[j])
      const height = 2 + 48 * (peak / 255) ** 2
      for (const x of [half + i * step, half - (i + 1) * step]) {
        ctx.globalAlpha = Math.min(1, (bands - i) / 5)
        ctx.fillRect(x + 1, 51 - height, step - 2, height)
        ctx.globalAlpha *= 0.22
        ctx.fillRect(x + 1, 53, step - 2, height * 0.19)
      }
    }
  }
  audio.onplaying = () => {
    cancelAnimationFrame(frame)
    canvas.hidden = false
    frame = requestAnimationFrame(draw)
  }
  function hide() {
    cancelAnimationFrame(frame)
    canvas.hidden = true
  }
  for (const event of ['pause', 'waiting', 'emptied', 'error']) audio.addEventListener(event, hide)
}
