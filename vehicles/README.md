# Add a vehicle

1. Put the GLB in `public/models/example-coupe/car.glb`. For glTF, keep external buffers and textures in their original relative locations.
2. Create `vehicles/example/coupe/index.js`. The two folder levels group models by brand. Vite discovers the default export on startup or rebuild.
3. Copy the example below and replace the asset details and credits. Run `npm run test:catalog`, then open `/?car=example-coupe` with Vite running.

```js
export default {
  id: 'example-coupe',
  brand: 'Example',
  model: 'Coupe',
  artist: 'Artist name',
  source: 'https://example.org/model',
  license: 'License name',
  spec: {
    url: 'example-coupe/car.glb',
    length: 4.6,
  },
}
```

The ID is the permanent URL key. Use a unique lowercase slug with letters, digits and hyphens. Supply HTTPS links. The license links to the model source unless you set `licenseUrl`. Optional fields include `year`, `trim`, a shorter dropdown `label` and a numeric `order`. Unordered entries follow the ordered ones.

## Tune the model

Start with the original finish. Check the scale and wheel contact from the side. The viewer centres the car on the floor with Y up and the nose toward +Z. Set `length` in metres and `yaw` in radians. For a car facing backwards, try `yaw: Math.PI`.

Use `/embed.html` to inspect a local GLB. To enable paint switching, match the exported material names exactly and add these fields inside `spec`.

```js
const options = {
  paint: ['BodyPaint'],
  finishes: [
    // Display name, sRGB colour, metalness and roughness
    ['Blue', '#2065b9', 0.79, 0.335],
    ['White', '#e6e6e8', 0.62, 0.32],
  ],
  windows: ['CabinGlass'],
  glass: ['LampCover'],
  mirrorGlass: 'MirrorSurface',
}
```

- Set `spec.defaultFinish` to a finish name to select it on load without changing swatch order. If omitted, the first finish is selected.
- Omit `windows` for automatic cabin glass detection. An empty array disables detection.
- Each hall supplies its own lighting. Set `aoUrl` relative to `public/models/` for a baked occlusion map. Rebuild the AO data if vertex order changes.
- A finish can supply a fifth entry such as `{ specular: "#ffa070", ior: 1.6, coat: 0.6, coatRoughness: 0.035, neutralSky: 0.85, crispLamps: 1 }` to approximate a pearl reflection under the clearcoat. `neutralSky` removes blue from the coat's daylight reflection. `crispLamps` limits the fluorescent tubes in Underground to the brightness seen in the room, removes their halo, and lights the pigment from the garage panorama. The Aventador uses this for Arancio Argos. These are rendering parameters estimated from photographs.
- Set `spec.flakeDensity` from 0 to 1 to tune the metallic base under the clearcoat. The default is 0. Both Lamborghini presets use 0.72. Check broad panels in Alpine Hall and the narrow fluorescent highlights in Underground before changing the paint swatches.
- Use `spec.tune(root, signal)` for material or geometry corrections. A hook can return a promise. Forward the abort signal to background jobs and finish all vertex changes before the promise resolves so the AO offsets remain valid. For work before material matching, see the [Model Y adapter](tesla/model-y/index.js). Keep related helpers beside the definition.
- Run `npm run verify` to exercise each entry in Chrome, including credits, camera views and paint switching when multiple finishes are available. Add close-up checks for model-specific details as needed.
