// Transfer the expanded half-float pixels back without copying them.
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'
self.onmessage = ({ data }) => {
  const image = new HDRLoader().parse(data)
  self.postMessage(image, [image.data.buffer])
}
