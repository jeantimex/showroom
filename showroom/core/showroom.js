// Own the lifetime of a single canvas. Await ready before reading the scene and call dispose
// before reusing the canvas.
import { sideMirrors } from '../vehicle/side-mirrors.js'
import { hallLibrary } from '../halls/library.js'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'
import * as T from 'three'
import { cameraRig } from '../camera/orbit.js'
import { loadModel } from './load-model.js'
import { pipeline } from '../render/pipeline.js'
import { sampleCount } from '../render/resolve.js'
import { halls } from '../halls/halls.js'
import { studio } from '../lighting/studio.js'
import { resources } from './resources.js'

export function createShowroom(
  canvas,
  {
    vehicle,
    initialView = 'overview',
    initialHall = 'studio',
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
  const library = hallLibrary(hallAssets)
  let hall = 'studio',
    request = 0
  async function setHall(id) {
    if (!halls.includes(id)) throw RangeError('Unknown hall ' + id)
    // Only the newest selection can commit a room or report a loading error.
    const ticket = ++request
    if (!lighting) {
      initialHall = id
      return
    }
    let maps
    try {
      maps = await library.get(id)
    } catch (error) {
      if (disposed || request !== ticket) return
      if (!onHallError) throw error
      onHallError(error, hall)
      return
    }
    if (disposed || request !== ticket) return
    lighting.setHall(id, maps)
    hall = id
    controls.maxPolarAngle = Math.PI * (id === 'garage' ? 0.499 : 0.492)
    setEffects({})
    if (rig.active) view(rig.active, true)
    else notify()
  }
  let open = false,
    finish = 0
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
  function setColor(i) {
    if (!finishes[i]) throw RangeError('Unknown finish ' + i)
    finish = i
    car?.color?.(i)
    notify()
  }
  function setEffects(patch) {
    Object.assign(effects, patch)
    const { night, boxes, mirror, lenses, emit, coat, ao } = effects
    lighting?.(night, boxes, mirror)
    car?.optics?.(night, lenses, emit)
    car?.effects?.(coat, ao)
    notify()
  }
  function resize() {
    const w = Math.max(1, canvas.clientWidth),
      h = Math.max(1, canvas.clientHeight)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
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

    // Stop drawing once the last static frame has accumulated all subpixel samples.
    if (!dirty && !rig.moving && t === Number(open) && sample === sampleCount) return
    rig.update(now, dt)
    if (dt > 0 && t !== Number(open)) {
      t = T.MathUtils.clamp(t + (open ? 1 : -1) * dt * 1.4, 0, 1)
      const opening = T.MathUtils.smoothstep(t, 0, 1)
      car.doors(opening)
      lighting.refreshShadow(opening)
      dirty = true
    }
    if (dirty) sample = 0
    if (sample < sampleCount) {
      if (sample === 0 && mirrors) lighting.drawMirrors(mirrors, camera)
      lighting.beginSample(sample)
      render(scene, camera, effects.ao, effects.night, sample++, effects.refraction)
      dirty = false
    }
  }
  // Stop callbacks first so a late frame cannot access a released GPU target.
  function dispose() {
    if (disposed) return
    disposed = true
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
    const loaded = await loadModel({
      vehicle,
      scene,
      assets,
      isDisposed: () => disposed,
      onProgress,
    })
    if (!loaded || disposed) return false
    const { root, bake } = loaded
    car = vehicle.prepare(root, bake)
    mirrors = sideMirrors(root, vehicle.mirrorGlass)
    pose = vehicle.pose ?? car.pose
    render = pipeline(renderer, root)
    const hdr = vehicle.hdrUrl ? await new HDRLoader().loadAsync(vehicle.hdrUrl) : null
    try {
      if (disposed) return false
      lighting = studio(
        renderer,
        scene,
        vehicle.footprint ?? car.footprint,
        car.lowProfile,
        hdr,
        root,
        car.doorNodes ?? (car.doors ? [root] : []),
      )
    } finally {
      hdr?.dispose()
    }
    await setHall(initialHall)
    if (disposed) return false
    if (finishes.length) setColor(finish)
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
      return !disposed && t === Number(open) && !dirty && sample === sampleCount
    },
  }
}
