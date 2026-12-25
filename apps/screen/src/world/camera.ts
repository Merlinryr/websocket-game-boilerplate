export type CameraTarget = { yaw?: number; pitch?: number; panX?: number; panZ?: number; zoom?: number };
export type CameraOptions = { yaw?: number; pitch?: number; zoom?: number; scale?: number; offsetY?: number; damp?: number };

/** Damped orthographic orbit/focus camera with shared basis and world-to-DOM projection. */
export function createCamera(options: CameraOptions = {}) {
  const defaultZoom = options.zoom ?? 1;
  const scale = options.scale ?? 11.6;
  const offsetY = options.offsetY ?? 0;
  const lambda = options.damp ?? 10;

  let yaw = options.yaw ?? 0;
  let pitch = options.pitch ?? 0.7;
  let panX = 0;
  let panZ = 0;
  let zoom = defaultZoom;

  let targetYaw = yaw;
  let targetPitch = pitch;
  let targetPanX = panX;
  let targetPanZ = panZ;
  let targetZoom = zoom;

  function setTarget(next: CameraTarget) {
    if (next.yaw !== undefined) targetYaw = next.yaw;
    if (next.pitch !== undefined) targetPitch = next.pitch;
    if (next.panX !== undefined) targetPanX = next.panX;
    if (next.panZ !== undefined) targetPanZ = next.panZ;
    if (next.zoom !== undefined) targetZoom = next.zoom;
  }

  function reset() {
    targetYaw = 0;
    targetPanX = 0;
    targetPanZ = 0;
    targetZoom = defaultZoom;
  }

  function attachPointer(el: HTMLElement, signal: AbortSignal) {
    el.addEventListener("pointerdown", (e) => {
      if (e.button === 0) el.setPointerCapture(e.pointerId);
    }, { signal });
    el.addEventListener("pointermove", (e) => {
      if (el.hasPointerCapture(e.pointerId)) targetYaw -= (4 * e.movementX) / Math.max(1, el.clientWidth);
    }, { signal });
    el.addEventListener("dblclick", reset, { signal });
  }

  function step(dt: number, reducedMotion = false) {
    const k = reducedMotion ? 1 : 1 - Math.exp(-lambda * Math.max(0, dt));
    yaw += (targetYaw - yaw) * k;
    pitch += (targetPitch - pitch) * k;
    panX += (targetPanX - panX) * k;
    panZ += (targetPanZ - panZ) * k;
    zoom += (targetZoom - zoom) * k;
  }

  function trig() {
    return { c: Math.cos(yaw), s: Math.sin(yaw), up: Math.sin(pitch), f: Math.cos(pitch) };
  }

  function basis(width: number, height: number): Float32Array {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    const k = Math.min(w / scale, h / scale) * zoom;
    const { c, s, up, f } = trig();
    return new Float32Array([
      c, 0, -s, (2 * k) / w,
      -s * up, f, -c * up, (2 * k) / h,
      s * f, up, c * f, (offsetY * k) / h,
    ]);
  }

  function project(x: number, y: number, z: number, width: number, height: number): { x: number; y: number } {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    const k = Math.min(w / scale, h / scale) * zoom;
    const { c, s, up, f } = trig();
    const rx = x - panX;
    const rz = z - panZ;
    const cx = rx * c - rz * s;
    const cy = -(rx * s + rz * c) * up + y * f;
    return {
      x: 0.5 + (cx * k) / w,
      y: 0.5 - (offsetY * k) / h - (cy * k) / h,
    };
  }

  return {
    setTarget,
    reset,
    attachPointer,
    step,
    basis,
    project,
    state: () => ({ yaw, pitch, panX, panZ, zoom }),
  };
}

/** Places a DOM marker inside `#markers` (`container-type: size`) using normalized 0..1 coordinates. */
export function placeMarker(node: HTMLElement, x: number, y: number): void {
  node.style.transform = `translate(${(100 * x).toFixed(3)}cqw, ${(100 * y).toFixed(3)}cqh)`;
}
