import { el } from "./el.ts";

export const status = (text: string) => el("p", { class: "hint status-line", role: "status" }, text);
