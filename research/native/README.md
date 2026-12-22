# Native Aventador study

This Windows x64 prototype renders the closed Aventador in Alpine Hall using Direct3D 12. It has its own build and executable. Neither the Vite entries nor the web package import this directory.

## Run

Install the Visual Studio C++ x64 Build Tools, the Windows SDK with DirectXMath, Node.js 24 or later and the repository dependencies (`npm ci`). The build uses local Chrome or Playwright Chromium (`npx playwright install chromium`) to load the hall builder. Use a Direct3D 12 adapter with 4x MSAA support for RGBA16F and D32. From the repository root in PowerShell, run

```powershell
.\research\native\build.cmd
node research/native/check.mjs
.\research\native\out\showroom.exe
```

Drag to orbit, scroll to zoom and press Escape to close. Run the executable from the checkout. It expects the generated meshes and textures beside it and compiles `../studio.hlsl` at startup.

## Inspect the frame

Use the number row while the window is focused. Each key selects a display mode. The three single-sample guide textures are produced on every draw, regardless of which view is displayed.

| Key | Display                                              | Capture format                                                                      |
| --- | ---------------------------------------------------- | ----------------------------------------------------------------------------------- |
| 1   | Alpine Hall                                          | `.rgba` RGBA8 after the film curve                                                  |
| 2   | Highlights at two stops lower exposure               | `.hdr16` RGBA16F linear scene color before exposure and tone mapping                |
| 3   | Near surfaces appear brighter                        | `.depth32` R32F device depth, near 0 and far 1                                      |
| 4   | Motion direction and magnitude during orbit and zoom | `.motion16` RG16F displacement from current to previous pixel, +X right and +Y down |

The files contain 1280 by 720 tightly packed pixels in top-down row order, little endian, without headers. The orbit camera has a 27 degree vertical field of view and clip planes at 0.05 and 100 metres. There is no projection jitter. The resolve averages linear color across four samples and uses the closest depth sample for reprojection. The display path applies the film curve per sample. The guide textures return to COMMON after each frame.

History starts with zero displacement and resets on a camera cut. The model is static. Only camera motion is represented, including the floor plane and a distant background. Motion for doors, reflections and transparency is outside this test. The window renders on demand, so a held image shows the last submitted frame.

## Checks

The check script exercises presentation and simulated drag and wheel input in a hidden Win32 window. It captures the front view, highlight preview, orbit, zoom, stationary depth preview and cuts to the rear view and the web hero camera (25 degrees vertical FOV). The tests check HDR range, depth, zero motion at rest and on cuts, vehicle coverage and agreement with independent floor reprojection within 0.1 pixel at four points. The hero check also looks for the window frame and reflected roof grid. PNG previews and raw buffers stay in the ignored out directory.

## Scope

- The build converts the repository GLB and baked vertex occlusion to a static indexed mesh. It uses the existing Three.js Meshopt decoder and normal refinement at build time. The executable reads the generated meshes, texture data and HLSL.
- The vehicle SVM2 vertex stream contains position, normal, linear RGB, occlusion, roughness, a material value and flake density. Negative material values denote emissive strength. Other values denote metalness. Rebuild the mesh and executable together.
- Arancio Argos uses a warm pigmented base, body-fixed grain filtered by pixel footprint and a separate Fresnel clearcoat. The orbit and zoom tests reproject a patch of the door into the previous frame and check that the 95th percentile change in linear red remains below 3%. This covers the fixed test views only.
- The build prefilters the [Alps Field panorama](https://polyhaven.com/a/alps_field) (Poly Haven, CC0) into six linear RGBA16F levels in `out/alps.bin`. Reflections sample the GGX levels by roughness. Diffuse lighting uses the cosine-weighted coarsest level. The rougher surfaces blend toward this outdoor lighting.
- At build time, `hall.mjs` serves the local hall modules on loopback, runs the web architecture builder in Chromium and flattens its fixture instances. The hall stream stores UVs, material slot and emission in the four finish fields. The executable draws the room natively, including the 8K panorama, concrete and floor textures. See the [asset credits](../../ASSETS.md).
- At startup D3D12 renders the static room into a six-face 1024px HDR probe at vehicle height, filters seven mip levels and uses box projection for view-dependent reflections. This probe excludes the car. The floor uses an approximate room reflection and analytic contact shadows.
- The viewer uses a fixed 1280 by 720 target, opaque car windows, a single pose and one frame in flight. It omits transparent lamp covers, vehicle atlas textures and the interactive doors.
- Sun and night modes, planar vehicle reflections, animated object motion and NVIDIA Streamline are future work. This build does not load any DLSS components.

## Asset credit

[Free Lamborghini Aventador LP 700-4](https://sketchfab.com/3d-models/free-lamborghini-aventador-lp-700-4-df69d51ba10146f79c8c765810ca2132) by SDC Performance, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Adapted from the [showroom asset](../../ASSETS.md) with flattened transforms, revised materials and simplified glazing.
