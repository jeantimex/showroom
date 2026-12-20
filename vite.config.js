// Build both HTML entry points so the standalone viewer and local GLB preview ship together.
import { defineConfig } from 'vite'
import { readFileSync } from 'node:fs'
export default defineConfig({
  plugins: [
    {
      name: 'showroom-social-preview',
      apply: 'build',
      generateBundle() {
        // Give social crawlers a stable image URL without duplicating the JPEG in Git.
        this.emitFile({
          type: 'asset',
          fileName: 'chiron-alpine.jpg',
          source: readFileSync('docs/chiron-alpine.jpg'),
        })
      },
    },
  ],
  build: { rollupOptions: { input: ['index.html', 'embed.html'] } },
})
