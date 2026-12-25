import type { ErrorCode, ErrorParams } from "../errors.ts";
import { en } from "./en.ts";
import { fr } from "./fr.ts";
import type { Lang, Messages } from "./types.ts";

export { LANGS, type Lang, type Messages, type ErrorFormatter } from "./types.ts";
export {
  LANG_STORAGE_KEY, isLang, loadSavedLang, saveLang, detectLang, applyDocumentLang, withLangParam, formatList, plural,
} from "./lang.ts";

export const CATALOG: Record<Lang, Messages> = { en, fr };

export const getMessages = (lang: Lang): Messages => CATALOG[lang];

export function formatError(lang: Lang, code: ErrorCode, params?: ErrorParams, fallback?: string): string {
  const formatter = CATALOG[lang].errors[code];
  if (typeof formatter === "function") return formatter(params ?? {});
  return formatter ?? fallback ?? code;
}
