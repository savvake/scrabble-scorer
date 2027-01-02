# Progress

## Current milestone: Unified Lobby & Pass-and-Play Milestones 1–3 Complete

- [x] M0 - [x] M1 - [x] M2 - [x] M3 - [x] M4 - [x] M5
- [x] M6 - [x] M7 - [x] M8 - [x] M9 - [x] M10

## Session log

### 2027-01-02 `GameSidePanel` Layering & `HostBubbles` Alignment Fix

- Done:
  - `src/web/screens/GameWorkspace.tsx`: lowered the top banner from `z-60` to `z-40` (when `!cursor`) so it sits below `z-50` workspace modals and `GameSidePanel`'s `z-60` drawer/backdrop and `z-70` menu button; updated end padding to `pe-12 sm:pe-14 lg:pe-14` after `lg:px-3.5` so desktop preserves room beside `HostBubbles`.
  - `src/web/components/GameSidePanel.tsx`: matched `STRIP_BTN` sizing to `HostBubbles` (`h-9 w-9 sm:h-10 sm:w-10`) and aligned the toolbar wrapper at `end-1.5 top-1.5 lg:end-9 lg:top-5` when closed (tucked at `end-3 top-2.5` inside the drawer header when open).
- Tests: `compile_applet`, `lint_applet` (`tsc --noEmit && eslint .`), and `npm test` (21 files, 235 tests) all passed.
- Deviations: None.

### 2027-01-02 Shared `FinalResultsCard` & `EndgamePrimitives` Unification

- Done:
  - `src/engine/replay.ts`: exported pure `buildMatchSummary(game)` (`ReplayMatchSummary`) reusing `buildFinalizationBreakdownForStep()` and `buildMatchStats()` so `ResultsView` shares the exact same engine math without building a full replay timeline (and cleanly reconstructs `baseScore`/`netAdjustment` for legacy games without `ENDGAME_ADJUSTMENTS`).
  - `src/web/components/EndgamePrimitives.tsx`: extracted pure display primitives (`PlayerStatusBadges`, read-only `LeftoverTileGrid`, stacked `AdjustmentBar`, and `formatClockCompact`).
  - `src/web/components/FinalResultsCard.tsx`: extracted the unified read-only Final Results report (with `headerAction`, `scrollable`, and `clockFormat` props, preserving player-colored proportional standings bars, Bingos card, per-player merged words, and bottom Match Activity strip).
  - `src/web/screens/ReplayScreen.tsx`: replaced inline `renderFinalResultsCard()` and duplicated helpers with `<FinalResultsCard />` and `<EndgamePrimitives />`.
  - `src/web/screens/ResultsView.tsx`: removed duplicated inline ranking/bestMove/wordList/time calculations and wrapped `<FinalResultsCard scrollable={false} clockFormat="detailed" />` inside a `lg:col-span-7` / `lg:col-span-5` layout beside `Board` and `MoveHistory` (preserving host actions, export/replay links, and exact `MM:SS time left` / `(-MM:SS) overtime` text).
  - `src/web/screens/EndingView.tsx`: kept live editing/timers/challenge modals separate and aligned its card visual language with Replay's ledger using `<PlayerStatusBadges />`, `<AdjustmentBar />`, read-only `<LeftoverTileGrid />` when non-editable, equation row, and fixed semantic score/timer colors (replacing unconditional `text-red-800` scores and dark-style timer remnants).
- Tests: `compile_applet`, `lint_applet` (`tsc --noEmit && eslint .`), and `npm test` (21 files, 235 tests) all passed.
- Deviations: None.

### 2027-01-01 ReplayScreen Detail Cards Polish (Adjustments & Final Results)

- Done:
  - `src/engine/replay.ts`: fixed `matchStats.bagRemaining` (previously always `0` because `foldEvents()` populates `game.bag`, not `game.bagTotal`) by reading `game.bag.length`, falling back to `game.bagTotal` or `getBagTotal(computeBagCounts(...))`; added `bingoMoves: ReplayMoveHighlight[]` to `ReplayMatchStats` capturing all non-undone, non-retracted bingos.
  - `src/web/screens/ReplayScreen.tsx` & `src/web/strings.ts`:
    - **Endgame Adjustments (`data-view="adjustments"`)**: merged the separate `Base`/`Final` bars into one stacked bar (`adj-bar-*`) with a grey base segment and emerald (gain) or rose (loss) tip; moved each player's gapless leftover tile grid (`adj-leftovers-*`) inline beside their name before the net adjustment badge and moved the frozen clock to the equation row.
    - **Final Results (`data-view="results"`)**: added a dedicated scrollable **Bingos** card (`replay-bingos-card`) in Match Highlights listing every bingo (word, player, points, or `"No bingos played"`), dropped **Match Activity** (`replay-match-activity`) to a compact bottom strip, removed the standalone `replay-all-words` section, and merged each player's words (`replay-player-words-*`) directly into their Player Stats card.
  - `tests/engine/replay.test.ts` & `tests/web/components.test.tsx`: added assertions for `bagRemaining` (auto `0`, legacy/off `96`), `bingoMoves`, `adj-leftovers-p4`, `adj-bar-p1`, `replay-bingos-card`, `replay-match-activity`, and `replay-player-words-p1` (verifying `replay-all-words` is removed).
- Tests: `compile_applet`, `lint_applet` (`tsc --noEmit && eslint .`), and `npm test` (21 files, 235 tests) all passed.
- Deviations: None.

### 2027-01-01 ReplayScreen Distinct Endgame Adjustments Ledger & Final Results Report

- Done:
  - `src/engine/replay.ts`: added pure `buildMatchStats()` exporting `matchStats` (`ReplayMatchStats`, `ReplayPlayerStats`, `ReplayMoveHighlight`, `ReplayWordHighlight`, `ReplayAuditCounts`) on `ReplayTimeline` — computes best move, highest-scoring word, longest word, ordered `allWords`, per-player stats (moves, tiles, avg, best, bingos, passes, exchanges, skips, thinking time, challenge record/net pts/burned turns), and audit counts (score/time/move/rack edits, undos, pauses) while excluding undone and retracted moves.
  - `src/web/screens/ReplayScreen.tsx` & `src/web/strings.ts`: split the shared breakdown card into two distinct scrollable views with pinned headers (`flex-1 min-h-0 overflow-y-auto overscroll-contain`):
    - **`ENDGAME_ADJUSTMENTS` (`data-view="adjustments"`)**: Adjustment Ledger with match-wide leftover/bonus/OT/bag summary strip, per-player equation cards (`Base → −leftovers / +bonus / −OT → Adjusted`), before→after proportional shift bars, gapless leftover tile grids, and audit summary strip when edits/undos/pauses occurred.
    - **`FINALIZE` (`data-view="results"`)**: Final Results Match Report with winner/tie hero banner (margin, duration, turns), ranked standings bars (plus legacy leftover chip if no prior `ENDGAME_ADJUSTMENTS` step exists), Match Highlights (Best Move, Top Word, Longest Word, Match Activity), per-player performance grid, and `dir`-aware Words Played chip list.
    - Hid both `replay-standings` and `replay-event-banner` while either detail card is open (both return on **Peek Board**).
  - `tests/engine/replay.test.ts` & `tests/web/components.test.tsx`: added `matchStats` unit test (including undone/retracted exclusion and audit counts), updated `REPLAY-1` final-step check, and expanded `REPLAY-3` to verify both distinct views, hidden scoreboard & banner (restored on **Peek Board**), best move, and words played.
- Tests: `compile_applet`, `lint_applet` (`tsc --noEmit && eslint .`), and `npm test` (21 files, 235 tests) all passed.
- Deviations: None.

### 2027-01-01 ReplayScreen Scoreboard Refinements

- Done:
  - `src/web/screens/ReplayScreen.tsx`: converted per-player micro-racks into a gapless single-border grid (`gap-0`, logical `border-e last:border-e-0` for LTR/RTL); moved emerald card highlight to the current event actor (keeping it on the latest non-undone `MOVE`/`PASS`/`EXCHANGE`/`SKIP_TURN` player during `CHALLENGE_RAISED`/`CHALLENGE_RESOLVED` via `getCurrentActorId`, falling back to `challengedPlayerId`) and changed the next-turn dot to amber (`bg-amber-500`) with accessible `sr-only` labels; added a minimalist floating challenge arc + badge overlay (`replay-challenge-overlay`) from challenger to defender on `CHALLENGE_RAISED` / `CHALLENGE_RESOLVED` with no ring classes added to scoreboard cards; hid `replay-standings` while the Finalization Breakdown Card is displayed (restored when clicking **Peek Board**).
  - `src/index.css` & `src/web/strings.ts`: added `challenge-draw` / `challenge-pop` animations with `prefers-reduced-motion: reduce` support and `currentTurnTag` / challenge overlay labels.
  - `tests/web/components.test.tsx`: extended `REPLAY-3 Patch v1.8` to verify gapless grid racks, current-turn highlight vs amber next-turn dot, floating challenge overlay targeting challenger → defender while keeping the emerald highlight on the latest turn player (`p2`) with no card ring on challenger (`p3`), and hiding/showing the scoreboard with the breakdown card & Peek Board toggle.
- Tests: `compile_applet`, `lint_applet` (`tsc --noEmit && eslint .`), and `npm test` (21 files, 234 tests) all passed.
- Deviations: None.

### 2027-01-01 Join-with-Link Pre-Join Room Check (`JOIN-CHECK-1`)

- Done:
  - `src/protocol/state.ts`: exported shared `RoomPublicInfo` interface (`code`, `phase`, `playerCount`, `maxPlayers`, `spectatorCount`, `maxSpectators`, `canJoinAsPlayer`, `canJoinAsSpectator`).
  - `src/server/rooms.ts` & `src/server/app.ts`: added `RoomManager.getRoomPublicInfo(codeRaw)` (strict `^[A-Z0-9]{4,12}$` validation, parameterized lookup, zero private fields returned) and rate-limited `GET /api/rooms/:code` (`60` req/min/IP, `Cache-Control: no-store` on `200`/`404`, `404` when missing or malformed). Kept `JOIN_ROOM` server validation authoritative.
  - `src/web/screens/RoomScreen.tsx`: cleared stale `actionError` on mount/code change, fetched `GET /api/rooms/:code` after session check, rendered checking state, **Room Not Found** (`room-not-found`), **Unable to Check Room** with **Retry** (`room-lookup-error`), or the **Pre-Join Modal** (`pre-join-modal`) with live phase/player-count context, auto-selecting Spectator and disabling Player when `!canJoinAsPlayer`, disabling Spectator when `!canJoinAsSpectator`, disabling Join Room when completely full, and falling back to `not_found` if `JOIN_ROOM` returns `ROOM_NOT_FOUND`.
  - `tests/server/protocol.test.ts` & `tests/web/components.test.tsx`: added server test for `GET /api/rooms/:code` (`404` missing/malformed, `200` lobby with privacy checks, `200` in-progress spectator fallback, `404` after deletion) and `RoomScreen` pre-join lookup tests (`404`, lobby, in-progress, completely full, network error + Retry).
  - `DECISIONS.md`: recorded `JOIN-CHECK-1`.
- Tests: `compile_applet`, `lint_applet` (`tsc --noEmit && eslint .`), and `npm test` (21 files, 234 tests) all passed.
- Deviations: None.

### 2027-01-01 GameWorkspace Top Banner & GameSidePanel Redesign

- Done:
  - `src/web/screens/GameWorkspace.tsx`: slimmed the top HUD into a thin single-row bar keeping player name (`<bdi>`), a prominent role pill (`Host` / `Player` / `Spectator` via `hud-role-badge`), compact turn status + `OVERTIME` pill, live `hud-active-timer`, and `HostBubbles`; removed the details chevron, collapsible lobby popover/inline block, Play/Board screen toggle, and `Early Ending` / `Out of tiles` buttons; synced all removed details and ref-backed actions into `appStore.ts` (`workspaceSidePanel` / `workspaceSidePanelActions`) with unmount cleanup.
  - `src/web/components/GameSidePanel.tsx`: redesigned with a pinned viewer header (name, role pill, Status, and Game Mode badges), scrollable body (**Display & Audio** with Play View / Board View switcher and 10s Audio Cue toggle, **Match Actions** with `Out of tiles` and `Early Ending`, and **Game Settings** card carrying `hud-lobby-settings`), and pinned **Exit to Lobby** / **Leave Room** footer.
  - `src/web/strings.ts`: renamed `Tile Distribution Mode` → `Game Mode`, `off` → `Score Tracker`, `manual` → `Score and Rack Tracker`, and `auto` → `Full Automated Game` (including `rackModeBadge` / `autoModeBadge`), and added `sidePanel` section labels.
  - `tests/web/components.test.tsx`: updated the 8 tests that previously clicked `Show details` or asserted the old banner/label layout to render `GameSidePanel` alongside `GameWorkspace` and verify the role badge, screen toggle, side panel actions/settings, and renamed Game Mode labels.
- Tests: `compile_applet`, `lint_applet` (`tsc --noEmit && eslint .`), and `npm test` (21 files, 232 tests) all passed.
- Deviations: None.

### 2027-01-01 Timer Mode Penalty Auto-Sync

- Done:
  - `src/web/screens/LobbyScreen.tsx`: updated both `cycleTimerMode` and the timer modal `Segmented` change handler so that toggling the timer mode to `'none'` (No Timer) automatically zeroes out `penaltyPerMinute` while remembering its last non-zero value, and toggling back to an active timer mode (`'chess'` or `'fixed'`) automatically restores the penalty value (matching the penalty palette toggle button behavior).
- Tests: `compile_applet`, `lint_applet` (`tsc --noEmit && eslint .`), and `npm test` (21 files, 232 tests) all passed.
- Deviations: None.

### 2027-01-01 LobbyScreen Challenge Points Stepper Polish

- Done:
  - `src/web/screens/LobbyScreen.tsx`: removed the empty `<Field label="">` wrapper and overlapping `+`/`-` input overlay in the 2×2 challenge point adjustment grid; merged `-`, numeric input (native spin buttons hidden), and `+` into a single gapless bordered container visible on all viewports; kept `-`/`+` strictly disabled at `0` and `99` (`LIMITS.challengePoints.max`); replaced the overlay character with a compact `+ Bonus` / `− Penalty` badge above each stepper; and colored positive non-zero values green, negative non-zero values red, and zero neutral slate.
- Tests: `compile_applet`, `lint_applet` (`tsc --noEmit && eslint .`), and `npm test` (21 files, 232 tests) all passed.
- Deviations: None.

### 2026-12-31 / 2027-01-01 Join-with-Link Pre-Join Modal

- Done:
  - `src/web/screens/RoomScreen.tsx`: replaced the fallback redirect with an informative, authoritative **Pre-Join Modal** (`data-testid="pre-join-modal"`) whenever users visit `/r/:code` without an active session token. It prompts for display name and role (Player vs Spectator) with real-time error handling and a direct join action that securely initializes the room session.
- Tests: `compile_applet`, `lint_applet` (`tsc --noEmit && eslint .`), and `npm test` (21 files, 232 tests) all passed.
- Deviations: None.

### 2026-12-31 LobbyScreen & GameWorkspace UI Refinements

- Done:
  - `src/web/screens/LobbyScreen.tsx` & `src/web/strings.ts`: rearranged the challenge point adjustment grid to **Successful / Failed** (swapping the Challenged row fields in both the Rules modal and the Challenge Verdict palette cell), added mobile `-` / `+` stepper buttons (`sm:hidden`) on all four point fields, added Turn burn tick boxes below both negative fields in the Rules modal (Challenger failed wired to `validChallengerBurn`; Challenged successful locked `checked` and `disabled`), made the Penalty palette icon toggle `penaltyPerMinute` between `0` and its last non-zero value (default `10`), and separated **Copy Code** (copies `roomCode` only) from **Copy Join Link** (keeps full URL).
  - `src/web/screens/GameWorkspace.tsx`, `src/web/components/LogDrawer.tsx`, `src/web/components/MoveHistory.tsx`, `src/web/components/Board.tsx`: updated horizontal swipe handling with capture-phase pointer + touch fallback and explicit `touch-pan-y` scroll containers so swiping works across both the non-zoomed board and `LogDrawer` (including its scrollable log list and backdrop) without interfering with vertical scroll or zoomed-board panning; expanded the collapsible `hud-lobby-settings` banner to display full tile set, timer/forfeit, overtime warning, scoreless turn limit, and word/challenge rule details.
- Tests: `compile_applet` (`vite build`), `lint_applet` (`tsc --noEmit && eslint .`), and `npm test` (21 files, 232 tests) all passed.
- Deviations: None. Join with link (`/r/:code`) held pending follow-up discussion.

### 2026-12-31 Patch v1.8: Replay UX Enhancement (`REPLAY-2`)

- Done:
  - `SPEC.md`, `DECISIONS.md` (`REPLAY-2`), & `patch.v1.8.md`: specified finished-game full replay reveal (unredacted `bagOrder`, `nextBagOrder`, draws, and rack edits once `game.status === 'finished'` while keeping active/unfinished games redacted), minimal scoreboard micro-racks, static non-live timer logs in the event banner and timeline, Board-area Finalization Breakdown Card with `"Peek Board"` toggle, and Who/What/How clarity for challenge & endgame events.
  - `src/engine/` (`rack.ts`, `replay.ts`): updated `projectGameStateForViewer` and `parseExportedGameJson` / `buildReplayTimeline` to preserve full event secrets and `allRacks` for finished games; added `ReplayTimeLog`, `racksSnapshot`, `finalizationBreakdown` (with legacy pre-`ENDGAME_ADJUSTMENTS` fallback reconstruction), and enriched `howSummary` banners for challenge and endgame events.
  - `src/web/` (`gameHistoryCache.ts`, `ResultsView.tsx`, `ReplayHistoryCard.tsx`, `strings.ts`, `ReplayScreen.tsx`): preserved unredacted finished matches on archive, export, and replay launch; added single-row scoreboard micro-racks (`<bdi>`, `dir`-aware), frozen match/turn/bank timer logs in banner and timeline rows, Who/What/How challenge & endgame summaries, and a 2–4 player Finalization Breakdown Card in the Board stage with `"Peek Board"` / `"View Breakdown"` toggle that auto-resets on step navigation.
  - `tests/` (`tests/engine/rack.test.ts`, `tests/engine/replay.test.ts`, `tests/server/protocol.test.ts`, `tests/web/components.test.tsx`): verified active-game redaction vs finished-game replay reveal, unredacted `auto` & `manual` racks across steps, static time logs, legacy & modern 4-player finalization breakdowns, Peek Board toggles, and challenge/endgame banner clarity.
- Tests: `npm run lint` (`tsc --noEmit && eslint .`), `npm test` (21 files, 232 tests), and `npm run build` (`vite build`) all passed.
- Deviations: None.

### 2026-12-30 Full Audit Remediation, Lobby Presets & UI Alignment (`AUDIT-1`)

- Done:
  - `SPEC.md` & `DECISIONS.md` (`AUDIT-1`): reconciled Lobby Preset rules (`overtimeWarning`, `maxOvertimeSeconds`, and `*PerWord` flags governed by presets while preserving `OFFICIAL_PRESET.rules.timer.penaltyPerMinute = 0`), merged Tile Set & Dictionary lobby modal, `Other Settings` placement for advanced challenge options, removal of preview routes and CSV export, removal of `44px` minimum target rule and unused `Hide/Show dock` toggle, and distinct `Forfeited` vs `Abandoned` UI/replay indicators.
  - `src/engine/` (`lobbyRules.ts`, `events.ts`, `replay.ts`): updated `LobbyPreset` definitions and `applyPreset`/`detectLobbyPreset` to wire `overtimeWarning`, `maxOvertimeSeconds`, and `*PerWord` flags; validated `wordValids.length === pending.words.length` in `resolveManualChallengeCommand`; added distinct forfeit vs abandon replay event banners in `buildReplayTimeline`.
  - `src/App.tsx` & `src/web/` (`strings.ts`, `LobbyScreen.tsx`, `GameWorkspace.tsx`, `LocalGameScreen.tsx`, `appStore.ts`, `Board.tsx`, `RackDock.tsx`, `Scoreboard.tsx`, `MoveHistoryItem.tsx`, `LogDrawer.tsx`, `AdjustMoveModal.tsx`, `EndingView.tsx`, `ResultsView.tsx`, `ReplayHistoryCard.tsx`): deleted `/preview`, `/preview2`, and `previewFixture.ts`; deprecated and removed CSV export; rendered `Forfeited` vs `Abandoned` badges/history items and `ResultsView` per-player `getResultTime` labels; fixed layout sizing, modal tabs, double-click zoom, `floating-entry-dock` action routing, `LogDrawer` edge trigger, and `aria-label` on the `ReplayHistoryCard` file input.
  - `tests/`: fixed TypeScript errors in `tests/engine/challenge.test.ts`, `tests/engine/lobbyRules.test.ts`, and `tests/web/components.test.tsx`; aligned `tests/web/challenge.test.tsx` and `tests/web/components.test.tsx` with updated UI/protocol behavior; added component tests verifying `Forfeited` vs `Abandoned` cues and `ResultsView` time/overtime display.
- Tests: `npm run lint` (`tsc --noEmit && eslint .`), `npm test` (21 files, 228 tests), and `npm run build` (`vite build`) all passed.
- Deviations: None (`GameWorkspace.tsx` Out of Tiles hover style and `OFFICIAL_PRESET.rules.timer.penaltyPerMinute = 0` preserved per user instruction).

### 2026-12-30 Patch 1.0: Overtime Forfeit (`D25`), Per-Word Challenges (`CHAL-3`), Dev Server & `SPEC.md` Optimization (`FORFEIT-CHAL-1`)

- Done:
  - `SPEC.md` & `DECISIONS.md` (`FORFEIT-CHAL-1`): specified `maxOvertimeSeconds` (default `300s`, `0` disables), tick-based forfeit via non-undoable `ABANDON { forfeit: true }`, persistent `forfeitedPlayerIds`, forfeit-tier endgame ranking, immediate auto-finalize when `<= 1` active player remains, `wordIndices` selection, per-rule `*PerWord` point multipliers summing mixed valid/invalid counts via `computeChallengeDeltas`, and Host manual per-word `wordValids` toggles; fixed duplicate headers/broken TOC and reconciled `D5` / `CHAL-3` contracts for AI-agent and human readability.
  - `src/engine/` (`dictionary.ts`, `events.ts`, `lobbyRules.ts`, `timer.ts`, `endgame.ts`, `reducer.ts`, `types.ts`): implemented `hasHitOvertimeDeadline`, forfeit ranking tier in `computeEndgameRanking`, `computeChallengeDeltas`, `wordIndices` slicing/validation in `raiseChallengeCommand`, `wordValids` handling in `resolveManualChallengeCommand`, and `setMaxOvertimeSeconds` / `toggleRulePerWord` in `lobbyRules.ts`.
  - `src/protocol/intents.ts`: added `maxOvertimeSeconds` (default `300`), `*PerWord` rule booleans, `wordIndices` on `RAISE_CHALLENGE`, and `wordValids` on `RESOLVE_MANUAL_CHALLENGE`.
  - `src/server/` (`rooms.ts`, `socket.ts`, `app.ts`): added 1s interval calling `RoomManager.checkOvertimeForfeits()` with immediate auto-finalize when `<= 1` active player remains, broadcast updates, and forwarded `wordIndices`/`wordValids`.
  - `src/web/` (`ChallengeControls.tsx`, `EndingView.tsx`, `GameWorkspace.tsx`, `LocalGameScreen.tsx`, `RoomScreen.tsx`, `LobbyScreen.tsx`, `appStore.ts`, `strings.ts`): added word selector checkboxes and Host manual per-word `Valid`/`Invalid` toggles in `ChallengeControls` (always opening word picker in both `GameWorkspace` and `EndingView`), `maxOvertimeSeconds` & `/word` rule toggles in `LobbyScreen`, and 500ms `checkLocalOvertimeForfeit()` auto-finalize loop in `LocalGameScreen` / `appStore.ts`.
  - `tests/`: added/updated engine (`timer.test.ts`, `endgame.test.ts`, `challenge.test.ts`, `lobbyRules.test.ts`), server (`challenge.test.ts`, `persistence.test.ts`), and web (`challenge.test.tsx`) tests covering overtime deadlines, forfeit tiers, auto-finalize, per-word mixed deltas, and Host manual per-word toggles. Fixed `events.ts` syntax issue preventing dev server boot and verified live server on port 3000.
- Tests: All server tests (`persistence`, `challenge`, `tilesets`, `protocol` — 4 files, 27 tests), Patch 1.0 engine tests (`timer`, `endgame`, `challenge`, `lobbyRules` — 4 files, 50 tests), `vite build` (`compile_applet`), and dev server HTTP `/` & `/api/health` checks pass. (Pre-existing upstream failures in unmodified `rack`/`reducer`/`replay`/`components.test.tsx` and pre-existing `LobbyScreen`/`EndingView`/`GameWorkspace` lint/TS issues left untouched per user instruction.)
- Deviations: None.

### 2026-12-09 Scroll-Free Mobile ReplayScreen Layout & LogDrawer (`REPLAY-3`)

- Done:
  - `src/App.tsx`: updated viewport lock condition (`isReplay = location.pathname.startsWith('/replay')`) so that `/replay` uses `fixed inset-0 h-dvh overflow-hidden overscroll-none` matching `GameWorkspace.tsx`.
  - `src/web/screens/ReplayScreen.tsx`:
    - Reworked into a 100% scroll-free arena on mobile devices (`h-full w-full max-w-7xl mx-auto flex flex-col overflow-hidden p-1.5 sm:p-2 lg:p-3 text-slate-900 select-none`).
    - Built ultra-compact, icon-only header (`h-9 sm:h-10 shrink-0`) minimizing horizontal and vertical space, with accessible icon navigation (`ArrowLeft` back to results/replays, `DoorOpen` back to lobby, `Home` back to home), minimal title, `FileUp` JSON upload, and `History` switch match button.
    - Pinned prominent Standings strip directly above the board (`shrink-0 overflow-x-auto scrollbar-none mb-1`) with color chips, player names, rank badges, delta indicators, and active turn highlights.
    - Integrated `<Board fitStage />` stage with flex-1 dynamic shrinking inside the viewport box with zero page scrolling.
    - Pinned prominent Event Notification Banner directly above the bottom compact transport dock.
    - Built compact bottom transport dock containing scrubber slider, step counter, and tiny `ListOrdered` timeline toggle button on Row 1, and transport controls (`SkipBack`, `ChevronLeft`, `Play`/`Pause`, `ChevronRight`, `SkipForward`, `1x`/`2x`) on Row 2.
    - Built mobile `LogDrawer` (`role="dialog"` slide-out sheet) with backdrop, close button, and clickable step buttons that navigate directly to any event and close the drawer.
    - Preserved 12-column desktop split (`lg:col-span-8` arena and `lg:col-span-4` persistent chronological events list).
  - `tests/web/components.test.tsx`: added unit test `REPLAY-2 Mobile Scroll-Free Layout` verifying compact icon header, prominent standings, fitStage board, banner above dock, and mobile LogDrawer open/close/jump navigation.
- Tests: `npm run lint` (`tsc --noEmit && eslint .`), `npm test` (21 files, 216 tests), and `npm run build` (`vite build`) passed.
- Deviations: None.

### 2026-12-09 In-Card Replay History & Direct Arena Launch (`REPLAY-2`)

- Done:
  - `src/web/screens/ReplayHistoryCard.tsx`: built modular, self-contained `ReplayHistoryCard` embedded inside `HomeScreen` Card 5 featuring JSON file dropzone / browse picker, inline error handling, scrollable browser-saved match list with winner & score metadata, instant JSON export download, entry deletion, and direct launch into `ReplayScreen` arena.
  - `src/web/screens/HomeScreen.tsx`: embedded `ReplayHistoryCard` into Card 5 and synced mobile navigation.
  - `src/web/screens/ResultsView.tsx`: configured `Replay Game` to launch `ReplayScreen` directly with game state, return path to results, and lobby path.
  - `src/web/screens/ReplayScreen.tsx`: updated header to provide multi-option back navigation (`Back to Results`, `Back to Lobby`, `Back to Replays`, and `Back to Home`).
  - `tests/web/components.test.tsx`: added unit and integration tests verifying `ReplayHistoryCard` in-card dropzone/import/export/delete interactions and `ResultsView` direct arena launch with return navigation options.
- Tests: `npm run lint` (`tsc --noEmit && eslint .`), `npm test` (21 files, 215 tests), and `npm run build` (`vite build`) passed.
- Deviations: None.

### 2026-12-09 Simple History Replayer from Exported Files & Browser Archive (`REPLAY-1`)

- Done:
  - `SPEC.md` (§§9.3, 10.1, 10.5) & `DECISIONS.md` (`REPLAY-1`): specified `/replay`, browser-saved finished game archive (`scrabble.gameHistory.v1`, 15-game LRU cap), JSON export parsing with `auto`-mode redacted bag leftover/ranking preservation, full chronological stepping including `UNDO`/retractions/host overrides with prominent per-event banners, transport controls (`First`, `Prev`, `Play`/`Pause`, `Next`, `Last`, `1x`/`2x`, scrubber, keyboard shortcuts), and entry points on `HomeScreen` and `ResultsView`.
  - `src/engine/replay.ts` & `src/engine/index.ts`: implemented pure `parseExportedGameJson` and `buildReplayTimeline` precomputing `ReplayStep[0..N]`, score deltas, highlighted board coordinates, and `ReplayEventBanner` metadata (`isUndoneLater`, `isRetractedLater`, `isHostOverride`, RTL/LTR word telemetry).
  - `src/web/gameHistoryCache.ts` & `src/web/store/appStore.ts`: implemented deduplicated 15-game browser history archive and auto-archived finished Multi-Device and Single-Device games upon reaching `'finished'`.
  - `src/web/screens/ReplayScreen.tsx`, `src/web/screens/HomeScreen.tsx`, `src/web/screens/ResultsView.tsx`, `src/web/strings.ts`, `src/App.tsx`: built `ReplayScreen` (drag-and-drop/file `.json` loader + inline error alert + saved archive picker + prominent `replay-event-banner` + non-interactive `Board` + transport/scrubber + live standings deltas + clickable chronological event list) and wired `/replay` launchers from `HomeScreen` and `ResultsView`.
  - `tests/engine/replay.test.ts` & `tests/web/components.test.tsx`: added unit tests for JSON parsing, full multi-event replay timelines, bag-stripped `'auto'` exports, `gameHistoryCache` LRU/deduplication, `HomeScreen`/`ResultsView` `/replay` navigation, and `ReplayScreen` transport/upload/banner interactions.
- Tests: `npm run lint` (`tsc --noEmit && eslint .`), `npm test` (21 files, 214 tests), and `npm run build` (`vite build`) passed.
- Deviations: None.

### 2026-12-09 Active-Game Exit to Lobby, Minimal Side Panel, Leave Room & Anti-Peek Session Trap (`LEAVE-1`)

- Done:
  - `SPEC.md` (§§4.4, 9.3, 10.1, 10.2, 11.2) & `DECISIONS.md` (`LEAVE-1`): documented host active-game `Exit to Lobby` (`BACK_TO_LOBBY` across active/ending/finished states), `GameSidePanel` removal of outward navigation links, `LEAVE_ROOM` with player seat abandonment (`ABANDON` event, auto-skipped turns without incrementing `consecutiveScoreless`, host handoff, empty room cleanup), and anti-peek session trap redirects with auto-rejoin.
  - `src/engine/` (`types.ts`, `reducer.ts`, `events.ts`, `dictionary.ts`): added `ABANDON` event & `abandonedPlayerIds`, auto-skipping abandoned seats in `advanceTurnWithBurns` without incrementing `consecutiveScoreless`, clearing queued turn burns on abandoned seats, excluding abandoned seats from `getEligibleChallengerIds`, and keeping `ABANDON` non-undoable.
  - `src/protocol/intents.ts`, `src/server/rooms.ts`, `src/server/socket.ts`: added `LEAVE_ROOM` intent; expanded host `BACK_TO_LOBBY` to active/paused/ending games; implemented transactional `LEAVE_ROOM` handler (empty room deletion, host handoff + `localPlayers` controller transfer, `ABANDON` emission for active seats, active `earlyEndingVote` update/resolution, session invalidation, and socket detachment).
  - `src/web/` (`App.tsx`, `GameSidePanel.tsx`, `GameWorkspace.tsx`, `LobbyScreen.tsx`, `Scoreboard.tsx`, `EndingView.tsx`, `MoveHistory.tsx`, `ResultsView.tsx`, `appStore.ts`, `socketClient.ts`, `strings.ts`): added `SessionTrapGuard` redirecting `/`, `/tilesets*`, and `/dictionaries` to active `/r/:code` or unfinished `/single`; stripped outward navigation links from `GameSidePanel` leaving only `Settings` (`10s Audio Cue` toggle), Host `Exit to Lobby`, and Multi-Device `Leave Room` (both with `ConfirmDialog`); rendered `Abandoned` non-hue badges in `Scoreboard` / `EndingView` and `ABANDON` entries in `MoveHistory` / CSV export.
  - `tests/` (`engine/reducer.test.ts`, `server/protocol.test.ts`, `web/components.test.tsx`): updated `PARITY-1` test and added `LEAVE-1` unit, server protocol, and UI integration tests (`GameSidePanel`, `Scoreboard` badge, `SessionTrapGuard`).
- Tests: `npm run lint` (`tsc --noEmit && eslint .`), `npm test` (20 files, 208 tests), and `npm run build` (`vite build`) passed.
- Deviations: None.

### 2026-12-08 Play View Patch: Cumulative Negative Timer, Floating OSK/Rack Dock & Container-Scaled Board Tiles

- Done:
  - `SPEC.md` (§8.2): documented that negative overtime clocks count upward cumulatively across turns (`-totalOvertime`) alongside cumulative penalties, and remain visible between exhausted chess turns.
  - `src/web/components/TimerDisplay.tsx`: updated negative clock computation (`displaySeconds = totalOvertime > 0 && remaining <= 0 ? -totalOvertime : remaining`) and overtime highlighting (`(isActiveOrPausedTurn && turnOvertime > 0) || displaySeconds < 0`) so Fixed and Chess overtime clocks track cumulative overtime alongside `(-N pts)`.
  - `src/web/screens/GameWorkspace.tsx` & `src/web/strings.ts`: converted the mobile (`< lg`) Play View entry dock (`TilePalette` / `RackDock` / `MovePreview` / privacy curtain) into a floating bottom overlay (`max-lg:absolute` with pass-through gutters and collapsible `Hide tiles` / `Show tiles` toggle) so it no longer shrinks board space vertically; ensured inactive HUD exhausted Chess clocks render in red.
  - `src/web/components/Board.tsx`: added `@container` on the 15×15 `[role="grid"]` board and scaled tile symbols (`4cqw` / `3cqw` for multi-char), point values (`1.55cqw`), cursor arrows (`3.4cqw`), center star (`3.2cqw`), and premium labels (`1.85cqw`) proportionally with board size in normal and zoomed modes, with `justify-start lg:justify-center` in Play View.
  - `tests/web/components.test.tsx`: updated `TimerDisplay` cumulative overtime assertions (Fixed active/paused and Chess inactive/active) and added tests for the floating mobile entry dock toggle and `@container` `cqw` font scaling.
- Tests: `npm run lint`, full `npx vitest run` suite (20 files, 203 tests), and `compile_applet` / `lint_applet` passed.
- Deviations: None.

### 2026-12-07 HomeScreen Rejoin Label & Viewport Lock, Early Ending Fix, and Scroll-Free LobbyScreen Palette Hub (NAV-2)

- Done:
  - `SPEC.md` (§§10.1, 15.1) & `DECISIONS.md` (`NAV-2`): documented the `HomeScreen` Single-Device active-game rejoin button label, viewport lock/overscroll elimination on mobile, keeping Challenge in all modes, and reworking `LobbyScreen` into a scroll-free (`100dvh`) palette-and-modal configuration hub with standalone Distribution/Tile Set/Dictionary controls and scoped Lobby Presets (`Official`, `Casual`, `Custom`).
  - `index.html`, `src/index.css`, `src/App.tsx`: added `interactive-widget=resizes-visual` to `<meta name="viewport">`, set `overscroll-behavior: none`, locked viewport on `/lobby/*` & `/local/lobby`, and anchored the root container with `fixed inset-0 h-dvh overflow-hidden overscroll-none`.
  - `src/web/screens/HomeScreen.tsx` & `src/web/strings.ts`: displayed `"Rejoin active game (X players • Turn N)"` on the Single-Device launcher when an unfinished local game exists, preserved the `bg-amber-100` wrapper, and fixed inverted `isActive` card highlight styling.
  - `src/engine/lobbyRules.ts`: added `selectDictionary()`, decoupled `LobbyRules` / `applyPreset()` / `detectLobbyPreset()` from `distributionMode`, `tileSet`, and `dictionaryId`, and handled unavailable-dictionary fallback cleanly (`judgeMode: 'manual'`, cancelling `Official` to `custom`).
  - `src/web/screens/LobbyScreen.tsx`: replaced all scrollable setting sections with a compact non-scrolling configuration hub (`100dvh`) featuring a prominent standalone Distribution tile (`<Scroll />` / `<Gamepad2 />` icon toggle `off ↔ auto` + `with rack` checkbox `off ↔ manual`), combined Tile Set and Dictionary palette, a `Lobby Preset` border legend (`Official`, `Casual`, `Custom`) with 5 child palettes (Timer, Scoreless, Word Rules cycling `free ↔ valid_only ↔ challenge`, Who, When), greyed styling for off/unavailable palettes while keeping Off controls interactive, compact mobile room invite strip, desktop QR/Members column, pinned `Start Game` footer, and five `Popup` modals (`tileset`, `dictionary`, `timer`, `rules` including `Free`, `members`).
  - `src/web/screens/GameWorkspace.tsx`: guarded the timer/ending action row with `(game.settings.timer.mode !== 'none' || showEarlyEndingButton)` so `Early Ending` remains accessible when timers are disabled.
  - `tests/engine/lobbyRules.test.ts`, `tests/web/components.test.tsx`, `tests/web/challenge.test.tsx`: added/updated tests covering scoped presets, unavailable-dictionary fallback, Distribution mode toggles, modal-based settings flows, and `HomeScreen` rejoin label.
- Tests: `npm run lint`, full `npx vitest run` suite, and `npm run build` / `lint_applet` all passed.
- Deviations: None.

### 2026-12-06 TopBar Deprecation, Unified Scroll-Free Card-Screens & Bottom Icon-Grid Nav (NAV-1)

- Done:
  - `DECISIONS.md` & `SPEC.md` §10.1: documented `TopBar` removal, 4-card zero-scroll hub on `/`, embedding `TileSetsLibraryScreen` and `DictionariesScreen` directly as self-contained scroll-free card components, routing `/tilesets` and `/dictionaries` to `HomeScreen` card focus, and 4-column bottom icon-grid navigation bar hidden on desktop (`lg:hidden`).
  - `src/web/components/TopBar.tsx`: deleted / deprecated across codebase (`-65` lines).
  - `src/App.tsx`: removed `TopBar`, expanded `lockViewport` across `/`, `/tilesets`, `/dictionaries`, routed `/tilesets` and `/dictionaries` directly to `<HomeScreen initialCard=... />`, and preserved `/tilesets/new` & `/tilesets/:id` editor routes.
  - `src/web/screens/DictionariesScreen.tsx`: redesigned in place into a scroll-free wooden/moss card (`h-full min-h-0 flex flex-col justify-between overflow-hidden`) with inline Quick Word Checker accordion, scroll-contained Word Lists accordion, and portaled Upload/Test dialogs (`createPortal(..., document.body)`).
  - `src/web/screens/TileSetsScreen.tsx`: redesigned `TileSetsLibraryScreen` into a scroll-free wooden/moss card component with scroll-contained list of letter distributions, `Import JSON`, `New Tile Set`, `Duplicate`, `Export JSON`, conditional `Use in Room`, and portaled `Delete` confirmation dialog; preserved `TileSetEditorScreen` with its `/tilesets` back link.
  - `src/web/screens/HomeScreen.tsx`: refactored into a thin 4-card hub shell (`Play / Host`, `Join Room`, `<TileSetsLibraryScreen />`, `<DictionariesScreen />`) with Scrabble carved letter-rack header, `<PWAInstallButton />`, `Rejoin`, horizontal snap carousel on mobile, 4-column grid on desktop, and 4-column bottom icon-grid nav bar hidden on desktop (`lg:hidden`).
  - `src/web/strings.ts`: added `navGridPlay`, `navGridJoin`, `navGridTileSets`, `navGridDictionaries`.
  - `tests/web/components.test.tsx` & `tests/web/challenge.test.tsx`: updated tests for bottom icon navigation and scroll-free card integration.
- Tests: All 20 Vitest test suites (199 tests) passed (`npx vitest run`).
- Deviations: None.

### 2026-12-06 HomeScreen Zero-Scroll Swipeable Card Carousel & Scrabble Tile-Rack UI

- Done:
  - `src/web/screens/HomeScreen.tsx`: redesigned the home screen with a true game-like mobile experience featuring horizontal swipeable card carousel, tile-rack style action tiles (Scrabble carved letter tiles with point values), wooden brown and moss green theme (`#24170f` wood background, `#382518` warm wooden card containers, `emerald-800` moss green action buttons), and strict viewport containment (`h-full w-full overflow-hidden`) guaranteeing zero scrolling on both phones and desktops.
- Tests: All 199 unit and component tests passed successfully (`npx vitest run`), along with clean TypeScript compilation and ESLint linting (`compile_applet` and `lint_applet`).
- Deviations: None.

### 2026-12-06 HomeScreen Game-Like Dashboard & Wooden Brown / Moss Green Theme Redesign

- Done:
  - `src/web/screens/HomeScreen.tsx`: redesigned the home screen with a game-like UI, viewport-locked non-scrolling layout (`h-full w-full overflow-hidden`), wooden brown and moss green palette (`#2b1b11` wood background, `#382518` warm wood panels, moss green `emerald-800` action buttons and accents), compact dashboard layout with quick action cards, and widescreen wooden `SidePanel` navigation (while retaining `TopBar` on phones).
  - `src/App.tsx`, `src/web/components/TopBar.tsx`, `tests/web/components.test.tsx`, `tests/web/challenge.test.tsx`: supported responsive widescreen SidePanel navigation vs mobile TopBar, locked viewport on root, and updated component tests.
- Tests: All 199 unit and component tests passed successfully (`npx vitest run`), along with clean TypeScript compilation and ESLint linting (`compile_applet` and `lint_applet`).
- Deviations: None.

### 2026-12-06 Lobby UI Patch: Score Tracker / Full Game Toggle, Rack On/Off & Theme Switching

- Done:
  - `src/web/strings.ts`: added `modeScoreTracker`, `modeFullGame`, `rackToggleLabel`, `rackOn`, `rackOff`, and summary distribution labels (`summaryScoreTrackerRackOff`, `summaryScoreTrackerRackOn`, `summaryFullGame`).
  - `src/web/screens/LobbyScreen.tsx`: added active tile distribution summary (`Score Tracker · Manual (Rack Off)` / `Score Tracker · Manual (Rack On)` / `Full Game · Auto Deal`) to the sticky Lobby summary pill; replaced the tile distribution `<select>` with a 2-option `Score Tracker` / `Full Game` toggle switch plus a conditional `Rack` `Off` / `On` toggle rendered only when `Score Tracker` is selected; dynamically switched the whole Lobby color theme (`amber` for Score Tracker vs `emerald` for Full Game) via `LobbyThemeContext` without modifying game logic or refactoring declarations.
- Tests: Updated `tests/web/components.test.tsx` Lobby distribution mode assertions to verify the 2-option toggle, conditional Rack On/Off toggle, summary distribution text, and `data-lobby-theme` switching.
- Deviations: None.

### 2026-12-06 Dictionary Fetch, Cache Poisoning & Mode Validation Fixes

- Done:
  - `src/web/dictionaryStore.ts`: fixed `loadBuiltInWespaWords()` double-decompression crash when Vite/Express serves `/dictionaries/builtin-en-wespa.txt.gz` with `Content-Encoding: gzip` (inspects gzip magic bytes `0x1f 0x8b` before invoking `DecompressionStream`), deduplicated concurrent loads, populated `parsedWordsMemoryCache` on load, removed 114-word fallback stub poisoning from IndexedDB and `getCachedDictionaryWords()`, added HTML/truncated-asset guards and self-healing for previously poisoned IndexedDB entries, and preserved small test-seeded dictionaries via `seededTestDictionaryIds`.
  - `src/web/store/appStore.ts`, `src/web/screens/LocalGameScreen.tsx`: preloaded active dictionaries (`loadDictionaryWordsForLocalJudge`) on local game/lobby initialization and awaited load before `localPlayMove` when `strictReject` is active.
  - `src/web/screens/LobbyScreen.tsx`: scoped `dictionaryOptions` to `listOfflineDictionaries()` in Single-Device mode and `listServerDictionaries()` (with built-in WESPA fallback) in Multi-Device mode.
  - `public/sw.js`: bumped cache to `scrabble-keeper-v4`, pruned older caches on activate, and returned `Response.error()` instead of `undefined` on offline cache misses.
- Tests: Added `dictionaryStore` + Single-Device Valid-only/Challenge & Multi-Device Lobby scoping regression tests in `tests/web/challenge.test.tsx` (both new tests pass, `tests/server/challenge.test.ts` passes, `tests/engine/` and `tests/web/noticeSlot.test.tsx` pass; pre-existing external `LobbyScreen.tsx` `POINT_ROWS`/`pointInput`/`Segmented` lint/TS errors and `rulesMatrixTitle` test assertion untouched).
- Deviations: None (`SPEC.md` §11.3 kept intact: `/api/dictionaries` continues to return metadata summaries only).

### 2026-12-05 HUD Player Label & Collapsible Lobby Settings (`SPEC.md` §10.2)

- Done:
  - `SPEC.md` §10.2, `src/web/strings.ts`, `src/web/screens/GameWorkspace.tsx`: changed the HUD top banner identity label from `"Signed in as:"` to visible `"Player:"` directly before the viewer's name, and restored active lobby setting details (Tile Set, Timer, Scoreless Limit, and Word/Challenge Rules summary) inside the collapsible HUD details section (`hud-lobby-settings`) across Play popover and Board view.
- Tests: Updated `tests/web/components.test.tsx`; ran targeted Vitest suites, ESLint on modified files, and Vite build (`compile_applet`).
- Deviations: None.

### 2026-12-05 Centralized Gameplay Notice Slot (`SPEC.md` §10.2a / `NOTIF-1`)

- Done:
  - `SPEC.md` §10.2a & `DECISIONS.md` (`NOTIF-1`): documented fixed `44px` Notice Slot directly under HUD across mobile, desktop Play/Board, and remote waiting views, 8-tier priority waterfall (`Connection` → `Pending challenge` → `Action error` → `Paused` → `Open challenge window` → `Scoreless limit` → `Latest announced event` → viewer-aware `Idle`), strict `"You"` pronoun rule, un-announced event filtering, `MovePreview` retention in the Play View dock, and Verdict modal removal.
  - `src/engine/notice.ts`, `src/engine/index.ts`: implemented pure `resolveNotice` and `getChallengeRemainingSeconds` (zero browser/Node I/O, injected `nowMs`).
  - `src/web/components/NoticeSlot.tsx`, `src/web/strings.ts`, `src/web/components/ChallengeControls.tsx`, `src/web/screens/GameWorkspace.tsx`: built fixed `44px` `NoticeSlot` with semantic icons, `<bdi>` + RTL `dir`, `tabular-nums`, single trailing action slot (`Dismiss`, `Resume`, `Challenge`, `End game`), removed the five top banners and Challenge Verdict modal, and rendered `NoticeSlot` directly beneath HUD in all HUD placements.
- Tests: Added `tests/engine/notice.test.ts` and `tests/web/noticeSlot.test.tsx`, and updated `tests/web/challenge.test.tsx`; verified via `npm run lint`, `npm test`, and `npm run build`.
- Deviations: None (`MovePreview` retained in §10.1 dock and Verdict modal removed per user confirmation; `Paused` placed above `Open challenge window` per approved plan).

### 2026-12-05 Multi-Device Host Role Switch & Valid-Only (`strictReject`) Fixes

- Done:
  - `src/web/screens/LobbyScreen.tsx`: allowed `onSetMemberRole` (`Make Player` / `Make Spectator`) on the host's own member row in Multi-Device Lobby while keeping `Make Host` and `Kick` restricted to other members.
  - `src/protocol/intents.ts`: added `strictReject: z.boolean().optional()` to `ChallengeSettingsSchema` so `UPDATE_SETTINGS` does not strip Valid-only mode on the server.
  - `src/server/rooms.ts`: updated `UPDATE_SETTINGS` and `START_GAME` dictionary checks to cover `strictReject` as well as `enabled`, and updated `PLAY_MOVE` to pass server `dictionaryWords` into `playMoveCommand` when `strictReject` is active.
- Tests: Added Multi-Device host self-role toggle test in `tests/web/challenge.test.tsx` and Multi-Device `strictReject` protocol/gameplay integration test in `tests/server/challenge.test.ts`; verified `npm run lint`, `npm test`, and `npm run build`.
- Deviations: None.

### 2026-12-05 Surgical Bug Fixes — LobbyScreen & Pure Lobby Rules Engine

- Done:
  - Extracted pure lobby rules and calculations into `src/engine/lobbyRules.ts` with comprehensive unit test suite in `tests/engine/lobbyRules.test.ts` (21 tests).
  - Resolved C1 (dictionary reconciliation after async loading), C2 (challenge mode without available dictionary), C3 (judge-mode switching and Valid Only mode), C4 (settings update race conditions / draft input buffering), and C5 (invalid dictionary selection fallback).
  - Resolved O1 & O2 (local player error handling), O3 (DraftInput synchronization without stale overwrites), and O4 & O5 (clipboard error handling and unmount cleanup).
  - Resolved `rulesModeLabel` separation in `src/web/strings.ts` and `LobbyScreen.tsx` to eliminate duplicated accessible labels in "Challenge Rules".
- Tests: Added `tests/engine/lobbyRules.test.ts` (21 tests); all 18 Vitest test suites (183 tests) pass (`npm test`), TypeScript and ESLint pass cleanly (`npm run lint`), and production build compiles cleanly (`npm run build`).
- Deviations: None.

### 2026-12-04 Lobby Settings UI Rework, Top-Level Tournament/Custom Presets & Strict Submit Rejection (`CHAL-2`)

- Done:
  - `SPEC.md` §15.1 & `DECISIONS.md` (`CHAL-2`): documented top-level Lobby Preset header selector (`Official Tournament` vs `Custom`), strict word submit rejection (`strictReject`), separated dictionary/challenge sub-cards, and automatic fallback from Tournament to Custom when any setting diverges.
  - `src/engine/` (`types.ts`, `dictionary.ts`, `placement.ts`, `events.ts`, `reducer.ts`): added `strictReject?: boolean` to `ChallengeSettings`, exported `OFFICIAL_TOURNAMENT_CHALLENGE_SETTINGS`, updated `normalizeChallengeSettings` to disable post-play challenges when strict reject is enabled, added `INVALID_WORD` to `MoveErrorCode` and `MOVE_ERROR_MESSAGES`, updated `playMoveCommand` to strictly reject unverified words on submit when strict reject is active, and prevented opening challenge windows on moves.
  - `src/server/` (`rooms.ts`): re-validated dictionaries, passed `strictReject` and `lobbyPreset` through `UPDATE_SETTINGS`, `START_GAME`, and strictly validated words in `PLAY_MOVE`.
  - `src/web/` (`dictionaryStore.ts`, `store/appStore.ts`, `screens/LocalGameScreen.tsx`, `screens/LobbyScreen.tsx`, `strings.ts`): added synchronous `getCachedDictionaryWords` so `localPlayMove` remains synchronous while rejecting invalid words when strict reject is active; redesigned `LobbyScreen` settings into a soft emerald container (`bg-emerald-50/60`) with green pressable buttons (`bg-emerald-800 hover:bg-emerald-700 text-white`) and white fields/dropdowns; separated settings into **Game Basics & Timer**, **Dictionary & Word Judging**, **Challenge Rules** (with challenge-level presets removed), and **Turn Order & Start Game**; wired two-way sync for the top-level Lobby Preset header; updated non-host read-only summary `<dl>`.
- Tests: Updated `tests/web/challenge.test.tsx` (7 tests) covering top-level Lobby Preset, challenge preset removal from challenge section, matrix editing switching preset to Custom, strict reject disabling challenges, and strict submit rejection. Full verification passes (`tsc --noEmit && eslint .`, 17 Vitest test files / 162 tests, `vite build`).
- Deviations: None.

### 2026-12-04 Challenge System, Dictionary Library & Global Pause Overlay (`CHAL-1`)

- Done:
  - `SPEC.md`, `DECISIONS.md`, `public/dictionaries/builtin-en-wespa.txt.gz`: recorded `CHAL-1` and `SPEC.md` §15 covering challenge rules (`next_player` / `any_opponent`), `action` and `countdown` closing windows (`15–120s`, default `30s`), always-expanded 2×2 Outcome Matrix (`double`, `single`, `penalty_5`, `custom`), `dictionary` (`On`) vs `manual` (`Off`) judging, language-tagged word lists, and global pause dimming/move-blocking. Bundled English WESPA (CSW21, 279,076 words).
  - `src/engine/` (`types.ts`, `dictionary.ts`, `rack.ts`, `events.ts`, `reducer.ts`, `index.ts`): implemented challenge normalization/presets, word normalization & lookup (`NFC` + locale uppercase), `CHALLENGE_RAISED` / `CHALLENGE_RESOLVED` events and reducer projection (`challengeWindow`, `pendingChallenge`, `lastChallengeOutcome`, `retractedMoveSeqs`, `queuedTurnBurns`, `preChallengeStatus`), retraction & LIFO undo support, turn-burn scheduling, and `ADJUST_MOVE` exclusion for retracted moves.
  - `src/protocol/intents.ts`, `src/server/` (`db.ts`, `dictionaries.ts`, `app.ts`, `rooms.ts`): added SQLite `dictionaries` table + startup WESPA seeding, REST endpoints (`/api/dictionaries`, `/:id/check`, `/:id`), Zod `RAISE_CHALLENGE` / `RESOLVE_MANUAL_CHALLENGE` intents, authoritative server adjudication & auto-deal bag privacy on retraction, and host-only manual challenge resolution.
  - `src/web/` (`dictionaryStore.ts`, `screens/DictionariesScreen.tsx`, `screens/LobbyScreen.tsx`, `screens/GameWorkspace.tsx`, `screens/EndingView.tsx`, `screens/ResultsView.tsx`, `components/ChallengeControls.tsx`, `components/Scoreboard.tsx`, `components/MoveHistory.tsx`, `components/HostCtlModal.tsx`, `store/appStore.ts`, `strings.ts`, `App.tsx`, `TopBar.tsx`, `HomeScreen.tsx`, `public/sw.js`): built offline IndexedDB + WESPA gzip dictionary store and Dictionary Library UI (upload `.txt` with unknown-character warning & standalone word test), added Lobby challenge controls + always-expanded 2×2 matrix + locale-matching dictionary auto-selection, added quiet challenge banner + countdown + 1-tap Challenger Picker + Host-only Manual Adjudication Modal + Verdict Modal + `Burn Next Turn` & `Retracted` cues, enabled final-move challenges in `EndingView`, excluded retracted moves from `ResultsView` / `Adjust Move`, and added the global `paused-dim-overlay` dimming & move-blocking layer across all modes.
- Tests: Added `tests/engine/challenge.test.ts` (9 tests), `tests/server/challenge.test.ts` (2 tests), and `tests/web/challenge.test.tsx` (6 tests). Full verification passes (`tsc --noEmit && eslint .`, 17 Vitest files / 161 tests, `vite build`).
- Deviations: None.

### 2026-12-04 Host Timer & Move Adjustments (`ADJ-1`)

- Done:
  - `SPEC.md` & `DECISIONS.md`: recorded `ADJ-1` and updated §§3.2, 4.3, 6.3, 6.4, 8.2, 9.3, 10.2, 11.2, and §14/§14.1 for host-only `ADJUST_TIME` (Chess & Fixed modes, non-undoable) and `ADJUST_MOVE` (Manual `off` & `manual` modes only, disabled in `auto`, in-place SQLite/local event mutation with atomic full-game dry-run replay, strict `TileSet` counting across all modes, clearing moves to `[]`, and visible `ADJUST_MOVE` audit log entries).
  - `src/engine/types.ts`, `src/engine/timer.ts`, `src/engine/reducer.ts`, `src/engine/events.ts`: added `ClockState.fixedOverrides`, `getPlayerRemainingSeconds`, `ADJUST_TIME` / `ADJUST_MOVE` events and reducer handling, `adjustTimeCommand`, `adjustMoveCommand`, `previewAdjustMove`, and `getPreMoveContext`.
  - `src/protocol/intents.ts`, `src/server/rooms.ts`, `src/web/store/appStore.ts`: added `ADJUST_TIME` and `ADJUST_MOVE` Zod schemas, authoritative host-only Socket.IO handlers with atomic SQLite `UPDATE` + `INSERT` audit logging, and `localAdjustTime` / `localAdjustMove`.
  - `src/web/components/HostCtlModal.tsx`, `src/web/components/AdjustMoveModal.tsx`, `src/web/components/Board.tsx`, `src/web/components/TimerDisplay.tsx`, `src/web/components/MoveHistory.tsx`, `src/web/components/LogDrawer.tsx`, `src/web/screens/ResultsView.tsx`, `src/web/screens/GameWorkspace.tsx`, `src/web/screens/RoomScreen.tsx`, `src/web/screens/LocalGameScreen.tsx`, `src/web/strings.ts`: converted `HostCtlModal` sections to collapsed-by-default accordions, built `Adjust Time` (`-1m`, `-10s`, `+10s`, `+1m`) and `AdjustMoveModal` (replica `<Board />` + unified `<TilePalette />`, relocate/remove/clear-to-0-tiles, live validation preview), added host inline `Edit move #seq` triggers in `MoveHistory` / `LogDrawer`, and added `ADJUST_TIME` / `ADJUST_MOVE` formatting in `MoveHistory` and CSV export.
- Tests: Added unit, reducer, protocol/SQLite persistence, and UI/CSV tests in `tests/engine/timer.test.ts`, `tests/engine/reducer.test.ts`, `tests/server/protocol.test.ts`, and `tests/web/components.test.tsx`. All 14 test files (144 tests), `tsc --noEmit && eslint .`, and `vite build` pass.
- Deviations: None.

### 2026-12-03 End-Game Back to Lobby & Multi/Single-Device Screen Parity (`PARITY-1`)

- Done:
  - `SPEC.md` & `DECISIONS.md`: recorded `PARITY-1` and updated §§3.2, 4.4, 9.3, 10.1, 10.2, and 11.2 for host-only `BACK_TO_LOBBY` alongside `REMATCH` and non-lobby Single-Device / Multi-Device screen parity (restricting room code, member IDs, roles, connection status, `Leave Room`, `Spectators`, and `Room Members` to `LobbyScreen`).
  - `src/protocol/intents.ts`, `src/server/rooms.ts`: added `BACK_TO_LOBBY` Zod schema and handler (`actor.isHost`, `game.status === 'finished'`, clears `events` in SQLite and resets ephemeral game state while preserving `members`, `lobbySettings`, and `localPlayers`).
  - `src/web/screens/ResultsView.tsx`, `src/web/screens/RoomScreen.tsx`, `src/web/screens/LocalGameScreen.tsx`, `src/web/store/appStore.ts`, `src/web/strings.ts`: added host-only `Back to Lobby` button alongside host-only `Rematch (Reset Scores)` (replacing `New Setup` in Single-Device and dispatching `BACK_TO_LOBBY` in Multi-Device; clearing `cursor` and `viewModeOverride` when `snap.game === null`).
  - `src/web/screens/GameWorkspace.tsx`, `src/web/components/Scoreboard.tsx`, `src/web/components/HostCtlModal.tsx`: removed Multi-Device vs Single-Device UI differences outside `LobbyScreen` (removed `Room:`, `Single-Device`, `Role:`, `ID:`, `Online`/`Offline`, `Leave Room`, `Reset Single-Device Game`, Scoreboard role/status/member badges & Spectators section, and HostCtlModal `Room Members`).
- Tests: Added `PARITY-1` Socket.IO protocol test in `tests/server/protocol.test.ts` and `PARITY-1` UI parity tests in `tests/web/components.test.tsx`; updated older assertions for unified non-lobby screens. All 14 test files (138 tests) pass (`npm test`), `tsc --noEmit && eslint .`, and `vite build` pass.
- Deviations: None.

### 2026-12-03 Finisher ("Out of tiles") & Early Ending Device-Voting Flow (`END-1`)

- Done:
  - `SPEC.md` & `DECISIONS.md`: recorded `END-1` and aligned §§7.2, 9.1, 10.3, and 11.2 for unified `"Out of tiles"` / `"Early Ending"` semantics, Board single-slot 2×2 action matrix, auto-opening finisher modal, shared-device recent-mover attribution, and connected-device Early Ending voting.
  - `src/protocol/intents.ts`, `src/protocol/state.ts`, `src/server/rooms.ts`: added `PROPOSE_EARLY_ENDING` and `VOTE_EARLY_ENDING { accept }` Zod schemas, `EarlyEndingVoteState` on `RoomStateSnapshot`, connected player-controlling device filtering (excluding passive spectators and disconnected devices), immediate `BEGIN_ENDING {}` when 0 other player devices are connected, ephemeral room-state clearing on `appendEvent` / `REMATCH`, and disconnect consensus re-evaluation in `RoomManager.markDisconnected`.
  - `src/web/components/Board.tsx`: replaced the single right-hand primary action slot (`Pass` / `Submit`) with the 2×2 matrix (`Pass`, `Submit`, `Flag` for empty rack+bag, and `Crown` for valid draft emptying rack when bag is empty).
  - `src/web/screens/GameWorkspace.tsx`, `src/web/screens/RoomScreen.tsx`, `src/web/screens/EndingView.tsx`, `src/web/components/HostCtlModal.tsx`, `src/web/components/HostControls.tsx`, `src/web/strings.ts`: auto-opened dismissible `"Out of tiles"` confirmation modal (`Cancel` + `"Out of tiles"`) naming `lastEffectiveMove.playerId` above shared-device curtains in both `manual` and `auto` modes, defaulted untracked `off`-mode `"Out of tiles"` attribution to the most recent mover on shared devices, kept `"Early Ending"` always visible inside HUD Details across all modes, wired Multi-Device unanimous device voting dialogs, and unified all UI copy (`"Out of tiles"`, `"Early Ending"`).
- Tests: Added `END-1` protocol/disconnect/voting integration test in `tests/server/protocol.test.ts` and `END-1 UI` regression suite in `tests/web/components.test.tsx`; aligned pre-existing assertions to unified copy. All 14 test files (136 tests) pass (`npm test`), `tsc --noEmit && eslint .`, and `vite build` pass.
- Deviations: None.

### 2026-12-03 Move LogDrawer Toggle to Board Bottom Action Bar

- Done:
  - `src/web/components/Board.tsx`: added optional `logOpen` / `onToggleLog` props and rendered the `lg:hidden` `ScrollText` drawer toggle in `board-bottom-bar` in `(Zoom, Scroll, X, ---, Undo2, Pass/Submit)` order.
  - `src/web/components/LogDrawer.tsx`: converted to controlled `open` / `onClose`, removed the side folder-tab handle, added a `lg:hidden` tap-outside backdrop scrim, and added an inline `X` close button in the `Scores` header row.
  - `src/web/screens/GameWorkspace.tsx`: wired `logOpen` state between `<Board />` and `<LogDrawer />` in Play View.
- Tests: Added regression test in `tests/web/components.test.tsx` covering `(Zoom, Scroll, X, ---, Undo2, Pass)` ordering, `lg:hidden` class, folder-tab removal, and closing via board toggle, inline header `X`, and backdrop tap. Full verification passes (`tsc --noEmit && eslint .`, 14 files / 134 tests, `vite build`).
- Deviations: None.

### 2026-12-03 App TypeScript Fix, Test Alignment & Dev Server Restart

- Done:
  - `src/web/screens/GameWorkspace.tsx`: removed stale props from `<GameSidePanel />` matching `GameSidePanel: React.FC` (`src/web/components/GameSidePanel.tsx`) and cleaned unused `AlertTriangle`, `Layers`, and `X` icon imports.
  - `tests/web/components.test.tsx`: updated stale assertions and prop calls to match `MovePreview` (preview-only strip), `Board` (keyboard IME entry, dynamic `zoomedSize` inline dimensions, borderless `rounded-full` controls), and `RackDock` (staged `Add Drawn Tiles` editor + `Stage typed tiles` / `Update Rack`, `Exchange` tile dialog, and exhausted-letter filtering).
- Tests: Full verification passes (`tsc --noEmit && eslint .`, all 14 Vitest test files / 133 tests, `vite build`).
- Deviations: None.

### 2026-12-02 Board Zoom Fix (Mobile Bottom Bar Clipping & Desktop Enlargement)

- Done:
  - `src/web/components/Board.tsx`: made `isMobile` reactive (`matchMedia('(min-width: 1024px)')` + `resize` listener); clamped the zoomed mobile board wrapper height to `fittedSize` (or `flex: 1 1 0%; minHeight: 0`) with `min-h-0 overflow-hidden` so `board-bottom-bar` stays visible inside fixed-height phone containers; removed `h-full` clamping on the zoomed grid and scaled zoomed grid dimensions dynamically (`Math.max(660, Math.round(baseZoomSize * 1.5))`) so desktop zoom enlarges the board cleanly without shrinking height.
- Tests: Added `Board Zoom (Phone)` and `Board Zoom (Desktop)` regression tests in `tests/web/components.test.tsx` (both failed pre-fix and pass post-fix). Verified `eslint .`, `vite build`, and full Vitest run (125 passed, 8 pre-existing failures from user edits to `MovePreview.tsx` / `RackDock.tsx` / `Board.tsx` button styling).
- Deviations: None.

### 2026-12-02 Prominent HUD Timer Badge & MovePreview Fixes

- Done:
  - `src/web/components/TimerDisplay.tsx`: added optional `className` support so callers can customize color schemes (such as dark digital clock themes) while preserving default emerald/red/slate text for Scoreboard and LogDrawer.
  - `src/web/screens/GameWorkspace.tsx`: rendered a prominent, high-contrast dark timer badge (`bg-slate-900 text-amber-300 font-mono`, `<Clock>` icon, `hud-active-timer`) next to the current active player name in the single-row top HUD; guarded `MovePreview` `onExchange` to avoid duplicate Exchange buttons in strict-rack mode.
  - `src/web/components/Board.tsx`, `src/web/components/MovePreview.tsx`: restored accessible labels on Board zoom button and restored Quick-Type IME input and isolated Exchange dialog trigger in MovePreview.
- Tests: Added `hud-active-timer` assertion in `tests/web/components.test.tsx`. Full test suite passes (14 files, 131 tests, `tsc --noEmit && eslint .`).
- Deviations: None.

### 2026-12-02 Mobile Layout, Board Sizing & Compact Rack Patches

- Done:
  - `src/web/components/Board.tsx`: relocated Submit Move, Pass Turn, and Recall Draft to the board bottom bar alongside Deselect and Zoom as compact icon-only controls; enforced full 100% width aspect-square sizing on mobile phones (`< lg`) while preserving `fitStage` bounded sizing on desktop; fixed uniform 15x15 CSS grid tracks (`grid-cols-[repeat(15,minmax(0,1fr))]` and `grid-rows-[repeat(15,minmax(0,1fr))]`) with `min-w-0 min-h-0 overflow-hidden` cells and clamped font scaling to prevent board deformation from cell contents.
  - `src/web/components/RackDock.tsx`: unified slim header strip flush onto rack slots in one component container (`data-testid="rack-owner-header"`, `<bdi>` player name, count badge, compact edit/exchange/hide buttons); removed redundant outer action bar; cleaned unused action props and dead ConfirmDialog.
  - `src/web/screens/GameWorkspace.tsx`, `src/web/components/HostBubbles.tsx`: consolidated top notification banner into a single row with responsive turn/overtime status and icon-only triggers on small screens; moved 10s sound cue toggle into Details collapsible; converted `HostBubbles` into a collapsible floating overlay anchored below HUD banner with toggle button and auto-retract on bubble action; wired Pass confirmation dialog in workspace.
- Tests: Updated UI tests in `tests/web/components.test.tsx` for board bottom bar actions and HostBubbles toggle. Full verification passes (`tsc --noEmit && eslint .`, 14 Vitest files / 131 tests, `vite build`).
- Deviations: None.

### 2026-12-02 Rack Mode Stabilization & Spectator Big Screen Fixes

- Done:
  - `src/web/screens/RoomScreen.tsx`, `src/web/screens/LocalGameScreen.tsx`: fixed pass-and-play privacy curtain re-locking during a turn by matching primitive `START` event identifiers (`seq`, `atMs`) with `turnNumber` and `turnIndex` instead of deserialized object references; cleared unlock state on local rematch and forwarded explicit `playerId` on local `onSetRack` / `onReorderRack`.
  - `src/web/store/appStore.ts`: added optimistic `SET_RACK` projection (`myRack`, `myRacks`, `rackCounts`, `unseenCounts`, `bagTotal`, `allRacks`) with sequential queue serialization, stale intermediate snapshot protection, and rollback; cleared stale board `draftTiles` / `draftSlotIndices` on `SET_RACK`, `HOST_SET_RACK`, `localSetRack`, and `localHostSetRack`.
  - `src/web/components/RackDock.tsx`, `src/web/components/Popup.tsx`, `src/web/strings.ts`: converted rack slots to equal-column CSS grid (`grid-cols-{N}`), added player name/color attribution header (`rack-owner-header`), visually distinguished staged draft `gap` slots from empty slots, added a live scrollable 7-slot interactive rack editor (`rack-editor-slots` with tap-to-remove and Clear Rack) inside **Add Drawn Tiles**, and ensured synchronous rapid quick-taps accumulate cleanly up to `rackSize`.
  - `src/web/screens/GameWorkspace.tsx`, `src/web/components/SpectatorRackPanel.tsx`, `src/web/components/HostCtlModal.tsx`: disabled/removed **Play Entry** toggle for non-host spectators (forcing **Big Screen**), moved `SpectatorRackPanel` above `MoveHistory` in **Big Screen**, highlighted only player `<bdi>` names prominently with super-tiny secondary metadata and aligned single-row `rackSize`-column open racks, deduplicated responsive HUD DOM mounting via `matchMedia`, enforced strict `myRacks` lookup per player seat, and read `myRacks`/`myRack` in `HostCtlModal` Host Rack Override.
- Tests: Added regression suites (`Rack Mode Fix 1 & 2`, `Rack Mode Fix 3 & 4`) in `tests/web/components.test.tsx`. Full verification passes (`tsc --noEmit && eslint .`, 14 Vitest files / 131 tests, `vite build`).
- Deviations: None.

### 2026-12-01 Unified Lobby & Pass-and-Play Milestone 3 (Tidy Board, Locked 100dvh Workspace & High-Contrast Controls)

- Done:
  - `src/web/components/Board.tsx`: removed the floating `-start-2 -top-2` corner `X` overlay and placed the high-contrast **Deselect** button inside the bottom `board-bottom-bar` completely outside the 15×15 grid; added `fitStage` `ResizeObserver` square sizing so the full board fits cleanly inside the unscrollable stage while `Zoom Board` pans strictly inside the clipped square frame.
  - `src/web/screens/GameWorkspace.tsx`, `src/App.tsx`, `src/web/screens/LocalGameScreen.tsx`, `src/web/components/TopBar.tsx`: locked active gameplay routes to `h-dvh overflow-hidden` (`h-full overflow-hidden` inside `GameWorkspace`), moved Play View Details into an out-of-flow popover, wired `onClearCursor={clearCursor}` to `<Board>`, added document-level tap-anywhere-else deselection (ignoring buttons, inputs, dialogs, and board grid), and replaced `fixed bottom-2` + `pb-48` scroll hacks with a deterministic pinned dock (`RackDock` or bounded `TilePalette` + `MovePreview`).
  - `src/web/components/RackDock.tsx`, `MovePreview.tsx`, `TilePalette.tsx`, `HostBubbles.tsx`, `HostCtlModal.tsx`, `ConfirmDialog.tsx`, `Popup.tsx`, `LogDrawer.tsx`, `src/web/strings.ts`: reserved fixed-height slots for validation/preview messages and standardized high-contrast `border-2` button variants (solid emerald primary, amber warning/pass, dark-bordered white utility controls, `whitespace-nowrap shrink-0`).
- Tests: Added M3 UI test in `tests/web/components.test.tsx` covering bottom `board-bottom-bar` Deselect placement outside `[role="grid"]`, tap-anywhere-else deselection, and locked `h-full overflow-hidden` workspace. Full verification passes (`tsc --noEmit && eslint .`, 14 Vitest files / 129 tests, `vite build`).
- Deviations: Recorded `UI-1` in `DECISIONS.md`.

### 2026-12-01 Unified Lobby & Pass-and-Play Milestone 2 (Creator-Owned Local Players & Blank Waiting Screen)

- Done:
  - Engine & Protocol (`src/engine/types.ts`, `src/engine/rack.ts`, `src/protocol/intents.ts`): added `isLocal?: boolean` on `PlayerInfo`, `myRacks?: Record<PlayerId, string[]>` on `GameState`, optional `playerId` on `SET_RACK` and `REORDER_RACK`, and multi-seat viewer projection/event redaction in `projectGameStateForViewer` / `redactEventsForViewer` so Creator devices controlling local seats receive only their owned seats' racks and draws (`myRacks`) while never seeing remote players' secret racks (`allRacks`/`bagCounts` omitted).
  - Server (`src/server/rooms.ts`): updated `START_GAME`, `REMATCH`, `getSnapshotForMember`, and all gameplay intents (`PLAY_MOVE`, `PASS`, `EXCHANGE`, `SET_RACK`, `REORDER_RACK`, `BEGIN_ENDING`, `SET_LEFTOVERS`) to materialize `isLocal` seats alongside remote `player` members, authorize turn/rack/ending actions strictly via seat ownership (`memberId === actor.id` with `actor.role === 'player' || player.isLocal`), and reject any Creator attempt to act on a remote logged-in player's turn.
  - Web UI & Store (`src/web/store/appStore.ts`, `src/web/screens/RoomScreen.tsx`, `src/web/screens/GameWorkspace.tsx`, `src/web/components/Scoreboard.tsx`, `src/web/strings.ts`): updated multi-seat rack switching and `rack_order` synchronization (`myRacks`), added per-turn pass-and-play privacy curtain on Multi-Device devices controlling 2+ seats in strict-rack modes, added `Local` seat badges in `Scoreboard`, and added the **Blank Waiting Screen** (waiting message + live active player timer + Scoreboard, hiding interactive board & rack entry) whenever a hybrid pass-and-play device waits on a remote logged-in player's turn.
- Tests: Added multi-seat projection test (`tests/engine/rack.test.ts`), full hybrid room end-to-end Socket.IO test (`tests/server/protocol.test.ts`), and hybrid privacy-curtain / Blank Waiting Screen UI test (`tests/web/components.test.tsx`). Full verification passed (`tsc --noEmit && eslint .`, 14 Vitest files / 128 tests, `vite build`).
- Deviations: Recorded `HYBRID-1` in `DECISIONS.md`.

### 2026-12-01 Unified Lobby & Pass-and-Play Milestone 1 (Unified Lobby Screen & Online Local Players Option)

- Done:
  - Renamed UI mode labels across `strings.ts`, `TopBar.tsx`, `HomeScreen.tsx`, `LobbyScreen.tsx`, `LocalGameScreen.tsx`, and `GameWorkspace.tsx` to **Single-Device** (`/single` with `/local` alias) and **Multi-Device**.
  - Added `LobbyLocalPlayer` on `LobbySettings` (`src/engine/types.ts`), Zod schemas `ADD_LOCAL_PLAYER` / `REMOVE_LOCAL_PLAYER` (`src/protocol/intents.ts`), and authoritative creator-only lobby handlers in `src/server/rooms.ts` (shared 4-player max cap across remote players and local players, case-insensitive name uniqueness across members + local players, combined `SET_TURN_ORDER` validation, and `TRANSFER_HOST` `controllerMemberId` reassignment).
  - Added browser-persisted `localLobby` state and CRUD actions (`src/web/ownerKey.ts`, `src/web/store/appStore.ts`).
  - Refactored `LobbyScreen.tsx` around a mode-agnostic `LobbyAdapter` interface so both `LocalGameScreen.tsx` (Single-Device) and `RoomScreen.tsx` (Multi-Device) render the exact same Lobby Screen with Local Players add/remove, unified tile sets (built-in + cached + server + JSON import), timer/scoreless/distribution settings, and combined Turn Order controls.
  - Guarded `window.matchMedia` in `src/web/hooks/usePWAInstall.ts`.
- Tests: Added Multi-Device lobby socket tests in `tests/server/protocol.test.ts` and unified Lobby/Single-Device/Multi-Device UI tests in `tests/web/components.test.tsx`; aligned 6 pre-existing/outdated UI tests with the unified Lobby (`Manual`, `Track tiles (racks)`, `Start Game`). Full Vitest suite passes (14 files, 125 tests).
- Deviations: Recorded `LOBBY-1` in `DECISIONS.md`.

### 2026-11-24 M0-M10

- Done: Implemented pure engine (`src/engine/`), Zod protocol (`src/protocol/`), authoritative Socket.IO + Express + SQLite backend (`src/server/`, `server.ts`), and full multi-device + offline React UI (`src/web/`) with RTL/Unicode support, timers, tile set library/editor, endgame/results exports, and PWA manifest/icons.
- Tests: 11 test files (engine layout, Unicode text, tilesets, golden E1-E14 + multipliers, timer math, endgame, reducer undo carry-over, multi-client Socket.IO protocol/permissions/rate limits, tile set REST ownership/409/restart, SQLite event-log persistence, and move entry UX).
- Deviations: Single-workspace layout (`ENV-1`) and static `public/` PWA assets (`PWA-1`) logged in `DECISIONS.md`.

### 2026-11-25 Full Validation Remediation (16 Findings)

- Done:
  - Fixed production Express 4 SPA fallback (`app.get('*', ...)`), removed stray root SQLite artifacts and updated `.gitignore`.
  - Enforced `>= 1s` timer bounds for `chess`/`fixed` modes, rejected `ADJUST_SCORE` `delta: 0`, deduplicated `CREATE_ROOM`/`JOIN_ROOM` intents, eliminated duplicate `RESUME_SESSION` bursts and cross-room connect races, persisted SQLite transitions before committing in-memory room state, emitted `room_closed` on room expiry, and added stale-bucket pruning to `SlidingWindowLimiter`.
  - Fixed Board `Enter` validity guard, Quick-Type IME composition handling, Zoom Board scaling (`w-[660px]`) + cursor centering, palette/preview pointer focus retention, overtime crimson banner + waiting copy, buffered numeric inputs, Lobby `TRANSFER_HOST` + non-host scoreless limit + host token-loss guidance, `HostControls` roster sync + finished-room kick + inline adjustment validation, Local Quick Play error surfacing, and TileSet Editor error handling/grapheme truncation/file reset/stable row IDs.
  - Added ESLint + Prettier config, `AGENTS.md`, `README.md`, `Dockerfile`, `src/engine/demo.ts`, and eliminated `vite.config.ts` `__dirname` warning.
- Tests: Expanded `tests/server/` and added `tests/web/components.test.tsx` (DOM, IME, focus, overtime, buffered inputs, tile set editor).
- Deviations: Documented ESLint/Prettier/RTL (`QA-1`) and single-Node deployment (`OPS-1`) in `DECISIONS.md`.

### 2026-11-26 Session Identity & Timer Banner + Big Board Member Details

- Done: Left all server connection mechanics unchanged; integrated the local signed-in player banner (`name`, `id`, `role`, `status`) with the active turn/timer banner in `GameWorkspace.tsx` (visible across Play and Big Screen modes) and surfaced full player/spectator login details (`name`, `(You)`, `id`, `role`, `status`) in `Scoreboard.tsx` (`!compact` Big Screen mode), with centralized labels in `src/web/strings.ts`.
- Tests: Added component regression test in `tests/web/components.test.tsx` covering the integrated login/timer banner and Big Screen Scoreboard details.
- Deviations: None.

### 2026-11-26 Fair-Play Move & Host Action Audit Logging

- Done: Updated `MoveHistory.tsx`, `GameWorkspace.tsx` (Big Screen Last Move card), `ResultsView.tsx` (CSV audit export), and `src/web/strings.ts` so host overrides on another player's turn (`MOVE`, `PASS`, `EXCHANGE`, `BEGIN_ENDING`, `SET_LEFTOVERS`) explicitly display `Host override` and the acting host's name, and all host actions (`ADJUST`, `UNDO` with target summary, `SKIP_TURN`, `PAUSE`, `RESUME`, `BEGIN_ENDING`, `CANCEL_ENDING`, `SET_LEFTOVERS`, `FINALIZE`) are logged chronologically for fair-play review.
- Tests: Added component regression test in `tests/web/components.test.tsx` verifying `MoveHistory`, Big Screen Last Move override attribution, and `ResultsView` CSV audit export.
- Deviations: None.

### 2026-11-26 Browser-Cached Custom Tile Sets & Auto-Restore

- Done: Added validated `localStorage` custom tile-set cache (`src/web/tileSetCache.ts`, capped at 50 LRU entries, excluding built-in presets), preserved optional non-built-in UUIDs with `409` duplicate conflict handling on `POST /api/tilesets` (`src/server/tilesets.ts`), auto-cached creates/edits/views/room-lobby snapshots (`src/web/net/tilesetApi.ts`, `src/web/store/appStore.ts`), removed cache entries on explicit delete, added coalesced auto-restore on Library, Editor (`404` fallback), and Lobby load (`TileSetsScreen.tsx`, `LobbyScreen.tsx`), and surfaced cached custom sets + JSON import persistence in Single-Device Offline Play (`LocalGameScreen.tsx`).
- Tests: Added deterministic UUID restore / `409` / built-in protection tests in `tests/server/tilesets.test.ts` and browser cache / auto-restore (`Library`, `Editor`, `Lobby`, `409`/`429`, `LocalGameScreen`) tests in `tests/web/components.test.tsx`.
- Deviations: None.

### 2026-11-26 Letter Distribution Milestone 1 (Engine Rack Ledger, Manual Pool Accounting & Privacy Projection)

- Done: Added `DistributionMode` (`'off' | 'manual' | 'auto'`) to `GameSettings`, `LobbySettings`, `UPDATE_SETTINGS`, and `START`; implemented pure rack/pool accounting (`src/engine/rack.ts`), strict rack checks for `MOVE`/`EXCHANGE`, `SET_RACK` and `HOST_SET_RACK` commands and reducer handling, deterministic `UNDO` rack restoration, automatic endgame leftover population on `BEGIN_ENDING`, and server-side per-member `RoomStateSnapshot` privacy projection in `RoomManager.getSnapshotForMember` (players receive only `myRack`, `rackCounts`, `unseenCounts`, `bagTotal`, and redacted opponent rack/exchange events; spectators receive `allRacks`, `bagCounts`, and `bagTotal`). Zero UI changes in Milestone 1.
- Tests: Added 8 unit/privacy tests in `tests/engine/rack.test.ts` plus multi-client Socket.IO privacy/permission/move/exchange/ending and SQLite persistence tests in `tests/server/protocol.test.ts` and `tests/server/persistence.test.ts`.
- Deviations: Recorded `RACK-1` in `DECISIONS.md`.

### 2026-11-26 SPEC v1.1 (§14) Alignment & Strict TDD Fixes (Milestone 1)

- Status: Approved by user (exception recorded: Step 3 was written after its fix).
- Done: Finalized `SPEC.md` §§14.1–14.6 and `DECISIONS.md` `RACK-2` (plus Spec-First Gate #1 in `AGENTS.md`). Implemented undoable `SET_RACK` and `HOST_SET_RACK` with strict LIFO room undo and multiset-delta replay (`src/engine/reducer.ts`), rejected `distributionMode: 'auto'` in `startGameCommand` (`src/engine/events.ts`) and `RoomManager` (`src/server/rooms.ts`), and validated `SET_LEFTOVERS` against the remaining unallocated pool with rack sync (`src/engine/events.ts`).
- Surrender Label: Deferred to Milestone 2 (zero UI changes in Milestone 1).
- Tests: Added TDD tests in `tests/engine/rack.test.ts` and `tests/server/protocol.test.ts`. All 77 tests pass.

### 2026-11-27 Letter Distribution Milestone 2 (Personal Rack UI, Manual Typing, Big Screen Privacy, Host Override, Manual Exchange & Surrender UX)

- Status: Complete and approved by user.
- Done:
  - Added Lobby `distributionMode` (`off` vs `manual`) selector and non-host readout (`src/web/screens/LobbyScreen.tsx`), preserving `'off'` as default and keeping `auto` hidden/deferred.
  - Built/updated Personal `RackShelf` (`src/web/components/RackShelf.tsx`) with the **"Add Drawn Tiles"** bar (contiguous & delimited draw parsing via `parseRackInput`, compact quick-tap symbol grid with remaining-count hints, `>= 44x44px` tap targets, and inline pool-exhaustion warnings), point values, draft-slot staging + `Recall Draft`, tap-to-place + `?` blank-letter chooser, off-turn/paused edits (`SPEC.md` §14.2), and full-alphabet `TilePalette` replacement during `manual` play (`src/web/screens/GameWorkspace.tsx`).
  - Updated `SpectatorRackPanel` (`src/web/components/SpectatorRackPanel.tsx`) to render open `allRacks` + tile-set-ordered **Remaining Letter Distribution Grid** (every letter + `?`, `E × N` counts, `Bag Total`, and text-marked `Out` exhausted letters) for Spectators and face-down tile-back counts + `Unseen Tiles Pool` for Players switching to Big Screen.
  - Wired `HostControls` (`src/web/components/HostControls.tsx`, fixing missing `onOpenRackEdit` destructuring and enabling Undo for `SET_RACK`/`HOST_SET_RACK` per `SPEC.md` §14.6) and `HostRackEditModal` (`src/web/components/HostRackEditModal.tsx`).
  - Fixed `LocalGameScreen.tsx` `onSetRack` active-player lookup (`localGame.turnIndex` instead of non-existent `currentTurnIndex`).
  - Added rack-tile selection UI (capped at `bagTotal`) for manual `EXCHANGE` in `MovePreview.tsx` + `ConfirmDialog.tsx` + `RoomScreen.tsx` + `LocalGameScreen.tsx` + `appStore.ts`, while keeping `off` mode optional numeric count unchanged.
  - Applied the approved **Surrender** UX (`"Surrender"`, `"Surrender?"`, remaining-tiles confirm copy, and `EndingView.tsx` remaining-tiles banner compatible with projected player views) plus `SET_RACK`/`HOST_SET_RACK` audit entries in `MoveHistory.tsx` and `ResultsView.tsx` CSV export (`SPEC.md` §14.5). Centralized UI strings in `src/web/strings.ts`.
- Tests: Added 11 TDD UI tests in `tests/web/components.test.tsx` (all written failing-first before fixes), including 44×44px touch target verification, sorted distribution grid, exhausted-letter quick-tap/typing warnings, and `LocalGameScreen` `turnIndex` + `off`-mode preservation.
- Deviations: None (`src/engine/` and `src/protocol/` unchanged).

### 2026-11-27 Letter Distribution Milestone 3 (Auto Bag Mode — SPEC §15)

- Status: Complete, pending user approval.
- Done:
  - Updated `SPEC.md` §14.1 & added approved §§15.1–15.7 (`DECISIONS.md` `RACK-3`) covering `crypto.randomInt` shuffle via injected pure `RngFn`, `START.bagOrder`, sequential initial deal in player order, `MOVE` automatic top-up (`MOVE.drawn`) with invariant `drawn == bag[0..drawn.length]`, `EXCHANGE` `bag.length >= rackSize` rule + reshuffle into `nextBagOrder`, empty bag + empty rack prompt (no auto-end), strict LIFO `UNDO` restoring exact racks + `bag` order, `SET_RACK`/`HOST_SET_RACK`/`SET_LEFTOVERS` `BAD_REQUEST` rejections, and online-lobby-only `'auto'` exposure.
  - Engine (`src/engine/types.ts`, `src/engine/rack.ts`, `src/engine/events.ts`, `src/engine/reducer.ts`): added `buildShuffledBag`/`shuffleWithRng`, `START.bagOrder`, `MOVE.drawn`, `EXCHANGE.drawn`/`nextBagOrder`, sequential deal + replay reducer state (`bag`), strict secrecy projection (`projectGameStateForViewer` & `stripBagSecretsFromGame` stripping `.bag`, `bagOrder`, `nextBagOrder` for all roles and redacting opponent `MOVE.drawn`/`EXCHANGE.drawn`/`EXCHANGE.symbols` for players).
  - Server (`src/server/rooms.ts`): enabled `'auto'` in `UPDATE_SETTINGS` and `REMATCH`, injected `crypto.randomInt` RNG callback into `startGameCommand` and `exchangeCommand`.
  - Web UI (`src/web/strings.ts`, `LobbyScreen.tsx`, `RackShelf.tsx`, `MovePreview.tsx`, `HostControls.tsx`, `GameWorkspace.tsx`, `EndingView.tsx`, `ResultsView.tsx`): added `Auto Deal (Digital Bag)` in online Lobby only (keeping `LocalGameScreen` on `off`/`manual`), hid manual draw bar and `Edit Player Rack` in `'auto'` mode, enforced `bagTotal >= rackSize` in `MovePreview` exchange dialog, added empty-bag + empty-rack endgame prompt banner, made `EndingView` leftovers read-only in `'auto'`, and stripped `bag`/`bagOrder`/`nextBagOrder` in `ResultsView` JSON export.
- Tests: Added failing-first tests in `tests/engine/rack.test.ts` (updated Step 4 `'auto'` acceptance + 3 new tests), `tests/server/protocol.test.ts` (updated auto mode socket test + `EXCHANGE < rackSize` test covering initial/reconnect/rematch privacy), and `tests/web/components.test.tsx` (2 new UI suites).
- Deviations: None.

### 2026-11-28 Letter Distribution Milestone 4 (Offline Distribution & Privacy Curtain — SPEC §17)

- Status: Complete, pending user approval.
- Done:
  - Engine (`src/engine/rack.ts`): added `withLocalStrictRackMetrics` to populate `bagTotal`, `rackCounts`, and active-player `unseenCounts` for strict-rack local games while preserving canonical `racks` and `bag` (leaving `off` mode untouched).
  - Store (`src/web/store/appStore.ts`): injected `crypto.getRandomValues` rejection-sampled RNG (`createCryptoRng`) into `startLocalGame`, `localRematch`, and `localExchange` via `startGameCommand` / `exchangeCommand`; applied `withLocalStrictRackMetrics` across initial local restore and all `local*` transitions.
  - UI (`LocalGameScreen.tsx`, `GameWorkspace.tsx`, `RackDock.tsx`, `SpectatorRackPanel.tsx`, `HostCtlModal.tsx`, `strings.ts`): added `Distribution Mode` (`off | manual | auto`, defaulting to `off`) to offline setup; covered `RackDock` behind a full-panel turn privacy curtain in offline `manual` and `auto` modes that names the active player, reveals on demand, re-locks mid-turn via `Hide Rack`, re-locks on turn advance/undo/rematch, and resumes locked on reload; masked open racks on offline Big Screen (`hideOpenRacks`); required explicit host confirmation in offline `manual` `HostCtlModal` before displaying players' racks.
- Tests: Updated 2 approved existing assertions (`Milestone 2 UI - LocalGameScreen` reveal click; `Milestone 3 UI - Lobby & LocalGameScreen` offline selector `off/manual/auto`) and added failing-first tests in `tests/engine/rack.test.ts` and `tests/web/components.test.tsx`.
- Deviations: Privacy curtain covers `RackDock` rather than `RackShelf` per user instruction following the `RackDock` refactor.

### 2026-11-29 Letter Distribution Milestone 5 (Live Rack Reordering & Fixed Draft Slots — SPEC §18)

- Status: Complete, pending user approval.
- Done:
  - Updated `SPEC.md` §18 with the approved display-only live rack reordering rules and marked M4 completed / M5 in progress in `LETTER_DISTRIBUTION_PLAN.md`.
  - Engine (`src/engine/rack.ts`): added pure `validateRackReorder` verifying exact multiset equality and rejecting unknown or mismatched symbols.
  - Protocol (`src/protocol/intents.ts`, `src/protocol/state.ts`): added `REORDER_RACK` intent schema and `RackOrderUpdate` (`{playerId, symbols}`) payload.
  - Server (`src/server/rooms.ts`, `src/server/socket.ts`): kept in-memory per-room per-player `rackOrders` (not persisted to SQLite/events, not undoable, lost on restart), enforced 5 req/sec per-player sliding-window rate limit, allowed off-turn and paused reorders during play, rejected multiset changes/spectators/non-strict modes/wrong phases, reset orders on rack changes (`MOVE`/`EXCHANGE`/`SET_RACK`/`HOST_SET_RACK`/`SET_LEFTOVERS`/`REMATCH`), projected ordered racks on snapshots/reconnects, and emitted `rack_order` exclusively to owning player and spectator sockets.
  - Store & Network (`src/web/net/socketClient.ts`, `src/web/store/appStore.ts`): handled incoming `rack_order` updates, added optimistic `REORDER_RACK` with rollback, transient in-memory `localRackOrders` for offline play, and slot-index tracking (`draftSlotIndices`, `placeFromRackSlot`) for fixed draft gaps.
  - UI (`src/web/components/RackDock.tsx`, `src/web/screens/GameWorkspace.tsx`, `src/web/screens/RoomScreen.tsx`, `src/web/screens/LocalGameScreen.tsx`, `src/web/strings.ts`, `src/index.css`): moved `Recall Draft` to `rack-action-bar`, rendered fixed rack slots with dimmed gaps for placed tiles (returning tiles to their exact gaps on Recall), and added tap-to-bounce / tap-to-swap reordering (including off-turn and a `Reorder Rack` toggle when a board cursor is active, plus reduced-motion `.animate-bounce` override).
- Tests: Added 5 failing-first M5 tests covering `validateRackReorder`, server multiset/socket-isolation/reset/rate-limit rules (`tests/server/protocol.test.ts`), and fixed draft gaps + Recall action bar + off-turn tap-to-bounce/swap UI (`tests/web/components.test.tsx`).
- Deviations: None.

### 2026-11-29 Minor Adjustments: Collapsible Banner Leave Room & Cumulative Overtime Penalties

- Done:
  - Updated `SPEC.md` §§6.1–6.3 for cumulative overtime tracking across turns, total cumulative penalty UI display, and the collapsible banner Exit/Leave Room button.
  - Added `cumulativeOvertime` to `ClockState` (`src/engine/types.ts`), updated `createInitialClock`, `getProjectedPenalty`, and `applyTurnEndClock` (`src/engine/timer.ts`) to compute incremental turn penalties from cumulative overtime (`ceil(totalOvertime / 60) * penaltyPerMinute`), and preserved `cumulativeOvertime` across pause/resume/ending/undo transitions in `src/engine/reducer.ts`.
  - Updated `TimerDisplay` (`src/web/components/TimerDisplay.tsx`) to display each player's total cumulative penalty (`(-N pts)`), including while paused in overtime.
  - Added `Leave Room` inside the collapsible details section of the `GameWorkspace` (`src/web/screens/GameWorkspace.tsx`) notification banner for online rooms.
- Tests: Updated `tests/engine/timer.test.ts` for cumulative multi-turn overtime penalties (chess & fixed) and added component tests in `tests/web/components.test.tsx` for the collapsible `Leave Room` button and `TimerDisplay` cumulative penalty rendering.
- Deviations: None.

### 2026-11-30 Blank Letter Selection Modal (`SPEC.md` §10.2)

- Done:
  - Updated `SPEC.md` §10.2 and `DECISIONS.md` to reflect modal blank letter selection across `'off'`, `'manual'`, and `'auto'` modes.
  - Extracted `Popup` from `src/web/components/RackDock.tsx` into `src/web/components/Popup.tsx`, simplified `src/web/components/TilePalette.tsx`, and rendered the unified blank letter chooser inside `Popup` in `src/web/screens/GameWorkspace.tsx`.
- Tests: Updated blank-tile test assertions and added strict-rack cancel & `'off'`-mode modal tests in `tests/web/components.test.tsx`.
- Deviations: None.

### 2026-11-30 Host Rack vs. Host Override Controls (`SPEC.md` §19)

- Done:
  - Added `SPEC.md` §19 (and cross-referenced in §14.2) specifying that in strict-rack modes (`manual`, `auto`), the host's personal rack (`RackDock`: tile placement, `Submit Move`, `Pass`, `Exchange`) is strictly for the host's own turn, while host overrides use `HostBubbles` / Host Controls.
  - Updated `GameWorkspace.tsx` (`canAct`) to require `isMyTurn` in strict-rack modes and updated `RoomManager` (`src/server/rooms.ts`) to reject out-of-turn `PLAY_MOVE`, `PASS`, and `EXCHANGE` intents from non-active hosts in strict-rack modes (`NOT_YOUR_TURN` / `FORBIDDEN`), while keeping `SKIP_TURN` and `'off'`-mode overrides intact.
- Tests: Added failing-first tests in `tests/web/components.test.tsx` and `tests/server/protocol.test.ts` verifying both UI disabling and server enforcement.
- Deviations: None.

### 2026-11-30 Specification Archive (`SPEC.v1.0.md`) & Systematic Consolidation (`SPEC.md`)

- Done: Archived the pre-tidy `SPEC.md` verbatim to `SPEC.v1.0.md` and rewrote `SPEC.md` into a 13-section feature-organized specification consolidating v1.0 (§§1–13), `manual` (§14), `auto` (§15), deferred v1.3 (§16), M4 offline/curtain (§17), M5 live reorder/draft slots (§18), host rack vs. host override separation (§19), cumulative overtime, collapsible banner Leave Room, unified blank modal, and `DECISIONS.md` entries (`ENV-1`, `PWA-1`, `QA-1`, `OPS-1`, `RACK-1..3`, `UNSPEC-1`).
- Audited: Flagged specification conflicts (D19 vs. `BUILTIN_ARABIC_SET`, `LocalGameScreen` `'rtl'` vs. `'builtin-ar-100'` mismatch, D1 vs. §19, legacy `RackShelf`/`HostControls` vs. `RackDock`/`HostBubbles`/`HostCtlModal`, kicked member history attribution, `UNDO` replay interaction) and unimplemented items (v1.3 deferred `ADJUST_TIME`/`ADJUST_MOVE`, phone auto-zoom on tap, Playwright E2E, offline custom `scorelessTurnLimit` setting).
- Deviations: Documentation-only change; no source code or tests modified.
