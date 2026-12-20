// Build both HTML entry points so the standalone viewer and local GLB preview ship together.
import { defineConfig } from 'vite'
export default defineConfig({
  build: { rollupOptions: { input: ['index.html', 'embed.html'] } },
})
