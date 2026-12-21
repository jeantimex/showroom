# Showroom realism checklist

Work through one item at a time. After each change, compare matched renders, run the relevant tests, and record what to inspect. After visual approval, check the box, commit the reviewed changes, push to main and verify the GitHub Pages deployment. If a trial costs more than it adds, record the decision and keep the simpler version.

## Lighting and color

- [x] **1. Oak Rotunda daylight.** Balance the overhead diffuser and camera while preserving warm accents. Check Pearl White, Rosso and a dark finish. Confirm that night and other rooms retain their previous appearance.
- [x] **2. Underground daylight.** Tune the fluorescent tubes and share floor brightness between the visible floor and the reflection probe. Compare the hood, door gradients, tyre contact and floor glare on the Model Y and SF-26. Check low camera angles for bloom.
- [x] **3. Room calibration and regression tests.** Add a repeatable gray, white and chrome reference scene. Check the center and both axle positions, daytime and night. Keep deliberate color in the Light Tunnel. Verify that changing paint never changes exposure.

## Performance and surface detail

- [ ] **4. Moving reflection cost.** Establish repeatable GPU timings and draw counts. Test a cheaper reflected vehicle during orbit. Check for sliding, popping and loss of detail when the camera stops. Keep full quality for settled frames.
- [ ] **5. Local diffuse lighting.** Compare a small baked lighting grid against the current single probe in Underground. Look for a continuous gradient across doors and hood with no seams or double lighting. Retain the existing glossy reflections.
- [ ] **6. Reusable paint finishes.** Separate flake density and clearcoat roughness by finish. Compare solid, pearl and metallic paint in all rooms, close up and in motion. Preserve livery masks and existing presets.
- [ ] **7. Glass and cabin.** Check windscreen reflections, seat visibility, roof tint and overlapping panes in bright and dark rooms. Verify that the floor reflection stays consistent.
- [ ] **8. Self-reflections.** Evaluate local reflections around mirrors, fenders and spoilers. Check moving views for missing geometry or screen-edge artifacts before accepting the cost.
- [ ] **9. Highlight handling and probe detail.** Test saturated paint, lamps and deep shadows. Increase reflection resolution only if the improvement survives a moving comparison and justifies the memory and load time.

## Release check

- [ ] **10. Validate across vehicles and devices.** Recheck approved views, hall switches, paint changes, motion and idle rendering. Compare GPU time, memory and loading against the same device and viewport. Include a lower-power device when available.

## Review log

### 1. Oak Rotunda daylight — approved

Use the same camera and finish for each comparison. Look for a pearl-white hood, gentle warm reflections on the doors, amber perimeter lights and visible grain in the oak. Check that Ferrari red stays saturated and that black trim retains detail.

Run `npm run dev` and open `/?car=model-y&hall=rotunda` on the local server. Inspect the hood and doors while orbiting, switch to Solid Black, then check `/?car=sf26&hall=rotunda`. Return to Alpine and back to check that the room settings reset.

The daytime ceiling diffuser and linear camera gains apply to every vehicle. At 1280 × 720 the median hood RGB in the 30 × 20 patch starting at (369, 354) changed from (227, 211, 184) to (223, 221, 219). Oak night and Alpine control captures differed by at most one channel level. The hall suite checks hood exposure, color cast and wall warmth at 960 × 540.

### 2. Underground daylight — approved

Open `/?car=model-y&hall=garage` and compare Pearl White against the bright concrete. Check the door gradient in profile, the tyre shadows, and the gaps between fluorescent tubes at a low angle. Try Ultra Red and Solid Black, then inspect the Rosso livery at `/?car=sf26&hall=garage`.

The daytime fluorescent tubes are cooler and the floor gain changed from 1.24 to 0.80 in both the visible floor and reflection probe. The same hood sample moved from (176, 175, 170) to (185, 193, 198). The foreground floor patch at (770, 550) dropped from (162, 161, 150) to approximately (132, 131, 122). Check for excessive blue on the white paint. Broad door shading remains a candidate for step 5.

### 3. Room calibration — approved

Run `npm run dev` and open `/tests/calibration.html` on that server. Select a room and switch between day and night. The three spheres share a material. From left to right they represent the front axle, center and rear axle of a car with a 2.90 m wheelbase. The canvas uses the showroom pipeline with a fixed side camera. This page stays out of production builds.

- **18% gray** shows changes in illumination. The 18% refers to linear base reflectance. The display value depends on lighting and the film curve.
- **Satin white** reveals color casts. Expect neutral daylight in Oak, cooler white in Underground and colored light in the tunnel.
- **Chrome** shows the shape and placement of the fixtures. Look for a continuous ceiling grid, rings, neon or fluorescent strips depending on the room.

In a second terminal, run `npm run test:calibration` with the development server on its default port. Add `-- --save-images` to save the frames under `screenshots/`. For a custom server, set `SHOWROOM_URL` to its root URL including the trailing slash and `SHOWROOM_GARAGE=1` if the local garage assets are available.

The test checks display RGB on gray and white, reflection contrast on chrome, and both neon colors in the tunnel. It also compares the background behind Pearl White and Solid Black on the Model Y. The readings are regression baselines for this renderer. In the current night settings, the gray reference is brighter than daytime in Alpine and Light Tunnel. Review those separately before changing the night lighting.
