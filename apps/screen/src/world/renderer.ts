import type { Graph } from "hephaestos-core/graph";
import { createBloom, createGpuTimer, createGrade } from "hephaestos-core/passes";
import type { SceneContext } from "hephaestos-core/shell";
import { bindGroup, bufferFrom, fullscreenPass, fullscreenUvVS, groupLayout } from "hephaestos-core/utils";
import backdrop from "./backdrop.wgsl?raw";
import { createCamera } from "./camera.ts";
import type sceneFile from "./scene.json";

export const steps = ["Backdrop", "Bloom"] as const;
const HDR: GPUTextureFormat = "rgba16float";

export type World = {
  phase: number;
  beatEnd: number;
  beatDuration: number;
};

export function renderWorld(ctx: SceneContext, world: World, graph: Graph) {
  const { device, context, shader, own } = ctx;
  const bloom = createBloom(device, { levels: 4 });
  const grade = createGrade(device, { format: ctx.format });
  const settings = graph.settings as typeof sceneFile.settings;
  const enabled = (step: (typeof steps)[number]) => graph.isEnabled(step);
  const timer = location.search.includes("debug") ? createGpuTimer(device) : undefined;
  if (timer) ctx.setPassTimings(timer.timings);

  const frame = new Float32Array(8);
  const uniform = bufferFrom(device, frame, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
  const layout = groupLayout(device, ["uniform"], GPUShaderStage.FRAGMENT);
  const group = bindGroup(device, layout, [uniform]);
  const module = shader(fullscreenUvVS + backdrop, "Backdrop");
  const backdropPipe = device.createRenderPipeline({
    label: "Backdrop",
    layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
    vertex: { module },
    fragment: { module, entryPoint: "fs", targets: [{ format: HDR }] },
  });

  const textures: GPUTexture[] = [];
  let sceneView: GPUTextureView;
  let spareView: GPUTextureView;
  let aspect = 1;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const camera = createCamera();

  own(() => {
    for (const tex of textures) tex.destroy();
    for (const item of [bloom, grade, timer, uniform]) item?.destroy();
  });

  function resize(w: number, h: number) {
    for (const tex of textures) tex.destroy();
    textures.length = 0;
    const target = () => {
      const tex = device.createTexture({
        size: [w, h],
        format: HDR,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
      textures.push(tex);
      return tex.createView();
    };
    sceneView = target();
    spareView = target();
    aspect = w / Math.max(1, h);
    bloom.resize(w, h);
    grade.resize(w, h);
  }

  function draw(dt: number, time: number) {
    camera.step(dt, reduced.matches);
    const b = settings.backdrop;
    const now = performance.now();
    const remain = world.beatDuration > 0 ? Math.max(0, (world.beatEnd - now) / world.beatDuration) : 0;
    const t = reduced.matches ? 0 : time;
    frame.set([t, aspect, b.speed, b.glow, b.pulse, remain * remain, world.phase, 0]);
    device.queue.writeBuffer(uniform, 0, frame);
    Object.assign(bloom.settings, settings.bloom);
    Object.assign(grade.settings, settings.grade);

    const encoder = device.createCommandEncoder();
    const measure = (name: string, fn: () => void) => (timer ? timer.measure(encoder, name, fn) : fn());
    let image = sceneView;
    let spare = spareView;

    measure("Backdrop", () => {
      if (enabled("Backdrop")) fullscreenPass(encoder, image, backdropPipe, group);
      else {
        const pass = encoder.beginRenderPass({
          colorAttachments: [{ view: image, loadOp: "clear", storeOp: "store", clearValue: [0.01, 0.015, 0.025, 1] }],
        });
        pass.end();
      }
    });
    measure("Bloom", () => {
      if (!enabled("Bloom")) return;
      bloom.encode(encoder, image, spare);
      [image, spare] = [spare, image];
    });
    measure("Grade", () => grade.encode(encoder, image, context.getCurrentTexture().createView(), t));

    timer?.resolve(encoder);
    device.queue.submit([encoder.finish()]);
    timer?.read();
  }

  return { resize, draw };
}
