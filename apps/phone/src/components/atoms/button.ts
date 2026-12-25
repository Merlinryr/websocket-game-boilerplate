import { el, type Child } from "./el.ts";

type Options = {
  testid?: string;
  variant?: "default" | "primary" | "danger" | "ghost";
  type?: "button" | "submit";
  disabled?: boolean;
  pressed?: boolean;
  label?: string;
  class?: string;
  onclick?: () => void;
};

export function button(options: Options, ...children: Child[]): HTMLButtonElement {
  const classes = ["btn", options.variant && options.variant !== "default" ? `btn-${options.variant}` : "", options.class ?? ""]
    .filter(Boolean)
    .join(" ");
  return el("button", {
    type: options.type ?? "button",
    class: classes,
    disabled: options.disabled,
    "aria-pressed": options.pressed === undefined ? undefined : String(options.pressed),
    "aria-label": options.label,
    "data-testid": options.testid,
    onclick: options.onclick,
  }, ...children);
}
