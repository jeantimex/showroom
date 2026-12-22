// Reduce a photographed panorama to nine irradiance coefficients. They keep the direction and
// contrast of real lamps in the broad light on the paint, at the cost of a few multiplications.
import { DataUtils, HalfFloatType, SphericalHarmonics3, Vector3 } from 'three'

export function panoramaIrradiance({ image: { data, width, height }, type, flipY }) {
  const read = type === HalfFloatType ? DataUtils.fromHalfFloat : (n) => n
  const sh = new SphericalHarmonics3(),
    basis = Array(9).fill(0),
    direction = new Vector3(),
    colour = new Vector3()
  // Irradiance is smooth, so every fourth texel is ample.
  const step = 4
  const texel = ((2 * Math.PI) / width) * (Math.PI / height) * step * step
  for (let row = step / 2; row < height; row += step) {
    const latitude = (0.5 - (row + 0.5) / height) * Math.PI * (flipY ? 1 : -1)
    const ring = Math.cos(latitude)
    for (let column = step / 2; column < width; column += step) {
      const longitude = ((column + 0.5) / width - 0.5) * 2 * Math.PI
      direction.set(ring * Math.cos(longitude), Math.sin(latitude), ring * Math.sin(longitude))
      const i = (row * width + column) * 4
      colour.set(read(data[i]), read(data[i + 1]), read(data[i + 2]))
      SphericalHarmonics3.getBasisAt(direction, basis)
      basis.forEach((weight, k) =>
        sh.coefficients[k].addScaledVector(colour, weight * texel * ring),
      )
    }
  }
  return sh.coefficients
}
