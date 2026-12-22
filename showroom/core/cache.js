// One canvas, one renderer, one active viewer. Only idle, fully prepared models
// live in the map. Taking one transfers exclusive ownership to the next viewer.
import { WebGLRenderer } from 'three'
import { hallLibrary } from '../halls/library.js'

export function createShowroomCache(canvas, hallAssets, capacity = 5, hallBytes) {
  const renderer = new WebGLRenderer({ canvas, antialias: false })
  const lifetime = new AbortController()
  const library = hallLibrary(hallAssets, lifetime.signal, hallBytes)
  const idle = new Map()
  function evict(vehicle) {
    idle.get(vehicle)?.car.dispose?.()
    idle.delete(vehicle)
  }
  return {
    renderer,
    library,
    has: (vehicle) => idle.has(vehicle),
    take(vehicle) {
      const entry = idle.get(vehicle)
      idle.delete(vehicle)
      // Leave a slot for the vehicle about to load.
      if (idle.size >= capacity) evict(idle.keys().next().value)
      return entry
    },
    store(vehicle, entry) {
      idle.set(vehicle, entry)
    },
    dispose() {
      for (const vehicle of idle.keys()) evict(vehicle)
      lifetime.abort()
      library.dispose()
      renderer.dispose()
    },
  }
}
