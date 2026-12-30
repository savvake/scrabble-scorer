# Patch 1.0: Overtime Forfeit (D25) + Per-Word Challenges (CHAL-3)

## Decisions Locked
- **Forfeit tracking:** `forfeitedPlayerIds: PlayerId[]` in `CoreMutableState`
- **Default maxOvertimeSeconds:** `300` (5 minutes)
- **Overtime check:** Immediately when threshold is hit (tick-based, not event-based)
- **Auto-finalize on forfeit:** When automatic overtime forfeiture leaves <= 1 active non-abandoned player, auto-finalize the game immediately.
- **Word selector UI:** Always show word pickers. Can only challenge when at least 1 word is selected.
- **Per-word delta calculation:** Point adjustments upon challenge verdict apply per word instead of total challenged words (invalidDeltas/word and validDeltas/word).
  - Mixed challenge verdict point adjustments sum:
    `challengerDelta = (validCount * validChallengerPts) + (invalidCount * invalidChallengerPts)`
    `challengedDelta = (validCount * validChallengedPts) + (invalidCount * invalidChallengedPts)`
    when per-word adjustments are enabled for the respective rules.
  - Manual host rulings support per-word valid/invalid toggles in Host manual ruling modal.

## Execution Plan (Token-Optimized)

### Phase 1: Type System (1–3)
1. **types.ts edits** — Add `wordIndices`, `forfeit`, `forfeited`, `forfeitedPlayerIds`, per-word rules flags
2. **intents.ts edits** — Add `maxOvertimeSeconds`, `wordIndices`, per-word toggles to schemas, `wordValids` in `RESOLVE_MANUAL_CHALLENGE`
3. **lobbyRules.ts LIMITS** — Add `maxOvertimeSeconds` range, preserve per-word rule flags

### Phase 2: Core Logic (4–7)
4. **timer.ts utility** — `hasHitOvertimeDeadline()` function
5. **reducer.ts state** — Add `forfeitedPlayerIds` to `CoreMutableState`, handle ABANDON with forfeit
6. **endgame.ts ranking** — Forfeit-aware ranking with separate tiers
7. **events.ts abandonment** — Update `abandonCommand()` to accept forfeit flag

### Phase 3: Challenge Deltas (8–9)
8. **events.ts raiseChallengeCommand** — Accept and validate `wordIndices`
9. **events.ts resolveChallenge** — Compute deltas with per-word multipliers and per-word sums for mixed challenges

### Phase 4: Server & Browser (10–11)
10. **rooms.ts overtime check** — Post-turn-ending forfeit detection & auto-finalize (multi-device)
11. **appStore.ts overtime check** — Single-device browser ticker forfeit detection & auto-finalize

### Phase 5: UI (12–14)
12. **LobbyScreen.tsx + strings.ts** — Max overtime deadline field & per-word toggles
13. **ChallengeControls.tsx + strings.ts** — Word selector UI and Host manual modal per-word toggles
14. **dictionary.ts filtering** — Per-word validation in dictionary mode and rule normalization

### Phase 6: Tests (15)
15. **timer.test.ts, endgame.test.ts, challenge.test.ts** — Overtime, ranking, delta logic, per-word mixed challenge tests

---

## Tracking
- [x] 1. types.ts
- [x] 2. intents.ts
- [x] 3. lobbyRules.ts LIMITS
- [x] 4. timer.ts hasHitOvertimeDeadline()
- [x] 5. reducer.ts forfeitedPlayerIds
- [x] 6. endgame.ts ranking
- [x] 7. events.ts abandonCommand()
- [x] 8. events.ts raiseChallengeCommand() wordIndices validation
- [x] 9. events.ts resolveChallenge() per-word deltas & manual per-word rulings
- [x] 10. rooms.ts overtime check & auto-finalize
- [x] 11. appStore.ts overtime check & auto-finalize
- [x] 12. LobbyScreen.tsx + strings.ts timer field & per-word rules
- [x] 13. ChallengeControls.tsx + strings.ts word picker & Host modal toggles
- [x] 14. dictionary.ts per-word filtering & rule normalization
- [x] 15. Tests

---

## Notes
- Each step produces minimal, focused diffs
- Decisions frozen; no more clarifications needed
- Report completion status after each step

