type Attrs = Record<string, string | number | boolean | undefined | ((event: Event) => void)>;

/** Text is always inserted as text nodes, never parsed as HTML. */
export function el<Tag extends keyof HTMLElementTagNameMap>(
  tag: Tag, attrs: Attrs = {}, content: string | (Node | string | false | undefined)[] = [],
): HTMLElementTagNameMap[Tag] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (typeof value === "function") node.addEventListener(name, value);
    else if (value !== undefined && value !== false) node.setAttribute(name, value === true ? "" : String(value));
  }
  if (typeof content === "string") node.textContent = content;
  else node.append(...content.filter((child) => child !== false && child !== undefined));
  return node;
}
