# Native showroom

This Windows x64 prototype renders the selected car in Alpine Hall using Direct3D 12. It has its own build and executable. Neither the Vite entries nor the web package import this directory.

## Run

Install the Visual Studio C++ x64 Build Tools, the Windows SDK with DirectXMath, Node.js 24 or later and the repository dependencies (`npm ci`). The build uses local Chrome or Playwright Chromium (`npx playwright install chromium`) to load the hall builder. Use a Direct3D 12 adapter with 4x MSAA support for RGBA16F and D32. From the repository root in PowerShell, run

```powershell
.\research\native\build.cmd
node research/native/check.mjs
.\research\native\out\showroom.exe
```

Drag to orbit, scroll to zoom and press Escape to close. Run the executable from the checkout. It expects the generated meshes and textures beside it and compiles `../studio.hlsl` at startup.

The upper-left status panel shows the current view, 4x MSAA, active temporal filter, input and output dimensions and horizontal render scale. Click **DLSS Quality**, **DLAA** or **TAA** to select an available mode and return to color. The NVIDIA buttons are available when launched with `--dlss` or `--dlaa` on supported systems. Press **H** to hide or restore the panel. In guide views all three temporal indicators are inactive.

The panel is composited after grading and excluded from image comparisons. The checks also capture the panel separately in `out/status.png` and validate the highlights after simulated selections, hiding and switching to depth.

Press **T** in color mode to toggle temporal antialiasing over 4x MSAA. It starts enabled. A stationary view settles over nine samples and then stops drawing. The color history stores linear HDR and view depth in alternating RGBA16F textures. Camera matrices and motion vectors exclude the subpixel sample offsets. During motion the shader recenters the current sample, reprojects history, rejects depth mismatches and limits old color to the current 3 by 3 neighborhood. Camera cuts and leaving temporal mode discard accumulation. The raw guides remain single-frame inputs.

In color mode, drag **Sharpness** from 0 to 100%, or press **+** and **-** for five-point steps. Toggle it with **S** or click the label. The default 54% approximates the settled Web filter. Moving frames and frames without temporal history use one third of the selected strength. The filter limits sharpening near high-contrast foreground edges. It runs on display-linear color after temporal reconstruction and grading, before sRGB encoding and the panel. Diagnostic views bypass sharpening. Compare `out/taaUnsharpened.png` and `out/taaHero.png` after the native checks.

## Car selection

Click a car in the status panel, or use the function keys with the panel shown or hidden. The viewer keeps the camera, resolution, AA and reflection settings. The first load of each selection reads the mesh and atlas, regenerates its shadows, discards temporal history and rebuilds DXR geometry when enabled.

| Key | Model                                               | ID           |
| --- | --------------------------------------------------- | ------------ |
| F1  | Lamborghini Aventador LP 700-4 (default)            | `aventador`  |
| F2  | Tesla Model Y Performance                           | `model-y`    |
| F3  | Lamborghini Centenario Roadster                     | `centenario` |
| F4  | Ferrari SF-26                                       | `sf26`       |
| F5  | Bugatti Chiron Super Sport 300+ (local assets only) | `bugatti`    |

Start directly in a car with `out\showroom.exe --dlss --car sf26` from this directory. The local build includes the Chiron only when both `local-assets/models/bugatti.glb` and `bugatti.ao` are available. Keep the generated files in the ignored out directory. See [asset credits and usage restrictions](../../ASSETS.md), including the noncommercial Model Y and optional licensed Chiron.

Run `node research/native/check-cars.mjs` from the repository root to click each selector, save PNGs and verify the return to the Aventador. Add `--dxr` for reflection testing and `--dlss` or `--dlaa` for NVIDIA rendering.

## Output resolution

Click the resolution row or press **R** to cycle through 720p, 1080p, 1440p and 4K UHD. The viewer starts at 1440p on displays at least 1440 pixels tall, 1080p on displays at least 1080 pixels tall and 720p otherwise. Override this with `--720p`, `--1080p`, `--1440p` or `--4k`. For example, run `.\research\native\out\showroom.exe --dlaa --4k` after setting up Streamline.

The window fits the available desktop at 16:9. If the selected output is larger, Windows scales the preview down. The status row shows render and output dimensions. Switching resolutions resets temporal history and recreates the size-dependent targets while keeping the camera and selected filter.

Run `node research/native/resolutions.mjs` for native TAA captures. Add `--dlaa` for DLAA or `--dlss` for all three modes on supported hardware. The test cycles through the outputs on one swap chain per mode, checks framing and saves full-resolution PNGs such as `out/resolution-dlaa-2160.png`. The regular comparison suite stays at 720p.

## DXR reflections

Run `.\research\native\out\showroom.exe --dlaa --1440p --dxr` to start with reflections enabled. Press **X** in the viewer to switch them on or off. The title shows the active state. The default is off. The feature also works with native TAA, MSAA and DLSS Quality. Diagnostic views use the raster path.

The build uses the Windows SDK's DXC when available. Rerun build.cmd after shader edits to refresh the compiled ray tracing variants. The viewer checks for DXR tier 1.1 and Shader Model 6.5 and falls back to raster reflections when unavailable.

One inline ray per shaded paint, cabin glass or floor pixel tests the static hall and opaque vehicle triangles. The hit supplies a single reflected lighting sample. Car hits use approximate diffuse shading. The probe still supplies rough lobes and misses, and the filtered planar pass preserves the broad floor reflection. The floor is analytic and doesn't participate as a triangle hit. The acceleration structures assume a stationary car and are allocated on first use.

Run `node research/native/resolutions.mjs --dxr --dlss` to test all three temporal modes, including a toggle back to raster. Drop the final flag for TAA alone. Captures use the `out/resolution-dxr-` prefix.

## DLSS 5 Neural Rendering access

Checked 2026-12-22. [NVIDIA's developer forum response](https://forums.developer.nvidia.com/t/official-dlss-5-neural-rendering-plugin-access-for-unreal-engine-5-8-2/382731/11) describes partner-only access. The [DLSS download page](https://developer.nvidia.com/rtx/dlss) and [Streamline releases](https://github.com/NVIDIA-RTX/Streamline/releases) list no public Neural Rendering SDK in this check.

The installed Streamline 2.14.16 headers define `kFeatureDLSS_NR` (1004). The package lacks `sl.dlss_nr.dll` and an NR integration guide. The probe checks for that file only. Its presence alone would leave driver support and actual NR execution unverified. The viewer evaluates `kFeatureDLSS` for DLAA and Quality.

[NVIDIA's research overview](https://research.nvidia.com/labs/adlr/DLSS5/) describes rendered color, motion vectors, temporal state and artistic controls. The viewer already produces color and camera motion vectors and handles history resets. The public research leaves the exact integration contract open.

When an official SDK becomes available, verify licensing, runtime requirements, buffer formats, motion conventions, history ownership and placement relative to grading and UI. Query NR support on the active adapter and verify a successful evaluation before showing an active status. Compare matched captures during orbit, camera cuts and resolution changes, keeping the existing paths available for fallback.

## Optional Streamline capability check

The Windows x64 setup script downloads the [NVIDIA Streamline 2.14.16 release](https://github.com/NVIDIA-RTX/Streamline/releases/tag/v2.14.16), verifies the pinned SHA-256 and extracts headers, binaries and licenses under the ignored `out/streamline` directory. Review the bundled licenses before redistributing any binaries. Rebuild after setup.

```powershell
.\research\native\setup-streamline.ps1
.\research\native\build.cmd
.\research\native\out\showroom.exe --streamline
node research/native/compare.mjs --streamline
```

The standalone probe uses the viewer's adapter selection and D3D12 device creation. It verifies the NVIDIA interposer signature, initializes in manual mode with local plugins, binds the device and queries features against its adapter LUID. It asks NGX for DLAA and DLSS Quality input dimensions at the viewer's output size. Exit code 0 indicates both settings queries and shutdown succeeded. Code 2 indicates an unavailable SDK, initialization failure or unsuccessful readiness check. Other feature results are informational. A missing plugin leaves hardware support undetermined.

The added flag on the comparison command runs the probe before the regular tests. The ordinary viewer and captures use the existing MSAA and temporal paths without loading Streamline. Builds without the SDK headers retain the renderer and report the missing integration on request.

## NVIDIA DLAA and DLSS Super Resolution

After the optional setup and build, launch either viewer mode from the repository root.

```powershell
.\research\native\out\showroom.exe --dlaa
.\research\native\out\showroom.exe --dlss
```

Press **Q** to switch between DLSS Quality and DLAA, **D** to switch between the selected NVIDIA mode and native TAA, or **T** to disable or restore temporal filtering. The title shows the current mode. All paths use 4x MSAA. DLAA runs at the selected output size. Quality uses the input size recommended by Streamline for that output. The normal launch still starts with native TAA.

Quality renders the main scene, mirrored scene and guides into the upper-left portion of full-size targets. The input tags and motion vector scale follow the active dimensions. Output, projection aspect ratio and grading stay at display size. The smaller viewport reduces scene shading work, while allocations, clears, mirror resolve and some filtering still cover the full size. Switching NVIDIA modes releases the previous feature after its fence completes and resets history. The guide views use full resolution.

If Quality sizing is unavailable the viewer selects DLAA. If Streamline initialization or evaluation fails the viewer falls back to native TAA. The dedicated captures fail on fallback to avoid mislabeled results.

The DLAA pass uses the resolved scene-linear HDR, device depth and current-to-previous pixel motion before the film curve. It supplies unjittered camera transforms, the projected pixel displacement and a reset on camera cuts or temporal mode changes. Streamline receives a separate RGBA16F output texture and presents through its swap chain proxy. The graphics pass rebinds renderer state and applies the same color grade as native TAA.

Run `node research/native/compare.mjs --dlss` to check both NVIDIA modes or use `--dlaa` for DLAA alone. The comparison runs the capability check and regular tests, then checks matching still, orbit and zoom poses. Inspect `out/hero.png`, `out/taaHero.png`, `out/dlaaHero.png` and `out/dlssHero.png` side by side. The NVIDIA captures use a hidden window for the same presentation path as the interactive viewer.

## Inspect the frame

Use the number row while the window is focused. Each key selects a display mode. The three single-sample guide textures are produced on every draw, regardless of which view is displayed.

| Key | Display                                              | Capture format                                                                      |
| --- | ---------------------------------------------------- | ----------------------------------------------------------------------------------- |
| 1   | Alpine Hall                                          | `.rgba` RGBA8 after the film curve                                                  |
| 2   | Highlights at two stops lower exposure               | `.hdr16` RGBA16F linear scene color before exposure and tone mapping                |
| 3   | Near surfaces appear brighter                        | `.depth32` R32F device depth, near 0 and far 1                                      |
| 4   | Motion direction and magnitude during orbit and zoom | `.motion16` RG16F displacement from current to previous pixel, +X right and +Y down |
| 5   | GTAO visibility before material weighting            | `ao.png` from the hero camera during checks                                         |

The files contain 1280 by 720 tightly packed pixels in top-down row order, little endian, without headers. The orbit camera has a 27 degree vertical field of view and clip planes at 0.05 and 100 metres. Reference captures and modes 2 through 5 use unjittered 4x MSAA. The resolve averages linear color across four samples and uses the closest depth sample for reprojection. The display path applies the web daylight contrast, vignette, film curve and sRGB conversion after the linear resolve. The HDR guide remains scene-linear. The guide textures return to COMMON after each frame.

History starts with zero displacement and resets on a camera cut. The model is static. Only camera motion is represented, including the floor plane and a distant background. Motion for doors, reflections and transparency is outside this test. The window renders on demand, so a held image shows the last submitted frame.

## Checks

The temporal checks write `taaHero.png`, `taaCut.png`, `taaOrbit.png`, `taaZoom.png` and `taaStill.png` under `out/`. They compare against the same poses without temporal filtering, check zero stationary motion and measure fine detail on the fender. A nine-frame orbit advances 0.001 radians per frame in each mode. The test compares mean green-channel deviation from adjacent frames across the car region. This includes genuine motion and can also decrease with blur.

The check script exercises presentation and simulated drag and wheel input in a hidden Win32 window. It captures the front view, highlight preview, orbit, zoom, stationary depth preview and cuts to the rear view, the web hero camera (25 degrees vertical FOV) and a side window close-up (18 degrees). The close-up checks the depth of the seat, opposite door and hall through the glass. The tests check HDR range, depth, zero motion at rest and on cuts, vehicle coverage and agreement with independent floor reprojection within 0.1 pixel at four points. The hero check also looks for the window frame, reflected roof grid, orange paint reflected on the slabs and contact shadows at both visible tyres. It also verifies headlamp contrast and side intake brightness. PNG previews and raw buffers stay in the ignored out directory.

### Compare with the web renderer

After building, run `node research/native/compare.mjs` from the repository root. It runs the native checks, starts a loopback Vite server and captures the web Aventador in soft daylight at the same four 1280 by 720 camera poses. It writes `web-*.png` and `comparison.json` under `out/`.

The report measures mean absolute error per sRGB channel on a 0 to 255 scale. The floor sample is the bottom 100 rows. The orange sample uses a colour threshold on the web image only, so it includes some trim and excludes neutral highlights. Regression limits are 10 for the floor and 11 for orange pixels in the three exterior views. Additional fixed patches check the windshield in the hero view (limit 13) and the side window in the close-up (limit 14). These checks cover one finish and lighting setup. Inspect the images for local differences in reflections, antialiasing and glass.

## Scope

- The build converts the repository GLB and baked vertex occlusion to a static indexed mesh. It uses the existing Three.js Meshopt decoder and normal refinement at build time. The executable reads the generated meshes, texture data and HLSL.
- The SVM4 vehicle header appends separate index counts for lamp covers and cabin glass. Both ranges follow the opaque geometry and render without depth writes. The hall retains its SVM2 header. Vehicle vertices carry position, normal, linear RGB (optical coordinates for headlamp emitters), occlusion, roughness, metalness or negative emission, and a flat material tag. Positive tags encode paint density, negative fractions encode coat roughness, and -2 through -5 select headlamp optics, intake mesh, tyres and interior surfaces respectively. Rebuild the mesh and executable together.
- Arancio Argos uses a warm pigmented base, body-fixed flakes with separate broad and directional reflections, and a Fresnel clearcoat with fine surface variation and a wider haze lobe. The hero comparison checks the sky reflection on the hood and the shaded door separately, with mean absolute error limits of 10 and 5 respectively. The orbit and zoom tests reproject a patch of the door into the previous frame and check that the 95th percentile change in linear red remains below 3%. This covers the fixed test views only.
- The build prefilters the [Alps Field panorama](https://polyhaven.com/a/alps_field) (Poly Haven, CC0) into six linear RGBA16F levels in `out/alps.bin`. Reflections sample the GGX levels by roughness. Diffuse lighting uses the cosine-weighted coarsest level. The rougher surfaces blend toward this outdoor lighting.
- At build time, `hall.mjs` serves the local hall modules on loopback, runs the web architecture builder in Chromium and flattens its fixture instances. The hall stream stores UVs, material slot and emission in the four finish fields. The executable draws the room natively, including the 8K panorama, concrete and floor textures. See the [asset credits](../../ASSETS.md).
- At startup D3D12 renders the static room into a six-face 1024px HDR probe at vehicle height, filters seven mip levels and uses box projection for view-dependent reflections. This probe excludes the car.
- The floor renders the hall and car from a mirrored camera on every draw. The reflection reuses the 4x MSAA color and depth targets before the main view and has seven filtered levels. Roughness, normal variation, view angle and occlusion control the slab reflections. Rebuild after changing the packed slab texture in `hall.mjs`.
- The static car casts two shadows into one 512 by 512 texture covering eight metres. Red stores the overhead silhouette and green stores the projection along the daylight direction in Alpine Hall. The floor shader combines them with tyre contact falloff, soft overhead grid shadows and the two blur radii from the web pier mask. The slab scan uses six mip levels and anisotropic filtering.
- A 2048 by 2048 orthographic depth capture covers the stationary car in a 6.6 metre light volume. The main and mirrored views share the same 16-tap depth comparison filter with receiver-plane bias. Rebuild the shadow map if the car pose or light direction changes.
- The main pass saves linear colour and view depth before drawing the cabin glass. It reuses the HDR guide as scratch space until the final resolve. The 5 mm window profile uses an index of refraction of 1.52, model-specific normal transmission and view-dependent Fresnel reflection. The screen-space shift is capped at five pixels and fades near foreground edges. The floor mirror uses the same panes without the refraction lookup. Depth and motion still describe the opaque surfaces behind the windows.
- The half-resolution GTAO pass searches three slices with six steps per side over a 42 cm radius. A 5 by 5 filter follows local depth slopes and a depth-weighted 3 by 3 upsample restores full resolution. The HDR resolve applies 55% strength before grading, attenuated on highlights, transparent layers and existing floor contact shadows. Key 5 shows the unweighted visibility, with white for unoccluded surfaces. Off-screen and hidden geometry cannot contribute.
- The viewer uses a single pose and one frame in flight. The Aventador keeps its original simplified materials. The additional cars use default finishes and packed base-color textures from the Web presets. Decals use alpha testing. Interactive doors and finish selection are unavailable.
- Sun and night modes and animated object motion are future work.

## Asset credit

[Free Lamborghini Aventador LP 700-4](https://sketchfab.com/3d-models/free-lamborghini-aventador-lp-700-4-df69d51ba10146f79c8c765810ca2132) by SDC Performance, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Adapted from the [showroom asset](../../ASSETS.md) with flattened transforms, revised materials and simplified glazing.
