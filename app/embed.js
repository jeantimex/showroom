// Local GLB preview. Each remount releases the previous viewer before the next model takes
// ownership of the canvas.
import { createShowroom, vehicle, views } from '../showroom/index.js'
import { catalog } from '../vehicles/catalog.js'
const $ = (selector) => document.querySelector(selector)
const file = $('[type=file]'),
  color = $('[type=color]'),
  paint = $('#paint'),
  axis = $('#axis')
const status = $('[role=status]')
let app, localURL
for (const [i, id] of views.entries()) {
  const b = document.createElement('button')
  b.textContent = [
    '全景',
    '侧面',
    '车尾',
    '细节',
    '俯视',
    '前轮',
    '正后',
    '正前',
    '另一侧',
    '斜俯视',
  ][i]
  b.onclick = () => app.view(id)
  $('#views').append(b)
}
function mount() {
  app?.dispose()
  status.textContent = '正在加载…'
  color.disabled = !paint.value
  const finishes = paint.value ? [['Custom', color.value]] : []
  const spec = localURL
    ? vehicle({
        url: localURL,
        yaw: (Number(axis.value) * Math.PI) / 180,
        paint: paint.value ? [paint.value] : [],
        finishes,
      })
    : catalog.centenario.vehicle
  app = createShowroom($('canvas'), {
    hallAssets: import.meta.env.BASE_URL + 'halls/',
    vehicle: spec,
    onChange({ spin, view }) {
      $('#spin').setAttribute('aria-pressed', spin)
      Array.from($('#views').children).forEach((b, i) =>
        b.setAttribute('aria-pressed', views[i] === view),
      )
    },
  })
  app.ready
    .then((ok) => {
      if (ok)
        status.textContent =
          '拖动旋转，滚轮缩放。' +
          (localURL ? '选择车漆材质后可以换色。' : '选择文件以试用自己的车型。')
    })
    .catch((error) => (status.textContent = error.message))
}
file.onchange = async () => {
  const chosen = file.files[0]
  if (!chosen) return
  try {
    const header = new DataView(await chosen.slice(0, 20).arrayBuffer())
    if (header.getUint32(0, true) !== 0x46546c67 || header.getUint32(16, true) !== 0x4e4f534a)
      throw Error('请选择 GLB 文件')
    const data = JSON.parse(await chosen.slice(20, 20 + header.getUint32(12, true)).text())
    if (
      [...(data.buffers ?? []), ...(data.images ?? [])].some(
        (item) => item.uri && !item.uri.startsWith('data:'),
      )
    )
      throw Error('请把所有外部贴图和缓冲区打包进 GLB')
    if (file.files[0] !== chosen) return
    if (localURL) URL.revokeObjectURL(localURL)
    localURL = URL.createObjectURL(chosen)
    paint.replaceChildren(new Option('保留原材质', ''))
    for (const name of new Set(data.materials?.map((m) => m.name).filter(Boolean)))
      paint.add(new Option(name, name))
    axis.disabled = paint.disabled = false
    axis.value = '0'
    mount()
  } catch (error) {
    status.textContent = error.message
  }
}
axis.disabled = paint.disabled = true
axis.onchange = paint.onchange = mount
color.oninput = () => {
  app.finishes[0][1] = color.value
  app.setColor(0)
}
$('#spin').onclick = (e) => app.setSpin(e.currentTarget.getAttribute('aria-pressed') !== 'true')
mount()
