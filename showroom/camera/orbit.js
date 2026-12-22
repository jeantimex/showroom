// Coordinate preset flights, manual orbit and inertial motion. A pointer gesture cancels the
// flight and releases the active preset.
import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
export const views = [
  'overview',
  'profile',
  'rear',
  'detail',
  'roof',
  'wheel',
  'back',
  'front',
  'opposite',
  'high',
]

export function cameraRig({
  camera,
  canvas,
  initialView,
  inertia,
  notify,
  invalidate,
  getContext,
}) {
  const controls = new OrbitControls(camera, canvas)
  controls.enablePan = false
  controls.maxPolarAngle = Math.PI * 0.492
  controls.autoRotateSpeed = 1.1

  // Keep the last requested preset for spin transitions. Only an active preset
  // may reframe the camera when the canvas or room changes.
  let current = initialView,
    active = current,
    flight,
    zoomTarget,
    heldZoom = 0
  const velocity = new T.Vector2(),
    heldTurn = new T.Vector2(),
    pendingTurn = new T.Vector2(),
    angles = new T.Vector2(),
    orbit = new T.Spherical()
  let dragging = false,
    previousTime = 0
  function stopMotion() {
    velocity.set(0, 0)
    dragging = false
    controls.autoRotate = false
    flight = null
  }
  function stop() {
    stopMotion()
    heldTurn.set(0, 0)
    pendingTurn.set(0, 0)
    zoomTarget = undefined
    heldZoom = 0
  }
  controls.addEventListener('start', () => {
    stop()
    dragging = inertia
    previousTime = performance.now()
    angles.set(controls.getAzimuthalAngle(), controls.getPolarAngle())
    active = null
    notify()
  })
  controls.addEventListener('change', () => {
    invalidate()
    if (!dragging) return
    const now = performance.now(),
      elapsed = Math.max(5, now - previousTime)
    const theta = controls.getAzimuthalAngle(),
      phi = controls.getPolarAngle()
    const dx = theta - angles.x
    // Smooth velocity in radians per second over a 36 ms time constant. Wrap
    // the azimuth delta so crossing +/- pi cannot produce a full-turn fling.
    const weight = 1 - Math.exp(-elapsed / 36)
    velocity.multiplyScalar(1 - weight)
    velocity.x += (Math.atan2(Math.sin(dx), Math.cos(dx)) * weight * 1000) / elapsed
    velocity.y += ((phi - angles.y) * weight * 1000) / elapsed
    velocity.clampLength(0, 3.2)
    angles.set(theta, phi)
    previousTime = now
  })
  controls.addEventListener('end', () => {
    dragging = false
    // Holding the pointer still before release should cancel the last flick.
    velocity.multiplyScalar(Math.exp(-Math.max(0, performance.now() - previousTime - 16) / 26))
    if (velocity.lengthSq() < 0.0025) velocity.set(0, 0)
    else invalidate()
  })

  function view(id, instant = false) {
    if (!views.includes(id)) throw RangeError('Unknown view ' + id)
    stop()
    active = current = id
    const { pose, hall, open, lowProfile } = getContext()
    if (pose) {
      const { pos, target, minDistance, fov: lens } = pose(id, camera.aspect, open)
      const wide = lens === undefined && !['roof', 'detail'].includes(id)
      let fov =
        lens ??
        (wide ? Math.max(44, T.MathUtils.radToDeg(2 * Math.atan(0.37 / camera.aspect))) : 29)
      if (wide) {
        // Keep portrait cameras inside the architecture and widen the lens.
        const radius = Math.hypot(pos.x, pos.z)
        const framed = T.MathUtils.clamp(9.15 / camera.aspect, 6.38, 7.85)
        target.y = camera.aspect < 1 ? 1.24 : target.y + 0.34
        pos.y = 1.32
        pos.x *= framed / radius
        pos.z *= framed / radius
      }
      if (hall === 'garage' && id === 'overview' && camera.aspect >= 1) {
        target.y = open ? 1 : target.y * 0.68
        pos.set(5.83, target.y + 0.046, 8.8)
        target.z = 0.34
        fov = Math.max(
          open ? 17 : lowProfile ? 11.5 : 16,
          T.MathUtils.radToDeg(2 * Math.atan(0.211 / camera.aspect)),
        )
      }
      if (instant) {
        camera.fov = fov
        camera.updateProjectionMatrix()
      }
      controls.minDistance = Math.min(minDistance, controls.getDistance())
      controls.maxDistance = Math.max(20, 15 / camera.aspect, pos.distanceTo(target) + 1)
      if (instant) {
        controls.minDistance = minDistance
        camera.position.copy(pos)
        controls.target.copy(target)
        controls.update()
      } else {
        const a = new T.Spherical().setFromVector3(camera.position.clone().sub(controls.target))
        const b = new T.Spherical().setFromVector3(pos.clone().sub(target))
        // Choose the shorter arc even when the presets straddle the azimuth seam.
        b.theta = a.theta + Math.atan2(Math.sin(b.theta - a.theta), Math.cos(b.theta - a.theta))
        flight = {
          a,
          b,
          fov,
          fromFov: camera.fov,
          start: performance.now(),
          origin: controls.target.clone(),
          target,
          minDistance,
        }
      }
    }
    notify()
  }
  // Copy values only. A snapshot must never retain a previous scene or controls.
  function snapshot() {
    return {
      position: camera.position.toArray(),
      target: controls.target.toArray(),
      fov: camera.fov,
      view: active,
      hall: getContext().hall,
      inFlight: Boolean(flight),
      minDistance: controls.minDistance,
      maxDistance: controls.maxDistance,
      spin: controls.autoRotate,
    }
  }
  function setCamera({
    position,
    target,
    fov = 29,
    view = null,
    minDistance = 0.1,
    maxDistance,
    spin = false,
  }) {
    stop()
    active = view
    if (view) current = view
    controls.minDistance = minDistance
    if (maxDistance !== undefined) controls.maxDistance = maxDistance
    controls.target.fromArray(target)
    camera.position.fromArray(position)
    camera.fov = fov
    camera.updateProjectionMatrix()
    controls.update()
    controls.autoRotate = spin
    notify()
  }
  function setSpin(value) {
    stop()
    if (value && ['wheel', 'detail'].includes(current)) view('overview')
    controls.autoRotate = Boolean(value)
    active = null
    notify()
  }

  // Change focal length instead of moving through bodywork or garage walls.
  // Accumulate repeated taps against the destination, including mid-ease.
  function zoom(direction, hold = false) {
    if (!direction) {
      heldZoom = 0
      return
    }
    if (!getContext().pose || dragging) return
    const tangent = zoomTarget ?? Math.tan(T.MathUtils.degToRad(camera.fov / 2))
    stopMotion()
    active = null
    heldZoom = hold ? direction : 0
    zoomTarget = T.MathUtils.clamp(tangent * 1.12 ** -direction, 0.045, 2.5)
    notify()
  }

  // Track the two axes separately so releasing one key keeps the other moving.
  // A small initial step also works for taps shorter than a render frame.
  function turn(x, y) {
    if ((x || y) && (!getContext().pose || dragging)) return
    if (x || y) {
      stopMotion()
      active = null
      if (x !== heldTurn.x) pendingTurn.x += x * 0.045
      if (y !== heldTurn.y) pendingTurn.y += y * 0.035
      notify()
    }
    heldTurn.set(x, y)
  }

  function update(now, dt) {
    if (zoomTarget !== undefined) {
      // Advance held keys by time rather than operating-system key repeat.
      if (heldZoom)
        zoomTarget = T.MathUtils.clamp(zoomTarget * Math.exp(-heldZoom * dt * 0.92), 0.045, 2.5)
      const target = T.MathUtils.radToDeg(2 * Math.atan(zoomTarget))
      camera.fov = T.MathUtils.damp(camera.fov, target, 16, dt)
      if (Math.abs(camera.fov - target) < 0.01) {
        camera.fov = target
        zoomTarget = undefined
      }
      camera.updateProjectionMatrix()
      invalidate()
    }
    const coasting = !dragging && velocity.lengthSq() > 0
    const moving = !!flight
    if (flight) {
      const { a, b, fov, fromFov, start, origin, target, minDistance } = flight
      const u = T.MathUtils.smoothstep(now - start, 0, 950)
      const mix = (x, y) => T.MathUtils.lerp(x, y, u)
      camera.fov = mix(fromFov, fov)
      camera.updateProjectionMatrix()
      controls.target.lerpVectors(origin, target, u)
      camera.position
        .setFromSphericalCoords(mix(a.radius, b.radius), mix(a.phi, b.phi), mix(a.theta, b.theta))
        .add(controls.target)
      if (u === 1) {
        flight = null
        controls.minDistance = minDistance
      }
      invalidate()
    }
    if (heldTurn.lengthSq() || pendingTurn.lengthSq()) {
      // Ease towards the accumulated angles, keeping the current orbit pivot.
      pendingTurn.x += heldTurn.x * dt * 1.2
      pendingTurn.y += heldTurn.y * dt * 0.85
      const decay = Math.exp(-dt / 0.075)
      orbit.setFromVector3(camera.position.sub(controls.target))
      orbit.theta += pendingTurn.x * (1 - decay)
      orbit.phi += pendingTurn.y * (1 - decay)
      pendingTurn.multiplyScalar(decay)
      if (orbit.phi < 0.000001 || orbit.phi > controls.maxPolarAngle) pendingTurn.y = 0
      orbit.phi = T.MathUtils.clamp(orbit.phi, 0.000001, controls.maxPolarAngle)
      camera.position.setFromSpherical(orbit).add(controls.target)
      if (pendingTurn.lengthSq() < 1e-8) pendingTurn.set(0, 0)
      invalidate()
    }
    if (coasting) {
      // Integrate exponential decay in seconds, independent of refresh rate.
      const decay = Math.exp(-dt / 0.15),
        step = 0.15 * (1 - decay)
      orbit.setFromVector3(camera.position.sub(controls.target))
      orbit.theta += velocity.x * step
      orbit.phi += velocity.y * step
      if (orbit.phi < 0.000001 || orbit.phi > controls.maxPolarAngle) velocity.y = 0
      orbit.phi = T.MathUtils.clamp(orbit.phi, 0.000001, controls.maxPolarAngle)
      camera.position.setFromSpherical(orbit).add(controls.target)
      velocity.multiplyScalar(decay)
      if (velocity.lengthSq() < 0.0001) velocity.set(0, 0)
      invalidate()
    }
    controls.update(moving ? 0 : dt)
  }
  return {
    view,
    turn,
    zoom,
    setCamera,
    snapshot,
    setSpin,
    update,
    controls,
    get active() {
      return active
    },
    get moving() {
      return Boolean(
        heldTurn.lengthSq() ||
        pendingTurn.lengthSq() ||
        zoomTarget !== undefined ||
        flight ||
        controls.autoRotate ||
        (!dragging && velocity.lengthSq() > 0),
      )
    },
  }
}
