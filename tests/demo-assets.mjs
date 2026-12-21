// Direct browser runs use the local development server. A preview URL
// defaults to the standard build unless a licensed build is requested.
import { available, chironFiles, garageFiles } from '../tools/demo-assets.mjs'

function enabled(flag, files) {
  if (flag !== undefined) return flag === '1'
  return !process.env.SHOWROOM_URL && available(files)
}
export const chiron = enabled(process.env.SHOWROOM_CHIRON, chironFiles)
export const hasGarage = enabled(process.env.SHOWROOM_GARAGE, garageFiles)
