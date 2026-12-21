// Return only the finished buffers. Scene objects and GPU resources stay
// with the viewer, and all panels use the same algorithm as the AO baker.
import { refinePanel } from './panel-normals.js'
self.onmessage = ({ data }) => {
  const results = data.map(refinePanel)
  self.postMessage(
    results,
    results.flatMap(({ position, normal, index }) => [
      position.buffer,
      normal.buffer,
      index.buffer,
    ]),
  )
}
