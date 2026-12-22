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
import { reflectionDetail } from '../lighting/reflection-detail.js'
import { resources } from './resources.js'

// Even a memory hit can lead straight into synchronous GPU setup. Give the
// browser a chance to paint pending UI before that work starts.
function yieldForPaint() {
  if (document.hidden) return
  return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))
}

/**
 * Bind a viewer to a canvas. Alpine Hall loads from the shared hall asset directory.
 * Pass a directory URL ending in "/" as hallAssets to override its location.
 *
 * The room probe uses 1024 pixel cube faces. Pass probeSize 512 on devices with
 * limited memory.
 *
 * Await viewer.ready before using the scene. It resolves to false if the viewer
 * was disposed during loading and rejects on unhandled initialization errors.
 * For screenshots, also wait for viewer.settled so the last samples are included.
 */
export function createShowroom(
  canvas,
  {
    vehicle,
    cache,
    initialCamera,
    initialView = 'overview',
    initialHall = defaultHall,
    hallAssets = '/halls/',
    inertia = true,
    fastReflections = false,
    cinematic = false,
    sunny = false,
    probeSize = 1024,
    onHallError,
    onProgress,
    onHallProgress,
    onChange,
  },
) {
  const renderer = cache?.renderer ?? new T.WebGLRenderer({ canvas, antialias: false })
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(29, 1, 0.035, 100)
  const assets = resources()
  const effects = {
    night: false,
    boxes: true,
    mirror: true,
    fastReflections,
    lenses: true,
    refraction: true,
    emit: true,
    coat: true,
    ao: true,
    cinematic,
    sunny,
  }
  const finishes = vehicle.finishes ?? []
  let reusable = false,
    root,
    car,
    mirrors,
    lighting,
    render,
    pose,
    frame,
    disposed = false
  const lifetime = new AbortController()
  const library = cache?.library ?? hallLibrary(hallAssets, lifetime.signal)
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
    const report =
      onHallProgress &&
      ((bytes) => {
        if (!disposed && request === ticket) onHallProgress({ hall: id, ...bytes })
      })
    // The user can change rooms while the vehicle is downloading. load() reads
    // the latest choice once the car's footprint and lighting are available.
    if (!lighting) {
      initialHall = id
      preload = library.get(id, report)
      // Observe early failures until the car is ready to handle room fallback.
      preload.catch(() => {})
      return
    }
    let maps
    try {
      const paint = hall && yieldForPaint()
      const task = preload ?? library.get(id, report)
      preload = undefined
      maps = await task
      if (paint) await paint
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
    if (hall === 'garage' && rig.active === 'overview' && camera.aspect >= 1)
      view('overview', reducedMotion.matches)
    else if (camera.aspect < 1 && rig.active === 'roof') view('roof', reducedMotion.matches)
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
  // Fade between the two kinds of daylight, as if a cloud moved away.
  const sunFadeTime = 1600
  let sunFade
  function setEffects(patch) {
    const sunOnly =
      Object.keys(patch).length === 1 && 'sunny' in patch && patch.sunny !== effects.sunny
    Object.assign(effects, patch)
    sunFade = undefined
    if (
      sunOnly &&
      hall &&
      effects.boxes &&
      !reducedMotion.matches &&
      lighting?.fadeSun(Boolean(patch.sunny))
    ) {
      // The clock starts on the next frame, after the new probe is ready.
      sunFade = { start: undefined }
      return notify()
    }
    const { night, boxes, mirror, lenses, emit, coat, ao, sunny } = effects
    if (lighting && mirror && effects.fastReflections && !disposed)
      reflection ??= reflectionDetail(root, lifetime.signal)
    lighting?.(night, boxes, mirror, emit, sunny)
    car?.optics?.(night, lenses, emit)
    car?.effects?.(coat, ao)
    notify()
  }
  function resize() {
    const w = Math.max(1, canvas.clientWidth),
      h = Math.max(1, canvas.clientHeight)
    const changed = camera.aspect !== w / h
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    // Cap both pixel density and total pixels. Every full-size render target
    // scales with this buffer, even when the canvas occupies a small CSS area.
    const ratio = Math.min(window.devicePixelRatio, 2, Math.sqrt(4200000 / (w * h)))
    // Setting a size clears the canvas even when nothing changed.
    const cleared =
      canvas.width !== Math.floor(w * ratio) || canvas.height !== Math.floor(h * ratio)
    if (cleared) renderer.setDrawingBufferSize(w, h, ratio)
    if (changed && rig.active) view(rig.active, true)
    else dirty = true
    return cleared
  }
  // Resizing clears the canvas after this frame's drawing is over. Draw again
  // at once, or the browser shows an empty canvas until the next frame.
  const observer = new ResizeObserver(() => {
    if (resize()) paint()
  })
  let reflection, preview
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
    if (sunFade) {
      sunFade.start ??= now
      const progress = T.MathUtils.smootherstep(now - sunFade.start, 0, sunFadeTime)
      lighting.stepSun(progress)
      if (progress === 1) sunFade = undefined
      dirty = true
    }
    // Stop drawing once the last static frame has accumulated all subpixel samples.
    if (!dirty && !rig.moving && t === Number(open) && sample === sampleCount) return
    rig.update(now, dt)
    if (dt > 0 && t !== Number(open)) {
      t = reducedMotion.matches
        ? Number(open)
        : T.MathUtils.clamp(t + (open ? 1 : -1) * dt * 1.4, 0, 1)
      const opening = T.MathUtils.smoothstep(t, 0, 1)
      car.doors(opening)
      lighting.refreshShadow()
      dirty = true
    }
    paint()
  }
  function paint() {
    // Consecutive changes include pointer drags, flights and auto-rotation.
    // On the first quiet frame restart at full detail before accumulating.
    const moving =
      dirty && sample === 1 && effects.mirror && effects.fastReflections && reflection?.ready
    if (dirty || preview) sample = 0
    preview = moving ? reflection : undefined
    if (sample < sampleCount) {
      if (sample === 0 && mirrors) lighting.drawMirrors(mirrors, camera)
      lighting.beginSample(sample, preview)
      render(
        scene,
        camera,
        effects.ao,
        effects.night,
        sample++,
        effects.refraction,
        hall,
        effects.cinematic,
      )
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
    reflection?.dispose()
    mirrors?.dispose()
    if (!cache || !reusable) car?.dispose?.()
    lighting?.dispose()
    if (!cache) library.dispose()
    render?.dispose()
    assets.track(scene)
    assets.dispose()
    scene.clear()
    if (cache && reusable) {
      // dispose() released GPU allocations, including shader bindings to the
      // old shadow textures. Three reuploads the retained CPU data on reuse.
      car.doors?.(0)
      cache.store(vehicle, { root, car, mirrors })
    }
    if (!cache) renderer.dispose()
  }
  async function load() {
    await setHall(initialHall)
    if (cache?.has(vehicle)) await yieldForPaint()
    if (disposed) return false
    const cached = cache?.take(vehicle)
    if (cached) {
      reusable = true
      root = cached.root
      car = cached.car
      mirrors = cached.mirrors
      scene.add(root)
    } else {
      const loaded = await loadModel({
        signal: lifetime.signal,
        vehicle,
        scene,
        assets,
        isDisposed: () => disposed,
        onProgress,
      })
      if (!loaded || disposed) return false
      root = loaded.root
      // Fit mirrors only once. They replace the original glass material.
      car = await vehicle.prepare(root, loaded.bake, lifetime.signal)
      if (disposed) return false
      mirrors = sideMirrors(root, vehicle.mirrorGlass)
    }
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
      probeSize,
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
    // Restore after hall setup and sizing, before the first visible frame.
    if (initialCamera && rig.active === initialView) {
      const { view: preset, hall: from, inFlight } = initialCamera
      // Rooms frame their presets with different lenses. Reframe a preset saved
      // in another room or halfway through a flight, or the car changes size.
      if (preset && (inFlight || (from && from !== hall))) view(preset, true)
      else setCamera(initialCamera)
    }
    reusable = true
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
    view(id, instant) {
      // A deliberate preset selection during loading overrides the saved pose.
      initialCamera = undefined
      view(id, instant)
    },
    turn: rig.turn,
    zoom: rig.zoom,
    setHall,
    setCamera,
    setColor,
    setEffects,
    setSpin,
    setDoors,
    dispose,
    camera,
    get cameraState() {
      // A rapid second switch must carry the last visible pose forward.
      return frames ? rig.snapshot() : initialCamera
    },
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
      return (
        !disposed && !repaint && !sunFade && t === Number(open) && !dirty && sample === sampleCount
      )
    },
  }
}
