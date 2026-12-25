import { LANGS, type Lang } from "./types.ts";

export const LANG_STORAGE_KEY = "game-lang";

export const isLang = (value: unknown): value is Lang =>
  typeof value === "string" && (LANGS as readonly string[]).includes(value);

export function loadSavedLang(): Lang | undefined {
  try {
    const value = globalThis.localStorage?.getItem(LANG_STORAGE_KEY);
    return isLang(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

export function saveLang(lang: Lang): void {
  try {
    globalThis.localStorage?.setItem(LANG_STORAGE_KEY, lang);
  } catch {}
}

type DetectOptions = {
  saved?: Lang;
  search?: string;
  languages?: readonly string[];
  language?: string;
};

/** Priority: saved choice -> `?lang=` query param -> browser language (`fr*` -> `fr`, else `en`). */
export function detectLang(options?: DetectOptions): Lang {
  const saved = options?.saved !== undefined ? options.saved : loadSavedLang();
  if (isLang(saved)) return saved;

  const search = options?.search ?? globalThis.location?.search ?? "";
  const param = new URLSearchParams(search).get("lang")?.trim().toLowerCase();
  if (isLang(param)) return param;

  const nav = globalThis.navigator;
  const first = (options?.languages ?? nav?.languages)?.[0] ?? options?.language ?? nav?.language ?? "";
  return /^fr\b/i.test(first) ? "fr" : "en";
}

export function applyDocumentLang(lang: Lang, title: string): void {
  if (typeof document === "undefined") return;
  document.documentElement.lang = lang;
  document.title = title;
}

export function withLangParam(rawUrl: string, lang: Lang): string {
  const url = new URL(rawUrl);
  url.searchParams.set("lang", lang);
  return url.toString();
}

export function formatList(items: string[], lang: Lang): string {
  return new Intl.ListFormat(lang).format(items);
}

export const plural = (count: number, one: string, many: string, lang: Lang = "en"): string =>
  (lang === "fr" ? Math.abs(count) <= 1 : Math.abs(count) === 1) ? one : many;
