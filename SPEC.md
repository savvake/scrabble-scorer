# Scrabble Score Keeper: Specification (v1.8)

> **Source of truth:** Defines product behavior, engine invariants, protocol contracts, persistence, and UI rules across `gameType: 'single'` and `gameType: 'multi'` in `distributionMode: 'off'` (optional `trackTiles: true`) and `'auto'`.
> **Related docs:** `AGENTS.md` (engineering rules), `DECISIONS.md` (decision log), `SPEC.v1.0.md` (v1.0 baseline), `PLAN.md` (milestone order), `PROGRESS.md` (completed work).
> **Normative terms:** `MUST`, `MUST NOT`, `SHOULD`, `MAY`. Exact TypeScript/protocol identifiers are shown in backticks.

**Recent Changelog:**
- **v1.8 (Patch v1.8):** Replay UX enhancement — miniature scoreboard rack strip revealing all players' racks (via unredacted finished-game snapshots/exports across `auto` and `trackTiles: true` / `manual` modes, and leftovers in `off` ending/finalized steps), static non-live turn/match timer log in the replay banner and timeline, Board-area Finalization Breakdown Card with `"Peek Board"` toggle for `ENDGAME_ADJUSTMENTS`/`FINALIZE`, and Who/What/How clarity on challenge & endgame replay events.
- **v1.7 (Patch 1.0):** Added configurable automatic overtime forfeiture (`maxOvertimeSeconds`, `ABANDON` with `forfeit: true`, forfeit ranking tier, immediate auto-finalize when `<= 1` active non-abandoned player remains) and per-word challenges (`wordIndices`, per-rule `*PerWord` delta multipliers with mixed valid/invalid summing, and Host manual per-word `wordValids` toggles).
- **v1.5:** Removed board action bar (`Pass`/`Submit`/`Crown`/`Flag` consolidated into one state-changing button, §6.5); phone log drawer slides from left edge (§9.4); separate tap/double-tap/chooser gestures (§9.1–§9.3).

---

## Table of Contents

1. [Product Overview & Module Boundaries](#1-product-overview--module-boundaries)
2. [Glossary & Coordinate Model](#2-glossary--coordinate-model)
3. [Roles, Permissions & Privacy Matrix](#3-roles-permissions--privacy-matrix)
4. [Room Lifecycle & Routing](#4-room-lifecycle--routing)
5. [Board, Tile Sets, Move Validation & Scoring](#5-board-tile-sets-move-validation--scoring)
6. [Turns, Event Log, Challenges & Undo](#6-turns-event-log-challenges--undo)
7. [Tile Distribution, Racks, Bag & Privacy](#7-tile-distribution-racks-bag--privacy)
8. [Timers, Overtime Forfeit & Lobby Presets](#8-timers-overtime-forfeit--lobby-presets)
9. [Screens, Gestures & Accessibility](#9-screens-gestures--accessibility)
10. [Protocol, REST API & Persistence Contracts](#10-protocol-rest-api--persistence-contracts)
11. [Verification Matrix](#11-verification-matrix)
12. [Approved Decisions Summary](#12-approved-decisions-summary)

---

## 1. Product Overview & Module Boundaries

Browser scorekeeper for physical or digital-bag Scrabble games on a 15×15 board with automatic word detection, chess/fixed clocks, multilingual LTR/RTL tile sets, optional challenges/dictionaries, replay, and PWA offline support.

### 1.1 Game Types & Distribution Modes

| Dimension | Values | Behavior |
|---|---|---|
| `gameType` | `'single'` \| `'multi'` | `'single'`: local browser only (proxy players, `localStorage`). `'multi'`: Express/Socket.IO/SQLite room with 5-char code, share link, QR. Fixed at creation; switching is disallowed. |
| `distributionMode` | `'off'` \| `'manual'` \| `'auto'` | `'off'`: physical tiles, no rack tracking. `'off'` + `trackTiles: true` (legacy `'manual'`): physical bag with strict rack/pool accounting. `'auto'`: server-shuffled digital bag, sequential dealing, draw-on-move, reshuffle-on-exchange. |

### 1.2 Architecture & Purity Boundaries

| Layer | Path | Rules |
|---|---|---|
| Pure Engine | `src/engine/` | Pure TypeScript. MUST NOT perform browser/Node I/O, call `Date.now()`, call `Math.random()`, or import `src/server/` or `src/web/`. Clocks (`nowMs`) and RNG (`rng`) MUST be injected. |
| Shared Protocol | `src/protocol/` | Zod schemas (`IntentSchema`), error codes, and `RoomStateSnapshot` types shared across server and web. |
| Authoritative Server | `src/server/` | Express + Socket.IO + SQLite WAL. MUST re-validate and re-score all intents via `src/engine/` + `src/protocol/`. Commits SQLite writes before updating in-memory state. |
| Web Client | `src/web/` | React + Zustand + Tailwind. Centralizes English UI strings in `src/web/strings.ts`. Reuses `src/engine/` rules directly for Single-Device mode. |

**Out of scope:** User accounts, public matchmaking, custom board layouts, native apps, translated app chrome (UI is English; game content supports any Unicode script and LTR/RTL direction).

---

## 2. Glossary & Coordinate Model

| Term | Definition |
|---|---|
| `Room` | Multi-device session identified by a 5-character uppercase `roomCode`, storing members, `LobbySettings`, and optional active/finished `GameState`. |
| Logged-in player | Remote or local member with `role: 'player'` acting from their own device (`player.isLocal` falsy). |
| Proxy player | Named seat added by host (`player.isLocal: true`) with no own device; host acts for them. |
| Spectator | Member with `role: 'spectator'` (view-only for remote seats; creator-spectator may still own `isLocal` proxy seats). |
| Host | Member with `isHost: true` (independent of `role`). In `'single'` mode, the device operator. |
| Tile tracking | Active whenever `distributionMode === 'auto'` or `'manual'` (`'off'` with `trackTiles: true`). |
| Move | 1 to `tileSet.rackSize` new tiles placed on empty board cells in a single turn. |
| Word | Contiguous run of length ≥ 2 along one axis. |
| Scoreless turn | `PASS`, `EXCHANGE`, `SKIP_TURN`, or an auto-burned turn (does **not** include `ABANDON`). |
| Symbol | Normalized tile face: trimmed, NFC-normalized, locale-uppercased, 1–3 grapheme clusters. |
| `Direction` | `'ltr'` \| `'rtl'`, defined on `TileSet.direction`. |

**Coordinates:** `{r, c}` are zero-indexed (`0..14`). `r` increases top-to-bottom. `c` increases in reading direction (left-to-right for `'ltr'`, right-to-left visually for `'rtl'`). `src/engine/` operates solely on logical coordinates; RTL mirroring is strictly a rendering concern.

---

## 3. Roles, Permissions & Privacy Matrix

Distribution mode NEVER alters role permissions.

| Action / Intent | Authorized Actor | Constraints |
|---|---|---|
| `PLAY_MOVE`, `PASS`, `EXCHANGE`, `SET_RACK`, `REORDER_RACK` | Owning logged-in player on their turn, OR Host on a proxy player's turn (`activePlayer.memberId === actor.id && (actor.role === 'player' \|\| activePlayer.isLocal)`) | Host MUST NOT act on a logged-in player's turn. |
| `PAUSE`, `RESUME`, `UNDO`, `SKIP_TURN`, `ADJUST_SCORE`, `ADJUST_TIME`, `ADJUST_MOVE`, `BEGIN_ENDING`, `CANCEL_ENDING`, `FINALIZE`, `KICK`, `TRANSFER_HOST`, `UPDATE_SETTINGS`, `START_GAME`, `REMATCH`, `BACK_TO_LOBBY`, `RESOLVE_MANUAL_CHALLENGE` | Host only (`actor.isHost`) | `ADJUST_TIME` requires `'chess'` or `'fixed'` timer; `ADJUST_MOVE` disallowed in `'auto'`. |
| `"Out of tiles"` finish (`BEGIN_ENDING {declaredBy}`) | Logged-in player for self, or Host for a proxy player | In `'auto'`/`'manual'`, allowed when mover's rack & bag are empty. |
| `"Early Ending"` vote (`PROPOSE_EARLY_ENDING`, `VOTE_EARLY_ENDING`) | Any connected player-controlling device | Requires unanimous acceptance by eligible connected player devices. Passive spectators and disconnected devices do not block; if 0 other controlling devices are connected, resolves immediately to `BEGIN_ENDING`. |
| `HOST_SET_RACK` | Host only | Proxy players only, and only in `'manual'` tracking mode (rejected in `'auto'` and `'off'`). |

**Rack Visibility Matrix (when tracking is on):**

| Viewer | Proxy Player Rack | Logged-in Player Rack | Bag Order / `nextBagOrder` |
|---|---|---|---|
| Owning device (active play) | Full rack | Full rack | Redacted (counts only) |
| Host (non-owning, active play) | Full rack (if host owns/controls) or counts | Counts only (never symbols) | Redacted (counts only) |
| Spectator (active play) | Visible in `SpectatorRackPanel` (`allRacks`) | Visible in `SpectatorRackPanel` (`allRacks`) | Redacted (counts only) |
| Finished match (`status === 'finished'`) | Full rack & history revealed (`allRacks`, unredacted events) | Full rack & history revealed (`allRacks`, unredacted events) | Unredacted for replay & export |

---

## 4. Room Lifecycle & Routing

### 4.1 Creating & Joining (`'multi'`)

- **Create:** Name (1–24 graphemes). Host defaults to `'spectator'` (Big Screen laptop) with toggle to join as `'player'`.
- **Join:** Via 5-char room code, `/r/<CODE>`, or QR code; choose `'player'` or `'spectator'`.
- **Name uniqueness:** Case-insensitive unique per room after trimming, NFC normalization, and stripping bidi/control chars.
- **Mid-game join:** Restricted to `'spectator'` unless reconnecting with a valid `sessionToken`.

### 4.2 Lobby Configuration & Start

- Host configures: `tileSet`, `distributionMode` (`'off'` / `'manual'` / `'auto'`), `timer` (`mode`, `seconds`, `penaltyPerMinute`, `maxOvertimeSeconds`), `scorelessTurnLimit` (`0..50`, default `6`), `turnOrder` (drag/button reorder or randomize), member roles, proxy players (`ADD_LOCAL_PLAYER` / `REMOVE_LOCAL_PLAYER`), and word/challenge rules (§8.2).
- `maxOvertimeSeconds`: integer `0..7200`, default `300`. `0` disables automatic overtime forfeiture.
- **Start game:** Requires `2..4` total players (logged-in + proxy). Host may remain spectator.

### 4.3 Reconnect, Abandonment & Session Trap

- **Reconnect:** `sessionToken` persisted in `localStorage`. Reconnect/refresh restores identity cleanly; disconnects NEVER pause game clocks.
- **Leave Room (`LEAVE_ROOM`, multi):** Emits non-undoable `ABANDON` for member's active seats (`forfeit` omitted/false). Skips abandoned seats in turn rotation without incrementing `consecutiveScoreless`. Transfers `isHost` if host departs while members remain; deletes room if empty.
- **Exit to Lobby (`BACK_TO_LOBBY`, host):** Returns room to lobby from `in_progress`, `paused`, `ending`, or `finished`, clearing events while preserving `members`, `lobbySettings`, and `localPlayers`.
- **Session Trap (`SessionTrapGuard`):** While a room session is active, `/`, `/tilesets`, and `/dictionaries` redirect to `/r/<CODE>`. While an unfinished `'single'` game exists, they redirect to `/single`. `/replay` and `/tilesets/:id` operate safely according to active trap rules.

---

## 5. Board, Tile Sets, Move Validation & Scoring

### 5.1 Standard 15×15 Layout

Premium squares multiply ONLY newly placed tiles on that turn. Center `(7,7)` is `DW`. Symmetry holds under horizontal flip, vertical flip, and matrix transpose:

- **TW (8):** `(0,0) (0,7) (0,14) (7,0) (7,14) (14,0) (14,7) (14,14)`
- **DW (17):** `(1,1) (2,2) (3,3) (4,4) (1,13) (2,12) (3,11) (4,10) (13,1) (12,2) (11,3) (10,4) (13,13) (12,12) (11,11) (10,10) (7,7)`
- **TL (12):** `(1,5) (1,9) (5,1) (5,5) (5,9) (5,13) (9,1) (9,5) (9,9) (9,13) (13,5) (13,9)`
- **DL (24):** `(0,3) (0,11) (2,6) (2,8) (3,0) (3,7) (3,14) (6,2) (6,6) (6,8) (6,12) (7,3) (7,11) (8,2) (8,6) (8,8) (8,12) (11,0) (11,7) (11,14) (12,6) (12,8) (14,3) (14,11)`

### 5.2 Built-In Tile Sets & Symbol Normalization

- **`builtin-en-100`** (`ltr`, rack `7`, bingo `50`, blanks `2`): 100 tiles, 187 letter points (`A9/1 B2/3 C2/3 D4/2 E12/1 F2/4 G3/2 H2/4 I9/1 J1/8 K1/5 L4/1 M2/3 N6/1 O8/1 P2/3 Q1/10 R6/1 S4/1 T6/1 U4/1 V2/4 W2/4 X1/8 Y2/4 Z1/10`). Read-only.
- **`builtin-ar-100`** (`rtl`, 100 tiles): Seeded at boot. Read-only.
- **Symbol rules:** Trim → NFC normalize → locale uppercase (`tr`: `i` → `İ`). 1–3 grapheme clusters; Unicode categories `L`, `M`, `N` only (no whitespace, controls, bidi controls, ZWJ/ZWNJ, punctuation, emoji, or `?` reserved for blanks). Combining marks MUST NOT be stripped. Input matches set symbols by exact post-NFC string equality.
- **Limits:** name `1–40` graphemes, `1–120` symbols, counts `0–99`, points `0–99`, blanks `0–10`, rack `1–10`, bingo `0–200`, JSON `≤ 32 KB`.

### 5.3 Tile Set Library

- Stored server-side in SQLite (max 500 sets total, 50 per owner, 10 writes/min/IP). Built-in sets are read-only (use `"Duplicate"` to clone).
- Writes require `X-Owner-Key` (hashed server-side) and `If-Match` revision (stale returns HTTP `409`).
- Active games snapshot `settings.tileSet` at `START`. Custom sets are cached in browser storage and auto-restored if absent from server.

### 5.4 Move Validation Order (`MoveErrorCode`)

Validators MUST return the first failing code in exact order:
1. `NO_TILES`
2. `TOO_MANY_TILES` (`> rackSize`)
3. `OUT_OF_BOUNDS`
4. `DUPLICATE_CELL`
5. `OCCUPIED`
6. `UNKNOWN_SYMBOL`
7. `NOT_IN_LINE`
8. `GAP`
9. `SINGLE_TILE_FIRST_MOVE`
10. `CENTER_REQUIRED`
11. `NOT_CONNECTED`
12. `NO_WORD_FORMED`
13. `INVALID_WORD` (checked in `playMoveCommand` when `strictReject: true` with `judgeMode: 'dictionary'`)

- **Soft warnings** (`off` untracked mode): `SYMBOL_OVER_COUNT`, `BLANK_OVER_COUNT`.
- **Hard rack block** (tracked modes): `INVALID_MOVE` if rack lacks required symbol or blank.

### 5.5 Word Formation & Scoring Formula

Words consist of the main contiguous run through all placed tiles plus every perpendicular run of length ≥ 2 through a placed tile (single-tile moves inspect both axes).

```
letterSum = Σ cells in word: (tile.blank ? 0 : tile.points) × (isNewTile ? (DL ? 2 : TL ? 3 : 1) : 1)
wordScore = letterSum × Π (new cells in word: (DW ? 2 : TW ? 3 : 1))
moveTotal = (Σ wordScore) + (placedCount === tileSet.rackSize ? tileSet.bingoBonus : 0)
```

---

## 6. Turns, Event Log, Challenges & Undo

### 6.1 Event Log & Forfeit State

`GameState` is deterministically folded from `GameEvent[]` via `foldEvents(events)`.
Event types: `START`, `MOVE`, `PASS`, `EXCHANGE`, `SKIP_TURN`, `ADJUST`, `ADJUST_TIME`, `ADJUST_MOVE`, `UNDO`, `PAUSE`, `RESUME`, `BEGIN_ENDING`, `CANCEL_ENDING`, `SET_LEFTOVERS`, `SET_RACK`, `HOST_SET_RACK`, `CHALLENGE_RAISED`, `CHALLENGE_RESOLVED`, `ABANDON`, `ENDGAME_ADJUSTMENTS`, `FINALIZE`.

- Turn-ending events (`MOVE`, `PASS`, `EXCHANGE`, `SKIP_TURN`) advance turn rotation past abandoned/forfeited seats and auto-burn queued turns. `MOVE` resets `consecutiveScoreless` to `0`; other turn-enders + auto-burns increment it. Reaching `scorelessTurnLimit` triggers a notice banner only (never auto-ends).
- **`ABANDON` & `forfeit`:** Optional `forfeit?: boolean`. When `forfeit: true`, affected player IDs are added to `CoreMutableState.forfeitedPlayerIds` (surviving event replay), permanently skipped in turn rotation, excluded from challenges, and non-undoable.

### 6.2 Strict LIFO Undo (Host Only)

- **Undoable:** `MOVE`, `PASS`, `EXCHANGE`, `SKIP_TURN`, `ADJUST`, `SET_RACK`, `HOST_SET_RACK`, `CHALLENGE_RAISED`, `CHALLENGE_RESOLVED`.
- **Non-undoable:** `START`, `PAUSE`, `RESUME`, `ADJUST_TIME`, `ADJUST_MOVE`, `BEGIN_ENDING`, `CANCEL_ENDING`, `SET_LEFTOVERS`, `ABANDON`, `ENDGAME_ADJUSTMENTS`, `FINALIZE`, `UNDO`.
- Undoing a turn-ending event restores board, scores, turn, racks, and bag, and restores `clock.carrySeconds` to the undone turn's `elapsedSeconds` (chess bank is NOT refunded). Undone events remain visible struck-through in history.

### 6.3 Host Adjustments

- **`ADJUST_SCORE`:** Non-zero integer (`-1000..1000`), reason 1–80 chars.
- **`ADJUST_TIME`:** Sets remaining seconds (`0..7200`) for any player in `'chess'` (updates `banks`) or `'fixed'` (sets single-turn `fixedOverrides`). If target is active and game is `'in_progress'`, resets `carrySeconds = 0` and restarts `turnStartedAtMs`.
- **`ADJUST_MOVE`:** Available in `'off'` and `'manual'` (`!auto`) during `in_progress`/`paused`/`ending`. Atomically edits tiles of a non-retracted `MOVE` (including clearing to `[]`), enforcing strict `TileSet` counts and re-scoring/validating all downstream events. If any later move breaks, rejects atomically naming the first failing sequence/player. Appends a non-undoable `ADJUST_MOVE` audit event.

### 6.4 Challenges & Per-Word Rules

Configured via `ChallengeSettings`:

| Field | Values | Meaning |
|---|---|---|
| `enabled` | `boolean` | Enables post-play challenges. |
| `judgeMode` | `'dictionary'` \| `'manual'` | Automatic dictionary check vs Host pause adjudication. |
| `strictReject` | `boolean?` | When `true` with `judgeMode: 'dictionary'`, rejects invalid words on `PLAY_MOVE` (`INVALID_WORD`) and disables post-play challenges. |
| `challengerScope` | `'next_player'` \| `'any_opponent'` | Eligible non-abandoned challengers. |
| `windowMode` | `'action'` \| `'countdown'` | Action: closes on next move/end; Countdown (`15–120s`, default `30s`): freezes when paused, closes on timeout or move. |
| `rules` | `ChallengeRules` | 2×2 outcome points (`validChallengerPts`, `validChallengerBurn`, `validChallengedPts`, `invalidChallengerPts`, `invalidChallengedPts`) + optional per-word booleans (`validChallengerPerWord`, `validChallengedPerWord`, `invalidChallengerPerWord`, `invalidChallengedPerWord`). |

**Per-Word Selection & Ruling Contract:**
1. **UI Selection:** Word checkboxes MUST always be displayed for the move's generated words; at least 1 word MUST be selected to submit a challenge.
2. **`wordIndices`:** Unique, integer zero-based indices into `targetMove.words` (`0 <= idx < targetMove.words.length`). Only selected words are evaluated.
3. **Verdict Rule:** Let `validCount` = selected words judged valid, `invalidCount` = selected words judged invalid. `succeeded = invalidCount > 0`. If any selected word is invalid, the **entire move** is voided (`retractedMoveSeqs`, board tiles removed, score subtracted, drawn tiles returned to bag in `'auto'`) and challenger gains/mover loses per outcome; if all selected words are valid (`succeeded === false`), move stands and `validChallengerBurn` applies if enabled.
4. **Manual Judge & `wordValids`:** Raising a manual challenge pauses the game (`CHALLENGE_RAISED`). The Host manual modal MUST display each challenged word with individual `Valid` / `Invalid` toggles (plus convenience all-valid / all-invalid actions) and submit `RESOLVE_MANUAL_CHALLENGE { valid, wordValids }` where `wordValids` (when supplied) MUST have length equal to `pending.words.length` and `wordValids[idx]` overrides `valid` for `pending.words[idx]`.
5. **Per-Word Delta Formula (`computeChallengeDeltas`):**
   Each of the 4 point clauses applies either per word (when its `*PerWord` flag is `true`) or once based on `succeeded` (when false/omitted), and valid + invalid contributions are summed across mixed verdicts:
   ```
   challengerValid   = rules.validChallengerPerWord   ? validCount   * rules.validChallengerPts   : (!succeeded ? rules.validChallengerPts   : 0)
   challengerInvalid = rules.invalidChallengerPerWord ? invalidCount * rules.invalidChallengerPts : ( succeeded ? rules.invalidChallengerPts : 0)
   challengerDelta   = challengerValid + challengerInvalid

   challengedValid   = rules.validChallengedPerWord   ? validCount   * rules.validChallengedPts   : (!succeeded ? rules.validChallengedPts   : 0)
   challengedInvalid = rules.invalidChallengedPerWord ? invalidCount * rules.invalidChallengedPts : ( succeeded ? rules.invalidChallengedPts : 0)
   challengedDelta   = challengedValid + challengedInvalid
   ```
   Turn burns (`validChallengerBurn`) and move/turn consequences are NEVER multiplied by word counts.
6. Final `"Out of tiles"` moves remain challengeable during `'ending'` before `FINALIZE`; an invalid final move exits `'ending'` back to `'in_progress'`.

### 6.5 Primary Board Action Button

Single priority-ordered button beside `MovePreview`:
1. **Crown:** Valid draft empties rack & bag empty → submit move, then prompt `"Out of tiles"`.
2. **Submit:** Valid draft → submit move (no confirmation).
3. **Flag:** Empty rack & empty bag (no draft) → declare `"Out of tiles"`.
4. **Pass:** Otherwise → `PASS` (always requires confirmation).

---

## 7. Tile Distribution, Racks, Bag & Privacy

- **Pool math:** `pool = tileSet - boardTiles`; `unallocatedPool = pool - allRacks`.
- **`manual` (`off` + `trackTiles: true`):** `EXCHANGE` validates held symbols and `symbols.length <= bagTotal`. Drawn replacements are entered via `SET_RACK`.
- **`auto`:** `START`/`REMATCH` shuffles full `tileSet` via cryptographic RNG (`bagOrder`) and deals sequentially. `EXCHANGE` requires `bag.length >= rackSize` and reshuffles returned tiles into `nextBagOrder`. `SET_RACK`, `HOST_SET_RACK`, and `SET_LEFTOVERS` are rejected.
- **Rack Taps:** (1) No cursor: tap tile to select, tap second to swap; (2) Active cursor: tap places tile at cursor (`?` opens blank chooser); (3) Selected tile + board cell tap places tile there. Off-turn taps reorder locally (max 5/s/player, not logged).
- **Shared-Device Privacy Curtain:** Full-screen cover between turns (`"Pass to <Name>. Tap when ready."`) re-locks on turn change, turn-changing undo, rematch, reload, or manual Hide button. Drafts are cached locally per player name (never logged/exported) and discarded silently if the board changes.

---

## 8. Timers, Overtime Forfeit & Lobby Presets

### 8.1 Clocks, Overtime Penalties & Auto-Forfeit

- **Modes:** `'chess'` (per-player bank), `'fixed'` (per-turn allowance), `'none'` (untimed).
- **Defaults:** Chess `1500s` (25m), Fixed `120s`, penalty `10 pts/min`, `maxOvertimeSeconds` `300s` (0 disables).
- **Clock Math:**
  ```
  elapsed    = carrySeconds + (running ? (nowMs - turnStartedAtMs) / 1000 : 0)
  allowed    = mode === 'chess' ? banks[active] : (fixedOverrides?.[active] ?? seconds)
  overtime   = max(0, elapsed - allowed)
  totalOT    = (cumulativeOvertime[active] ?? 0) + overtime
  penalty    = ceil(totalOT / 60) * penaltyPerMinute
  ```
  On turn end: `chess` banks subtract `elapsed` clamped at `0`; `cumulativeOvertime[active]` accumulates `overtime`. Display shows running clock (negative `-MM:SS` counting up from `-totalOT` when exhausted/overtime) in red with projected `(-N pts)` penalty. Overtime penalties are deducted once at `FINALIZE` (`ENDGAME_ADJUSTMENTS`) via `getFinalTimerPenalties`.
- **Automatic Overtime Forfeiture (`hasHitOvertimeDeadline`):**
  - Evaluated on periodic timer ticks (1s server interval in `rooms.ts`, 500ms client interval in `LocalGameScreen.tsx`) while `status === 'in_progress'`, `timer.mode !== 'none'`, and `maxOvertimeSeconds > 0`.
  - When `getOvertimeSeconds(clock, activePlayerId, timer, nowMs) >= timer.maxOvertimeSeconds`, emit `ABANDON` with `playerIds: [activePlayerId]` and `forfeit: true`.
  - Pausing (`paused`) or `'ending'` freezes `turnStartedAtMs`, freezing the overtime deadline until resumed.
  - **Auto-Finalize on Forfeit:** After applying a forfeit `ABANDON`, count remaining non-abandoned players (`!abandonedPlayerIds.includes(p.id)`). If `<= 1` active player remains, immediately emit `BEGIN_ENDING` + `FINALIZE` (`ENDGAME_ADJUSTMENTS` + `FINALIZE`) and archive the finished game.

### 8.2 Lobby Presets & Dictionaries

- Presets govern **only** timer (`mode`, `seconds`, `penaltyPerMinute`, `maxOvertimeSeconds`), `overtimeWarning`, `scorelessTurnLimit`, and challenge rules (`enabled`, `strictReject`, `judgeMode`, `challengerScope`, `windowMode`, `windowSeconds`, `rules` including `*PerWord`). Presets NEVER modify `distributionMode`, `tileSet`, `dictionaryId` (beyond locale match), players, or turn order.
- **`Official`:** 15m (`900s`) chess, `2 pts/min`, `maxOvertimeSeconds: 300`, `overtimeWarning: 'none'`, scoreless limit `6`, dictionary judge (falling back to manual -> `custom` if no dictionary matches tile set locale), `any_opponent`, `action`, double/turn-burn rules.
- **`Casual`:** Untimed (`none`), `overtimeWarning: 'none'`, scoreless limit `0`, manual judge, `next_player`.
- **`Custom`:** Active whenever any governed field diverges.
- **Dictionaries:** Built-in English WESPA (`builtin-en-wespa`, 279,076 words, gzip asset + SQLite seed) + custom `.txt` uploads matched by base locale.

---

## 9. Screens, Gestures & Accessibility

### 9.1–9.4 Board Entry, Deselect, Zoom & Log Drawer

- **Direction Chooser:** Floating `→` / `↓` buttons on cell selection; remains open until direction picked, letter typed, or deselected.
- **Double-Tap Zoom:** 350ms window on board toggles zoom and pans/centers cursor. Single tap on selected cell waits for double-tap window before deselecting.
- **Deselect:** Tap outside board/entry controls (`RackDock`, `TilePalette`, `MovePreview`, direction chooser, primary button, log handle), double-tap window expiry on selected cell, or opening phone log drawer.
- **Phone Log Drawer (`< lg`):** Slides from left edge on right-swipe or left-edge handle; swipe-open is disabled while zoomed. Desktop shows board + right-column log panel.

### 9.5–9.8 Play View, Host Controls & Notice Slot

- Viewport-locked `100dvh` workspace (`overflow-hidden`) with inline entry dock (`MovePreview` + single state-changing primary action button beside it, plus `RackDock` or `TilePalette`) and collapsed-by-default Host control accordions (`Rack Override`, `Adjust Time`, `Adjust Move`, `Adjust Score`, `End Game`).
- **`NoticeSlot`:** Fixed `44px` slot directly under HUD displaying highest priority match:
  1. Connection lost/reconnecting (`multi`) → 2. Pending challenge → 3. Dismissable `actionError` → 4. Paused (Host `Resume`) → 5. Open challenge window + countdown → 6. Scoreless limit warning → 7. Latest announced event → 8. Idle prompt. Uses `"You"` only when a single logged-in player controls the device.

### 9.9–9.12 Ending, Results Ranking & Replay

- **EndingView:** Leftover entry (`off`/`manual`, read-only in `auto`), finisher selection, live preview scores, challenge final move button, and `Finalize`.
- **Forfeit-Aware Ranking (`computeEndgameRanking`):** Two strict tiers:
  1. **Tier 1 (Non-forfeited players):** Ranked first by descending `finalScore`, then fewest leftover tiles, then tie-sharing (`1, 1, 3`).
  2. **Tier 2 (Forfeited players):** Always rank below ALL non-forfeited players regardless of score; ranked within Tier 2 by descending `finalScore`, then fewest leftover tiles (`forfeited: true` on `PlayerRanking`).
  - Endgame scoring subtracts leftover points (and overtime penalties via `ENDGAME_ADJUSTMENTS`) and awards sum of non-forfeited/remaining players' leftovers to `finisherId` when declared.
- **ResultsView & Exports:** Ranking table (with `Forfeited` badges and per-player remaining/overtime time), word breakdown, full audit log, JSON export (strictly redacted only while unfinished; unredacted once `status === 'finished'` so replays recover full rack history), Host `Rematch` / `Back to Lobby`, and `Replay Game` (`/replay`, plus 15-game `scrabble.gameHistory.v1` browser archive). CSV export is deprecated and removed.
- **History Replayer (`/replay`, v1.8):**
  - **Scroll-free `100dvh` arena:** Scoreboard strip, flexible middle Board/Breakdown stage, fixed-height event banner (`112px` on mobile), and bottom transport dock (`First`, `Prev`, `Play`/`Pause`, `Next`, `Last`, `1x`/`2x`, scrubber, mobile timeline drawer).
  - **Scoreboard Micro-Rack Strip:** Renders a compact single-row `rackSize`-column miniature tile strip inside each player's standings card whenever racks are tracked (`auto` or `manual`/`trackTiles: true`), and displays entered `ending.leftovers` in `off` mode once `ending`/`finished` is reached.
  - **Static Time Log:** Computes non-live per-step time telemetry (`matchElapsedSeconds`, `turnElapsedSeconds` when timed, and frozen active player remaining/overtime snapshot at `ev.atMs`). Rendered exclusively inside the event banner metadata row and chronological timeline rows—never as live ticking intervals or scoreboard clutter.
  - **Finalization Breakdown Card (`ENDGAME_ADJUSTMENTS` & `FINALIZE`):** Replaces the middle board stage with a responsive up-to-4-player grid/ledger card detailing per-player rank, base score, leftover tile chips + deduction, finisher bonus, overtime penalty + time summary, net adjustment, and final score (with legacy reconstruction fallback if `ENDGAME_ADJUSTMENTS` is absent). Includes a header `"Peek Board"` / `"View Breakdown"` toggle that automatically resets when stepping away from finalization steps.
  - **Challenge & Endgame Clarity:** Event banners and timeline entries surface explicit Who (challenger/challenged/actor/finisher), What (challenged words & per-word verdicts, move retraction vs standing, leftover tiles, forfeit vs voluntary leave), and How (Auto Dictionary vs Host Manual Ruling, score swings, turn burns, Out of Tiles vs Early Ending, overtime forfeiture ranking).
- **Accessibility:** Logical CSS (`ms-`, `me-`, `ps-`, `pe-`), `<bdi>` around user/tile text, explicit `dir`, non-hue-only status badges/text, Latin digits (`tabular-nums`), centralized strings in `src/web/strings.ts`.

---

## 10. Protocol, REST API & Persistence Contracts

### 10.1 Socket.IO Intents (`src/protocol/intents.ts`)

All intents return `{ ok: true, data? }` or `{ ok: false, code, message, details? }`.

Key updated/critical schemas:
- `TimerSettingsSchema`: `{ mode: 'none' | 'chess' | 'fixed', seconds: int(0..7200), penaltyPerMinute: int(0..100), maxOvertimeSeconds: int(0..7200).default(300) }` (`seconds >= 1` required for timed modes).
- `ChallengeRulesSchema`: `{ validChallengerPts, validChallengerBurn, validChallengedPts, invalidChallengerPts, invalidChallengedPts, validChallengerPerWord?, validChallengedPerWord?, invalidChallengerPerWord?, invalidChallengedPerWord? }`.
- `RAISE_CHALLENGE`: `{ targetSeq?: int >= 1, challengerId?: string, wordIndices?: int[] }` (server defaults omitted `wordIndices` to all indices of `targetMove.words`; if supplied, MUST be non-empty, unique, in-bounds).
- `RESOLVE_MANUAL_CHALLENGE`: `{ valid?: boolean, wordValids?: boolean[] }` (when `wordValids` provided, MUST match `pendingChallenge.words.length` and overrides `valid` per index in `pendingChallenge.words`; `succeeded` is `true` iff any word is invalid).
- `ABANDON` (engine event): `{ seq, atMs, type: 'ABANDON', playerIds: PlayerId[], forfeit?: boolean, byMemberId }`.
- `ENDGAME_ADJUSTMENTS` + `FINALIZE`: Emitted as a 2-event tuple `[ENDGAME_ADJUSTMENTS, FINALIZE]` by `finalizeCommand()` recording `leftoverDeduction`, `finisherBonus`, `overtimePenalty`, `netAdjustment`, and `ranking` (with `forfeited?: boolean`).

**Protocol error codes:** `BAD_REQUEST`, `ROOM_NOT_FOUND`, `ROOM_FULL`, `NAME_TAKEN`, `FORBIDDEN`, `WRONG_PHASE`, `NOT_YOUR_TURN`, `INVALID_MOVE`, `RATE_LIMITED`, `NOT_ENOUGH_PLAYERS`.
**Server pushes:** `state` (`RoomStateSnapshot` with `serverNowMs` + `forfeited` per player projection), `rack_order`, `kicked`, `room_closed`.

### 10.2 REST Endpoints & Limits

- `GET /api/health`
- `GET /api/tilesets?locale=&q=`, `GET /api/tilesets/:id`, `POST /api/tilesets`, `PUT /api/tilesets/:id` (`If-Match`), `DELETE /api/tilesets/:id` (`X-Owner-Key` required on writes; statuses `400, 403, 404, 409, 413, 429`).
- `GET /api/dictionaries?locale=&q=` (metadata only), `POST /api/dictionaries`, `POST /api/dictionaries/:id/check`, `DELETE /api/dictionaries/:id`.
- **Persistence & Limits:** SQLite WAL on server (atomic writes before state updates, event-log recovery on restart); `localStorage` + IndexedDB on client. Max 200 rooms, 4 players, 20 spectators, 24h idle room TTL, 10 intents/s/socket, 5 creates/min/IP. Single Node process serves app, REST, Socket.IO, and SQLite on port `3000`.

---

## 11. Verification Matrix

- **Engine (`tests/engine/`):** golden scoring E1/E3/E4/E6/E7/E9/E12/E14 + multipliers + RTL parity; timer math & `hasHitOvertimeDeadline`; reducer turns/undo/adjustments/`ABANDON`/forfeit replay; endgame ranking tiers with ties; challenge `wordIndices` validation, mixed valid/invalid per-word deltas, and `wordValids` manual rulings; lobby preset scoping & per-word rule toggles; replay full-rack reveal, static `timeLog`, `finalizationBreakdown` (including legacy fallback), and challenge/endgame Who/What/How descriptors.
- **Server (`tests/server/`):** multi-client permissions, active-play privacy projection (`myRacks`, redacted `bagOrder`/`nextBagOrder`) vs unredacted `finished` projection, SQLite restart persistence, dictionary REST API & `strictReject`, `wordIndices`/`wordValids` challenge flows, `checkOvertimeForfeits` auto-finalize.
- **Web (`tests/web/`):** `Board` gestures/zoom, `ChallengeControls` word picker & Host manual per-word toggles, `NoticeSlot` 8-tier waterfall, `LobbyScreen` presets & `maxOvertimeSeconds`/per-word toggles, `SessionTrapGuard`, `ReplayScreen` (scoreboard micro-racks, static time logs, Finalization Breakdown Card + Peek Board toggle, challenge/endgame banner clarity).

---

## 12. Approved Decisions Summary

| ID | Decision |
|---|---|
| D1 | Host acts for proxy players; logged-in players act for themselves only. |
| D2 | Undo is Host-only and strict LIFO. |
| D3 | Honor system + Host undo unless a dictionary judge is configured in Lobby. |
| D4 | Tile sets live in server SQLite; games snapshot `tileSet` at `START`. |
| D5 | Overtime penalty accrues cumulatively per started minute and deducts at endgame; no mid-game auto-skip (superseded/bounded at threshold by D25 forfeit). |
| D6 | Over-count tiles warn in untracked `off` mode and hard-block in tracked modes. |
| D7 | 2–4 players total, up to 20 spectators. |
| D8 | Anonymous `sessionToken` and `X-Owner-Key` (no user accounts). |
| D9 | English UI chrome; arbitrary Unicode scripts and LTR/RTL content. |
| D11 | Reaching `scorelessTurnLimit` shows a Notice banner only; Host decides ending. |
| D14 | `Pass` requires confirmation; `Submit` does not. |
| D15 | Single Node process serves Express, Socket.IO, REST, SQLite, and static `dist/`. |
| D16 | RTL mirrors board/word display only; scoring is direction-invariant. |
| D17 | Tile-set library is public-read, owner-key-write with optimistic `If-Match`. |
| D18 | Symbol matching is exact post-NFC + locale uppercase equality. |
| D19 | English and Arabic sets are built in; others are user-created. |
| D22 | `manual` rack mode is `off` + `trackTiles: true`. |
| D23 | `gameType` (`'single'` vs `'multi'`) is fixed at creation. |
| D24 | Privacy handoff curtain covers shared devices between turns only. |
| D25 | Automatic overtime forfeiture occurs when single-turn overtime reaches `maxOvertimeSeconds` (default `300s`, `0` disables), emitting non-undoable `ABANDON { forfeit: true }`. Forfeited players rank strictly below all non-forfeited players regardless of score; when `<= 1` active player remains, the game auto-finalizes immediately. |
| CHAL-3 | Challenges select `>= 1` word via `wordIndices`; any invalid selected word voids the whole move (`succeeded = true`). Point clauses use per-rule `*PerWord` toggles and sum `valid*validCount + invalid*invalidCount` for mixed verdicts without multiplying turn burns; Host manual ruling modal provides per-word `Valid`/`Invalid` toggles (`wordValids`). |
| REPLAY-2 | Replay screen displays miniature scoreboard racks (`auto` & `trackTiles: true` across all turns; `off` leftovers in ending/finalized steps) using unredacted `finished` game histories (keeping `bagOrder`/`nextBagOrder`/opponent draws strictly redacted only while `status !== 'finished'`), renders static non-live timer logs in banner/timeline rows only, replaces the middle board stage on `ENDGAME_ADJUSTMENTS`/`FINALIZE` with a 4-player Finalization Breakdown Card + `"Peek Board"` toggle, and expands Who/What/How clarity for challenge and endgame events. |
| G1–G4 | Single state-changing primary board button (§6.5); floating direction chooser (§9.1); double-tap 350ms zoom + explicit deselect (§9.2–§9.3); left-edge swipe phone log drawer disabled while zoomed (§9.4). |
