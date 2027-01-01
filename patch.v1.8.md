# Patch v1.8: Replay UX Enhancement

## Technical Implementation Steps

### Phase 1: Specification & Decisions (1–2)
1. **SPEC.md & DECISIONS.md (`REPLAY-2`)** — Document finished-game full-reveal snapshots (`bagOrder`, `nextBagOrder`, `.bag`, draws, and rack edits unredacted once `game.status === 'finished'`, while preserving strict redaction during active play), scoreboard micro-rack strip, static per-step & timeline timer logs, Board-area Finalization Breakdown Card with Peek Board toggle, and focused Who/What/How clarity for challenge & endgame events.

### Phase 2: Finished-Game Full Reveal (3–6)
2. **src/engine/rack.ts (`projectGameStateForViewer`)** — Bypass redaction and `bagOrder`/`nextBagOrder`/`.bag` stripping when `game.status === 'finished'` so finished Multi-Device payloads include full event history and `allRacks`. Keep strict redaction for `lobby`, `in_progress`, `paused`, and `ending`.
3. **src/web/gameHistoryCache.ts (`buildArchiveEntry`)** — Archive finished `game` directly without `stripBagSecretsFromGame` when `game.status === 'finished'`.
4. **src/web/screens/ResultsView.tsx (`ResultsReplayLink` & `handleExportJson`)** — Pass and export unredacted `game` when `game.status === 'finished'`.
5. **src/web/screens/ReplayHistoryCard.tsx** — Keep `game` unredacted when `game.status === 'finished'` on watch/export/import (only apply `stripBagSecretsFromGame` if importing/viewing an incomplete/non-finished snapshot).

### Phase 3: Pure Engine Replay Timeline (`src/engine/replay.ts`) (7–10)
6. **`parseExportedGameJson`** — Strip secrets only if `!folded || folded.status !== 'finished'`; preserve full `bagOrder`/`nextBagOrder`/draws/rack edits for finished games so `foldEvents` natively reconstructs `racks` for `auto` and `manual` (`trackTiles: true`) modes.
7. **Static `timeLog` on `ReplayStep`** — Compute frozen per-step `ReplayTimeLog` (`matchElapsedSeconds`, optional `turnElapsedSeconds`, `activePlayerId`, `activeRemainingSeconds`, `activeOvertimeSeconds`, `activePenalty`) from `ev.atMs` and `getPlayerRemainingSeconds` / `cumulativeOvertime` (zero timers/clocks ticked live).
8. **`racksSnapshot` & `finalizationBreakdown` on `ReplayStep`** — Expose resolved `racksSnapshot?: Record<PlayerId, string[]>` (`step.game.racks` when tracked; `step.game.ending.leftovers` in `off` mode once `ending`/`finished`), plus structured `ReplayFinalizationRow[]` on `ENDGAME_ADJUSTMENTS` and `FINALIZE` (with fallback reconstruction from `ending.leftovers`, `ending.finisherId`, and `timerPenalties` for legacy exports).
9. **Challenge & Endgame Who/What/How Banner Upgrades** — Enrich `ReplayEventBanner` (`howSummary`, `outcomeSummary`, `subActor` clarity) for `CHALLENGE_RAISED`, `CHALLENGE_RESOLVED`, `ABANDON` (forfeit vs left), `BEGIN_ENDING`, `CANCEL_ENDING`, `SET_LEFTOVERS`, `ENDGAME_ADJUSTMENTS`, and `FINALIZE`.

### Phase 4: Replay UI (`src/web/screens/ReplayScreen.tsx` & `src/web/strings.ts`) (11–14)
10. **Minimal Scoreboard Micro-Rack (`renderStandingsStrip`)** — Add a single compact row of `rackSize` micro-tiles (`18px`, `<bdi>`, `dir={tileSet.direction}`, dashed empty slots, no live timer in scoreboard) inside each player card when `racksSnapshot` has data.
11. **Static Time Log (`renderMoveCard` & `renderTimelineEvents`)** — Display frozen turn duration (`0:14`) and match/bank snapshot (`@04:32`, `Bank 10:18`, `OT -0:42`) in the event banner metadata row and timeline list rows.
12. **Finalization Breakdown Card & Peek Board Toggle** — Render a scroll-free responsive 2–4 player breakdown grid in the middle `flex-1` stage on `ENDGAME_ADJUSTMENTS` / `FINALIZE` steps, with a header `"Peek Board"` / `"View Breakdown"` toggle that auto-resets when navigating to non-finalization steps.
13. **Challenge & Endgame Banner Clarity** — Render structured Who/What/How tags and outcome summary lines cleanly inside the fixed-height banner without overflowing.

### Phase 5: Verification & Tracking (15–17)
14. **Engine & Server Tests (`tests/engine/replay.test.ts`, `tests/engine/rack.test.ts`, `tests/server/protocol.test.ts`)** — Verify active-game redaction remains strict while finished games preserve full replay racks (`auto` & `manual`), static `timeLog`, `finalizationBreakdown` (including legacy fallback), and challenge/endgame Who/What/How banners.
15. **Web Component Tests (`tests/web/components.test.tsx`)** — Verify scoreboard micro-racks across `auto`/`manual`/`off`, static time logs with zero live intervals, Finalization Breakdown Card + Peek Board toggle + step reset, and updated finished-game JSON export expectation.
16. **Verification Gate & `PROGRESS.md`** — Run `npm run lint`, `npm test`, `npm run build`, `compile_applet`, and `lint_applet`, and log Patch v1.8 in `PROGRESS.md`.
