import { createCamera } from "./camera.ts";

const approx = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps;
const need = (ok: boolean, msg: string) => { if (!ok) throw new Error(msg); };

const cam = createCamera({ yaw: 0, pitch: 0, zoom: 1, scale: 10, offsetY: 0 });
const origin = cam.project(0, 0, 0, 1000, 1000);
need(approx(origin.x, 0.5) && approx(origin.y, 0.5), `Expected origin at (0.5, 0.5), got (${origin.x}, ${origin.y})`);

const right = cam.project(1, 0, 0, 1000, 1000);
const left = cam.project(-1, 0, 0, 1000, 1000);
const up = cam.project(0, 1, 0, 1000, 1000);
need(right.x > 0.5, "+X must project right");
need(left.x < 0.5, "-X must project left");
need(up.y < 0.5, "+Y must project up");

cam.setTarget({ yaw: Math.PI / 2, panX: 2, zoom: 2 });
cam.step(0.05, false);
const mid = cam.state();
need(mid.yaw > 0 && mid.yaw < Math.PI / 2, "step() must damp smoothly");
need(mid.panX > 0 && mid.panX < 2, "panX must damp smoothly");

cam.step(0.05, true);
const snapped = cam.state();
need(approx(snapped.yaw, Math.PI / 2) && approx(snapped.panX, 2) && approx(snapped.zoom, 2), "reducedMotion must snap");

const rotCam = createCamera({ yaw: Math.PI / 2, pitch: 0, scale: 10 });
const rotated = rotCam.project(1, 0, 0, 1000, 1000);
need(approx(rotated.x, 0.5), `Expected rotated +X at x=0.5, got ${rotated.x}`);
need(rotCam.basis(1000, 1000).length === 12, "basis() must return Float32Array(12)");
