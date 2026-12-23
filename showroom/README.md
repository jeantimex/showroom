# 把展厅用到其他项目

在仓库根目录执行 `npm pack`，然后在目标项目执行 `npm install /path/to/virtual-showroom-1.0.0.tgz`。包内包含 ES 模块、通用渲染器和车型适配接口。唯一运行时依赖为 Three.js。模型、示例 UI 和离线工具单独存放在仓库中。

## 嵌入现有页面

使用支持 npm 模块的构建工具，例如 Vite。通过 CSS 设置画布的宽高。展厅监听画布自身的尺寸，页面无需占满全屏。

```html
<canvas id="car" style="display:block;width:100%;height:460px"></canvas>
```

```js
import { createShowroom, vehicle } from 'virtual-showroom'

const model = vehicle({
  url: '/models/my-car.glb',
  length: 4.65,
  yaw: 0,
  paint: ['BodyPaint'],
  finishes: [
    ['Silver', '#aab2ba', 0.88, 0.36],
    ['Blue', '#25498b', 0.91, 0.38],
  ],
})
const viewer = createShowroom(document.querySelector('#car'), { vehicle: model })
await viewer.ready
viewer.setColor(1)
viewer.view('profile')
viewer.setEffects({ night: true })
// 组件卸载或切换车型时调用 viewer.dispose()
```

初次尝试可仅配置 `url`。打开开发服务器的 [GLB 预览页](http://localhost:5173/embed.html) 选择本地模型，确认车头方向和车漆材质名。示例支持带有内嵌纹理的单个 GLB。通过 URL 加载时也支持带外部纹理的 glTF 和 Meshopt 压缩。当前没有配置 Draco 或 KTX2 解码器。

## 车辆配置

通用车漆会按视角混合金属颗粒反射和底漆，并随像素覆盖范围减弱清漆微纹理。跑车示例还启用了以下可选配置。

- `windows` 是座舱玻璃材质名数组，独立于灯罩开关。省略时会按节点名、材质名和透明度推断，传入空数组可关闭识别。对于命名模糊的模型，请显式提供材质名。用 `windowTransmission` 调整透光率。
- `mirrorGlass` 指定左右外后视镜的镜片材质名。两侧可共用网格，镜片应独立于外壳。加载时在车身两侧拟合固定平面，按观察位置实时渲染展厅与车身。镜中不递归渲染其他镜片和地板倒影。暂不适用于随车门移动的镜片。
- 默认启用车窗折射。支持浮点颜色缓冲的设备会按 5 毫米厚的平行玻璃近似计算屏幕空间偏移，最多 5 像素。屏幕外的内容、地面倒影和同一网格内混合了非玻璃材质的分组不计算这层折射。渲染器为独立车窗保留第 30 层。用 `viewer.setEffects({refraction:false})` 可省去额外的画面复制和车窗绘制。
- `bevel: true` 针对静态车漆网格，展开索引并在每个三角形的主硬边上过渡法线，范围约为 1.65 毫米。轮廓和碰撞几何保持不变。此选项增加加载时间和显存用量，跳过蒙皮、变形、实例和多材质网格。

- 在 `vehicles/<品牌>/<车型>/index.js` 默认导出车型配置，Vite 会自动发现并加入下拉菜单。把资源放入 `public/models/`，在 spec 中填写相对路径。详见[车型接入指南](../vehicles/README.md)。
- 通用适配器使用 Y 轴向上、车头朝 +Z 的坐标系。yaw 以弧度计，车头朝 −Z 时填 Math.PI。它会根据包围盒等比例缩放到 length 米、居中并落地。导出前去掉展台和地板。wheels 可指定半轮距、前轴和后轴到车身中心的绝对距离，单位为米。
- paint 和 glass 是材质名称数组。glass 用于可开关的灯罩。finishes 每项依次为名称、十六进制颜色、金属度、粗糙度。lights 用材质名称映射到颜色、日间和夜间自发光强度。tune(root) 可修正车型专用的贴图或材质。pose(id, aspect, open) 可返回自定义的 Three.js 向量 pos、target 和数值 minDistance。
- 也可以提供 create() 工厂代替 url，每次应返回独立的 Object3D 或 Promise。实例销毁时会释放其几何、材质和贴图。复杂车型可参考 `vehicles/tesla/model-y/index.js` 定义 prepare(root, bake)，按需要实现 doors(t)、color(index)、optics(night, lenses, emit)、effects(coat, ao) 和 dispose()。自定义适配器需提供 pose 和地面阴影参数 footprint。

## 生命周期与控制

创建时可传入 initialView、onProgress(0–1)、onChange(state)。下载总量已知时才有进度。onHallProgress({ hall, loaded, total }) 报告展厅资源的字节数，total 为 0 表示总量未知。ready 成功时返回 true，加载失败时拒绝，加载中已销毁时返回 false。先 dispose() 再在同一 canvas 创建下一实例。ready 后可使用以下方法。

| API                              | 用途                                                                                                  |
| -------------------------------- | ----------------------------------------------------------------------------------------------------- |
| view(id, instant)                | overview、profile、rear、detail、roof、wheel、back、front、opposite、high。第二参数为 true 可直接切换 |
| turn(x, y)                       | 水平环绕和垂直俯仰。每轴取 -1、0、1，传入 (0, 0) 平滑停止                                             |
| zoom(direction, hold)            | 1 拉近，-1 拉远。hold 为 true 时持续缩放，传 0 停止                                                   |
| setCamera({position,target,fov}) | 用两个三元素数组和垂直视场角设置自定义机位                                                            |
| setEffects(patch)                | 按需赋值 night、boxes、mirror、coat、ao、lenses、refraction、emit、sunny（仅 alpine 的晴天直射光）    |
| setSpin(boolean)                 | 自动旋转                                                                                              |
| setColor(index)                  | 切换 finishes 中的配色                                                                                |
| hasDoors、setDoors(boolean)      | 检查并操作车型自带的车门                                                                              |
| settled                          | 静止采样是否已完成                                                                                    |

## 可选的环境遮蔽烘焙

展车使用独立的单字节顶点可见度文件。更换模型、网格次序或顶点布局后应重新生成。工具适用于具有法线的静态三角形网格，默认使用 128 个方向，按 glTF 场景遍历顺序写入数据。Model Y 需要加上 `--model-y`，先应用展厅中的网格细分，再用 384 个方向烘焙。仅对信任的本地文件运行。把生成的文件 URL 传给 aoUrl。没有烘焙数据时省略该选项，仍保留实时 GTAO。

```sh
python -m pip install numpy embreex
node tools/bake.mjs public/models/aventador-lp700.glb public/models/aventador-lp700.ao
node tools/bake.mjs public/models/roadster.glb public/models/roadster.ao
node tools/bake.mjs public/models/model-y.glb public/models/model-y.ao --model-y
```

开发服务器运行时执行 `npm run test:vehicles` 检查切车、换色、机位、导入 GLB 和容器缩放。`npm run visual` 会把车型和展厅测试的截图保存到 `screenshots/`。

## 切换展厅

默认开启拖动惯性。松手后视角按释放速度减速，按住停稳再松手会直接停止。切换机位或再次拖动会取消滑行。嵌入项目可传入 `inertia: false` 关闭。

默认展厅是 Alpine Hall（`alpine`）。嵌入时请把仓库里的 `public/halls/` 复制到目标网站的静态目录。npm 包仅包含渲染代码和适配器。可以用 `hallAssets` 指定以斜杠结尾的资源路径。

```js
const viewer = createShowroom(canvas, { vehicle, initialHall: 'alpine', hallAssets: '/halls/' })
await viewer.ready
await viewer.setHall('rotunda')
```

从模块导入 `halls` 可取得全部 ID。资源按需加载，切换时保留车型、颜色和日夜设置。加载失败默认抛出异常，传入 `onHallError(error, currentHall)` 可以保留当前厅并提示用户重试。开发服务器运行时执行 `npm run test:halls` 检查展厅切换、灯光和反射。

| ID      | 建筑参考                                                                                                                   | 白天的 HDR 环境                                              |
| ------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| alpine  | [BMW Center](https://www.archdaily.com/1014173/bmw-center-atelier-fcjz)                                                    | [Alps Field](https://polyhaven.com/a/alps_field)             |
| rotunda | [NIO House Hefei](https://www.archdaily.com/1016724/nio-house-hefei-xinqiao-industrial-park-shl)                           | [Wooden Lounge](https://polyhaven.com/a/wooden_lounge)       |
| vector  | [Bugatti Geneva](https://www.artemide.com/en/projects/19/geneva-international-motorshow-bugatti)                           | [Neon Photostudio](https://polyhaven.com/a/neon_photostudio) |
| garage  | [Underground Garage Scene](https://www.cgtrader.com/free-3d-models/car/sport-car/bugatti-chiron-super-sports-300) 中的车库 | [Parking Garage](https://polyhaven.com/a/parking_garage)     |

地下车库用 `viewer.setHall('garage')` 加载。墙面涂鸦和地面光照由 Cycles 离线渲染，实时渲染器负责车身遮蔽、地面镜像和灯管反射。车身反射按灯管高度和房间边界校正视差。相机升至车顶上方时会隐藏遮挡车辆的顶部结构。

重新导出车库需要在项目根目录使用 Blender 5.2 和原始场景文件。生成的三份文件放在 `local-assets/halls`，文件名为 `garage.glb`、`garage-wall.jpg` 和 `garage-floor.jpg`。

```sh
blender -b --factory-startup --disable-autoexec "<scene.blend>" --python-exit-code 1 -P tools/export-garage.py -- "<absolute-output-directory>"
```

白天用 1K HDR 照亮建筑，夜间切到棚灯。两种模式都会从车位采集展厅环境并预过滤，供车身和地面使用。山景厅窗外另用同地点 8K 宽的全景裁片。材质贴图来自 Poly Haven 的 [Concrete Wall 008](https://polyhaven.com/a/concrete_wall_008)、[White Oak Veneer](https://polyhaven.com/a/white_oak_veneer)、[Marble 01](https://polyhaven.com/a/marble_01)、[Metal Plate 02](https://polyhaven.com/a/metal_plate_02) 和 [Smooth Concrete Floor](https://polyhaven.com/a/smooth_concrete_floor)。每组包含基础色、OpenGL 法线和遮蔽度、粗糙度、金属度合并贴图。

## 示例模型来源

Model Y 模型来自 [jamesalmeida 的 Tesla Infotainment](https://github.com/jamesalmeida/tesla-infotainment/tree/f090a05eec1aaaed684cc6c140c8e139f4fe0f48/public/car-models)。保留该项目的压缩模型和车门拆分，增加展厅材质、灯光、顶点遮蔽和轮胎接地调整。车门固定关闭。

- [2026 Tesla Model Y Performance](https://sketchfab.com/3d-models/2026-tesla-model-y-performance-8a0bc252f9da4015a02a7bd99efd4847) by BloxBloger，采用 [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/)，仅限非商业用途。商业部署前请移除或替换 `public/models/model-y.glb` 和 `model-y.ao` 并更新车型清单，或取得相应授权。

- [Bugatti Chiron Super Sport 300+](https://www.cgtrader.com/free-3d-models/car/sport-car/bugatti-chiron-super-sports-300) by vasu30122009，作品页标注 CGTrader Royalty Free License (no AI)。展厅版本调整了材质、灯光和遮蔽。

以下三款模型的随附许可文件或 glTF 元数据标注 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。展示时修改了车漆、灯光、玻璃和轮胎等材质，生成了单独的顶点遮蔽数据。

- [Lamborghini Aventador LP 700-4](https://sketchfab.com/3d-models/free-lamborghini-aventador-lp-700-4-df69d51ba10146f79c8c765810ca2132) by SDC Performance ([Aurelion](https://github.com/gilddelgado/aurelion/blob/33f8014b7011a25cdc05319c0677407debe74c18/assets/models/aventador-lp700-4.glb))
- [Lamborghini Centenario Roadster SDC](https://sketchfab.com/3d-models/lamborghini-centenario-roadster-sdc-938d3e3642cf4ea895c62c2a4bf6fc08) by [SDC Performance](https://sketchfab.com/Lambo_SC04)，来自 [Lamborghini-3D-Landing](https://github.com/LynnT-2003/Lamborghini-3D-Landing/tree/main/public/models)。
