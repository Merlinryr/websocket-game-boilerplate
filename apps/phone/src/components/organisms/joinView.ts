import { MAX_NAME_LEN, type ClientMessage, type Messages } from "@game/protocol";
import { button } from "../atoms/button.ts";
import { el } from "../atoms/el.ts";
import { form } from "../atoms/form.ts";

export const joinView = (t: Messages, code: string, name: string, send: (message: ClientMessage) => void) =>
  el("section", { class: "view-shell", "data-testid": "join-view" },
    el("h1", {}, t.screenTitle),
    form("stack", (data) => send({ type: "join", code: String(data.get("code")).toUpperCase(), name: String(data.get("name")).trim() }),
      el("label", { class: "field" }, t.phone.join.codeLabel, el("input", {
        class: "code-input", name: "code", value: code, maxLength: 4, pattern: "[A-Za-z]{4}",
        placeholder: t.phone.join.codePlaceholder, required: true, autocomplete: "off", autocapitalize: "characters", "data-testid": "join-code",
      })),
      el("label", { class: "field" }, t.phone.join.nameLabel, el("input", {
        name: "name", value: name, maxLength: MAX_NAME_LEN, required: true,
        autocomplete: "nickname", enterkeyhint: "go", "data-testid": "join-name",
      })),
      button({ testid: "join-submit", variant: "primary", type: "submit" }, t.phone.join.submit),
    ),
  );
