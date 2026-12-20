# Forma Studio

An independent Three.js WebGL showroom study of [Neotix’s Outlander demo](https://hpe-testdrive-demo.vercel.app/). Run `npm ci` and `npm run dev`. Use the URL printed by Vite. Drag to orbit, scroll or pinch to zoom. The sliders icon opens six rendering experiments. Try disabling **Softbox lighting** first, then orbit the front fender. The uniform environment leaves the same paint and geometry in place but removes the long highlights that reveal curvature.

![Studio overview](test.png)

## Asset dependency

The viewer loads [the processed Outlander](public/models/outlander.glb) locally. Vite includes it in dist/models during the build. No external server is needed at runtime. The original file came from [the demo](https://hpe-testdrive-demo.vercel.app/models/outlander.glb). Both the site credits and file metadata identify [Mitsubishi Outlander PHEV (2026) by geyges](https://sketchfab.com/3d-models/mitsubishi-outlander-phev-2026-e41b50e2ab774b59834b1c3859f31123) under Sketchfab Standard. Before publishing, secure rights for the model and any processed derivative, and host your own authorized version. To override the bundled asset, set `VITE_CAR_URL` in `.env.local` and restart Vite. The viewer expects the demo’s Car root, door metadata, material names, meter scale and _AO attributes. A stock Sketchfab export may need preparation.

## What the reference does

Evidence comes from the [deployed module](https://hpe-testdrive-demo.vercel.app/assets/index-t1ZfEMax.js), GLB metadata and a browser capture of the opening headlight shot. The identifiers and approximate character offsets below apply to that build. Shader values are from static inspection. They describe configured behavior and can vary with the active mode.

| Area | Evidence and interpretation | Implementation here |
| --- | --- | --- |
| Geometry | GLB JSON lists 320 nodes, 303 mesh primitives, 1,114,923 triangles, 69 materials and five images in 10,737,908 bytes. Meshopt compression and quantization help delivery. | GLTFLoader and MeshoptDecoder in main.js. The doors interpolate from identity to their authored 60° rotations. There are no animation clips. |
| Studio | Near 1,359,432 the studio builds a 42 m radius backdrop and feathered light cards. A 4.6 × 10.8 m overhead bank at 5.4 m and two 15 × 0.9 m strips flank the car. Near 1,398,480 the renderer captures lighting without the car and prepares day and night maps. | studio.js builds a separate lighting scene. PMREM prefilters it for different material roughness levels. Separate day and night maps preserve the unlit strips as dark shapes in the daytime reflections. |
| Paint | Near 1,257,120 the Moonstone preset pairs #6a7d93 with metalness 0.92 and roughness 0.38. The outer coat has strength 1 and roughness 0.028. Fine flake and broader orange-peel perturbations affect separate normals. Screen derivatives fade fine detail at distance. | car.js modifies MeshPhysicalMaterial with GLSL. A rough base spreads the reflections, while the smoother coat keeps a sharp white highlight. The noise functions and paint selection are approximations. |
| Occlusion | Every primitive stores a normalized 8-bit _AO value per vertex. Only 22 primitives have UV0. The dW material setup adjusts occlusion when doors open and when the camera moves inside. | car.js multiplies indirect diffuse, specular and coat lighting by interpolated vertex occlusion. This version keeps the shading fixed as doors move. |
| Floor | The studio combines planar reflection, grazing-angle Fresnel, roughness noise and a 320 × 512 underside contact map with separate scales for tires and chassis. | studio.js uses a reflected camera, a 12-tap blur, Fresnel weighting and analytic tire and chassis shadows based on the rig. The mirror switch changes the visual contribution only. |
| Finishing | The reference uses Three.js WebGPU node materials, a GT tone curve, grading, vignette, grain and bloom. | WebGL2 with linear compositing, GT-style tone mapping, mip-based bloom, depth-based contact shading and FXAA in pipeline.js. The build focuses on the exterior studio. It omits the driving simulation, cabin mode, intro and outdoor scenes. |

## Verification

Run `npm run build` for production. With the dev server on port 5173 and Google Chrome installed, `npm test` exercises the camera presets, red paint, doors, night mode, effect switches and rotation. It records test.png, rear.png, mobile.png, detail.png and lab.png for visual review and reports browser errors. The test blocks external HTTP requests and checks that the bundled model loads. Set `SHOWROOM_URL` to test a different local server origin. The mobile check uses a narrow browser viewport. GPU performance on a physical phone remains unmeasured.
## Paired visual tests

Run `npm run visual` with Vite running and open [the slider report](http://localhost:5173/screenshots/index.html). The 14 camera and lighting combinations in shots.mjs use a 960 × 540 viewport, red paint, doors closed and a 29° vertical field of view. Four shots exercise the real camera presets. The remaining poses use explicit camera transforms. Reference images were captured in Chrome using the public demo's applyShot method. To replace the reference captures deliberately, use `npm run reference` with network access, inspect for overlays, then rerun the local test. Reference images and the report stay outside the production build.

metrics.mjs compares the actual camera transforms, calculates full-frame RGB mean absolute error and non-overlapping 8 × 8 block luminance SSIM, and saves 4× absolute differences. A camera mismatch fails the test. Each shot must remain within 1 RGB error unit and 0.01 SSIM of the reviewed baseline in screenshots/baseline.json or improve. These are local regression tolerances. They do not imply exact equality. screenshots/initial.json records the first paired measurement before the lighting adjustments. Different GPUs and browser versions can change the results.

The original front emblem retains Material_6991 with metalness 0.8 and roughness 0.3. The dark overhead strip interrupts the reflected softbox in the hood, windshield and grille. The original lens uses IOR 1.5, roughness 0.02 and transmission weight 0.93. optics.js uses custom source-one, destination-one-minus-source-alpha blending in a linear render target, so the reflected radiance is independent of the transmitted background. The detailed reference uses GTAO, temporal antialiasing and a separate emissive bloom pass. The local depth sampling, housing shading, bloom and FXAA remain approximations.
