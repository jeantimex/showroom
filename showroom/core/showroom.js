// Own the lifetime of a single canvas. Await ready before reading the scene and call dispose
// before reusing the canvas.
import { sideMirrors } from '../vehicle/side-mirrors.js'
import { hallLibrary } from '../halls/library.js'
import * as T from 'three'
import { cameraRig } from '../camera/orbit.js'
import { loadModel } from './load-model.js'
import { pipeline } from '../render/pipeline.js'
import { sampleCount } from '../render/resolve.js'
import { halls, defaultHall } from '../halls/halls.js'
import { createLighting } from '../lighting/lighting.js'
import { resources } from './resources.js'

/**
 * Bind a viewer to a canvas. Alpine Hall loads from the shared hall asset directory.
 * Pass a directory URL ending in "/" as hallAssets to override its location.
 *
 * Await viewer.ready before using the scene. It resolves to false if the viewer
 * was disposed during loading and rejects on unhandled initialization errors.
 * For screenshots, also wait for viewer.settled so the last samples are included.
 */
export function createShowroom(
  canvas,
  {
    vehicle,
    initialView = 'overview',
    initialHall = defaultHall,
    hallAssets = '/halls/',
    inertia = true,
    onHallError,
    onProgress,
    onChange,
  },
) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: false })
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(29, 1, 0.035, 100)
  const assets = resources()
  const effects = {
    night: false,
    boxes: true,
    mirror: true,
    lenses: true,
    refraction: true,
    emit: true,
    coat: true,
    ao: true,
  }
  const finishes = vehicle.finishes ?? []
  let car,
    mirrors,
    lighting,
    render,
    pose,
    frame,
    disposed = false
  const lifetime = new AbortController()
  const library = hallLibrary(hallAssets, lifetime.signal)
  let preload
  let hall,
    pendingHall,
    request = 0
  function setHall(id) {
    pendingHall = loadHall(id)
    return pendingHall
  }
  async function loadHall(id) {
    if (id === 'studio') id = defaultHall // Legacy embedded viewer configurations.
    if (!halls.includes(id)) throw RangeError('Unknown hall ' + id)
    // Only the newest selection can commit a room or report a loading error.
    const ticket = ++request
    // The user can change rooms while the vehicle is downloading. load() reads
    // the latest choice once the car's footprint and lighting are available.
    if (!lighting) {
      initialHall = id
      preload = library.get(id)
      // Observe early failures until the car is ready to handle room fallback.
      preload.catch(() => {})
      return
    }
    let maps
    try {
      const task = preload ?? library.get(id)
      preload = undefined
      maps = await task
    } catch (error) {
      if (disposed || request !== ticket) return
      // Keep the last successful hall on a failed switch. During initial loading
      // there is no room to retain, so try Alpine once or reject ready.
      if (!hall) {
        if (id === defaultHall || !onHallError) throw error
        onHallError(error, defaultHall)
        return setHall(defaultHall)
      }
      if (!onHallError) throw error
      onHallError(error, hall)
      return
    }
    if (disposed || request !== ticket) return
    lighting.setHall(id, maps)
    hall = id
    controls.maxPolarAngle = Math.PI * (id === 'garage' ? 0.499 : 0.492)
    // Replay the current switches on the new materials without resetting user choices.
    setEffects({})
    // A manually orbited camera has no active preset. Leave its position alone.
    if (rig.active) view(rig.active, true)
    else notify()
  }
  let open = false,
    finish = vehicle.initialFinish ?? 0
  let last = 0,
    t = 0,
    sample = 0,
    frames = 0,
    dirty = true

  const rig = cameraRig({
    camera,
    canvas,
    initialView,
    inertia,
    notify,
    invalidate() {
      dirty = true
    },
    getContext: () => ({ pose, hall, open, lowProfile: car?.lowProfile }),
  })
  const { controls, view, setCamera, setSpin } = rig
  function notify() {
    dirty = true
    onChange?.({ hall, view: rig.active, spin: controls.autoRotate, open, finish, ...effects })
  }
  function setDoors(value) {
    if (!car?.doors) return
    open = Boolean(value)
    if (camera.aspect < 1 && rig.active === 'roof') view('roof')
    else notify()
  }
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
  let repaint, paintStart
  function setColor(i) {
    if (!finishes[i]) throw RangeError('Unknown finish ' + i)
    if (finish === i) return
    finish = i
    repaint = car?.color?.(i, !reducedMotion.matches)
    paintStart = performance.now()
    notify()
  }
  function setEffects(patch) {
    Object.assign(effects, patch)
    const { night, boxes, mirror, lenses, emit, coat, ao } = effects
    lighting?.(night, boxes, mirror, emit)
    car?.optics?.(night, lenses, emit)
    car?.effects?.(coat, ao)
    notify()
  }
  function resize() {
    const w = Math.max(1, canvas.clientWidth),
      h = Math.max(1, canvas.clientHeight)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    // Cap both pixel density and total pixels. Every full-size render target
    // scales with this buffer, even when the canvas occupies a small CSS area.
    renderer.setDrawingBufferSize(
      w,
      h,
      Math.min(window.devicePixelRatio, 2, Math.sqrt(4200000 / (w * h))),
    )
    if (rig.active) view(rig.active, true)
    else dirty = true
  }
  const observer = new ResizeObserver(resize)
  function draw(now) {
    frame = requestAnimationFrame(draw)
    frames++
    const dt = Math.min(0.1, (now - last) / 1000)
    last = now

    // Use the existing frame loop so mirrors and antialiasing see the same
    // paint state. Resume static accumulation only after the final frame.
    if (repaint) {
      const progress = T.MathUtils.smoothstep(now - paintStart, 0, 650)
      repaint(progress)
      if (progress === 1) repaint = undefined
      dirty = true
    }
    // Stop drawing once the last static frame has accumulated all subpixel samples.
    if (!dirty && !rig.moving && t === Number(open) && sample === sampleCount) return
    rig.update(now, dt)
    if (dt > 0 && t !== Number(open)) {
      t = T.MathUtils.clamp(t + (open ? 1 : -1) * dt * 1.4, 0, 1)
      const opening = T.MathUtils.smoothstep(t, 0, 1)
      car.doors(opening)
      lighting.refreshShadow()
      dirty = true
    }
    // A changed scene invalidates the entire sample history. Refresh both side
    // mirrors at the centre sample and reuse them for the subpixel offsets.
    if (dirty) sample = 0
    if (sample < sampleCount) {
      if (sample === 0 && mirrors) lighting.drawMirrors(mirrors, camera)
      lighting.beginSample(sample)
      render(scene, camera, effects.ao, effects.night, sample++, effects.refraction, hall)
      dirty = false
    }
  }
  // Stop callbacks first so a late frame cannot access a released GPU target.
  function dispose() {
    if (disposed) return
    disposed = true
    lifetime.abort()
    cancelAnimationFrame(frame)
    observer.disconnect()
    controls.dispose()
    mirrors?.dispose()
    car?.dispose?.()
    lighting?.dispose()
    library.dispose()
    render?.dispose()
    assets.track(scene)
    assets.dispose()
    scene.clear()
    renderer.dispose()
  }
  async function load() {
    await setHall(initialHall)
    const loaded = await loadModel({
      signal: lifetime.signal,
      vehicle,
      scene,
      assets,
      isDisposed: () => disposed,
      onProgress,
    })
    if (!loaded || disposed) return false
    const { root, bake } = loaded
    // Preparation can split meshes and replace materials. Mirror fitting and the
    // cabin pass must inspect the resulting glass, even on the first frame.
    car = await vehicle.prepare(root, bake, lifetime.signal)
    if (disposed) return false
    mirrors = sideMirrors(root, vehicle.mirrorGlass)
    pose = vehicle.pose ?? car.pose
    render = pipeline(renderer, root)
    lighting = createLighting(
      renderer,
      scene,
      vehicle.footprint ?? car.footprint,
      car.lowProfile,
      root,
      car.doorNodes ?? (car.doors ? [root] : []),
      vehicle.headlamps,
    )
    // A selection during startup can supersede the initial request. Wait for a
    // real room before rendering, even when the stale request finishes first.
    setHall(initialHall)
    while (!disposed && !hall) await pendingHall
    if (disposed) return false
    if (finishes.length) {
      repaint = undefined
      car.color?.(finish)
      notify()
    }
    resize()
    observer.observe(canvas)
    frame = requestAnimationFrame(draw)
    return true
  }
  const ready = load().catch((error) => {
    if (disposed) return false
    dispose()
    throw error
  })
  return {
    ready,
    view,
    setHall,
    setCamera,
    setColor,
    setEffects,
    setSpin,
    setDoors,
    dispose,
    camera,
    scene,
    finishes,
    get hall() {
      return hall
    },
    get hasDoors() {
      return Boolean(car?.doors)
    },
    get frames() {
      return frames
    },
    get settled() {
      return !disposed && !repaint && t === Number(open) && !dirty && sample === sampleCount
    },
  }
}
