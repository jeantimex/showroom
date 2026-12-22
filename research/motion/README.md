# Motion vector lab

Run `npm run dev` from the repository root and open `/research/motion/` on that server. This development page pairs the standard Aventador in Alpine Hall with a second WebGL 2 context. It requires floating-point color targets. The production build has no import or HTML entry for this experiment. No NVIDIA SDK or neural model is involved.

## Inspect motion

1. At rest, the vector panel has faint depth outlines. Inspect a surface to verify zero displacement.
2. Click **Open doors** with the camera stationary. Only the moving assemblies should light up. Reduced motion settings can make the doors jump directly to the endpoint.
3. Drag in the color view or choose **Orbit**. Near and far surfaces now move relative to each other.
4. **Hold vectors** freezes just the motion buffer. The color view stays live. Move the pointer over the held buffer to read individual pixels. **Motion scale** changes the display gain only.
5. **Resume vectors** and **Reset view** restart history so a long pause or camera cut does not create false motion.

## Buffer convention

The page takes the centered projection after the viewer restores camera jitter. It stores a current and previous model-view-projection matrix per rigid mesh. Each fragment divides both interpolated clip positions by their respective W values before subtracting them.

| RGBA16F channel | Meaning                                                                                                   |
| --------------- | --------------------------------------------------------------------------------------------------------- |
| R               | Previous X minus current X in drawing-buffer pixels, positive right                                       |
| G               | Previous Y minus current Y in drawing-buffer pixels, positive down                                        |
| B               | Current clip W, equal to positive view depth for this perspective camera                                  |
| A               | One for a covered surface with a projectable previous position, zero for background or invalid projection |

The first frame, newly visible objects, a resize and an explicit history reset use zero displacement. A valid projection can still be outside the previous viewport or hidden by another surface. The lab does not test previous-frame visibility. Glass, mirrors and the floor use surface motion. Reflections, the panorama, transparency, shadows, skinning and vertex deformation need separate treatment before a temporal reconstruction experiment.

## Checks

Run `node tests/motion.test.mjs --save-images` with Chrome installed. The test launches a private Vite server, checks known subpixel and integer camera and object displacements, then exercises the real showroom controls and a mobile resize. Captures go in the ignored `screenshots/` directory.

For changes to this experiment, compare the production build against the same asset set and toolchain on `main`. Check fixed camera views in direct and soft daylight. Repeat the unchanged render to determine the local noise floor before interpreting any pixel differences.
