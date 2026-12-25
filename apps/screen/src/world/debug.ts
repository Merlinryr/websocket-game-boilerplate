import { configure, type ControlSchema } from "hephaestos-core/debug";

const range = (min: number, max: number, step = 0.001): ControlSchema => ({ type: "number", min, max, step });
const folder = (controls: Record<string, ControlSchema>): ControlSchema => ({ type: "folder", controls });

export default configure({
  title: "Stage",
  schema: {
    backdrop: folder({ speed: range(0, 2, 0.01), glow: range(0, 2, 0.01), pulse: range(0, 1.5, 0.01) }),
    bloom: folder({ intensity: range(0, 1), threshold: range(0, 4), knee: range(0, 1), radius: range(0, 3) }),
    grade: folder({ exposure: range(0, 3), saturation: range(0, 2), contrast: range(0.5, 2), vignette: range(0, 1), grain: range(0, 0.1) }),
  },
});
