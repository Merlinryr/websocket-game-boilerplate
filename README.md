# WebSocket Game Boilerplate

Reusable multiplayer monorepo extracted from a real-time shared-screen + phone-controller game. It ships with a minimal showcase game (**Signal & Roll**) so you can run, test, and replace the rules immediately.

[Architecture](docs/research/ARCHITECTURE.md) · [Create a new game](docs/research/CREATE_A_GAME.md) · [Cloudflare Tunnel](docs/research/CLOUDFLARE_TUNNEL.md) · [Roadmap](docs/ROADMAP.md)

## What is included

- **Pure deterministic engine (`packages/rules`)**: zero runtime dependencies, seeded Mulberry32 PRNG, explicit phase union, view projection, event filtering, non-cheating bots, idle defaults, shared CLI command parser.
- **Typed wire protocol (`packages/protocol`)**: exhaustive runtime validator combinators, UTF-8 byte cap, unified error codes, EN/FR i18n, and resilient WebSocket client (`createLink`) with backoff, session persistence, and wake probing.
- **Themeable UI & audio (`packages/ui`)**: accessible player color palette, dark-mode CSS tokens, and Web Audio SFX mixer with gesture unlock and mute persistence.
- **Authoritative server (`apps/server`)**: HTTP/HTTPS + `ws`, rooms, beat sequencing, held-beat dice masking, single pauseable clock, inactive player takeover, lobby seat reclaim & leave, rate limiting, and dual-Vite dev middleware.
- **Shared main screen (`apps/screen`)**: `#stage` powered by `hephaestos-core` (WebGPU HDR backdrop, bloom, grade, GPU pass timings, lazy `/?debug` panel) separated from `#board`, zero-dep SVG QR code, match settings, Dev Lab panel, and dev-only `/table` multi-seat tester.
- **Mobile phone controller (`apps/phone`)**: join/lobby/phase views, in-place DOM patching, `main.inert` reveal lock, secret vault (`holdReveal`), interactive roll modal, error toast, and timer bar.
- **Headless tooling (`tools/`, `scenarios/`)**: offline runner, terminal WebSocket phone client, scenario assertion tests, batch bot simulator, and Playwright e2e suite (`tests/e2e.test.ts`).

## Quick start

Requirements: [Node](https://nodejs.org) >= 24 and [pnpm](https://pnpm.io).

```sh
pnpm install
pnpm dev
```

Open `http://localhost:3000/` for the main screen, or `http://localhost:3000/table` to test all seats on one page.

## Scripts

| Command | Purpose |
|---|---|
| `pnpm dev` | Starts HTTP/WS server with Vite HMR for screen (`/`), phone (`/phone/`), and `/table` |
| `pnpm test` | Runs typecheck (`tsc`) for all packages/apps plus unit, protocol, server, QR, and scenario tests |
| `pnpm build` | Builds `apps/phone/dist` and `apps/screen/dist` (excludes `table.html`) |
| `pnpm start` | Runs the production server serving static bundles and `/ws` |
| `pnpm test:e2e` | Runs Playwright Chromium end-to-end tests (`pnpm build` first; set `CHROME_PATH` if needed) |
| `pnpm play` | Offline terminal runner (`pnpm play <scenario>`, `--as ana --bot ben:bold`) |
| `pnpm play --online <CODE>` | Connects the terminal as a player phone (`--name`, `--url`, `--token`) |
| `pnpm sim 1000 --players all --bots mixed` | Runs headless bot simulations and prints balance stats |
| `pnpm tunnel` | Runs server + `cloudflared` tunnel for personal remote play ([guide](docs/research/CLOUDFLARE_TUNNEL.md)) |

## 1-Phone Dev Lab

Run `pnpm dev`, open `http://localhost:3000/`, join seat 0 from your phone (or `/phone/`), and expand **Dev Lab — 1-Phone Tester**:

- **Fill Bots & Start**: fills empty seats with bots and starts.
- **Timer Mode**: `Normal`, `Fast`, or `Frozen`.
- **Expire Step Now**: throws pending held dice, finishes the current beat, or expires the current phase.
- **Send Bot Whisper to Seat 0**: sends a private whisper during Discuss.
- **Jump to Any Step / Load Scenario**: opens a preset or replays a file from `scenarios/`.
- **Copy Debug Snapshot**: dumps room code, dev seed, timer mode, current view, and event log as JSON (copies to clipboard when available and displays it in a selectable box).
- **New Room**: removes bots and returns connected humans to the lobby.

`/table` and all `dev_*` messages exist only when `devMode` is true (`pnpm dev`).

## Hephaestos WebGPU `?debug` panel

Open `http://localhost:3000/?debug` to load the lazy Hephaestos tuning panel. It lets you:

- Tune `backdrop`, `bloom`, and `grade` settings live.
- Toggle render graph stages (`Backdrop`, `Bloom`).
- Inspect GPU pass timings (`createGpuTimer`).
- Export `scene.json` and replace `apps/screen/src/world/scene.json` to keep changes.

The debug module is code-split via dynamic `import()` and never loads without `?debug`. When WebGPU is unavailable, `#stage` falls back silently while `#board` runs normally.

## Play on Wi-Fi or host online

```sh
pnpm build
pnpm start
```

| Variable | Use |
|---|---|
| `PORT` | Server port (default `3000`) |
| `HOST` | Bind address (default `0.0.0.0`; use `127.0.0.1` behind a local reverse proxy) |
| `PUBLIC_URL` | External origin (and optional subroute) for QR codes (e.g. `https://merlinroyer.com/play`) |
| `BASE_PATH` | Optional subroute prefix (e.g. `/play`); inferred from `PUBLIC_URL` when omitted |
| `LAN_HOST` | Override auto-detected LAN IPv4 address for home Wi-Fi QR codes |
| `TRUST_PROXY` | Set to `1` only behind a proxy that overwrites `x-forwarded-for` |
| `TLS_CERT`, `TLS_KEY` | Cert and key file paths for direct HTTPS without a proxy |

`/health` returns `{"ok":true,"rooms":<count>}`.

Built-in server protections:

- Messages over `16 KB` UTF-8 are refused; frames over `128 KB` close only the offending socket.
- Repeated wrong room codes or tokens serialize per IP with exponential backoff up to `5 s`.
- Max `1,000` concurrent rooms; empty rooms are swept after `5 min`.
- Path traversal is blocked on static files, and `/table` always returns `404` in production.
- Dead sockets are terminated by periodic WebSocket ping/pong checks.
- Reverse proxies must replace `x-forwarded-for` (`$remote_addr` in nginx, not `$proxy_add_x_forwarded_for`).

Rooms live in memory only; restarting the server ends active games.

## Deploy on a custom subdomain or subroute

For personal play with zero VPS, use the built-in Cloudflare Tunnel launcher — see [CLOUDFLARE_TUNNEL.md](docs/research/CLOUDFLARE_TUNNEL.md) for `https://merlinroyer.com/play`.

For always-online hosting on a subdomain (such as `game.merlinroyer.com`) alongside a static portfolio:

- Point a DNS `A`/`AAAA` or `CNAME` record for `<game>.merlinroyer.com` to a Node/Docker host that supports WebSockets (for example a single small VPS with Caddy for automatic HTTPS, or a PaaS like Fly.io or Railway).
- Set `PUBLIC_URL=https://<game>.merlinroyer.com` and `TRUST_PROXY=1` (with `HOST=127.0.0.1` when the proxy runs on the same machine).
- Static-only hosts (GitHub Pages, plain CDN buckets) cannot run stateful WebSocket rooms.
