import type { GameEvent, GameView, LobbyView } from "@game/protocol";
import { parseGraph } from "hephaestos-core/graph";
import { mount } from "hephaestos-core/shell";
import { renderWorld, steps, type World } from "./renderer.ts";
import scene from "./scene.json";

const PHASE_CODE: Record<string, number> = { lobby: 0, discuss: 1, choose: 2, over: 3 };

/** Mounts the optional WebGPU stage using Hephaestos. Falls back silently when WebGPU is unavailable. */
export function mountWorld(stage: HTMLElement) {
  const world: World = { phase: 0, beatEnd: 0, beatDuration: 0 };
  const graph = parseGraph(scene, steps);
  const handle = mount(stage, (ctx) => renderWorld(ctx, world, graph), {
    graph,
    fallback: "",
    debug: async () => (await import("./debug.ts")).default,
    onStatus(status) {
      document.body.classList.toggle("gpu-ready", status === "running" || status === "degraded");
    },
    onError(error) {
      console.warn("Stage", error.context ?? error.message);
      if (error.kind === "shader" || error.kind === "uncaptured") {
        handle.destroy();
        document.body.classList.remove("gpu-ready");
      }
    },
  });

  function update(view: GameView | LobbyView) {
    world.phase = "at" in view ? 0 : PHASE_CODE[view.phase.at] ?? 0;
  }

  function beat(_events: GameEvent[], durationMs: number) {
    const duration = Math.max(durationMs, 1);
    world.beatDuration = duration;
    world.beatEnd = performance.now() + duration;
  }

  return { update, beat, destroy: () => handle.destroy() };
}
