# Showroom realism checklist

See the [Alpine Hall checklist](alpine-hall-checklist.md) for the roof, V-shaped supports, floor, curtain wall and exterior.

Work through one item at a time. After each change, compare matched renders, run the relevant tests, and record what to inspect. After visual approval, check the box, commit the reviewed changes, push to main and verify the GitHub Pages deployment. If a trial costs more than it adds, record the decision and keep the simpler version.

## Lighting and color

- [x] **1. Oak Rotunda daylight.** Balance the overhead diffuser and camera while preserving warm accents. Check Pearl White, Rosso and a dark finish. Confirm that night and other rooms retain their previous appearance.
- [x] **2. Underground daylight.** Tune the fluorescent tubes and share floor brightness between the visible floor and the reflection probe. Compare the hood, door gradients, tyre contact and floor glare on the Model Y and SF-26. Check low camera angles for bloom.
- [x] **3. Room calibration and regression tests.** Add a repeatable gray, white and chrome reference scene. Check the center and both axle positions, daytime and night. Keep deliberate color in the Light Tunnel. Verify that changing paint never changes exposure.

## Performance and surface detail

- [x] **4. Moving reflection cost.** Establish repeatable GPU timings and draw counts. Test a cheaper reflected vehicle during orbit. Check for sliding, popping and loss of detail when the camera stops. Keep full quality for settled frames.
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

### 4. Moving floor reflections — approved

Open `/?car=model-y&hall=vector` and compare **Shader controls → Fast floor reflections** off and on. Orbit slowly, check the reflection around the wheels and lower doors, then release the camera. Repeat in Underground. The option starts unchecked and is disabled when **Floor reflection** is off. It uses a worker to simplify static indexed vehicle meshes for the floor only. It preserves the original geometry for the main view and the full stationary accumulation. Embedders can opt in with `fastReflections: true` or change it at runtime with `viewer.setEffects({ fastReflections: true })`.

Run `npm run test:reflection` against the dev server for paired measurements. In Chrome on an RTX 5090 at 1280 × 720, the Underground floor pass measured as follows over 90 paired poses. Triangle counts are for the first measured pose. Timing varies with GPU and load.

| Car       | Full triangles | Trial triangles | Full median GPU ms | Trial median GPU ms |
| --------- | -------------: | --------------: | -----------------: | ------------------: |
| Model Y   |      1,001,694 |         436,472 |              0.088 |               0.061 |
| SF-26     |        453,092 |         288,201 |              0.074 |               0.063 |
| Aventador |      1,210,740 |         756,663 |              0.120 |               0.098 |

The improvement is small on this GPU. Draw counts are unchanged. The trial costs a worker download, preparation time, and extra index buffers. Small differences in glossy floor reflections can appear during motion. Check on lower-power hardware before considering it as a default.

### Aventador paint, probe detail and contact shadow grain — awaiting review

Open `/?car=aventador&hall=alpine`. Compare Arancio Argos with the [dealer photographs](https://www.flickr.com/photos/79753790@N07/albums/72177720324652050). Look for one even orange across the body and a readable lower nose. It is deliberately calmer than the photographs so it sits in darker rooms. Check Rosso Mars for a pink cast on the hood. `sideFill` lifts the lower and vertical paint on the two Lamborghinis, in Alpine daylight only. Room exposure is unchanged. The other Aventador colours and all Centenario colours share the same varnish. Check that Arancio is not brown, Rosso is not wine red, Bianco reads as white rather than silver and Nero stays neutral.

The varnish is stronger and sharper, with the blue skylight balanced inside it. Look for the roof grid on the hood and front wings. The windscreen light strip should run straight: the export stores 8-bit normals, and `dequantize.js` recovers the lost precision within its rounding interval. Wheels are gloss black. The roof and engine cover surround match the body. The lips, diffuser and intake blades carry a carbon twill visible up close. Both mirror housings match the body.

The room probe uses 1024 pixel faces, or 512 on devices the page treats as low memory. Check the ceiling strip in the windscreen for steps. The occlusion pattern is averaged out within each frame. Check the floor beside the front splitter for a fine grid, then orbit and release: the shadow under the car should not jump when the camera stops.

### Lamborghini varnish in Underground — awaiting review

Open `/?car=aventador&hall=garage`. The tubes should reflect as thin lines on the hood creases, roof and sill, with no milky white patches around them. The pigment takes its broad light from the garage HDR panorama, so the hood should be bright and the nose and sides fall off into shadow. Arancio should stay orange, not brown, and Bianco should stay neutral. Switch through every colour, then repeat with the Centenario. Other cars and rooms are unchanged.

### Cinematic look — awaiting review

Open **Shader controls → Cinematic look** and compare it off and on in every hall. The room behind the car should soften slightly, with its details still readable and no bright fringe along the roofline. The paint should keep its colour. Grain should be fine and hold still with the camera. The setting starts off and stays on across car switches.

### Additional checks — approved

- [ ] **Sunny Alpine Hall.** Sun is on by default in Alpine Hall. Press the sun button to compare it with softer daylight. The roof grid and the car should cast crisp shadows in one direction, and the shadow of the beams should continue from the floor onto the hood. Paint should look sunlit without turning pale. The button is hidden in the other rooms.
- [ ] **Loading rows.** Load a car on a throttled connection. Car, room and music each show megabytes, and a failed song must not hold up the scene.
- [x] **Alpine panorama seam.** Orbit near a side view of the Model Y with the nose on the left. Inspect the trees and grass through the panes. A narrow vertical line used to appear as the panorama wrapped across the negative X direction.
- [x] **Music on scene reveal.** Open a fresh hall and let the first frame appear. Listen for the fade-in. If autoplay is blocked, the loading screen should wait on **Enter showroom** and the music should start with that click. Mute, switch rooms and confirm that the music stays off. Capture mode should remain silent.
