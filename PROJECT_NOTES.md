# Stark Garage — 3D Car Showroom (Project Context & Handoff Notes)

## Stack & Commands
- **3D Scene / Baking**: Blender 5.2 LTS (Cycles CPU + OpenImageDenoise)
  - Rebuild geometry, re-bake HDR lightmaps + 360° HDR envmap, and export GLB:
    ```powershell
    & "C:\Program Files\Blender Foundation\Blender 5.2\blender.exe" --background --python blender/bake_and_export.py
    ```
- **Web Showroom**: Three.js + Vite + `lil-gui`
  - Dev server: `npm run dev` (http://127.0.0.1:5173/)
  - Production build: `npm run build`

## Coordinate System (Blender Z-up → Three.js Y-up)
- `Three.js X =  Blender X` (room length `-16m .. +16m`; `-16m` = curved ramp entrance, `+16m` = glazed double-door)
- `Three.js Y =  Blender Z` (height `0 .. 4.8m`)
- `Three.js Z = -Blender Y` (`-8m` = window wall, `+8m` = arched-niches wall + recessed lower alcove)

## Current Architectural Setup (`blender/build_garage.py`)
- **Cross-section**: Parallel `\ \` slanted walls (9° slant toward `+Y` in Blender / `-Z` in Three.js), ceiling beams, skylights, and wall-washers aligned to the shifted ceiling.
- **Window Wall (`+Y` / Three `-Z`)**: 5 wide double-pane daylight window bays with roller shades, dark mullions, subtle `10cm` protruding slanted concrete pilasters between every bay, and **3 identical rectangular recessed warm wall-washer downlights per bay** tucked `0.42m` from the wall edge.
- **Opposite Wall (`-Y` / Three `+Z`)**: Upper slanted concrete fascia with 8 arched niches; lower `z = 0..2.65m` opens into a `5.5m` deep workshop/lounge alcove with 3 angled dark steel columns, warm recessed downlights, suspended fluorescent tubes, and a **16-step open-riser staircase** behind glass mullions on the `+X` (glass-door) side ascending into an illuminated stairwell.
- **Ramp Entrance (`-X` end wall)**: Wide `7.4m × 2.65m` rectangular portal cut into the concrete wall leading into a spacious `174°` circular-arc subterranean driveway (`R = 10.55m`, flush `z = 0` transition to garage floor, tall curved brushed-steel wall with 28 cool-white uplights, watertight jambs, no visible end cap or ceiling).
- **Glazed Double-Door (`+X` end wall)**: Recessed warm-lit grid glass double-door with cyan recessed floor accent LEDs.

## Three.js Rendering & Controls (`src/main.js`, `src/textures.js`, `src/ReflectiveFloor.js`)
- **Lighting & Materials**:
  - Baked Cycles HDR irradiance lightmaps (`public/assets/lm_shell.hdr`, `lm_floor.hdr`) on `uv1` (`flipY = false`).
  - 360° Cycles HDR environment map (`public/assets/env_garage.hdr`) via `PMREMGenerator` for realistic IBL reflections (ready for metallic car paint).
  - Clean monolithic cast architectural concrete (no grid lines or tie-rod holes), dark polished concrete floor with expansion joints, yellow parking bay lines, and real-time HDR planar reflections (`ReflectiveFloor.js`).
  - Post-processing: `ACESFilmicToneMapping` + selective `UnrealBloomPass`.
- **Controls**:
  - Standard Three.js `OrbitControls` orbiting the garage center `(0, 1.25, 0)` with ray-based dynamic `maxDistance` wall clamping (smooth, zero zoom jump).
  - Keyboard shortcuts: `1`–`6` camera presets, `H` toggle `lil-gui`.
  - **`lil-gui`** (`Lighting` folder only, no extra page HUD):
    - `Ceiling Lights`: controls the 15 identical wall-washer fixtures + 15 identical wall-grazing `PointLight`s (keeps roof skylights natural daylight).
    - `Ramp Uplights`: controls the 28 ramp entrance uplights & curved steel wall light cones.
    - `Staircase Lights`: controls the warm stairwell & alcove lighting.

## Next Step (Ready When You Are)
- Drop 3D car models (`.glb` / `.gltf`) into `window.showroom.carsGroup`, aligned to the 5 precomputed window bays in `window.showroom.CAR_BAYS`.
