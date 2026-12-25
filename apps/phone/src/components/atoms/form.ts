import { el, type Child } from "./el.ts";

export function form(className: string, onSubmit: (data: FormData, node: HTMLFormElement) => void, ...children: Child[]) {
  const node = el("form", {
    class: className,
    onsubmit(event) {
      event.preventDefault();
      onSubmit(new FormData(node), node);
    },
  }, ...children);
  return node;
}
