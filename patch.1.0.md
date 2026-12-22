# Patch 1.0: Overtime Forfeit (D25) + Per-Word Challenges (CHAL-3)

## Decisions Locked
- **Forfeit tracking:** `forfeitedPlayerIds: PlayerId[]` in `CoreMutableState`
- **Default maxOvertimeSeconds:** `300` (5 minutes)
- **Overtime check:** Immediately when threshold is hit (tick-based, not event-based)
- **Word selector UI:** Always show word pickers. Can only challenge when at least 1 word is selected.
- **Per-word multiplier:** Applied when toggle is ON; affects delta computation in challenge resolution

## Execution Plan (Token-Optimized)

### Phase 1: Type System (1–3)
1. **types.ts edits** — Add `wordIndices`, `forfeit`, `forfeited`, `forfeitedPlayerIds`
2. **intents.ts edits** — Add `maxOvertimeSeconds`, `wordIndices`, per-word toggles to schemas
3. **lobbyRules.ts LIMITS** — Add `maxOvertimeSeconds` range

### Phase 2: Core Logic (4–7)
4. **timer.ts utility** — `hasHitOvertimeDeadline()` function
5. **reducer.ts state** — Add `forfeitedPlayerIds` to `CoreMutableState`, handle ABANDON with forfeit
6. **endgame.ts ranking** — Forfeit-aware ranking with separate tiers
7. **events.ts abandonment** — Update `abandonCommand()` to accept forfeit flag

### Phase 3: Challenge Deltas (8–9)
8. **events.ts raiseChallengeCommand** — Accept and validate `wordIndices`
9. **events.ts resolveChallenge** — Compute deltas with per-word multipliers

### Phase 4: Server & Browser (10–11)
10. **rooms.ts overtime check** — Post-turn-ending forfeit detection (multi-device)
11. **appStore.ts overtime check** — Single-device browser ticker forfeit detection

### Phase 5: UI (12–14)
12. **LobbyScreen.tsx + strings.ts** — Max overtime deadline field
13. **ChallengeControls.tsx + strings.ts** — Word selector UI
14. **dictionary.ts filtering** — Per-word word validation in dictionary mode

### Phase 6: Tests (15)
15. **timer.test.ts, endgame.test.ts, challenge.test.ts** — Overtime, ranking, delta logic

---

## Tracking
- [ ] 1. types.ts
- [ ] 2. intents.ts
- [ ] 3. lobbyRules.ts LIMITS
- [ ] 4. timer.ts hasHitOvertimeDeadline()
- [ ] 5. reducer.ts forfeitedPlayerIds
- [ ] 6. endgame.ts ranking
- [ ] 7. events.ts abandonCommand()
- [ ] 8. events.ts raiseChallengeCommand()
- [ ] 9. events.ts resolveChallenge()
- [ ] 10. rooms.ts overtime check
- [ ] 11. appStore.ts overtime check
- [ ] 12. LobbyScreen.tsx + strings.ts timer field
- [ ] 13. ChallengeControls.tsx + strings.ts word picker
- [ ] 14. dictionary.ts per-word filtering
- [ ] 15. Tests

---

## Notes
- Each step produces minimal, focused diffs
- Decisions frozen; no more clarifications needed
- Report completion status after each step
- Ready to begin Phase 1, Step 1 on command
