# 把展厅用到其他项目

在仓库根目录执行 `npm pack`，然后在目标项目执行 `npm install /path/to/virtual-showroom-1.0.0.tgz`。包内包含 ES 模块、通用渲染器和 Outlander 适配器。唯一运行时依赖为 Three.js。模型、示例 UI、截图和离线工具单独存放在仓库中。

## 嵌入现有页面

使用支持 npm 模块的构建工具，例如 Vite。通过 CSS 设置画布的宽高。展厅监听画布自身的尺寸，页面无需占满全屏。

```html
<canvas id="car" style="display:block;width:100%;height:460px"></canvas>
```

```js
import {createShowroom, vehicle} from 'virtual-showroom'

const model = vehicle({
  url: '/models/my-car.glb',
  length: 4.65,
  yaw: 0,
  paint: ['BodyPaint'],
  finishes: [['Silver', '#aab2ba', .88, .36], ['Blue', '#25498b', .91, .38]]
})
const viewer = createShowroom(document.querySelector('#car'), {vehicle: model})
await viewer.ready
viewer.setColor(1)
viewer.view('profile')
viewer.setEffects({night: true})
// 组件卸载或切换车型时调用 viewer.dispose()
```

初次尝试可仅配置 `url`。打开开发服务器的 [GLB 预览页](http://localhost:5173/embed.html) 选择本地模型，确认车头方向和车漆材质名。示例支持带有内嵌纹理的单个 GLB。通过 URL 加载时也支持带外部纹理的 glTF 和 Meshopt 压缩。当前没有配置 Draco 或 KTX2 解码器。

## 车辆配置

通用车漆会按视角混合金属颗粒反射和底漆，并随像素覆盖范围减弱清漆微纹理。跑车示例还启用了以下可选配置。

- `hdrUrl` 指向 Radiance HDR 文件。白天将环境反射与柔光箱一起预计算，夜景仍使用独立灯组。示例采用 [Poly Haven 的 Studio Small 09](https://polyhaven.com/a/studio_small_09)，本地文件为 `public/models/studio_small_09_1k.hdr`。使用独立 npm 包时需自行提供该文件。
- `windows` 是座舱玻璃材质名数组，使用带角度衰减的透射近似，独立于灯罩开关。
- `bevel: true` 针对静态车漆网格，展开索引并在每个三角形的主硬边上过渡法线，范围约为 1.65 毫米。轮廓和碰撞几何保持不变。此选项增加加载时间和显存用量，跳过蒙皮、变形、实例和多材质网格。

- 在仓库的 `vehicles/catalog.js` 添加条目即可出现在下拉菜单。每条记录包含 brand、model、trim、year 和 vehicle，可选 source。使用 `?car=aventador` 或 `?car=centenario` 直达对应车型。
- 通用适配器使用 Y 轴向上、车头朝 +Z 的坐标系。yaw 以弧度计，车头朝 −Z 时填 Math.PI。它会根据包围盒等比例缩放到 length 米、居中并落地。导出前去掉展台和地板。wheels 可指定半轮距、前轴和后轴到车身中心的绝对距离，单位为米。
- paint 和 glass 是材质名称数组。glass 用于可开关的灯罩。finishes 每项依次为名称、十六进制颜色、金属度、粗糙度。lights 用材质名称映射到颜色、日间和夜间自发光强度。tune(root) 可修正车型专用的贴图或材质。pose(id, aspect, open) 可返回自定义的 Three.js 向量 pos、target 和数值 minDistance。
- 也可以提供 create() 工厂代替 url，每次应返回独立的 Object3D 或 Promise。实例销毁时会释放其几何、材质和贴图。复杂车型可参考 `vehicles/outlander/index.js` 定义 prepare(root)，按需要实现 doors(t)、color(index)、optics(night, lenses, emit)、effects(coat, ao) 和 dispose()。自定义适配器需提供 pose 和地面阴影参数 footprint。
- 复用原车适配器可从 `virtual-showroom/outlander` 导入 `outlander`，传入原车模型 URL。

## 生命周期与控制

创建时可传入 initialView、onProgress(0–1)、onChange(state)。下载总量已知时才有进度。ready 成功时返回 true，加载失败时拒绝，加载中已销毁时返回 false。先 dispose() 再在同一 canvas 创建下一实例。ready 后可使用以下方法。

| API | 用途 |
| --- | --- |
| view(id, instant) | overview、profile、rear、detail、roof。第二参数为 true 可直接切换 |
| setCamera({position,target,fov}) | 用两个三元素数组和垂直视场角设置自定义机位 |
| setEffects(patch) | 按需赋值 night、boxes、mirror、coat、ao、lenses、emit |
| setSpin(boolean) | 自动旋转 |
| setColor(index) | 切换 finishes 中的配色 |
| hasDoors、setDoors(boolean) | 检查并操作车型自带的车门 |
| settled | 静止采样是否已完成 |

## 可选的环境遮蔽烘焙

两辆跑车使用独立的单字节顶点可见度文件。烘焙只在开发机执行一次。更换模型、网格次序或顶点布局后应重新生成。工具适用于具有法线的静态三角形网格，使用 128 个方向，按 glTF 场景遍历顺序写入数据。仅对信任的本地文件运行。把生成的文件 URL 传给 aoUrl。没有烘焙数据时省略该选项，仍保留实时 GTAO。

```sh
python -m pip install numpy embreex
node tools/bake.mjs public/models/aventador/scene.gltf public/models/aventador.ao
node tools/bake.mjs public/models/roadster.glb public/models/roadster.ao
```

开发服务器运行时执行 `npm run test:vehicles` 检查切车、换色、机位、导入 GLB 和容器缩放。`npm run visual` 检查原车 19 个机位。`node materials.mjs` 更新两辆跑车的当前截图，[对比页](http://localhost:5173/screenshots/materials.html) 保留修改前的截图。

## 切换展厅

默认的 `studio` 不加载其他厅的资源。要使用新厅，请把仓库里的 `public/halls/` 复制到目标网站的静态目录。npm 包只包含渲染代码和适配器。可以用 `hallAssets` 指定以斜杠结尾的资源路径。

```js
const viewer = createShowroom(canvas, {vehicle, initialHall: 'alpine', hallAssets: '/halls/'})
await viewer.ready
await viewer.setHall('rotunda')
```

从模块导入 `halls` 可取得全部 ID。资源按需加载，切换时保留车型、颜色和日夜设置。加载失败默认抛出异常，传入 `onHallError(error, currentHall)` 可以保留当前厅并提示用户重试。开发服务器运行时执行 `npm run test:halls` 测试三辆车并生成各厅截图。

| ID | 建筑参考 | 白天的 HDR 环境 |
| --- | --- | --- |
| alpine | [BMW Center](https://www.archdaily.com/1014173/bmw-center-atelier-fcjz) | [Alps Field](https://polyhaven.com/a/alps_field) |
| rotunda | [NIO House Hefei](https://www.archdaily.com/1016724/nio-house-hefei-xinqiao-industrial-park-shl) | [Wooden Lounge](https://polyhaven.com/a/wooden_lounge) |
| vector | [Bugatti Geneva](https://www.artemide.com/en/projects/19/geneva-international-motorshow-bugatti) | [Parking Garage](https://polyhaven.com/a/parking_garage) |

白天用 1K HDR 照亮建筑，夜间切到棚灯。两种模式都会从车位采集展厅环境并预过滤，供车身和地面使用。山景厅窗外另用同地点 8K 宽的全景裁片。材质贴图来自 Poly Haven 的 [Concrete Wall 008](https://polyhaven.com/a/concrete_wall_008)、[Oak Veneer 02](https://polyhaven.com/a/oak_veneer_02)、[Metal Plate 02](https://polyhaven.com/a/metal_plate_02) 和 [Smooth Concrete Floor](https://polyhaven.com/a/smooth_concrete_floor)。每组包含基础色、OpenGL 法线和遮蔽度、粗糙度、金属度合并贴图。

## 示例模型来源

以下两款模型的随附许可文件或 glTF 元数据标注 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。展示时修改了车漆、灯光、玻璃和轮胎等材质，生成了单独的顶点遮蔽数据。原车模型的授权信息见仓库根目录 README。

- [Lamborghini Aventador SVJ SDC ( FREE )](https://sketchfab.com/3d-models/lamborghini-aventador-svj-sdc-free-784e4656aca649cca55d6b18740a19b2) by [SDC](https://sketchfab.com/3Duae)，来自 [threejslambo](https://github.com/apuroop-busetty/threejslambo)，保留了原始 license.txt。
- [Lamborghini Centenario Roadster SDC](https://sketchfab.com/3d-models/lamborghini-centenario-roadster-sdc-938d3e3642cf4ea895c62c2a4bf6fc08) by [SDC Performance](https://sketchfab.com/Lambo_SC04)，来自 [Lamborghini-3D-Landing](https://github.com/LynnT-2003/Lamborghini-3D-Landing/tree/main/public/models)。
