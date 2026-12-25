import { el } from "./el.ts";

export const badge = (text: string, tone: "neutral" | "good" | "warn" | "bad" = "neutral") =>
  el("span", { class: tone === "neutral" ? "badge" : `badge badge-${tone}` }, text);
