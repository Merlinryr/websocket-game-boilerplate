import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { after, before, test, type TestContext } from "node:test";
import { chromium, errors as playwright, type Browser, type FrameLocator, type Page } from "playwright-core";
import { createDevServer } from "../apps/server/src/devServer.ts";
import { buildJoinUrl } from "../apps/server/src/network.ts";
import { createGameServer } from "../apps/server/src/server.ts";
import { TestClient } from "../apps/server/src/testing.ts";
import { playerColor } from "../packages/ui/src/colors.ts";

type Phone = Page | FrameLocator;

const CHROME = [
  process.env.CHROME_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
].find((path) => path && existsSync(path));
const BLOCKED_PORTS = "1719,1720,1723,2049,3659,4045,4190,5060,5061,6000,6566,6665,6666,6667,6668,6669,6679,6697,10080";
const STEP_MS = 10_000;
const CLICK_MS = 1000;
const LIMIT = { timeout: 90_000 };

let browser: Browser;
before(async () => {
  assert.ok(CHROME, "Chrome not found: set CHROME_PATH");
  browser = await chromium.launch({ executablePath: CHROME, headless: true, args: [`--explicitly-allowed-ports=${BLOCKED_PORTS}`] });
});
after(() => browser?.close());

const urlOf = ({ port }: { port: number }) => `http://127.0.0.1:${port}`;

async function startProdServer(t: TestContext) {
  const server = await createGameServer({ devMode: false, port: 0, host: "127.0.0.1" });
  t.after(() => server.close());
  return server;
}

async function startDevServer(t: TestContext) {
  const server = await createDevServer({ port: 0, host: "127.0.0.1", timerScale: 0.2, beatScale: 0.02 });
  t.after(() => server.close());
  return server;
}

/** Call before starting the server so pages close before `server.close()` waits on reconnecting sockets. */
function openPages(t: TestContext) {
  const errors: string[] = [];
  const pages: Page[] = [];
  t.after(() => Promise.all(pages.map((page) => page.close())));
  const open = async (url: string) => {
    const page = await browser.newPage();
    pages.push(page);
    page.setDefaultTimeout(STEP_MS);
    page.on("pageerror", (error) => errors.push(String(error)));
    page.on("console", (message) => {
      if (message.type() === "error" && !message.location().url.endsWith("/favicon.ico")) errors.push(message.text());
    });
    await page.goto(url);
    return page;
  };
  return { open, errors };
}
type Open = ReturnType<typeof openPages>["open"];

async function openScreen(open: Open, base: string) {
  const screen = await open(base);
  return { screen, code: await screen.getByTestId("room-code").innerText() };
}

async function joinPhone(open: Open, base: string, code: string, name: string) {
  const phone = await open(`${base}/phone/?code=${code}`);
  await phone.getByTestId("join-name").fill(name);
  await phone.getByTestId("join-submit").click();
  await phone.getByTestId("lobby-view").waitFor();
  return phone;
}

async function click(phone: Phone, selector: string): Promise<boolean> {
  const target = phone.locator(`main:not([inert]) button${selector}:enabled`).first();
  if (!await target.count()) return false;
  await target.click({ timeout: CLICK_MS });
  return true;
}

async function playPhoneStep(phone: Phone): Promise<string | undefined> {
  try {
    const die = phone.locator('[data-testid="roll-die"]:enabled');
    if (await die.count()) {
      await die.click({ timeout: CLICK_MS });
      return "roll";
    }
    const page = phone.locator("main:not([inert]) > section");
    if (!await page.count()) return;
    const view = await page.getAttribute("data-testid", { timeout: CLICK_MS });
    if (view === "discuss-view") return await click(phone, '[data-testid="ready"]') ? view : undefined;
    if (view === "choose-view") {
      if (await click(phone, '[data-testid="choice-mid"][aria-pressed="false"]')) return view;
      return await click(phone, '[data-testid="choose-ready"]') ? view : undefined;
    }
    if (view === "over-view") return view;
  } catch (error) {
    if (!(error instanceof playwright.TimeoutError)) throw error;
  }
}

async function openDiscuss(t: TestContext, names: [string, string]) {
  const { open, errors } = openPages(t);
  const base = urlOf(await startProdServer(t));
  const { screen, code } = await openScreen(open, base);
  const ana = await joinPhone(open, base, code, names[0]);
  const ben = await joinPhone(open, base, code, names[1]);
  await screen.getByTestId("start-btn").click();
  for (const phone of [ana, ben]) await phone.getByTestId("discuss-view").waitFor();
  return { screen, ana, ben, errors };
}

test("production serves both apps, separates #stage from #board, and blocks /table and dev messages", LIMIT, async (t) => {
  const { open, errors } = openPages(t);
  const server = await startProdServer(t);
  const base = urlOf(server);
  const { screen, code } = await openScreen(open, base);
  const health = await screen.request.get(`${base}/health`);
  assert.equal(health.status(), 200);
  assert.equal((await health.json()).ok, true);
  for (const path of ["/table", "/table.html"]) assert.equal((await screen.request.get(base + path)).status(), 404, path);

  assert.match(code, /^[A-Z]{4}$/);
  assert.equal(await screen.locator("#stage").count(), 1);
  assert.equal(await screen.locator("#board").count(), 1);
  assert.equal(await screen.locator("#stage #board").count(), 0);
  await screen.locator("#board .lobby svg").waitFor();
  assert.equal(await screen.getByTestId("dev-panel").count(), 0);

  const phone = await open(`${base}/phone/`);
  await phone.getByTestId("join-view").waitFor();

  const socket = new TestClient(server);
  await socket.send({ type: "dev_jump", preset: "choose" });
  assert.equal((await socket.next("error")).reason, "Dev mode is disabled");
  await socket.close();
  assert.equal(await screen.locator(".hph-root").count(), 0);
  const debugScreen = await open(`${base}/?debug`);
  await debugScreen.locator(".hph-root").waitFor({ state: "attached" });
  assert.deepEqual(errors, []);
});

test("three phones complete a full game on /table", LIMIT, async (t) => {
  const { open, errors } = openPages(t);
  const base = urlOf(await startDevServer(t));
  const table = await open(`${base}/table`);
  await table.getByTestId("timer-fast").click();
  await table.locator('[data-testid="timer-fast"][aria-pressed="true"]').waitFor();
  await table.getByTestId("table-join").click();
  const phones = [0, 1, 2].map((seat) => table.frameLocator(`[data-testid="phones"] iframe[data-slot="table-${seat}"]`));
  for (const phone of phones) await phone.getByTestId("lobby-view").waitFor();
  await table.getByTestId("table-start").click();

  const answered = new Set<string>();
  const deadline = Date.now() + 60_000;
  for (let over = 0; over < phones.length;) {
    assert.ok(Date.now() < deadline, `Game timed out. Answered: ${[...answered]}`);
    over = 0;
    for (const phone of phones) {
      const view = await playPhoneStep(phone);
      if (view) answered.add(view);
      if (view === "over-view") over++;
    }
  }
  for (const view of ["discuss-view", "choose-view", "roll"]) assert.ok(answered.has(view), `Missing ${view}`);
  assert.match(await table.getByTestId("final-scores").innerText(), /Final scores/i);
  assert.deepEqual(errors, []);
});

test("names and whispers render strictly as text (XSS safe)", LIMIT, async (t) => {
  const names: [string, string] = ["<img src onerror=1>", "<svg onload=__xss=1>"];
  const whispers = ['<img src=x onerror="window.__xss=2">', "<script>window.__xss=3</script>"];
  const { screen, ana, ben, errors } = await openDiscuss(t, names);
  await ana.getByTestId("select-to").selectOption({ label: names[1] });
  for (const text of whispers) {
    await ana.getByTestId("whisper-text").fill(text);
    await ana.getByTestId("whisper-send").click();
  }
  const inbox = ben.getByTestId("secret-whispers");
  await inbox.getByText(whispers[1]!).waitFor({ state: "attached" });
  await inbox.locator(".vault-trigger").click();
  const read = await inbox.locator(".secret").innerText();
  await inbox.locator(".vault-close").click();
  for (const text of [names[0], ...whispers]) assert.ok(read.includes(text), text);

  const board = await screen.locator("#board").innerText();
  for (const name of names) assert.ok(board.includes(name), name);
  for (const page of [screen, ana, ben]) {
    assert.equal(await page.evaluate(() => (globalThis as { __xss?: number }).__xss), undefined);
    assert.equal(await page.locator(":is(#board, #app) :is(img, script, [onload], [onerror])").count(), 0);
  }
  assert.deepEqual(errors, []);
});

test("error during reveal keeps main[inert], and held roll waits for tap", LIMIT, async (t) => {
  const { ana, ben, errors } = await openDiscuss(t, ["Ana", "Ben"]);
  assert.equal(await ana.evaluate(() => document.querySelector<HTMLElement>("#app")!.style.getPropertyValue("--team")), playerColor(0));
  for (const phone of [ana, ben]) await phone.getByTestId("ready").click();
  for (const phone of [ana, ben]) await phone.getByTestId("choose-view").waitFor();
  await ana.getByTestId("choice-high").click();
  await ana.getByTestId("choose-ready").click();
  await ana.getByTestId("choose-unready").waitFor();
  await ben.getByTestId("choice-high").click();
  await ben.getByTestId("choose-ready").click();
  await ana.getByTestId("roll-die").waitFor();
  await ana.locator("main[inert]").waitFor();
  await ana.evaluate("document.querySelector('[data-testid=choose-unready]').click()");
  await ana.getByTestId("error").getByText("Wait for the reveal.").waitFor();
  assert.equal(await ana.locator("main[inert]").count(), 1);
  assert.equal(await ana.getByTestId("my-score").isVisible(), true);

  await ana.getByTestId("roll-die").click();
  await ana.getByTestId("roll-die").waitFor({ state: "detached" });
  assert.match(await ana.getByTestId("beat").innerText(), /Ben/);
  await ben.getByTestId("roll-die").click();
  // Production beat sequence: reveal (4.2s) + scored (3.2s) + round (2.4s) = 9.8s.
  await ana.getByTestId("beat").waitFor({ state: "hidden", timeout: 15_000 });
  assert.deepEqual(errors, []);
});

test("lobby rules config applies, and lobby Leave frees the seat", LIMIT, async (t) => {
  const { open, errors } = openPages(t);
  const base = urlOf(await startProdServer(t));
  const { screen, code } = await openScreen(open, base);
  const ana = await joinPhone(open, base, code, "Ana");
  const ben = await joinPhone(open, base, code, "Ben");
  await ben.getByTestId("leave").click();
  await ben.getByTestId("join-view").waitFor();
  await screen.waitForFunction(() => document.querySelectorAll('[data-testid="seats"] li').length === 1);

  await screen.getByTestId("rules-config").locator("summary").click();
  await screen.getByTestId("config-rounds-dec").click();
  await screen.getByTestId("config-turn-30").click();
  await screen.getByTestId("add-bot-random").click();
  await screen.getByTestId("start-btn").click();
  await ana.getByTestId("discuss-view").waitFor();
  assert.match(await ana.getByTestId("phase").innerText(), /1\/2/);
  assert.match(await ana.getByTestId("timer").innerText(), /0:\d\d/);
  assert.deepEqual(errors, []);
});

test("secret vault toggles via click, Space, and Escape", LIMIT, async (t) => {
  const { ana, errors } = await openDiscuss(t, ["Ana", "Ben"]);
  const vault = ana.getByTestId("secret-whispers");
  const trigger = vault.locator(".vault-trigger");
  const shows = async (revealed: boolean) => {
    assert.equal(await vault.getAttribute("data-revealed"), String(revealed));
    assert.equal(await vault.locator(".secret").isVisible(), revealed);
  };
  await shows(false);
  await trigger.click();
  await shows(true);
  await vault.locator(".vault-close").click();
  await shows(false);
  await trigger.focus();
  await ana.keyboard.press("Space");
  await shows(true);
  await ana.keyboard.press("Escape");
  await shows(false);
  assert.deepEqual(errors, []);
});

test("Dev Lab jumps across presets and sends a bot whisper", LIMIT, async (t) => {
  const { open, errors } = openPages(t);
  const base = urlOf(await startDevServer(t));
  const { screen, code } = await openScreen(open, base);
  const phone = await joinPhone(open, base, code, "Ana");
  await screen.locator('[data-testid="dev-panel"] > summary').click();
  await screen.getByTestId("timer-frozen").click();

  await screen.getByTestId("jump-discuss").click();
  await phone.getByTestId("discuss-view").waitFor();
  await screen.getByTestId("dev-whisper").click();
  await phone.getByTestId("secret-whispers").getByText("low", { exact: false }).waitFor({ state: "attached" });

  await screen.getByTestId("jump-choose").click();
  await phone.getByTestId("choose-view").waitFor();
  await screen.getByTestId("jump-final-round").click();
  await phone.getByTestId("choose-view").waitFor();
  await screen.getByTestId("jump-timed").click();
  await phone.getByTestId("choose-view").waitFor();
  await screen.getByTestId("jump-game-over").click();
  await phone.getByTestId("over-view").waitFor();
  await screen.getByTestId("final-scores").waitFor();
  await screen.getByTestId("dev-copy").click();
  await screen.getByTestId("dev-snapshot").waitFor({ state: "visible" });
  const snap = JSON.parse(await screen.getByTestId("dev-snapshot").innerText());
  assert.equal(snap.code, code);
  assert.equal(typeof snap.seed, "number");
  assert.equal(snap.view.phase.at, "over");
  assert.ok(Array.isArray(snap.logEvents));
  assert.deepEqual(errors, []);
});

test("browser close/reopen keeps the seat via localStorage and survives wake events", LIMIT, async (t) => {
  const { errors } = openPages(t);
  const server = await startProdServer(t);
  const base = urlOf(server);
  const screenCtx = await browser.newContext();
  t.after(() => screenCtx.close());
  const screen = await screenCtx.newPage();
  screen.setDefaultTimeout(STEP_MS);
  await screen.goto(base);
  const code = await screen.getByTestId("room-code").innerText();

  const phoneCtx = await browser.newContext();
  t.after(() => phoneCtx.close());
  let phone = await phoneCtx.newPage();
  phone.setDefaultTimeout(STEP_MS);
  await phone.goto(`${base}/phone/?code=${code}`);
  await phone.getByTestId("join-name").fill("Ana");
  await phone.getByTestId("join-submit").click();
  await phone.getByTestId("lobby-view").waitFor();

  await screen.getByTestId("add-bot-random").click();
  await screen.getByTestId("start-btn").click();
  await phone.getByTestId("discuss-view").waitFor();
  await click(phone, '[data-testid="ready"]');
  await phone.getByTestId("choose-view").waitFor();
  await click(phone, '[data-testid="choice-high"]');
  await phone.locator('[data-testid="choice-high"][aria-pressed="true"]').waitFor();

  await phone.close();
  phone = await phoneCtx.newPage();
  phone.setDefaultTimeout(STEP_MS);
  await phone.goto(`${base}/phone/`);
  await phone.getByTestId("choose-view").waitFor();
  assert.equal(await phone.getByTestId("choice-high").getAttribute("aria-pressed"), "true");

  await phone.evaluate(() => {
    window.dispatchEvent(new Event("online"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await click(phone, '[data-testid="choose-ready"]');
  await phone.getByTestId("roll-die").waitFor();
  assert.deepEqual(errors, []);
});

test("FR/EN i18n QR handoff and zero horizontal overflow at 360px", LIMIT, async (t) => {
  const { open, errors } = openPages(t);
  const server = await createGameServer({ devMode: true, port: 0, host: "127.0.0.1", timerScale: 0.08, beatScale: 0.01 });
  t.after(() => server.close());
  const base = urlOf(server);
  const { screen, code } = await openScreen(open, base);
  await screen.getByTestId("lang-fr").click();
  assert.equal(await screen.evaluate(() => document.documentElement.lang), "fr");
  const qrUrl = await screen.getByTestId("join-url").innerText();
  assert.equal(qrUrl, `${buildJoinUrl(server.baseUrl, code)}&lang=fr`);

  const frCtx = await browser.newContext({ locale: "en-US" });
  t.after(() => frCtx.close());
  const frPhone = await frCtx.newPage();
  frPhone.setDefaultTimeout(STEP_MS);
  frPhone.on("pageerror", (error) => errors.push(String(error)));
  await frPhone.setViewportSize({ width: 360, height: 740 });
  const parsed = new URL(qrUrl);
  await frPhone.goto(`${base}${parsed.pathname}${parsed.search}`);
  await frPhone.getByTestId("join-view").waitFor();
  assert.equal(await frPhone.evaluate(() => document.documentElement.lang), "fr");
  assert.match(await frPhone.getByTestId("join-submit").innerText(), /Rejoindre/);

  const checkWidth = async (label: string) => {
    const width = await frPhone.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(width <= 360, `Horizontal overflow on ${label}: scrollWidth=${width}`);
  };
  await checkWidth("join");

  await frPhone.getByTestId("join-name").fill("Chloé");
  await frPhone.getByTestId("join-submit").click();
  await frPhone.getByTestId("lobby-view").waitFor();
  await checkWidth("lobby");

  const enPhone = await joinPhone(open, base, code, "Ben");
  assert.equal(await enPhone.evaluate(() => document.documentElement.lang), "en");
  await screen.getByTestId("start-btn").click();
  await frPhone.getByTestId("discuss-view").waitFor();
  await checkWidth("discuss");

  for (const phone of [frPhone, enPhone]) await click(phone, '[data-testid="ready"]');
  await frPhone.getByTestId("choose-view").waitFor();
  await checkWidth("choose");

  const deadline = Date.now() + 30_000;
  for (let over = 0; over < 2;) {
    assert.ok(Date.now() < deadline, "Mixed-language game timed out");
    over = 0;
    for (const phone of [frPhone, enPhone]) {
      if (await playPhoneStep(phone) === "over-view") over++;
    }
  }
  await checkWidth("over");
  await screen.getByTestId("final-scores").waitFor();
  assert.match(await screen.getByTestId("final-scores").innerText(), /Scores finaux/);
  assert.deepEqual(errors, []);
});

test("production server works end-to-end on a subroute (/play)", LIMIT, async (t) => {
  const { open, errors } = openPages(t);
  const server = await createGameServer({ devMode: false, port: 0, host: "127.0.0.1", basePath: "/play", trustProxy: true });
  t.after(() => server.close());
  const base = urlOf(server);

  const screen = await open(`${base}/play`);
  assert.match(screen.url(), /\/play\/$/);
  const code = await screen.getByTestId("room-code").innerText();
  await screen.locator("#board .lobby svg").waitFor();
  assert.ok((await screen.getByTestId("join-url").innerText()).endsWith(`/play/phone/?code=${code}&lang=en`));

  const phone = await open(`${base}/play/phone/?code=${code}`);
  await phone.getByTestId("join-name").fill("Ana");
  await phone.getByTestId("join-submit").click();
  await phone.getByTestId("lobby-view").waitFor();

  await screen.getByTestId("add-bot-random").click();
  await screen.getByTestId("start-btn").click();
  await phone.getByTestId("discuss-view").waitFor();
  assert.deepEqual(errors, []);
});
