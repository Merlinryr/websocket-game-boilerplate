import { el } from "./el.ts";

type Options = { class?: string; disabled?: boolean; "aria-label"?: string };

export const button = (label: string, testid: string, click: () => void, options: Options = {}) =>
  el("button", { type: "button", class: `btn ${options.class ?? ""}`.trim(), "data-testid": testid, disabled: options.disabled, "aria-label": options["aria-label"], click }, label);
