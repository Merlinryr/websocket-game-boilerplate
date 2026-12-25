import { el, type Child } from "../atoms/el.ts";

function setOpen(vault: HTMLElement | null, revealed: boolean, focusTrigger = false) {
  if (!vault) return;
  const value = String(revealed);
  vault.dataset.revealed = value;
  vault.setAttribute("aria-pressed", value);
  const trigger = vault.querySelector<HTMLButtonElement>(".vault-trigger");
  trigger?.setAttribute("aria-expanded", value);
  if (focusTrigger) trigger?.focus();
}

const close = (event: Event) => setOpen((event.currentTarget as HTMLElement).closest<HTMLElement>(".vault"), false, true);

/** Click/keyboard-accessible vault modal for private player information. */
export function holdReveal(testid: string, cover: string, hideLabel: string, ...children: Child[]): HTMLElement {
  return el("div", {
    class: "vault",
    "data-testid": testid,
    "data-revealed": "false",
    "aria-pressed": "false",
    onkeydown(event) {
      if (event.key !== "Escape") return;
      const vault = event.currentTarget as HTMLElement;
      if (vault.dataset.revealed !== "true") return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(vault, false, true);
    },
  },
    el("button", {
      type: "button",
      class: "vault-trigger btn",
      "aria-expanded": "false",
      onclick(event) {
        const vault = (event.currentTarget as HTMLElement).closest<HTMLElement>(".vault");
        if (vault) setOpen(vault, vault.dataset.revealed !== "true");
      },
    }, cover),
    el("div", { class: "secret-layer" },
      el("div", { class: "vault-backdrop", onclick: close }),
      el("div", { class: "secret panel", role: "dialog", "aria-label": cover },
        el("div", { class: "vault-head" },
          el("strong", {}, cover),
          el("button", { type: "button", class: "btn btn-ghost vault-close", "aria-label": hideLabel, onclick: close }, `${hideLabel} ✕`),
        ),
        el("div", { class: "vault-body" }, ...children),
      ),
    ),
  );
}
