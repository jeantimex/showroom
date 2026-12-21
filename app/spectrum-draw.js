// Both rendering paths share the same mirrored bands and short reflection.
export const bands = 28

export function spectrumPainter(canvas) {
  const ctx = canvas.getContext('2d')
  const gradient = ctx.createLinearGradient(0, 0, 0, 52)
  gradient.addColorStop(0, '#d9fc78')
  gradient.addColorStop(1, '#fff')
  ctx.fillStyle = gradient
  const half = canvas.width / 2
  const step = half / bands
  return (levels) => {
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    for (let i = 0; i < bands; i++) {
      const height = 2 + 48 * levels[i] ** 2
      for (const x of [half + i * step, half - (i + 1) * step]) {
        ctx.globalAlpha = Math.min(1, (bands - i) / 5)
        ctx.fillRect(x + 1, 51 - height, step - 2, height)
        ctx.globalAlpha *= 0.22
        ctx.fillRect(x + 1, 53, step - 2, height * 0.19)
      }
    }
  }
}
