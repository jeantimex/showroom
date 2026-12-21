// Exercise a minimal extra vehicle without requiring a WebGL context or a binary fixture.
import assert from 'node:assert/strict'
import { statSync } from 'node:fs'
import { createCatalog } from '../vehicles/registry.js'
import { catalog } from './catalog.mjs'

for (const [id, { vehicle }] of Object.entries(catalog)) {
  for (const path of [vehicle.url, vehicle.aoUrl]) {
    if (!path) continue
    const file = id === 'bugatti' ? path.replace(/^public\//, 'local-assets/') : path
    assert.ok(statSync(file).isFile(), id + ' missing asset ' + file)
  }
}
const extra = {
  id: 'demo-coupe',
  brand: 'Example',
  model: 'Coupe',
  artist: 'Example Studio',
  source: 'https://example.org/car',
  license: 'Example license',
  spec: { url: 'demo/car.glb' },
}
const { 'demo-coupe': car } = createCatalog([extra], '/subpath/models/')
assert.equal(car.vehicle.url, '/subpath/models/demo/car.glb')
assert.equal(car.label, 'Coupe')
assert.equal(car.licenseUrl, extra.source)
assert.deepEqual(car.vehicle.finishes, [])
assert.throws(() => createCatalog([extra, extra], '/'), /Duplicate vehicle ID/)
assert.throws(() => createCatalog([{ ...extra, artist: '' }], '/'), /missing artist/)
assert.throws(() => createCatalog([{ ...extra, spec: {} }], '/'), /needs a model/)
assert.throws(
  () => createCatalog([{ ...extra, spec: { ...extra.spec, finishes: [['Red', '#ff0000']] } }], '/'),
  /paint material/,
)
console.log('Verified catalog assets and registration for', Object.keys(catalog).length, 'vehicles')
