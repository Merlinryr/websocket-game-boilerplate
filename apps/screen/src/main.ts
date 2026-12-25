import "./styles.css";
import { devPanel } from "./components/organisms/devPanel.ts";
import { startScreen } from "./screen.ts";
import { mountWorld } from "./world/world.ts";

let panel: ReturnType<typeof devPanel> | undefined;
const world = mountWorld(document.getElementById("stage")!);
if (import.meta.hot) import.meta.hot.dispose(world.destroy);

const send = startScreen({
  board: document.getElementById("board")!,
  broadcast: true,
  storageKey: new URLSearchParams(location.search).get("storageKey") || "game-screen",
  onBeat: world.beat,
  onView(msg) {
    world.update(msg.view);
    if (import.meta.env.DEV && msg.devPresets) {
      if (!panel) document.body.append((panel = devPanel(send)).node);
      panel.update(msg);
    }
  },
});
