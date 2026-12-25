# Create a New Game From This Boilerplate

Follow this checklist to replace the starter **Signal & Roll** rules with your own multiplayer game.

## 1. Replace the rules (`packages/rules/src/`)
1. `types.ts`: define `MIN_PLAYERS`, `MAX_PLAYERS`, `GameConfig`, `DEFAULT_CONFIG`, `BOT_KINDS`, `Player`, explicit `Phase` union, `Command` union, `GameEvent` union, `RULE_ERROR_CODES`, `PublicPlayer`, `PrivatePlayer`, and `GameView`.
2. `engine.ts`: implement pure, non-mutating `configValid`, `newGame`, `apply`, and `expire`. Use `draw(state, sides)` from `random.ts` for all randomness.
3. `view.ts`: update `viewFor(state, viewer)` and `filterEvents(events, viewer)`. Keep all secret fields off `ScreenView` and rival `PublicPlayer` objects.
4. `bots.ts`: update `chooseBotCommand` (reading only `PlayerView`), `chooseIdleCommand` (safe AFK defaults), and `playBotGame` metrics.
5. `commands.ts`: update `parseRuleCommand` (shared by `devPresets.ts` and `tools/console.ts`).
6. `engine.test.ts`: test rules, edge cases, refusals, and zero-leak views across bot games.

## 2. Update the wire contract (`packages/protocol/src/`)
1. `timers.ts`: update `TIMERS` (phase defaults) and `BEATS` (animation durations).
2. `errors.ts`: add or rename `PROTOCOL_ERROR_CODES` and `SERVER_ERROR_CODES`.
3. `messages.ts`: update `RollPrompt`, `DevAction`, and any non-engine `ClientMessage` / `ServerMessage` variants.
4. `validate.ts`: update validators for `config`, `errorParams`, `clientShapes`, and `serverShapes`. TypeScript enforces exhaustiveness across all message types.
5. `i18n/types.ts`, `i18n/en.ts`, `i18n/fr.ts`: update labels, phase names, event formatters, and error messages. Run `pnpm test` to verify full `ErrorCode` coverage.
6. `index.ts`: re-export any new rule constants and types needed by the clients.

## 3. Wire the server hooks (`apps/server/src/`)
1. `rolls.ts`: update `diceOf` and `maskDice` for any events that should pause for player throws. Return `undefined` if your game has no interactive rolls.
2. `room.ts`: update `BEAT_OF`, `splitBeats`, `stageOf`, and any phase-gated side messages (like `whisper`).
3. `devPresets.ts`: replace `PRESETS` with jump points for every phase/edge case in your game.
4. `server.test.ts`: update fixtures to match your new phases, messages, and secret invariants.

## 4. Build the main screen (`apps/screen/src/`)
1. **3D / 2D rendering (`apps/screen/src/world/`)**: extend `backdrop.wgsl` and `renderer.ts` with your passes (keeping `#board` strictly for crisp HTML overlays and lobby UI). Use `createCamera` (`camera.ts`) for damped orbit/focus and `project()` + `placeMarker()` to pin labels inside `#markers`. Add new stage names and default settings to `scene.json`, and expose matching controls in `debug.ts` so `/?debug` tunes them live.
2. `components/molecules/rulesConfig.ts`: expose your `GameConfig` fields in the lobby.
3. `components/organisms/gameBoard.ts`: render public table state and final scores.
4. `components/organisms/beatBanner.ts`: animate each `GameEvent` beat.
5. `utils/format.ts` & `utils/boardDiff.ts`: format log lines and detect sound/animation triggers.

## 5. Build the phone controller (`apps/phone/src/`)
1. Keep `joinView.ts`, `lobbyView.ts`, `holdReveal.ts`, `timerBar.ts`, `toast.ts`, `resolutionModal.ts`, and `patch.ts` unchanged.
2. Replace `discussView.ts`, `chooseView.ts`, and `gameOverView.ts` with one organism per phase.
3. Route your phases in `src/main.ts` (`gamePage` and `pageKey`).
4. Keep `main.inert` locked during beats and disconnects, and insert all untrusted text through `el()` (`textContent`).

## 6. Update scenarios, CLI, and e2e tests
1. Replace `scenarios/*.txt` with rule regression cases.
2. Update `tools/console.ts`, `tools/online.ts`, and `tools/sim.ts` output/metrics.
3. Update `tests/e2e.test.ts` to play a full game through your new phone views and verify 360 px mobile layout.
4. Rename `@game/*` scopes if desired and update `README.md`.

## Verify everything

```sh
pnpm test
pnpm build
pnpm test:e2e
pnpm sim 200 --players all --bots mixed
```
