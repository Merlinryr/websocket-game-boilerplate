export const LISTENERS = [
  "onclick", "onsubmit", "onchange", "onkeydown", "onkeyup", "onblur", "oncontextmenu",
  "onpointerdown", "onpointerup", "onpointercancel", "onpointerleave",
] as const;

export type Child = Node | string | number | false | null | undefined;
type Name =
  | "class" | "style" | "type" | "name" | "value" | "placeholder" | "maxLength" | "pattern" | "role" | "tabindex" | "scope"
  | "id" | "disabled" | "checked" | "required" | "autocomplete" | "autocapitalize" | "enterkeyhint"
  | `data-${string}` | `aria-${string}`;
type Attrs = { [Key in Name]?: string | number | boolean } & Partial<Pick<GlobalEventHandlers, (typeof LISTENERS)[number]>>;

/** Text is always added through `textContent`, so hostile names or whispers never execute as HTML. */
export function el<Tag extends keyof HTMLElementTagNameMap>(tag: Tag, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[Tag] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (typeof value === "function") Object.assign(node, { [name]: value });
    else if (value !== undefined && value !== false) node.setAttribute(name, value === true ? "" : String(value));
  }
  for (const child of children) {
    if (child === false || child === null || child === undefined) continue;
    node.append(child instanceof Node ? child : Object.assign(new Text(), { textContent: String(child) }));
  }
  return node;
}
