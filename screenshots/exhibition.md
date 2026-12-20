# 展厅照片对照

以下截图由 `halls.test.mjs` 在 1280 × 720 下生成。实拍与展厅的环境和机位有差异，比较的是车身反射、灯光与接地关系。项目的逐像素相似度测试另以原 Outlander 页面为基准。

## Chiron Super Sport 300+

[伦敦交车照](https://www.topgear.com/car-news/supercars/pic-day-three-chiron-super-sport-300-delivered-london)里，明亮的墙面照出黑车的弧线，侧进气口仍然偏暗。对照 [Bugatti 官方资料](https://newsroom.bugatti.com/press-releases/first-bugatti-chiron-super-sport-300-ready-for-launch)保留黑色碳纤维和橙色条纹。Alpine Hall 的玻璃天花会形成更密的网格反射，内侧两道长灯让引擎盖和翼子板上出现连续高光。

![Chiron 低机位](exhibition-bugatti.png)

[CGTrader 商品图](https://www.cgtrader.com/free-3d-models/car/sport-car/bugatti-chiron-super-sports-300)中，四组日行灯轮廓在暗处也能辨认。这里让灯框直接发光，保留透明外罩，压低进气口深处的散热器反射。Studio 使用原展厅的柔光箱，没有导入地下车库。

![棚拍视角](bugatti-studio.png)
![前灯与蜂窝格栅](bugatti-detail.png)
![隧道夜景](bugatti-rear.png)

## 地下车库对照

选择 Underground 和 Chiron 300+，回到 Overview 即可查看低机位。将 [1920 × 1080 截图](garage-1920.png) 与[商品原图](https://img-new.cgtrader.com/items/5154826/680951933d/bugatti-chiron-super-sports-300-3d-model-680951933d.webp)对照，挡风玻璃上沿、前翼子板和车门上都有连续的灯管反射。灯腔内部的二次反射、远处墙面与原图仍有差异。

![地下车库日间](hall-garage.png)
![地下车库夜间](hall-garage-night.png)

## Aventador SVJ

[日内瓦车展实拍](https://car.watch.impress.co.jp/docs/event_repo/geneva2019/1173573.html)和[展台后视角](https://commons.wikimedia.org/wiki/File:Lamborghini_Aventador_SVJ_Roadster,_GIMS_2019,_Le_Grand-Saconnex_(GIMS0761).jpg)中的 Roadster 在前唇与轮胎附近有紧贴地面的暗部，外侧的阴影更柔。示例采用项目已有的 Coupé。四个建筑展厅都按车模垂直投影生成两种宽度的接触阴影，Alpine Hall 额外用天窗和立柱的光照方向生成车影。车门开合时逐帧更新活动部件的投影，拖动镜头时复用。

![SVJ 低机位](exhibition-aventador.png)

## 从用户提供的文件重新生成

从 `textures.zip` 解压得到包含 `Wheel1A_diff.png` 的目录。以 Blender 5.2 后台打开 `uploads_files_4478463_Underground+Garage+Scene.blend`，用下列命令生成模型。替换尖括号内的路径。烘焙所用的 Python 环境需安装 numpy 和 embreex。

```sh
blender -b --factory-startup --disable-autoexec "<scene.blend>" --python-exit-code 1 -P tools/export-bugatti.py -- "<textures>" public/models/bugatti.glb
node tools/bake.mjs public/models/bugatti.glb public/models/bugatti.ao
```

只导出 car 集合，按 4.73 米展示长度归一化。车漆和玻璃使用实时材质，另外五种车色仅供展厅预览。原始文件未修改。
