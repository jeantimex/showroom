// Vite discovers model definitions at build time. Only the selected vehicle's
// geometry and textures are fetched when the viewer mounts.
import { createCatalog } from './registry.js'

const definitions = import.meta.glob('./*/*/index.js', { eager: true, import: 'default' })
export const catalog = createCatalog(
  Object.values(definitions),
  import.meta.env.BASE_URL + 'models/',
)
