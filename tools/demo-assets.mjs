// Discover complete local exports only. Production builds opt into each
// licensed bundle explicitly, even on a workstation that has both.
import { statSync } from 'node:fs'

export const chironFiles = ['models/bugatti.glb', 'models/bugatti.ao']
export const garageFiles = ['halls/garage.glb', 'halls/garage-floor.jpg', 'halls/garage-wall.jpg']

export function available(files) {
  return files.every((path) => {
    const file = statSync('local-assets/' + path, { throwIfNoEntry: false })
    return file?.isFile() && file.size > 0
  })
}
