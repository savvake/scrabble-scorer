# Scrabble Score Keeper: Build Plan (Route B) — Finalized, ready to build

> Companion to `SPEC.md`. The spec says **what**; this plan says **how and in what order**.
> Route B = physical Scrabble game, app mirrors the board and scores automatically. No virtual bag or private racks.

---

## 0. Status: review complete, plan finalized

Every decision in `SPEC.md` section 13 has been reviewed and confirmed. All of them keep their original default **except D18**, which was changed: input is restricted to the active tile set's symbols, so word comparison is plain string equality (no fuzzy or script-specific matching). Neither document is a draft anymore — build from them directly, starting at milestone M0, without re-litigating any decision.

For reference, the confirmed decisions that most shape the build:

- **D1 / D2:** each player enters their own move on their own device (host can enter for anyone); only the host can undo.
- **D3:** no dictionary and no challenge system in v1; disputes are resolved by host undo.
- **D4 / D17:** tile sets are saved in a shared server library; only the browser that created a set can edit or delete it (owner key, no accounts).
- **D16:** the RTL tag mirrors the board and sets reading order and entry direction; it does not change score values.
- **D18:** players can only enter symbols that exist in the active tile set.
- **D9:** the UI chrome is English in v1; game content (board, palette, words) supports any script and direction.

Section 11 (stretch backlog) lists what was deliberately left out of v1. Section 7 has the milestone order; M3 gives a usable single-device scorer early.

---

## 1. Goal and scope recap

Browser app, React, multi-device rooms (host / player / spectator). Players type the tiles they placed onto an on-screen board; the app finds the words, scores them, and runs turns and clocks. Big-screen view for host and spectators. Tile sets saved on the server, in any script, with an LTR/RTL tag that mirrors the board and reading order. Host ends the game; the app computes final scores after leftover tiles are entered.

Rough size (a guess, not a measurement): **4,500-6,500 lines of TypeScript** including tests. Engine ~1,400, server ~1,200, web ~3,000, protocol/shared ~400. The server-side tile set library, Unicode text handling, and RTL add roughly 500 lines over the first estimate.

---

## 2. Tech stack

| Layer           | Choice                                                                | Reason                                                               |
| --------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Language        | TypeScript, `strict`                                                  | Shared types between engine, server, web                             |
| Package manager | `pnpm` workspaces                                                     | Simple monorepo                                                      |
| Web             | React + Vite + Zustand + Tailwind + `react-router-dom`                | Fast, familiar, minimal boilerplate                                  |
| Server          | Node LTS + Express + Socket.IO                                        | Realtime rooms without extra infra                                   |
| Validation      | `zod` (in `packages/protocol`)                                        | One schema for client and server                                     |
| DB              | SQLite via `better-sqlite3`                                           | Tile set library (from M4) and event log (M9), single file           |
| IDs             | `crypto.randomUUID` / `crypto.randomBytes`                            | No extra dependency                                                  |
| QR              | `qrcode.react`                                                        | Join QR on the lobby screen                                          |
| Text / i18n     | Built-in `Intl.Segmenter`, `Intl` locale APIs, CSS logical properties | Grapheme splitting, locale uppercasing, RTL, with no extra libraries |
| Tests           | Vitest (engine, server, UI helpers); Playwright (late, optional)      |                                                                      |
| Lint / format   | ESLint + Prettier                                                     | Keeps AI output consistent                                           |

Use the latest stable versions at build time and pin them through the lockfile. **No other dependencies without a one-line justification in `DECISIONS.md`.** Drag-and-drop libraries are not needed (entry is by typing). Fonts: a system stack with Arabic, Hebrew, and Indic fallbacks first; self-hosted subsets only if testing shows gaps (record in `DECISIONS.md`).

---

## 3. Repo layout

```
scrabble-keeper/
  AGENTS.md              (copy of section 6 below)
  SPEC.md  PLAN.md  DECISIONS.md  PROGRESS.md
  package.json  pnpm-workspace.yaml  tsconfig.base.json  .eslintrc  .prettierrc
  packages/
    engine/              pure logic, no I/O
      src/ types.ts  text.ts  tileset.ts  layout.ts  placement.ts  scoring.ts
           events.ts  reducer.ts  timer.ts  endgame.ts  index.ts
      test/ scoring.golden.test.ts  validation.test.ts  text.test.ts  reducer.test.ts
            timer.test.ts  endgame.test.ts
    protocol/            zod schemas for intents, acks, state messages
      src/ intents.ts  state.ts  errors.ts  index.ts
  apps/
    server/
      src/ index.ts  rooms.ts  intents.ts  socket.ts  tilesets.ts  persistence.ts  rateLimit.ts
      test/
    web/
      src/ main.tsx  routes/  store/  net/  components/  strings.ts
           screens/ Home  Lobby  BoardView  PlayView  Ending  Results  TileSets
      test/
```

---

## 4. Architecture overview

```
 phone (player)    laptop (host/spec)    phone (spec)
        \                 |                 /
         \----- Socket.IO (intents / state) -----/
                          |
                  Node server (authoritative)
          rooms.ts -> applyIntent() -> engine.reduce(events)
                          |
                    SQLite event log

 engine (pure)  <- shared by server (authority) and web (live preview only)
```

Key ideas:

- **Event log is the truth.** `state = fold(events)`. Undo, history, restart recovery, and rematch all fall out of that.
- **The engine is shared.** The web client uses it for the _live preview_ of a move; the server re-runs it on submit and never trusts a client score.
- **Full-state broadcast.** No hidden information in Route B, so after each accepted intent the server sends the same `state` snapshot to everyone (plus `me`).
- **Time:** server timestamps every event; clients use an offset for display only.
- **Tile set library:** REST endpoints on the same server (`/api/tilesets`), stored in SQLite. Rooms never read it during a game: the chosen set is snapshotted into the START event.
- **Direction is presentation:** the engine works in logical coordinates. RTL mirrors the rendering and sets reading order and entry direction (SPEC 5.5.1); it never changes score values.

---

## 5. Definition of done (every milestone)

- `pnpm lint && pnpm typecheck && pnpm test` all green.
- New behavior is covered by tests named after the spec section they implement.
- `PROGRESS.md` updated; any deviation from the spec recorded in `DECISIONS.md`.
- No dead code, no `TODO` without an entry in the backlog.
- Manual check script for the milestone (listed below) has been run.

---

## 6. Working agreement for the AI (copy into `AGENTS.md`)

```
You are building the Scrabble Score Keeper described in SPEC.md, following PLAN.md.

1. Read SPEC.md and PLAN.md fully before writing code. Work on ONE milestone per session, in order.
2. The spec is the source of truth. If it is ambiguous, use the default in SPEC.md section 13, record your choice in DECISIONS.md, and continue. Do not silently change behavior; do not edit SPEC.md unless the human asks.
3. Engine rules: packages/engine is pure TypeScript. No I/O, no Date.now(), no Math.random() (inject clocks and RNG). No imports from server or web.
4. Test first for engine work: write the golden/unit tests from SPEC.md, watch them fail, then implement.
5. The server re-validates and re-scores everything. Clients never send scores as trusted data.
6. TypeScript strict; no `any` without a comment explaining why. Types are shared from engine/protocol; never duplicate them.
7. Dependencies: only those listed in PLAN.md section 2. Justify any addition in DECISIONS.md.
8. UI: mobile-first, accessible (SPEC 10.5), all strings in strings.ts, premium squares labeled in text as well as color. Every screen has loading, error, and empty states.
9. Do not refactor or rewrite code outside the current milestone's scope. If something outside scope is wrong, add it to PROGRESS.md under "Found issues".
10. Before finishing a session run: pnpm lint && pnpm typecheck && pnpm test. Then append to PROGRESS.md:
    - What was done (bullets)
    - Tests added / passing
    - Deviations from SPEC (also in DECISIONS.md)
    - Found issues
    - Suggested next step
11. Keep commits small with clear messages: "M3: entry cursor skips occupied cells".
```

---

## 7. Milestones

Each milestone is sized for one to three AI sessions. Do not start the next until the acceptance checks pass.

### M0: Foundations

**Goal:** empty but working monorepo with tooling and docs.
**Tasks**

- Initialize `pnpm` workspace, `engine`, `protocol`, `server`, `web` packages; shared `tsconfig.base.json` (strict).
- ESLint, Prettier, Vitest configured per package; root scripts `dev`, `build`, `lint`, `typecheck`, `test`.
- Add `SPEC.md`, `PLAN.md`, `AGENTS.md`, `DECISIONS.md`, `PROGRESS.md` (templates in section 12).
- Web: Vite + React + Tailwind showing a placeholder page. Server: Express "hello" + health route.
  **Acceptance:** `pnpm install && pnpm test && pnpm dev` works; web loads; server health route returns OK.
  **Starter prompt:** "Do milestone M0 from PLAN.md. Read SPEC.md and PLAN.md first. Create the monorepo exactly as laid out in section 3. No feature code yet."

### M1: Engine core (rules and scoring)

**Goal:** correct, fully tested move validation and scoring. This is the highest-risk milestone; get it right before any UI.
**Tasks**

- `types.ts`, `layout.ts` (premium data from SPEC 5.1), `text.ts` (grapheme split with fallback, NFC, locale uppercase, forbidden-character rules for symbol definitions, SPEC 7.2), `tileset.ts` (default English set + validation per SPEC 7.1-7.2). Word matching uses plain equality against the set's symbol list; do not build fuzzy or script-specific matching (D18).
- `placement.ts`: validation with the exact ordered error codes of SPEC 5.4, plus soft warnings.
- `scoring.ts`: word finding (SPEC 5.5) and scoring (SPEC 5.6).
- Tests: all golden examples E1-E14 (E14 uses the RTL fixture), layout counts/symmetry, tile set totals (100 tiles, 187 points), x4 / x6 / x9 multipliers, double cross-word, single tile in both directions, and the text rules (graphemes, NFC, `tr` uppercasing, forbidden characters, uniqueness after normalization).
  **Acceptance:** every test in SPEC 12 item 1 passes; a small script `pnpm --filter engine demo` prints the scored breakdown for E4.
  **Starter prompt:** "Do M1. Write the golden tests from SPEC 5.7 first, then implement. The engine must be pure and have zero dependencies."

### M2: Engine game state (events, turns, timer math, endgame)

**Goal:** the full game as a pure state machine, no UI.
**Tasks**

- `events.ts` and `reducer.ts`: `fold(events)` with START, MOVE, PASS, EXCHANGE, SKIP_TURN, ADJUST, UNDO, PAUSE/RESUME, BEGIN_ENDING/CANCEL_ENDING, SET_LEFTOVERS, FINALIZE (SPEC 5.8-5.10).
- `timer.ts`: `elapsed`, `projectedPenalty`, turn-end penalty and bank clamping (SPEC 6.1).
- `endgame.ts`: final scoring and ranking including the worked example.
- Command helpers that **produce** events from intents with injected `nowMs` (e.g. `playMove(state, playerId, tiles, nowMs)`), returning events or a typed error.
  **Acceptance:** tests for turn rotation, scoreless counter, undo chain (incl. penalty removal and carry-over clock), pause/resume, all timer examples in SPEC 6.1, and the endgame example 312/269/249.
  **Starter prompt:** "Do M2. State is a fold over events. Replicate SPEC 5.9 undo semantics exactly, with tests for the clock carry-over."

### M3: Local single-device app (first usable product)

**Goal:** a complete hot-seat scorer in the browser, no network. You can already use this at a real game.
**Tasks**

- Zustand store wrapping the engine (local events in memory + `localStorage` autosave so a refresh does not lose the game).
- Quick-start screen: names, 2-4 players, default tile set (or a JSON-imported one), timer none (timers come in M6).
- Board component (SPEC 10.3) and **move entry** (SPEC 10.2): cursor, direction toggle, typing, skip occupied, backspace, blank flow, palette, live preview strip with plain-language errors.
- Direction support from the start: `dir`-aware board (mirrored for RTL), cursor semantics from SPEC 5.5.1 and 10.2, logical CSS properties. Verify with the RTL fixture set imported as JSON.
- Scoreboard, last move, history list (with undone items struck through), Pass / Exchange with confirm, Undo, Adjust score, End game with leftover entry and results.
  **Acceptance (manual script):** play a full 3-player game on one phone using the E1-E8 situations; undo twice; adjust a score; end with leftovers; final scores match hand calculation. Entry UX tests: skip occupied cells, backspace, blank. Also play a few turns with the RTL fixture set: board mirrored, cursor advances right to left, E14 scores 16.
  **Starter prompt:** "Do M3. Build the local app on top of the engine. Entry interaction must follow SPEC 10.2 precisely. No networking."

### M4: Server and rooms

**Goal:** authoritative multi-client server, tested without any UI.
**Tasks**

- `packages/protocol`: zod schemas for every intent, ack, error code, and the `state` message (SPEC 9).
- Server: room manager, member/session handling (hashed tokens), create/join/resume, role rules, permission checks, `applyIntent` calling the engine, full-state broadcast, rate limits, room limits, expiry.
- Name uniqueness, late-join-as-spectator, kick, transfer host.
- Rooms and events in memory first (event-log persistence arrives in M9). **SQLite arrives now for the tile set library** (SPEC 7.3-7.4, 9.5): table, boot seed of the built-in English set, REST CRUD with owner-key hashing, `If-Match` revisions, limits, validation reusing `engine/tileset.ts`.
- `UPDATE_SETTINGS` takes `tileSetId`; the server snapshots the set into the lobby settings and `START_GAME` copies it into the START event.
  **Acceptance:** protocol tests with 3 in-process socket clients covering SPEC 12 item 4: permissions matrix, `NOT_YOUR_TURN`, `NAME_TAKEN`, reconnect with token, identical snapshots across roles. Tile set API tests: ownership (right and wrong key), 409 on a stale revision, limits, Unicode validation errors, library survives a server restart.
  **Starter prompt:** "Do M4. Server only. Reuse engine commands; never trust client scores. Add tests for every row of the SPEC 3 permission table."

### M5: Networked UI with role-based views

**Goal:** the real multi-device experience.
**Tasks**

- Net layer: socket client, session persistence in `localStorage`, auto-reconnect, `serverNowMs` offset.
- Home, Lobby (host and non-host), QR and join link, `/r/:code` deep link.
- Replace the local store with a networked store; keep the local mode as "offline quick play".
- Board View (big screen) and Play View (phone); host control bar and host drawer; view switcher; banners.
- Turn-aware controls: only the current player (or host) can submit/pass/exchange.
  **Acceptance (manual):** laptop as host+spectator, two phones as players, one more phone as spectator; play several turns; refresh a phone mid-game and rejoin; host undo shows on all devices.
  **Starter prompt:** "Do M5. Wire the existing screens to the server via the net layer. Do not change engine or server behavior; log any problems in PROGRESS.md."

### M6: Timer

**Goal:** chess and fixed clocks with penalties, visible everywhere.
**Tasks**

- Settings UI (mode, seconds, penalty rate) in the lobby.
- Server uses the engine timer functions for penalties at turn end; includes `serverNowMs` in every state broadcast.
- Clients render clocks from the offset; active player's phone shows the "YOUR TURN" banner with pulsing border; overtime turns red with projected penalty; big screen shows banks (chess) or the active timer (fixed).
- Pause/resume integration; clocks stop in `ending` and `finished`.
  **Acceptance:** run the SPEC 6.1 examples in a live two-device test; pause stays accurate across a refresh; penalty appears in history as part of the turn event.
  **Starter prompt:** "Do M6. Clients display only; the server decides penalties. Use the timer functions from the engine."

### M7: Tile set library and editor (server-saved, multilingual, RTL)

**Goal:** hosts can create, save, and reuse tile sets in any script, with a direction tag that mirrors the board.
**Tasks**

- Library and editor screens (SPEC 7.5) on top of the M4 REST API: list, search, locale filter, create, duplicate, edit, delete, import/export JSON; client owner-key handling (`scrabble.ownerKey.v1`); a clear prompt on 409 (reload and retry).
- Editor: locale and direction fields, tile table with move up/down, bulk-add from pasted letters, per-field validation from the shared validator, live totals, direction-aware preview.
- Lobby picker reads the library; `UPDATE_SETTINGS {tileSetId}`; everyone sees the chosen set (name, locale, direction, totals) from the snapshot.
- Board, palette, preview strip, history, and results respect `direction` (SPEC 5.5.1, 10.7): mirrored board, RTL palette flow, `<bdi>` isolation, logical CSS properties.
- Font stack check with Arabic, Hebrew, and one Indic script on a phone and on a large screen.
  **Acceptance:** create an Arabic set (RTL, 28 letters via bulk add) and a modified English set; save to the server; open the library in another browser (visible, `canEdit` false there); duplicate and edit; start a game with the RTL set: board mirrored, cursor moves right to left, an E14-style word scores 16, history shows the word in reading order; restart the server and the sets are still there; editing or deleting a set after the game starts does not affect the running game.
  **Starter prompt:** "Do M7. Tile sets live on the server (SPEC 7.3-7.4); the client only stores its owner key. Reuse the engine validator in the editor and on the server. Direction changes presentation and reading order only; do not change score calculations."

### M8: Ending and results

**Goal:** polished endgame.
**Tasks**

- Begin/cancel ending, "I'm out of tiles" declaration, leftover entry per player (self or host), live preview of final scores, Finalize.
- Results screen: ranking with ties, per-player breakdown, best move, word list, history; export JSON and CSV; Rematch (same room and settings, scores reset).
  **Acceptance:** the 312/269/249 example reproduced through the UI; manual-end case with no finisher; cancel-ending resumes the clock correctly.
  **Starter prompt:** "Do M8. Reuse the engine endgame functions; the UI only collects leftovers."

### M9: Persistence and hardening

**Goal:** survives restarts and flaky networks.
**Tasks**

- SQLite event log and member tables (SPEC 9.5); lazy room load by folding events; token hashes.
- Room expiry job, rate limits, input sanitation, payload size limits.
- Client: clear offline/reconnecting states; resend-safe intents (reject duplicates by `seq`/version); host token-loss notes in UI.
- Playwright e2e: three browser contexts playing a short game (optional but recommended).
  **Acceptance:** restart the server mid-game; all clients reconnect and see identical state; kill and reopen a phone tab and rejoin; abusive rapid-fire intents get `RATE_LIMITED`.
  **Starter prompt:** "Do M9. Persistence is append-only events; rooms are rebuilt by folding. Do not change engine behavior."

### M10: Polish and deploy

**Goal:** pleasant on real devices and live on the internet.
**Tasks**

- Responsive pass (phone portrait, tablet, 1080p/4K big screen), accessibility pass (SPEC 10.5), screen wake lock on Board View, optional sound at 10 s remaining.
- PWA manifest and icons (installable, no offline sync needed).
- Internationalization pass (SPEC 10.7): bidi checks, font coverage on the big-screen device, CSV with BOM, player names in mixed scripts.
- Production build: server serves `apps/web/dist`; single Dockerfile or platform config; environment variables documented; README with run/deploy instructions.
  **Acceptance:** play a full real game with real devices over the deployed URL; Lighthouse accessibility >= 90 on Home and Play View.
  **Starter prompt:** "Do M10. Focus on mobile layout, big-screen legibility, and deployment. No new features."

---

## 8. Testing strategy

| Layer             | Tool                                                         | What it protects                                               |
| ----------------- | ------------------------------------------------------------ | -------------------------------------------------------------- |
| Engine            | Vitest                                                       | Scoring and rules; **the most important tests in the project** |
| Reducer / timer   | Vitest                                                       | Undo, penalties, pause, endgame                                |
| Protocol / server | Vitest + in-process sockets                                  | Permissions, phases, reconnect                                 |
| Persistence       | Vitest                                                       | Restart recovery                                               |
| Web helpers       | Vitest + Testing Library                                     | Entry cursor, preview text                                     |
| i18n / bidi       | Vitest + Testing Library (+ Playwright with the RTL fixture) | Unicode validation, mirrored board mapping, reading order      |
| E2E               | Playwright (M9, optional)                                    | Whole flow across 3 clients                                    |

Rule of thumb: any bug found manually gets a regression test at the lowest layer that can catch it.

---

## 9. Risk register

| Risk                                                               | Likelihood | Impact | Mitigation                                                                                                  |
| ------------------------------------------------------------------ | ---------- | ------ | ----------------------------------------------------------------------------------------------------------- |
| Scoring edge cases (cross-words, blanks, multipliers)              | Medium     | High   | Engine first (M1) with hand-computed golden tests                                                           |
| Undo + clock interaction                                           | Medium     | Medium | Spec'd precisely (SPEC 5.9); dedicated tests in M2                                                          |
| Move entry on mobile feels clumsy                                  | Medium     | High   | Early local app (M3) to test on a real phone before networking                                              |
| Clock drift between devices                                        | Low        | Medium | Server timestamps + offset; server-only penalties                                                           |
| Host loses device/token                                            | Low        | Medium | Documented limitation; `TRANSFER_HOST`; stretch host PIN                                                    |
| AI scope creep or silent spec drift                                | High       | Medium | AGENTS.md rules, one milestone per session, DECISIONS.md                                                    |
| Free hosting tiers sleep or wipe disk                              | Medium     | Medium | Check the platform before relying on it; use a persistent volume for SQLite                                 |
| Unicode edge cases (graphemes, diacritics, shaping, IME input)     | Medium     | Medium | Grapheme-based validation with fallback; palette always available; RTL fixture tests; check on real devices |
| Shared tile set library abused or cluttered                        | Medium     | Low    | Owner-key edit rights, per-IP and total limits, size caps; moderation and accounts in the backlog           |
| Bidi spoofing in names or set names                                | Low        | Medium | Strip bidi controls from names; `<bdi>` isolation everywhere                                                |
| Font coverage on the big-screen device                             | Medium     | Medium | Fallback stack; test early (M7); self-host subsets if needed                                                |
| SQLite file lost on redeploy (now also loses the tile set library) | Medium     | Medium | Persistent volume required; regular backup of the DB file                                                   |

---

## 10. Deployment and operations

- Single Node process: Express serves `apps/web/dist` and the Socket.IO endpoint on the same origin (no CORS).
- SQLite file on a **persistent volume** (now required: it holds the tile set library as well as game logs). Back up the file regularly (copy it while the app is idle, or use SQLite's online backup).
- Environment variables: `PORT`, `DB_PATH`, `ROOM_TTL_HOURS` (24), `MAX_ROOMS` (200), `MAX_TILESETS` (500), `MAX_TILESETS_PER_OWNER` (50), `NODE_ENV`.
- HTTPS required (screen wake lock and PWA install need a secure context).
- Candidate platforms: Fly.io, Render, Railway, or any VPS with Docker. Verify current free-tier and disk behavior before choosing.
- Logging: structured JSON, no player names in error logs.

---

## 11. Stretch backlog (not in v1)

1. Live "draft" preview: the mover's in-progress tiles shown as ghosts on the big screen.
2. **Unseen tile tracker:** tile set counts minus tiles on board (cheap, derived).
3. Dictionary lookup and challenge flow (ENABLE or user-supplied word list; mind licensing for Collins/NWL).
4. Mover self-undo (D2 alternative).
5. Edit a past move (not just undo).
6. Time increments per move (chess Fischer-style) and "add time" for host.
7. Host PIN to reclaim the host role.
8. Translated UI (Indonesian and others) and full UI mirroring for RTL languages.
9. Accounts for the tile set library (ownership across devices, private sets, moderation).
10. Game statistics across rooms; shareable results link.
11. Sound and haptics for turn changes.
12. Vetted built-in tile sets for other languages (needs a trustworthy source for each distribution).

---

## 12. Templates

**PROGRESS.md**

```
# Progress
## Current milestone: M?
- [ ] M0  - [ ] M1  - [ ] M2  - [ ] M3  - [ ] M4  - [ ] M5
- [ ] M6  - [ ] M7  - [ ] M8  - [ ] M9  - [ ] M10

## Session log
### YYYY-MM-DD  M?
- Done:
- Tests:
- Deviations:
- Found issues:
- Next:
```

**DECISIONS.md**

```
# Decisions
| Date | ID | Decision | Reason | Spec impact |
|---|---|---|---|---|
| YYYY-MM-DD | D? or new | ... | ... | none / needs spec update |
```

---

## 13. How to run the process (for you)

1. Create the repo, drop in `SPEC.md` and `PLAN.md`, then start session one with the M0 prompt.
2. After each milestone: run the acceptance steps yourself (especially M3, M5, M6 on real phones), skim `PROGRESS.md`, then start a fresh session for the next milestone with its starter prompt.
3. If the AI proposes a deviation, decide, then update `SPEC.md` yourself so the next session starts from the new truth.
4. Do not combine milestones; the engine milestones (M1, M2) are what make everything after them cheap and reliable.
