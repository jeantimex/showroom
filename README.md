# Virtual Showroom

Explore four vehicles across five halls in a Three.js WebGL showroom. Drag to orbit, scroll to zoom, or open [the Alpine Hall with the Model Y](http://localhost:5173/?car=model-y&hall=alpine) after starting Vite.

## Get started

Use Node.js 24 and npm. The browser tests use an installed copy of Google Chrome.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite. Use `/embed.html` to try a local GLB and identify paint materials. For a production build, run `npm run build` followed by `npm run preview`.

## Where to make changes

| Area                  | Responsibility                                                       |
| --------------------- | -------------------------------------------------------------------- |
| `app/`                | Page controls, navigation, model credits and local GLB preview       |
| `vehicles/catalog.js` | Selectable IDs, attribution and links to model presets               |
| `showroom/index.js`   | Public package exports                                               |
| `showroom/core/`      | Model loading, viewer state, animation loop and disposal             |
| `showroom/camera/`    | Preset framing, orbit controls and inertia                           |
| `showroom/halls/`     | Room builders, material palette, fixtures and asset cache            |
| `showroom/lighting/`  | Studio lights, environment capture, ground shadows and reflections   |
| `showroom/vehicle/`   | Shared vehicle preparation, paint, glass and side mirrors            |
| `showroom/render/`    | Refraction, occlusion, bloom and antialiasing                        |
| `tools/`              | Offline Blender exports, vertex occlusion baking and manual captures |
| `tests/`              | Playwright browser suites and production preview runner              |

To add a car, place its files in `public/models/`, create a preset under `vehicles/`, then register its ID and credits in the catalog. Keep mesh-specific corrections in that preset. Rebuild the occlusion data if the vertex order changes.

The renderer can be installed separately with `npm pack`. The [integration guide and asset credits](showroom/README.md) cover the API, required static files and model licenses. The bundled Model Y is for noncommercial use under CC BY-NC 4.0.

## Development checks

Run `npm run verify` for ESLint, Prettier checks, a production build and all browser suites. It starts and closes its own preview server.

- `npm run lint` reports errors. `npm run lint:fix` applies available fixes.
- `npm run format` formats JavaScript, HTML, CSS, JSON and Markdown. `npm run format:check` checks without writing.
- With Vite running, use `npm test`, `npm run test:vehicles` or `npm run test:halls` for a single suite. Set `SHOWROOM_URL` if the server is elsewhere.
- Pixel checks run in memory. With Vite running, `npm run visual` saves optional captures under the ignored `screenshots/` folder.

The optional Python tools use Ruff. Run `uvx ruff check tools` and `uvx ruff format --check tools` when editing the asset exporters or baker.
