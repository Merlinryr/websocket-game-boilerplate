import assert from "node:assert/strict";
import { test } from "node:test";
import { ERROR_CODES } from "../errors.ts";
import { CATALOG, detectLang, formatError, formatList, plural, withLangParam } from "./index.ts";

test("both EN and FR catalogs cover every ErrorCode", () => {
  for (const lang of ["en", "fr"] as const) {
    for (const code of ERROR_CODES) {
      assert.ok(code in CATALOG[lang].errors, `Missing ${lang} translation for ${code}`);
      const rendered = formatError(lang, code, { min: 2, max: 6, field: "name", options: "a, b", name: "Ana", count: 3, message: "boom" });
      assert.ok(rendered.length > 0, `Empty ${lang} error for ${code}`);
    }
  }
});

test("detectLang respects priority: saved > ?lang= > navigator language", () => {
  assert.equal(detectLang({ saved: "fr", search: "?lang=en", language: "en-US" }), "fr");
  assert.equal(detectLang({ search: "?lang=fr", language: "en-US" }), "fr");
  assert.equal(detectLang({ search: "?lang=de", languages: ["fr-FR", "en-US"] }), "fr");
  assert.equal(detectLang({ search: "", languages: ["en-GB"] }), "en");
});

test("helpers format URLs, lists, and plurals", () => {
  assert.equal(withLangParam("http://localhost:3000/phone/?code=ABCD", "fr"), "http://localhost:3000/phone/?code=ABCD&lang=fr");
  assert.match(formatList(["Ana", "Ben"], "en"), /Ana.*Ben/);
  assert.equal(plural(0, "point", "points", "fr"), "point");
  assert.equal(plural(0, "point", "points", "en"), "points");
});
