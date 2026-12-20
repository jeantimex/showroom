// Deduplicate shared geometry and texture references by identity. The render pipeline owns its
// render targets separately.
// Record originals too, since adapters can replace imported materials.
export function resources() {
  const objects = new Set()
  function track(root) {
    root.traverse((node) => {
      if (node.geometry) objects.add(node.geometry)
      if (node.skeleton) objects.add(node.skeleton)
      for (const m of [node.material].flat()) {
        if (!m) continue
        objects.add(m)
        for (const value of Object.values(m))
          if (value?.isTexture && !value.isRenderTargetTexture) objects.add(value)
      }
    })
  }
  function dispose() {
    for (const item of objects) item.dispose()
    objects.clear()
  }
  return { track, dispose }
}
