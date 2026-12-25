# Cloudflare Tunnel (Subroute Hosting on `merlinroyer.com`)

Run any game built from this boilerplate from your PC under `https://merlinroyer.com/<route>` (for example `/play`) with zero VPS and zero port-forwarding. Press `Ctrl+C` to take the game offline.

`cloudflared` is already installed on Windows via `winget install Cloudflare.cloudflared`.

## Option A — Quick playtest (zero Cloudflare setup)

```sh
pnpm build
pnpm tunnel --quick
```

This prints a temporary `https://*.trycloudflare.com` URL and encodes it in the lobby QR code. Add `--dev` to run the Vite dev server instead of `dist/`.

## Option B — Persistent subroute `https://merlinroyer.com/play`

### 1. Create one tunnel (one-time)
1. In **Cloudflare Zero Trust → Networks → Tunnels**, create a tunnel (e.g. `home-games`).
2. Add one **Public Hostname**:
   - Subdomain / Domain: `tunnel.merlinroyer.com`
   - Service: `HTTP` → `127.0.0.1:3000`
3. Copy the tunnel token.

### 2. Proxy `merlinroyer.com/play*` to the tunnel (one-time)
Add a tiny Cloudflare Worker route on `merlinroyer.com/play*` (or a Cloudflare Pages Function at `functions/play/[[path]].ts` in your portfolio repo) so the rest of `merlinroyer.com` stays untouched:

```ts
export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    url.hostname = "tunnel.merlinroyer.com";
    return fetch(new Request(url, request));
  },
};
```

*(For Cloudflare Pages Functions, export `onRequest({ request })` with the same 3 lines.)*

Cloudflare forwards both HTTP requests and WebSocket upgrades (`/play/ws`) automatically.

### 3. Run the game
```powershell
pnpm build
$env:CF_TUNNEL_TOKEN = "<your-token>"
pnpm tunnel --route /play
```

Open `http://localhost:3000/play/` on your PC (keeps full WebGPU support). Friends scan the QR code pointing to `https://merlinroyer.com/play/phone/?code=...`.

To run a different game at a different route, pass `--route /games/other` (and add a matching Worker/Pages route or reuse `/play`).

## Flags and environment variables

| Flag | Env var | Default |
|---|---|---|
| `--route <path>` | `CF_ROUTE` | `/play` (token/named) or `""` (quick) |
| `--domain <host>` | `CF_DOMAIN` | `merlinroyer.com` |
| `--token <token>` | `CF_TUNNEL_TOKEN` | — |
| `--tunnel <name>` | `CF_TUNNEL` | — |
| `--quick` | — | `false` |
| `--dev` | — | `false` |
| `--port <port>` | `PORT` | `3000` |

## Security notes

- The server binds strictly to `127.0.0.1` when launched via `pnpm tunnel`.
- `TRUST_PROXY` is enabled automatically, and the server reads `cf-connecting-ip` first so rate limiting tracks each visitor rather than Cloudflare's edge IP.
- Production mode blocks `/table`, refuses `dev_*` messages, and keeps `BASE_PATH` isolated from path traversal.
