import { LISTENERS } from "../components/atoms/el.ts";

const testid = (node: Node) => (node instanceof HTMLElement ? node.dataset.testid : undefined);

/** Patches `old` in place so focus, typed text, selected options, and open secret vaults survive updates. */
export function patch(old: ChildNode, next: ChildNode): void {
  if (old.nodeName !== next.nodeName || testid(old) !== testid(next)) return old.replaceWith(next);
  if (!(old instanceof HTMLElement) || !(next instanceof HTMLElement)) {
    if (old.textContent !== next.textContent) old.textContent = next.textContent;
    return;
  }

  const keep = old.dataset.revealed && next.dataset.revealed
    ? ["data-revealed", "aria-pressed"]
    : old.classList.contains("vault-trigger") && next.classList.contains("vault-trigger")
      ? ["aria-expanded"]
      : [];
  for (const name of old.getAttributeNames()) if (!next.hasAttribute(name)) old.removeAttribute(name);
  for (const { name, value } of next.attributes) {
    if (name === "value" && old instanceof HTMLInputElement && old === document.activeElement) continue;
    if (!keep.includes(name) && old.getAttribute(name) !== value) old.setAttribute(name, value);
  }
  for (const name of LISTENERS) Object.assign(old, { [name]: next[name] });

  const chosen = old instanceof HTMLSelectElement ? old.value : undefined;
  const before = [...old.childNodes];
  const after = [...next.childNodes];
  after.forEach((child, index) => (before[index] ? patch(before[index], child) : old.append(child)));
  for (const extra of before.slice(after.length)) extra.remove();
  if (old instanceof HTMLSelectElement && old.options.length) {
    old.selectedIndex = Math.max(0, [...old.options].findIndex(({ value }) => value === chosen));
  }
}
