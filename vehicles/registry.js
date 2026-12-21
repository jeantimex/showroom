// Keep registration independent of Vite and the DOM so tools and tests can
// validate the same definitions that populate the showroom.
import { vehicle } from '../showroom/index.js'

function isHttps(link) {
  try {
    return new URL(link).protocol === 'https:'
  } catch {
    return false
  }
}

export function createCatalog(definitions, base, modelBytes = {}, includeChiron = false) {
  const catalog = Object.create(null)
  // Leave gaps in the order values so a new entry can sit between existing cars.
  const sorted = [...definitions].sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity))
  for (const definition of sorted) {
    if (definition.optionalAsset && !includeChiron) continue
    const {
      id,
      spec,
      adapt,
      model,
      trim = '',
      source,
      licenseUrl = source,
      label,
      ...metadata
    } = definition
    if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(id))
      throw Error('Invalid vehicle ID: ' + id)
    if (id in catalog) throw Error('Duplicate vehicle ID: ' + id)
    for (const key of ['brand', 'model', 'artist', 'source', 'license']) {
      if (typeof definition[key] !== 'string' || !definition[key].trim())
        throw Error(id + ' missing ' + key)
    }
    for (const link of [source, licenseUrl]) {
      if (!isHttps(link)) throw Error(id + ' requires HTTPS credit links')
    }
    if (!spec?.url && typeof spec?.create !== 'function')
      throw Error(id + ' needs a model URL or factory')
    const { url, aoUrl } = spec
    if (spec.finishes?.length && !spec.paint?.length && !adapt) {
      throw Error(id + ' needs a paint material for its finishes')
    }
    const preset = vehicle({
      ...spec,
      modelBytes: modelBytes[url] ?? spec.modelBytes,
      url: url && base + url,
      aoUrl: aoUrl && base + aoUrl,
    })
    // Most exports only need spec.tune. An adapter can wrap prepare when an
    // asset must be split before the shared material matching step.
    adapt?.(preset)
    catalog[id] = {
      ...metadata,
      model,
      trim,
      label: label ?? [model, trim].filter(Boolean).join(' '),
      source,
      licenseUrl,
      vehicle: preset,
    }
  }
  return catalog
}
