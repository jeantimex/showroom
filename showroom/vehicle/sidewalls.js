// Project mould detail onto plain tyres in axle space. The planar mapping
// has no angle seam and leaves the modelled tread outside the patterned band.
import { CanvasTexture, Float32BufferAttribute, Vector3 } from 'three'

function mould(inner, classic) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1024
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#777'
  ctx.fillRect(0, 0, 1024, 1024)
  ctx.translate(512, 512)
  const outer = 477
  function ring(radius, width, color) {
    ctx.beginPath()
    ctx.arc(0, 0, radius, 0, 2 * Math.PI)
    ctx.lineWidth = width
    ctx.strokeStyle = color
    ctx.stroke()
  }
  for (const r of [inner, inner + 9, outer - 18, outer]) {
    ring(r, 5, '#505050')
    ring(r + 2, 3, '#aaa')
  }
  ctx.save()
  ctx.fillStyle = '#999'
  for (let i = 0; i < 240; i++) {
    ctx.rotate(Math.PI / 120)
    ctx.fillRect(-2, outer - 15, 3, 13)
  }
  ctx.restore()
  const size = classic ? 38 : 22
  ctx.font = 'bold ' + size + 'px Arial,sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#bcbcbc'
  const radius = (inner + outer - 8) / 2
  for (const [i, label] of [
    'RADIAL',
    'TUBELESS',
    classic ? 'CLASSIC' : 'SPORT',
    'STEEL BELTED',
  ].entries()) {
    const step = (size * 0.91) / radius
    ctx.save()
    ctx.rotate((i * Math.PI) / 2 - (step * (label.length - 1)) / 2)
    for (const char of label) {
      ctx.fillText(char, 0, -radius)
      ctx.rotate(step)
    }
    ctx.restore()
  }
  const map = new CanvasTexture(canvas)
  map.anisotropy = 4
  return map
}

export function fitSidewalls(root, front, rear, classic = false) {
  root.updateMatrixWorld(true)
  const map = mould(classic ? 312 : 410, classic)
  const point = new Vector3()
  root.traverse((mesh) => {
    const mat = mesh.material
    if (!mat?.defines?.TYRE_GRAIN || (mat.map && mat.map !== map)) return
    const { position } = mesh.geometry.attributes
    const uv = new Float32BufferAttribute(new Float32Array(position.count * 2), 2)
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld)
      const [z, r] = point.z > 0 ? front : rear
      const span = r * 2.048
      uv.setXY(i, 0.5 - (Math.sign(point.x) * (point.z - z)) / span, 0.5 + (point.y - r) / span)
    }
    mesh.geometry.setAttribute('uv', uv)
    mat.map = mat.bumpMap = map
    mat.bumpScale = 0.0026
    mat.color.set(0x414143)
    mat.roughness = 0.87
  })
}
