import type { Messages } from "@game/protocol";
import { qrSvg } from "../../utils/qr.ts";
import { el } from "../atoms/el.ts";

const LOOPBACK = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?=[:/]|$)/i;

/** `.lobby` lives here so tests locate the single QR `<svg>` unambiguously. */
export const qrBox = (t: Messages, localUrl: string) => el("div", { class: "lobby qr-card panel" }, [
  el("div", { class: "qr-mount" }, [qrSvg(localUrl, t.screen.qrAria(localUrl))]),
  el("p", { class: "url", "data-testid": "join-url" }, localUrl),
  LOOPBACK.test(localUrl) && el("p", { class: "hint" }, t.screen.loopbackHint),
]);
