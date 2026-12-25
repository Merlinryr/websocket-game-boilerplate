import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCloudflaredArgs, extractQuickUrl, parseTunnelArgs, withSavedToken } from "./tunnel.ts";

test("parseTunnelArgs defaults to quick mode without a subroute", () => {
  const cfg = parseTunnelArgs([], {});
  assert.deepEqual(cfg, {
    mode: "quick",
    domain: "merlinroyer.com",
    route: "",
    port: 3000,
    dev: false,
    help: false,
  });
  assert.deepEqual(buildCloudflaredArgs(cfg, 3000), ["tunnel", "--url", "http://127.0.0.1:3000"]);
});

test("parseTunnelArgs supports token, named tunnel, nested routes, and env vars", () => {
  const tokenCfg = parseTunnelArgs(["--token", "abc123", "--route", "play"], {});
  assert.equal(tokenCfg.mode, "token");
  assert.equal(tokenCfg.domain, "merlinroyer.com");
  assert.equal(tokenCfg.route, "/play");
  assert.deepEqual(buildCloudflaredArgs(tokenCfg, 3000), ["tunnel", "run", "--token", "abc123"]);

  const namedCfg = parseTunnelArgs(["--tunnel", "my-games", "--route", "games/signal/"], {
    CF_DOMAIN: "https://merlinroyer.com/",
    PORT: "4100",
  });
  assert.equal(namedCfg.mode, "named");
  assert.equal(namedCfg.domain, "merlinroyer.com");
  assert.equal(namedCfg.route, "/games/signal");
  assert.equal(namedCfg.port, 4100);
  assert.deepEqual(buildCloudflaredArgs(namedCfg, 4100), ["tunnel", "run", "my-games"]);

  const envCfg = parseTunnelArgs([], { CF_TUNNEL_TOKEN: "tok", CF_ROUTE: "/arena" });
  assert.equal(envCfg.mode, "token");
  assert.equal(envCfg.route, "/arena");
});

test("extractQuickUrl parses trycloudflare URLs from output chunks", () => {
  assert.equal(
    extractQuickUrl("INF |  https://cool-game-123.trycloudflare.com  |"),
    "https://cool-game-123.trycloudflare.com",
  );
  assert.equal(extractQuickUrl("no url here"), undefined);
});

test("withSavedToken keeps a token that is already set", () => {
  assert.equal(withSavedToken({ CF_TUNNEL_TOKEN: "tok" }).CF_TUNNEL_TOKEN, "tok");
});
