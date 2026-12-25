# Architecture

This boilerplate implements a server-authoritative, hidden-information multiplayer model with one shared main screen and 2 to 6 mobile phone controllers.

## Package dependencies

```mermaid
flowchart LR
  rules["@game/rules (pure engine, views, bots)"]
  protocol["@game/protocol (messages, validation, link, i18n)"]
  ui["@game/ui (colors, theme.css, Web Audio sfx)"]
  server["@game/server (ws, rooms, beats, HTTP)"]
  screen["@game/screen (#stage + #board, QR, /table)"]
  phone["@game/phone (mobile controller)"]
  tools["tools/ (console, online CLI, sim)"]

  protocol --> rules
  server --> protocol
  server --> rules
  screen --> protocol
  screen --> ui
  phone --> protocol
  phone --> ui
  tools --> protocol
  tools --> rules
```

Strict boundaries:

- `@game/rules` has zero runtime imports. It never touches sockets, timers, DOM, or `Math.random`.
- `@game/protocol` imports only types and constants from `@game/rules`.
- `@game/screen` and `@game/phone` import only `@game/protocol` and `@game/ui`. They never import `@game/rules` directly.

## Message and reveal lifecycle

```mermaid
sequenceDiagram
  participant Phone
  participant Server as Server (Room)
  participant Screen

  Phone->>Server: join(code, name)
  Server-->>Phone: welcome(code, token, role="phone", playerId)
  Server-->>Screen: view(LobbyView)
  Server-->>Phone: view(LobbyView)

  Phone->>Server: choose("high")
  Server-->>Phone: view(PlayerView with choice)
  Note over Server,Screen: Unchanged views are suppressed (no leak to screen or rivals)

  Phone->>Server: ready
  Note over Server: Engine advances to reveal and queues beats
  Server-->>Screen: beat(reveal, roll.pending=[0,1], masked dice=0)
  Server-->>Phone: beat(reveal, roll.pending=[0,1], masked dice=0)

  Phone->>Server: roll
  Server-->>Screen: beat(reveal, roll.pending=[1], seat 0 die visible)
  Server-->>Phone: beat(reveal, roll.pending=[1], seat 0 die visible)

  Note over Server: Last throw completes -> beat clock runs -> scored + filtered secretBonus -> next view
  Server-->>Screen: beat(scored, no secretBonus)
  Server-->>Phone: beat(scored + own secretBonus)
  Server-->>Screen: view(next ScreenView)
  Server-->>Phone: view(next PlayerView)
```

## Core multiplayer primitives

### 1. Explicit state machines
- `Phase` in `packages/rules/src/types.ts` is a discriminated union (`{ at: "discuss" } | { at: "choose" } | { at: "over"; winners }`).
- `Room` models game state as `Lobby | Playing` (`state`, `shown`, `beats`).
- `createLink` models connection state as `"connecting" | "open" | "reconnecting" | "closed"`.
- No state is derived from loose boolean combinations.

### 2. Zero-leak projection and suppression
- `viewFor(state, viewer)` builds `ScreenView` or `PlayerView` explicitly. Hidden fields (`choice`, `secretBonus` before `over`, `rng`, `fixed`) never leave the server for unauthorized viewers.
- `filterEvents(events, viewer)` strips private events (e.g. `secretBonus`) per recipient.
- `Room.follow()` compares serialized `viewFor(before, viewer)` vs `viewFor(state, viewer)` and sends `view` only when a viewer's visible state changed (plus `from` for confirmation). Secret picks produce zero traffic to rivals or the main screen.

### 3. Beat sequencing and held-beat dice masking
- When a command changes `stageOf(state)` (`${round} ${phase.at}`), `Room` stops the phase clock, stores the new `state`, keeps `shown` at the prior state, splits emitted `GameEvent`s into timed `Beat`s, and plays them sequentially.
- While beats are active, player commands are refused with `waitForReveal`, and phone UI keeps `main.inert = true` (even if an error arrives).
- If a beat starts with a dice event (`diceOf`), connected human owners are placed in `roll.pending`. While `pending` is non-empty:
  - The beat has no expiration clock (held beat).
  - `maskDice` zeroes unthrown dice (`die: 0`, `total: base`).
  - Bots and disconnected humans never block. Disconnecting during a held beat auto-throws that player's die.
  - Pausing blocks `roll` until resumed.

### 4. Single clock and pause semantics
- `Room` owns one `Clock` driving either the active beat or the active phase, never both.
- Disconnecting the main screen or sending `pause: true` freezes `clock.leftMs` and resumes cleanly with remaining time.
- `config.turnSeconds === 0` keeps phases untimed (no `timeLeftMs` sent). Setting `turnSeconds > 0` activates the clock for all games.
- `timerMode: "fast"` scales timers and beats by `0.15`; `"frozen"` disables phase expiration for debugging.

### 5. Resilient client link (`createLink`)
- Stores `{ code, token, role, playerId }` in `localStorage` by default (or `sessionStorage` when `?slot=` is set, used by `/table`). Survives throwing storage (e.g. Safari private mode).
- Queues outgoing messages while offline and prepends `rejoin` before queued messages on reconnect.
- Exponential backoff from `250 ms` up to `5 s`, reset on successful open.
- Mobile wake recovery: listens for `visibilitychange`, `pageshow`, and `online`. When already `"open"` with a session, sends a `rejoin` probe and forces socket replacement if no server frame returns within `probeMs` (2.5 s).

### 6. Seat lifecycle and inactive takeover
- `join` lets a disconnected human reclaim their lobby seat by name (rotating the token).
- `leave` removes a human seat during the lobby phase and reseats remaining players (sending updated `welcome` messages).
- Disconnecting during a game starts `awayTimer` (`inactiveAfterMs`, default `60 s`). After expiry, the seat is marked inactive and `chooseIdleCommand` plays safe defaults — but only while at least one human phone remains connected. Returning clears `inactive` immediately.

### 7. Security and runtime hygiene
- Strict UTF-8 payload limit (`16 KB`) plus `ws` frame limit (`128 KB`).
- Per-field runtime validation with zero external dependencies (`packages/protocol/src/validate.ts`), stripping unknown fields and rejecting control characters.
- Serialized per-IP exponential backoff (`250 ms` -> `5 s`) for wrong room codes or tokens.
- Max `1,000` rooms, periodic empty-room TTL sweep (`5 min`), and WebSocket ping/pong reaper (`15 s`).
- All DOM rendering uses `textContent` / text nodes (`el.ts`), preventing XSS from hostile player names or whispers.
- Production server blocks `/table`, refuses `dev_*` messages, disables deterministic `create.seed`, and rejects static path traversal.

### 8. Hephaestos WebGPU stage (`apps/screen/src/world/`)
- `#stage` sits behind `#board` (`pointer-events: none`) and contains separate `#gpu` and `#markers` (`container-type: size`) layers so WebGPU fallback never clears DOM markers.
- `world.ts` mounts `#gpu` via `hephaestos-core/shell`; `scene.json` declares the render graph stages (`Backdrop`, `Bloom`) and tunable settings parsed by `parseGraph`.
- `camera.ts` provides a zero-dependency damped orthographic orbit/focus camera (`createCamera`), shared uniform `basis()`, `project(x, y, z, w, h)` world-to-DOM projection, opt-in pointer drag (`attachPointer`), and `placeMarker()`.
- `renderer.ts` manages HDR `rgba16float` targets, `createBloom`, `createGrade`, `prefers-reduced-motion`, full resource disposal via `ctx.own`, and optional GPU pass timings (`createGpuTimer` when `?debug` is present).
- `debug.ts` uses `hephaestos-core/debug` (`configure`) and loads lazily only when the URL contains `?debug`.
- In dev mode, `Room` includes `devSeed` on views so Dev Lab's **Copy Debug Snapshot** exports room code, seed, config, view, and event log.
- When WebGPU is unavailable or a shader/uncaptured error occurs, `#gpu` falls back/destroys cleanly without affecting `#markers` or `#board`.
