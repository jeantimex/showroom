// Build both HTML entry points so the standalone viewer and local GLB preview ship together.
import { defineConfig } from 'vite'
import { existsSync, globSync, readFileSync, statSync } from 'node:fs'
// The browser streams decoded bytes even when a CDN sends a compressed Content-Length.
const modelBytes = Object.fromEntries(
  globSync('**/*.{glb,gltf}', { cwd: 'public/models' }).map((file) => [
    file.replaceAll('\\', '/'),
    statSync('public/models/' + file).size,
  ]),
)
// These files belong outside public/. Only a local development server can
// mount an independently obtained copy, never a build or preview.
const optional = [
  'models/bugatti.glb',
  'models/bugatti.ao',
  'halls/garage.glb',
  'halls/garage-floor.jpg',
  'halls/garage-wall.jpg',
]
export default defineConfig(({ command, isPreview, mode }) => {
  const local =
    mode === 'private-demo' &&
    command === 'serve' &&
    !isPreview &&
    optional.every((path) => existsSync('local-assets/' + path))
  if (local) modelBytes['bugatti.glb'] = statSync('local-assets/models/bugatti.glb').size
  return {
    define: {
      'import.meta.env.LOCAL_DEMO': JSON.stringify(local),
      'import.meta.env.MODEL_BYTES': JSON.stringify(modelBytes),
    },
    plugins: [
      {
        name: 'showroom-distribution',
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            const file = req.url?.split('?')[0].slice(1)
            if (['LICENSE.txt', 'ASSETS.md.txt', 'THIRD_PARTY_NOTICES.md.txt'].includes(file)) {
              res.setHeader('Content-Type', 'text/plain; charset=utf-8')
              res.end(readFileSync(file.slice(0, -4)))
            } else next()
          })
          if (!local) return
          server.middlewares.use((req, res, next) => {
            if (optional.includes(req.url?.split('?')[0].slice(1)))
              req.url = '/local-assets' + req.url
            next()
          })
        },
        generateBundle() {
          for (const file of optional) {
            if (existsSync('public/' + file))
              this.error('Move restricted asset outside public/: ' + file)
          }
          for (const file of ['LICENSE', 'ASSETS.md', 'THIRD_PARTY_NOTICES.md']) {
            this.emitFile({ type: 'asset', fileName: file + '.txt', source: readFileSync(file) })
          }
          // Give social crawlers a stable image URL without duplicating the JPEG in Git.
          this.emitFile({
            type: 'asset',
            fileName: 'aventador-alpine.jpg',
            source: readFileSync('docs/aventador-alpine.jpg'),
          })
        },
      },
    ],
    build: { rollupOptions: { input: ['index.html', 'embed.html'] } },
  }
})
