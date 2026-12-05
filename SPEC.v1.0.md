# Scrabble Score Keeper: SPEC (Route B, v1.0 — finalized)

> This is the source of truth for behavior. `PLAN.md` says _how and in what order_ to build it.
> Words in **MUST / SHOULD / MAY** are normative. Items tagged **[D#]** refer to section 13, where every decision has now been reviewed and confirmed.
> This is the source of truth for behavior. `PLAN.md` says _how and in what order_ to build it.
> Words in **MUST / SHOULD / MAY** are normative. Items tagged **[D#]** refer to section 13, where every decision has now been reviewed and confirmed.
> This spec is no longer a draft. An AI session MUST NOT reinterpret a decision in section 13 or section 14; if something is still genuinely ambiguous, record the question and a provisional choice in `DECISIONS.md` and keep going.

---

## 1. Product summary

A browser app that keeps score for a **physical Scrabble game** (real board, real tiles). Players enter the tiles they placed onto an on-screen mirror of the board. The app finds every word formed, scores it, tracks turns and clocks, and shows everything live on a big screen.

Multiple devices join one **room**. Each device is a **host**, **player**, or **spectator**.

### 1.1 In scope (v1)

- Rooms with join code and link; roles: host, player, spectator.
- 15x15 board mirror with standard premium squares.
- Move entry by typing letters on the board; automatic word detection and scoring (cross-words, premiums, blanks, bingo).
- Pass and Exchange (logged as scoreless turns).
- Turn order, scoreboard, move history, host undo, manual score adjustment.
- Timer: none / chess-style bank / fixed per turn, with overtime penalty. Active player's screen highlighted.
- Editable tile sets (symbol, count, points, blanks, bingo bonus, rack size) **saved to the server** in a shared library, so any host can reuse them. Default English 100-tile set built in (read-only).
- **Any language or script:** tile symbols are Unicode, and each tile set carries a **direction tag (LTR / RTL)** that mirrors the board and sets word reading order and entry direction (see 5.5.1, 7, 10.7).
- Manual end by host, with leftover-tile entry and automatic final scoring.
- Reconnection after refresh or lost connection.

### 1.2 Out of scope (v1)

- Virtual bag, private racks, drawing tiles, exchange tile logic (this is Route C).
- Dictionary validation and challenges (host undo covers disputes).
- Accounts, login, public matchmaking.
- Custom board sizes or premium layouts (the model is data-driven, but there is no editor).
- Native apps.
- Translated or mirrored app chrome: menus and buttons stay English; only game content (board, palette, words) follows the set's direction **[D9]**.
- Official non-English tile distributions: users create their own sets **[D19]**.

---

## 2. Glossary

| Term             | Meaning                                                                                        |
| ---------------- | ---------------------------------------------------------------------------------------------- |
| Room             | One session with a short code, containing members and one game at a time                       |
| Member           | A connected device identity: `{id, name, role, isHost}`                                        |
| Player           | A member who takes turns                                                                       |
| Spectator        | A read-only member                                                                             |
| Host             | A member with control powers; may also be a player (**`isHost` is independent of `role`**)     |
| Move             | Tiles newly placed on the board in one turn                                                    |
| Run              | A maximal horizontal or vertical sequence of occupied cells                                    |
| Word             | A run of length >= 2                                                                           |
| Scoreless turn   | Pass, Exchange, or host-forced skip                                                            |
| Tile set         | Definition of symbols, counts, point values, blanks, bingo bonus, rack size, locale, direction |
| Symbol           | One tile face: 1-3 grapheme clusters, NFC-normalized (e.g. `A`, `ب`, `CH`)                     |
| Direction        | `ltr` or `rtl`, a property of a tile set; sets reading order of horizontal words               |
| Tile set library | Server-side store of all saved tile sets, shared by all hosts                                  |

Coordinates are `{r, c}`, zero-indexed, `r` = row from top, `c` = column **along the reading direction**: counted from the left for LTR sets, from the right for RTL sets (see 5.5.1).

---

## 3. Roles and permissions

| Action                                             |          Host          | Player (their turn) | Player (other) | Spectator |
| -------------------------------------------------- | :--------------------: | :-----------------: | :------------: | :-------: |
| View board, scores, history, clocks                |           Y            |          Y          |       Y        |     Y     |
| Enter and submit a move                            | Y (for current player) |       Y (own)       |       N        |     N     |
| Pass / Exchange                                    | Y (for current player) |       Y (own)       |       N        |     N     |
| Edit settings, tile set choice, turn order (lobby) |           Y            |          N          |       N        |     N     |
| Start game                                         |           Y            |          N          |       N        |     N     |
| Pause / resume                                     |           Y            |          N          |       N        |     N     |
| Undo last event                                    |           Y            |          N          |       N        |     N     |
| Adjust score manually (with reason)                |           Y            |          N          |       N        |     N     |
| Force-skip current turn                            |           Y            |          N          |       N        |     N     |
| Begin / cancel / finalize ending                   |           Y            |          N          |       N        |     N     |
| Declare "I'm out of tiles"                         |   Y (for any player)   |      Y (self)       |    Y (self)    |     N     |
| Enter own leftover tiles at ending                 |        Y (any)         |      Y (self)       |    Y (self)    |     N     |
| Kick member, change member role, transfer host     |           Y            |          N          |       N        |     N     |
| Rematch                                            |           Y            |          N          |       N        |     N     |

Notes:

- **[D1]** Default: the mover enters their own move on their device. The host can always enter on anyone's behalf.
- A member's role (player/spectator) can only change in the lobby, by the host. Late joiners during a game join as spectators.
- The **tile set library** is available from Home without a room; section 7.3 says who may edit a set.

---

## 4. User flows

### 4.1 Create room

1. Home -> "Create room" -> enter name -> server creates room, returns `roomCode` and `sessionToken`.
2. Creator becomes host. Default role: **spectator** (typical big-screen laptop). A "I'm playing too" toggle makes them a player.

### 4.2 Join room

1. Home -> enter code (or open `/r/<CODE>` or scan QR) -> enter name -> choose Player or Spectator.
2. Name MUST be unique within the room (case-insensitive); otherwise error `NAME_TAKEN`.
3. Joining while a game is in progress is allowed only as spectator (unless the member's session token already belongs to a player, which is a reconnect).

### 4.3 Lobby (status `lobby`)

- Shows room code (large), QR code, join link, member list with badges.
- Host configures: tile set (picked from the server library), timer, scoreless-turn limit, turn order (drag to reorder, "randomize" button).
- Host presses **Start** (needs 2 to 4 players).

### 4.4 Play (status `in_progress`)

1. Current player enters word on the board -> live preview of words and score -> Submit. Or Pass / Exchange.
2. Server validates, appends event, advances turn, broadcasts.
3. Repeat. Host may pause, undo, adjust, force-skip.

### 4.5 Ending (status `ending` then `finished`)

1. Triggered by: host "End game", or a player declares out ("I'm out of tiles"), or the app suggests ending after the scoreless-turn limit (banner only; **[D11]**).
2. Clocks stop. Each player's leftover tiles are entered (by that player or the host). Empty is allowed.
3. Host presses **Finalize**; the app applies final adjustments and moves to `finished`.
4. Results screen: ranking, breakdown, history, export, rematch.

### 4.6 Reconnect

- Client stores `{roomCode, sessionToken}` in `localStorage`. On load or socket reconnect, it resumes the session and receives the full current state. No game effect from disconnects.

---

## 5. Game rules (engine specification)

The engine is a pure TypeScript package: **no I/O, no clock reads, no randomness except where an injected RNG is passed.**

### 5.1 Board layout (standard 15x15)

Premium squares apply only to tiles placed **this move**. The center is a **DW** (star).

```
      0  1  2  3  4  5  6  7  8  9 10 11 12 13 14
 0:  TW  .  . DL  .  .  . TW  .  .  . DL  .  . TW
 1:   . DW  .  .  . TL  .  .  . TL  .  .  . DW  .
 2:   .  . DW  .  .  . DL  . DL  .  .  . DW  .  .
 3:  DL  .  . DW  .  .  . DL  .  .  . DW  .  . DL
 4:   .  .  .  . DW  .  .  .  .  . DW  .  .  .  .
 5:   . TL  .  .  . TL  .  .  . TL  .  .  . TL  .
 6:   .  . DL  .  .  . DL  . DL  .  .  . DL  .  .
 7:  TW  .  . DL  .  .  . DW  .  .  . DL  .  . TW   (7,7) = center star
 8..14 mirror rows 6..0
```

Data form (the engine MUST ship this as data, not as code branches):

- **TW (8):** (0,0) (0,7) (0,14) (7,0) (7,14) (14,0) (14,7) (14,14)
- **DW (17):** (1,1) (2,2) (3,3) (4,4) (1,13) (2,12) (3,11) (4,10) (13,1) (12,2) (11,3) (10,4) (13,13) (12,12) (11,11) (10,10) and center (7,7)
- **TL (12):** (1,5) (1,9) (5,1) (5,5) (5,9) (5,13) (9,1) (9,5) (9,9) (9,13) (13,5) (13,9)
- **DL (24):** (0,3) (0,11) (2,6) (2,8) (3,0) (3,7) (3,14) (6,2) (6,6) (6,8) (6,12) (7,3) (7,11) (8,2) (8,6) (8,8) (8,12) (11,0) (11,7) (11,14) (12,6) (12,8) (14,3) (14,11)

**Required test:** counts are 8 / 17 / 12 / 24, and the layout is symmetric under horizontal flip, vertical flip, and transpose.

### 5.2 Default tile set: "English (100)"

Format `letter count/points`:

```
A 9/1  B 2/3  C 2/3  D 4/2  E 12/1  F 2/4  G 3/2  H 2/4  I 9/1
J 1/8  K 1/5  L 4/1  M 2/3  N 6/1   O 8/1  P 2/3  Q 1/10 R 6/1
S 4/1  T 6/1  U 4/1  V 2/4  W 2/4   X 1/8  Y 2/4  Z 1/10
blanks: 2 (0 points)    rackSize: 7    bingoBonus: 50
```

**Required test:** total tiles (letters + blanks) = 100; total points of letters = 187.

_(Check: A9 B6 C6 D8 E12 F8 G6 H8 I9 J8 K5 L4 M6 N6 O8 P6 Q10 R6 S4 T6 U4 V8 W8 X8 Y8 Z10 = 187.)_

The default set has `locale: en`, `direction: ltr`, and the id `builtin-en-100`.

### 5.3 Move input

```ts
PlacedTile = { r: number; c: number; symbol: string; blank: boolean }
```

- `symbol` is the tile face. For a blank, `symbol` is the letter it **represents** and `blank: true`.
- Symbols are compared after NFC normalization and locale-aware uppercasing (7.2); the engine stores the normalized form.
- Blank tiles are worth 0 points.

### 5.4 Move validation

A move MUST be rejected with the first failing code, in this order:

| Code                     | Condition                                                                                                                                                        |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NO_TILES`               | no tiles placed                                                                                                                                                  |
| `TOO_MANY_TILES`         | more tiles than `rackSize`                                                                                                                                       |
| `OUT_OF_BOUNDS`          | any cell outside the board                                                                                                                                       |
| `DUPLICATE_CELL`         | two placed tiles share a cell                                                                                                                                    |
| `OCCUPIED`               | a placed tile is on a cell already holding a tile                                                                                                                |
| `UNKNOWN_SYMBOL`         | symbol is not exactly one of the tile set's symbols (blank must also represent a symbol in the set). Comparison is plain string equality after NFC normalization |
| `NOT_IN_LINE`            | placed tiles are not all in one row or one column (a single tile is always in line)                                                                              |
| `GAP`                    | along the line, an empty cell lies between the first and last placed tile                                                                                        |
| `SINGLE_TILE_FIRST_MOVE` | board is empty and only one tile is placed                                                                                                                       |
| `CENTER_REQUIRED`        | board is empty and no placed tile covers the center                                                                                                              |
| `NOT_CONNECTED`          | board is non-empty and no placed tile is orthogonally adjacent to a tile already on the board                                                                    |
| `NO_WORD_FORMED`         | no run of length >= 2 contains a new tile                                                                                                                        |

**Soft warnings** (move is still allowed; **[D6]**):

- `SYMBOL_OVER_COUNT`: board tiles of a symbol (non-blank) would exceed the set's count for that symbol.
- `BLANK_OVER_COUNT`: blanks on the board would exceed the set's blank count.

### 5.5 Word finding

After virtually placing the tiles:

1. If more than one tile placed: the **main axis** is the shared row (horizontal) or column (vertical). The main word is the run on that axis containing all new tiles.
2. For every new tile, take the run on the **perpendicular axis**. Keep it if length >= 2 (this is a cross-word).
3. If exactly one tile placed: check both axes; keep each run with length >= 2.
4. Words are deduplicated by (axis, start cell). A word's text is the concatenation of cell symbols in **logical order** (increasing `c` for horizontal, increasing `r` for vertical), with blanks using their represented symbol. Logical order is the reading order of the set's script (see 5.5.1).

### 5.5.1 Direction (LTR / RTL)

- Each tile set has a `direction`. Coordinates are **logical**: `c` increases in the reading direction. For `rtl` sets the board is mirrored on screen: column 0 is drawn at the **right** edge. Row 0 stays at the top for both directions, and vertical words read top to bottom.
- The engine works only in logical coordinates. Mirroring is a rendering concern.
- **Score values do not depend on direction.** The standard layout is mirror-symmetric (tested in 5.1), so a placement scores the same whether the set is LTR or RTL. Direction changes: board mirroring, default entry direction, cursor advance, word reading order and presentation (preview, history, results), and palette order.
- A custom, non-symmetric premium layout is out of scope. If one is added later, premium lookup stays in logical coordinates and the mirror is applied only when drawing **[D16]**.

### 5.6 Scoring

For each word:

```
letterSum = sum over cells of:
              base = blank ? 0 : points(symbol)
              if cell is a NEW tile: base *= (DL ? 2 : TL ? 3 : 1)
wordMultiplier = product over NEW tiles' cells of (DW ? 2 : TW ? 3 : 1)
wordScore = letterSum * wordMultiplier
```

`moveScore = sum(wordScore) + (placed.length === rackSize ? bingoBonus : 0)`

Rules that follow:

- Existing tiles count at face value; their premium squares are spent.
- A blank on DL/TL scores 0; a blank on DW/TW still triggers the word multiplier.
- Two DW cells in one word multiply to x4; two TW to x9; DW+TW x6.
- Each word is scored independently; a new tile at a crossing counts in both words, with its letter premium in both.

Output:

```ts
ScoredMove = {
  words: { text: string; cells: Coord[]; score: number }[];
  bingo: boolean;
  total: number;
  warnings: string[];
}
```

### 5.7 Golden examples (MUST be unit tests)

Board empty unless stated. Letters use the default set.

| #   | Setup / move                                                                                  | Expected                                                                                                                                                                                                          |
| --- | --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E1  | HELLO on row 7, cols 3-7                                                                      | H on DL: 8+1+1+1+1 = 12; O on center DW: x2 = **24**                                                                                                                                                              |
| E2  | HELLO on row 7, cols 7-11                                                                     | H on center DW; O (col 11) on DL: 4+1+1+1+2 = 9; x2 = **18**                                                                                                                                                      |
| E3  | After E1, vertical JOY at (6,7),(7,7)existing O,(8,7); new tiles J and Y                      | 8+1+4 = **13** (no premium on new cells; O's DW already spent)                                                                                                                                                    |
| E4  | After E1, place O at (8,6) and N at (8,7)                                                     | main "ON": O on DL 2+1 = 3; cross "LO" (L existing, O new on DL): 1+2 = 3; cross "ON" (O existing, N new): 1+1 = 2; total **8**                                                                                   |
| E5  | After E1, place S at (7,8)                                                                    | extends to "HELLOS": 4+1+1+1+1+1 = **9** (existing H's DL is spent)                                                                                                                                               |
| E6  | STAINED on row 7, cols 1-7 (7 tiles)                                                          | letters 1+1+2(A on DL)+1+1+1+2 = 9; x2 = 18; +50 bingo = **68**                                                                                                                                                   |
| E7  | E1 but H is a blank                                                                           | H 0 on DL; 0+1+1+1+1 = 4; x2 = **8**                                                                                                                                                                              |
| E8  | E1 but O is a blank                                                                           | H on DL 8; 8+1+1+1+0 = 11; x2 = **22** (word multiplier still applies)                                                                                                                                            |
| E9  | HELLO on row 7, cols 8-12                                                                     | rejected `CENTER_REQUIRED`                                                                                                                                                                                        |
| E10 | First move one tile at center                                                                 | rejected `SINGLE_TILE_FIRST_MOVE`                                                                                                                                                                                 |
| E11 | After E1, one tile at (5,7)                                                                   | rejected `NOT_CONNECTED`                                                                                                                                                                                          |
| E12 | After E1 (H sits at (7,3)), new tiles at (6,3) and (4,3), with (5,3) empty                    | rejected `GAP` (connected to H, but a hole in the line)                                                                                                                                                           |
| E13 | Two tiles not in one row or column                                                            | rejected `NOT_IN_LINE`                                                                                                                                                                                            |
| E14 | RTL fixture set (section 12): "كتاب" on row 7 at logical columns 4-7 (ك c4, ت c5, ا c6, ب c7) | word text is "كتاب" (reading order); letters 3+2+1+2 = 8; ب sits on center DW, x2 = **16**. The same placement with the fixture's `direction` set to `ltr` also scores **16** (direction never changes the score) |

Additionally, the test suite MUST include hand-computed cases for: x4 (two DW), x9 (two TW), x6 (DW+TW), a new tile forming two cross-words at once, and a single tile forming words in both directions.

### 5.8 Turn actions and events

All state changes are events. **State = fold(events)** (recomputed from the log; the log is small).

```ts
type GameEvent =
  | {
      seq;
      atMs;
      type: 'START';
      settings: GameSettings /* includes the tile set snapshot */;
      players: PlayerInfo[];
      firstPlayerIndex: number;
    }
  | {
      seq;
      atMs;
      type: 'MOVE';
      playerId;
      tiles: PlacedTile[];
      words: ScoredWord[];
      score: number;
      bingo: boolean;
      elapsedSeconds: number;
      penalty: number;
      byMemberId;
    }
  | {seq; atMs; type: 'PASS'; playerId; elapsedSeconds: number; penalty: number; byMemberId}
  | {
      seq;
      atMs;
      type: 'EXCHANGE';
      playerId;
      tileCount?: number;
      elapsedSeconds: number;
      penalty: number;
      byMemberId;
    }
  | {seq; atMs; type: 'SKIP_TURN'; playerId; elapsedSeconds: number; penalty: number; byMemberId}
  | {seq; atMs; type: 'ADJUST'; playerId; delta: number; reason: string; byMemberId}
  | {seq; atMs; type: 'UNDO'; targetSeq: number; byMemberId}
  | {seq; atMs; type: 'PAUSE' | 'RESUME'; byMemberId}
  | {seq; atMs; type: 'BEGIN_ENDING'; declaredBy?: string; byMemberId}
  | {seq; atMs; type: 'CANCEL_ENDING'; byMemberId}
  | {seq; atMs; type: 'SET_LEFTOVERS'; playerId; symbols: string[]; byMemberId}
  | {seq; atMs; type: 'FINALIZE'; byMemberId};
```

Rules:

- After MOVE / PASS / EXCHANGE / SKIP_TURN the turn advances to the next player in order.
- **Scoreless turns:** PASS, EXCHANGE, SKIP_TURN increment `consecutiveScoreless`; a MOVE resets it to 0. When it reaches `scorelessTurnLimit` (default 6; 0 disables), the UI shows a banner suggesting the host end the game. It never ends the game on its own **[D11]**.
- **EXCHANGE:** `tileCount` is optional information for the history only. No tile logic.
- **Penalty** is part of the turn-ending event (see section 6) and is added to that player's score as a negative amount.
- **ADJUST:** any integer delta (non-zero) with a reason (<= 80 chars). Shown in history.

### 5.9 Undo

- `UNDO` removes the latest **effective** undoable event, where undoable = MOVE, PASS, EXCHANGE, SKIP_TURN, ADJUST. Repeating undo walks backwards.
- Undoing a turn-ending event restores board, scores, turn pointer and `consecutiveScoreless`, and its penalty is removed.
- Clock after undoing a turn-ending event: the turn returns to that player with `carrySeconds = event.elapsedSeconds` and `turnStartedAtMs = undo.atMs`. Time already spent stays spent (the chess bank is not refunded); the penalty is re-evaluated when the turn ends again.
- START, PAUSE, RESUME, ending events, and the UNDO events themselves are not undoable (use CANCEL_ENDING for the ending flow).
- The history UI shows undone events struck through, with who undid them.

### 5.10 Ending and final scoring

- `BEGIN_ENDING` moves status to `ending` and stops the clock. `CANCEL_ENDING` returns to `in_progress` and resumes the clock as if paused and resumed.
- `declaredBy` is set when a player declares "I'm out of tiles" (the **finisher**). If the host ends manually, there is no finisher.
- `SET_LEFTOVERS` records each player's leftover tile symbols (blank is `?`, worth 0). It can be replaced until FINALIZE. Symbols must exist in the set.
- On `FINALIZE`:
  - Each non-finisher: `score -= sum(points of own leftovers)`.
  - If there is a finisher: `finisher.score += sum(points of all other players' leftovers)`.
  - If no finisher: nobody gains; everyone only subtracts their own.
  - The unfinished current turn is discarded without penalty.
- Result: ranking by final score descending. Ties share a rank and are shown as tied (no tiebreak in v1).

**Worked example (required test):** A 300, B 280, C 250. A goes out. B leftovers {Q, I, ?} = 11; C leftovers {E} = 1. Final: A = 300 + 12 = **312**, B = 280 - 11 = **269**, C = 250 - 1 = **249**.

---

## 6. Timer

```ts
TimerSettings = { mode: 'none' | 'chess' | 'fixed'; seconds: number; penaltyPerMinute: number }
```

- `chess`: `seconds` = starting time **bank per player**. Only the active player's bank runs.
- `fixed`: `seconds` = allowed time **per turn**. Resets every turn.
- `penaltyPerMinute`: points deducted per **started** minute of overtime (0 = no penalty). Defaults: chess 1500 s, fixed 120 s, penalty 10 **[D5]**.

### 6.1 State and math (pure, with injected `nowMs`)

```ts
ClockState = {
  banks: Record<PlayerId, number>;   // chess: seconds left at start of this player's next/current turn
  turnStartedAtMs: number | null;    // null when paused, ending, lobby, or finished
  carrySeconds: number;              // seconds of the current turn already elapsed before turnStartedAtMs
  cumulativeOvertime: Record<PlayerId, number>; // total accumulated overtime seconds across turns per player
}
elapsed(now)  = carrySeconds + (turnStartedAtMs ? (now - turnStartedAtMs)/1000 : 0)
allowed       = chess ? banks[active] : seconds
turnOvertime(now) = max(0, elapsed - allowed)
totalOvertime(active) = (cumulativeOvertime[active] || 0) + turnOvertime(now)
projectedPenalty(active, now) = ceil(totalOvertime(active) / 60) * penaltyPerMinute
```

When a turn ends (MOVE/PASS/EXCHANGE/SKIP_TURN):

- Cumulative overtime is updated: `newCumulative = prevCumulative + turnOvertime`.
- `penalty = ceil(newCumulative / 60) * penaltyPerMinute - ceil(prevCumulative / 60) * penaltyPerMinute` (incremental penalty based on cumulative overtime).
- chess: `banks[active] = max(0, banks[active] - elapsed)` (clamped, so overtime is never penalized twice).
- next player's `carrySeconds = 0`, `turnStartedAtMs = event.atMs`.

**Required tests:**

- Chess, bank 60 s, penalty 10: turn uses 130 s -> overtime 70 -> ceil(70/60) = 2 -> **-20**, bank becomes 0. Next turn of 45 s (total cumulative 115 s -> ceil(115/60) = 2 -> 20 total, incremental 0).
- Fixed 120 s: 120 s exactly -> 0; 121 s -> **-10**; 241 s -> **-30**.
- Pause: PAUSE at 30 s elapsed, RESUME later: elapsed stays 30 s plus time after resume.
- Undo carry behavior from 5.9.
- `mode: 'none'`: no clock fields displayed, no penalty.

### 6.2 Sync

- Server events carry server time (`atMs`). Every state broadcast includes `serverNowMs`. Clients compute `offset = serverNowMs - Date.now()` on receipt and render with `Date.now() + offset`. UI ticks every 250 ms. The client never decides a penalty; the server computes it when the turn ends.
- Timer expiry **MUST NOT** auto-skip in v1. The clock shows overtime in red with the total cumulative penalty.

### 6.3 UI

- Active player's phone: full-width banner "YOUR TURN" with big countdown (bank or turn time), pulsing border; turns red in overtime with total cumulative penalty (-N pts).
- Big screen: all banks (chess) or the active timer (fixed); active player's row highlighted.
- Collapsible notification top banner includes player details and an Exit Room / Leave Room button for online rooms.
- Optional later: beep at 10 s remaining.

---

## 7. Tile sets (library, editor, languages, direction)

### 7.1 Model

```ts
TileSet = {
  id: string; name: string; version: 1; builtIn?: boolean;
  locale: string;                       // BCP 47, e.g. "en", "ar", "id", "tr"
  direction: 'ltr' | 'rtl';
  tiles: { symbol: string; count: number; points: number }[];   // array order = palette order
  blanks: number; rackSize: number; bingoBonus: number;
}
// Added by the server on read: revision: number; createdAt; updatedAt; canEdit: boolean
```

### 7.2 Text rules (any language)

- **Symbol:** trimmed, NFC-normalized, 1-3 **grapheme clusters** (`Intl.Segmenter`, grapheme granularity; feature-detect, with a tested fallback of base code point + following combining marks `\p{M}`).
- **Allowed code points:** Unicode categories **L, M, N** only. Rejected: whitespace, control and format characters (including bidi controls U+202A-202E, U+2066-2069, U+200E, U+200F, and ZWJ/ZWNJ in v1), punctuation, symbols, emoji, and `?` (reserved for blank) **[D18]**.
- **Case:** normalize with `toLocaleUpperCase(locale)` (a no-op for uncased scripts such as Arabic, Hebrew, Devanagari). Uniqueness is checked on the normalized form. Locale rules must work (for example `tr`: `i` -> `İ`).
- **Marks are never stripped:** an Arabic letter with a diacritic is a different symbol from the bare letter.
- **Input is restricted to the set's symbols.** A player can only place a symbol that exists in the active tile set. Typing, the palette, and blank choices all offer only those symbols. Matching is plain string equality against the set's symbol list after NFC normalization: no fuzzy matching, no partial matching, no stripping, and no per-script special cases. A key that produces no set symbol is ignored and shows "Not in this tile set".
- **Logical order, no shaping in the engine.** Symbols are stored in logical order. Each board tile shows its own letter; joined shaping of words in lists is done by the renderer.
- **Limits:** `name` 1-40 graphemes (any script); up to 120 distinct symbols; `count` integer 0-99; `points` integer 0-99; `blanks` 0-10; `rackSize` 1-10 (default 7); `bingoBonus` 0-200 (default 50); at least one tile with `count >= 1`; `locale` must pass `Intl.getCanonicalLocales`; JSON payload <= 32 KB.
- A locale unknown to the runtime is allowed (uppercasing falls back to the root locale).

### 7.3 Server library and ownership

- Tile sets are **stored on the server** (SQLite, they never expire) in one shared library that every host can read. Names need not be unique.
- The built-in "English (100)" (`id: builtin-en-100`) is seeded at boot and is read-only. Duplicate it to change it.
- **Ownership without accounts:** each browser generates a random 128-bit `ownerKey` once (`crypto.getRandomValues`), keeps it in `localStorage` (`scrabble.ownerKey.v1`), and sends it as the `X-Owner-Key` header on writes. The server stores only its SHA-256 hash with the set. Only a request with the matching key may update or delete that set. Anyone may read or duplicate any set. A lost key means the set can no longer be edited, but it can still be used and duplicated **[D17]**.
- **Optimistic concurrency:** updates send `If-Match: <revision>`; a mismatch returns 409 with the current set.
- **Abuse limits:** at most 500 sets in total, 50 per owner key, 10 writes/min per IP, plus the size limits in 7.2. There is no moderation tooling in v1 (known risk).
- A running game never reads the library: the chosen set is **snapshotted** into the START event (sections 5.8 and 9), so later edits or deletion do not affect it.

### 7.4 REST API (JSON, UTF-8)

| Method and path                | Purpose                                                                                   |
| ------------------------------ | ----------------------------------------------------------------------------------------- |
| `GET /api/tilesets?locale=&q=` | List summaries: id, name, locale, direction, tile count, total points, updatedAt, canEdit |
| `GET /api/tilesets/:id`        | Full set                                                                                  |
| `POST /api/tilesets`           | Create (requires `X-Owner-Key`)                                                           |
| `PUT /api/tilesets/:id`        | Replace (owner key and `If-Match`)                                                        |
| `DELETE /api/tilesets/:id`     | Delete (owner key)                                                                        |

`canEdit` is computed from the request's `X-Owner-Key`. Error statuses: 400 (validation, with per-field messages), 403, 404, 409, 413, 429. Validation reuses the engine's `tileset.ts` and `text.ts`.

### 7.5 Editor UX

- **Library screen:** list with search, locale filter, direction badge and "yours" badge. Actions: use (lobby), view, duplicate, edit and delete (only if `canEdit`), import JSON, export JSON.
- **Editor fields:** name, locale, direction (LTR / RTL), rack size, bingo bonus, blanks, and a tile table (symbol, count, points) with move up/down buttons (palette order).
- **Bulk add:** paste or type a string of letters; the app splits it into graphemes and adds rows (count 1, points 1) for symbols not already present, so entering a non-Latin alphabet is fast.
- **Validation:** inline per-field messages; live totals (tiles, points); duplicate detection after normalization.
- **Preview:** a palette and a sample word row rendered in the chosen direction with the real font stack.
- **Import** re-validates everything; **export** contains all fields except server-managed ones.

### 7.6 Local mode (before the server exists)

Local quick play (M3) uses the built-in set plus JSON-imported sets held in memory. The same validation code is used everywhere (`engine/tileset.ts`, `engine/text.ts`).

---

## 8. Data model (shared types)

```ts
type PlayerId = string;
type MemberId = string;
interface Coord {
  r: number;
  c: number;
}
type Premium = 'DL' | 'TL' | 'DW' | 'TW';
interface BoardLayout {
  size: number;
  center: Coord;
  premiums: Record<string, Premium>; /* key "r,c" */
}
interface BoardTile {
  symbol: string;
  blank: boolean;
  points: number;
  moveSeq: number;
  playerId: PlayerId;
}
type Board = (BoardTile | null)[][];

interface PlayerInfo {
  id: PlayerId;
  memberId: MemberId;
  name: string;
  color: string;
}
interface GameSettings {
  tileSet: TileSet; // snapshot
  timer: TimerSettings;
  scorelessTurnLimit: number; // default 6, 0 = off
}
type GameStatus = 'lobby' | 'in_progress' | 'paused' | 'ending' | 'finished';

interface GameState {
  status: GameStatus;
  settings: GameSettings;
  players: PlayerInfo[]; // in turn order
  board: Board;
  scores: Record<PlayerId, number>;
  turnIndex: number;
  turnNumber: number;
  consecutiveScoreless: number;
  clock: ClockState;
  events: GameEvent[]; // full log including UNDO events
  ending?: {finisherId?: PlayerId; leftovers: Record<PlayerId, string[]>};
  result?: {ranking: {playerId: PlayerId; score: number; rank: number}[]};
}

interface Member {
  id: MemberId;
  name: string;
  role: 'player' | 'spectator';
  isHost: boolean;
  connected: boolean;
}
```

`status: 'paused'` is derived from PAUSE/RESUME events.

---

## 9. Server and protocol

### 9.1 Responsibilities

- The server is the **only authority**. Clients send **intents**; the server checks permission, phase, and engine rules, appends events, then broadcasts a full state snapshot. There is no hidden information in Route B, so every member gets the same `game` object plus their own `me`.
- Transport: WebSocket via Socket.IO for everything inside a room. Tile set CRUD uses REST (7.4). One Node process serves the built web app, the REST API, and the socket on the same origin.

### 9.2 Messages

Client -> server (`intent`, all validated with zod, each acknowledged `{ok:true}` or `{ok:false, code, message, details?}`):

| Intent                                                            | Who                             | Notes                                                                                                                                 |
| ----------------------------------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `CREATE_ROOM {name, playing}`                                     | anyone                          | returns `{roomCode, sessionToken, memberId}`                                                                                          |
| `JOIN_ROOM {code, name, role}`                                    | anyone                          | returns `{sessionToken, memberId}`                                                                                                    |
| `RESUME_SESSION {code, sessionToken}`                             | anyone                          | reattach after refresh                                                                                                                |
| `UPDATE_SETTINGS {tileSetId, timer, scorelessTurnLimit}`          | host, lobby                     | server loads the set from the library and keeps a snapshot in `lobbySettings`; `START_GAME` copies that snapshot into the START event |
| `SET_MEMBER_ROLE {memberId, role}`                                | host, lobby                     |                                                                                                                                       |
| `SET_TURN_ORDER {playerIds[]}`                                    | host, lobby                     |                                                                                                                                       |
| `START_GAME {firstPlayerIndex?}`                                  | host, lobby                     | 2-4 players required                                                                                                                  |
| `PLAY_MOVE {tiles}`                                               | current player or host          | server re-runs engine scoring                                                                                                         |
| `PASS {}` / `EXCHANGE {tileCount?}`                               | current player or host          |                                                                                                                                       |
| `PAUSE {}` / `RESUME {}` / `UNDO {}` / `SKIP_TURN {}`             | host                            |                                                                                                                                       |
| `ADJUST_SCORE {playerId, delta, reason}`                          | host                            |                                                                                                                                       |
| `BEGIN_ENDING {declaredBy?}` / `CANCEL_ENDING {}` / `FINALIZE {}` | host (declare: that player too) |                                                                                                                                       |
| `SET_LEFTOVERS {playerId, symbols}`                               | that player or host             | ending only                                                                                                                           |
| `KICK {memberId}` / `TRANSFER_HOST {memberId}`                    | host                            |                                                                                                                                       |
| `REMATCH {}`                                                      | host, finished                  | new game, same room and settings, scores reset                                                                                        |

Server -> client:

- `state`: `{ version, serverNowMs, roomCode, me: {memberId, role, isHost}, members: Member[], game: GameState | null, lobbySettings }`. Sent to the whole room after every accepted intent and on connect/reconnect. Clients replace local state; no diffing.
- `kicked`, `room_closed`.

### 9.3 Error codes

`BAD_REQUEST`, `ROOM_NOT_FOUND`, `ROOM_FULL`, `NAME_TAKEN`, `FORBIDDEN`, `WRONG_PHASE`, `NOT_YOUR_TURN`, `INVALID_MOVE` (details: the engine reason code), `RATE_LIMITED`, `NOT_ENOUGH_PLAYERS`.

### 9.4 Rooms and sessions

- Room code: 5 characters from `ABCDEFGHJKMNPQRSTUVWXYZ23456789` (no look-alikes).
- Limits: 4 players, 20 spectators per room; names 1-24 **graphemes** (trimmed, any script, NFC-normalized); max 200 live rooms. Bidi control characters (U+202A-202E, U+2066-2069, U+200E, U+200F) and other control characters are stripped from names to prevent display spoofing.
- `sessionToken`: 128-bit random; stored hashed server-side; sent in the Socket.IO handshake `auth`.
- Reconnect keeps member identity; `connected` flag updates; game never pauses automatically on disconnect.
- Rooms expire after 24 h with no connected members **[D13]**.
- Rate limits: 10 intents/s per socket; 5 room creations/min per IP.
- Host disconnect does not transfer host. Known limitation: if the host loses their token, use `TRANSFER_HOST` earlier. Stretch: host PIN.

### 9.5 Persistence

- Append every event and member change to **SQLite** (`better-sqlite3`). Tables: `rooms(code, created_at, updated_at, settings_json)`, `members(room_code, member_id, token_hash, name, role, is_host)`, `events(room_code, seq, json, PRIMARY KEY(room_code, seq))`, `tile_sets(id PRIMARY KEY, name, locale, direction, json, owner_key_hash, revision, created_at, updated_at)`. `tile_sets` is independent of rooms and never expires; the built-in English set is seeded at boot (idempotent). Back up the DB file (PLAN section 10).
- On boot, rooms load lazily from the log on first connection; state is recomputed by folding events. The server restarting mid-game MUST NOT lose the game.

---

## 10. UI specification

### 10.1 Screens

1. **Home:** Create room / Join room / Tile sets.
2. **Lobby (host):** code, QR, link, members, role toggles, turn order, settings, Start.
3. **Lobby (others):** waiting view with member list.
4. **Board View (big screen):** board large on the left; right column: scoreboard (rank, color, name, score, clock), last move summary, scrollable history. Host control bar (collapsible): Pause, Undo, Adjust score, Skip turn, End game.
5. **Play View (phone):** compact scoreboard and timer; board; entry panel; Pass and Exchange buttons.
6. **Ending:** leftover entry per player, finisher marker, live preview of final scores, Finalize.
7. **Results:** ranking, per-player score breakdown, best move, word list, history, export (JSON and CSV), Rematch.
8. **Tile set library and editor** (7.5), reachable from Home and from the lobby picker.

View selection: spectators default to Board View; players default to Play View; host defaults to Board View if not playing, Play View with a host drawer if playing. Any member can switch views. Board View is for width >= 1024 px landscape.

### 10.2 Move entry (the core interaction)

- Tap a cell -> sets the **cursor**; tapping the cursor cell toggles between **along** (the reading direction) and **down**. A small arrow shows it and is mirrored with the board. Default: along. For LTR sets that is visually right, for RTL sets visually left.
- Typed text is split into graphemes (IME composition is handled on `compositionend`) and each grapheme is looked up in the set's symbol list (7.2). Multi-grapheme symbols (digraphs) are entered from the palette only.
- Typing a letter (hardware or on-screen keyboard/palette) places a tile at the cursor and advances to the next cell, **skipping occupied cells**. Backspace removes the last placed new tile and moves back. Tapping a newly placed tile removes it.
- Blank: palette "?" button, rack "?" tile, or `?` key opens a modal to choose the represented letter. Shown outlined/lowercase with 0 points.
- Palette shows all symbols of the active tile set with their points, in the set's order and direction (RTL sets flow right to left). Exceeding a symbol's count shows a warning, never a block. The palette is always available, so no special keyboard is required.
- Live preview strip: list of words with scores, total, bingo tag, plain-language error when invalid (e.g. "Tiles must be in one line", "First word must cover the center star").
- **Submit** enabled only when the engine reports valid. **Clear** removes all new tiles.
- Pass and Exchange open a confirm dialog (Exchange has an optional tile count field) **[D14]**. Submit has no confirm; the host can undo.
- New tiles are shown distinct from placed ones (colored by the mover); after submit, last move's tiles are highlighted for the next turn.

### 10.3 Board rendering

- Premium squares colored AND labeled (text "TW", "DW", "TL", "DL", star at center); never color-only.
- Letters large; points as a small subscript at the inline-end bottom corner (CSS logical properties, so it mirrors). Blanks show no points.
- For `rtl` sets the grid is mirrored (`dir="rtl"`): logical column 0 is drawn at the right edge, row 0 stays at the top. Premium squares are identical under mirroring (5.5.1). Words from the set (preview strip, history, results) use the set's `dir` and `<bdi>` isolation.
- Board scales to fit the available area; on phones the entry area auto-zooms to the cursor.

### 10.4 Status banners

Paused, "Scoreless turns: N/limit", "Ending: enter leftover tiles", disconnected/reconnecting, "Not your turn: Name is playing".

### 10.5 Accessibility

Keyboard operable board entry; `aria-live="polite"` announcements for turn changes and scores; contrast AA; scalable text.

### 10.6 Misc

- Board View requests a **screen wake lock** when supported.
- All UI strings live in one module (`strings.ts`) so translation is possible later **[D9]**.

### 10.7 Internationalization and bidi rules

- Use CSS **logical properties** (`margin-inline-start`, `inset-inline-end`, `text-align: start`) in the board, palette, and word lists.
- Set `dir` explicitly on: the board, the palette, preview-strip words, history word text, the results word list, and the tile set editor preview. App chrome stays LTR (English) in v1.
- Wrap all user-provided or set-provided text in `<bdi>` (or `dir="auto"`): player names, set names, words.
- Font stack with Arabic, Hebrew, and Indic fallbacks (for example `system-ui, "Noto Sans", "Noto Naskh Arabic", "Noto Sans Arabic", "Noto Sans Hebrew", "Noto Sans Devanagari", sans-serif`). Self-hosted font subsets only if testing on the big-screen device shows gaps (record in `DECISIONS.md`). Check Arabic joining in word lists and single letters on tiles.
- Numerals: Latin digits for scores and clocks in v1. Premium labels (TW/DW/TL/DL) stay Latin text.
- Exports: JSON as UTF-8; CSV as UTF-8 **with BOM** so spreadsheet apps read it correctly.
- No byte-based truncation anywhere; all text limits count graphemes.

---

## 11. Non-functional requirements

- Browsers: latest 2 major versions of Chrome, Safari (iOS 16+), Firefox, Edge.
- Latency: accepted intent reflected on all clients < 300 ms on a normal connection. Reconnect < 5 s.
- Security: validate every payload server-side; no trust in client-computed scores (the server re-scores); escape all user text (React default; no `dangerouslySetInnerHTML`); no PII beyond display names.
- Code: TypeScript strict; no `any` without a comment; engine has no dependencies on Node or browser APIs.
- Size budget: web bundle < 300 KB gzipped for the initial load (excluding QR lib split if needed; fonts excluded).
- Internationalization: `Intl.Segmenter` is used for grapheme splitting with a tested fallback (base + combining marks); the server and the client share one validator.

---

## 12. Test requirements (summary)

1. **Engine unit tests:** all of section 5.7; layout counts and symmetry; tile set totals; validation order; every error code; soft warnings.
2. **Reducer/event tests:** turn rotation, scoreless counter, undo chain (including undo of penalty and carry-over clock), ADJUST, endgame worked example, rematch reset.
3. **Timer tests:** all cases in 6.1 with an injected clock.
4. **Protocol tests:** in-process server with 3 socket clients: create/join/permissions, not-your-turn, host-only actions, name collision, reconnect with token, snapshot parity across roles.
5. **Persistence test:** play moves, restart the server process, state identical.
6. **UI tests (light):** entry cursor behavior (skip occupied, backspace, blank), preview and error text.
7. **i18n and tile set tests:** Unicode validation (NFC, graphemes, forbidden categories, `?`, bidi controls); locale uppercasing including `tr`; uniqueness after normalization; bulk-add splitting; RTL parity (E14: same score LTR vs RTL); word text in reading order; mirrored board mapping (logical column to visual x); REST ownership (right and wrong key, 409 on stale revision, limits, 403/404); library survives a server restart.
8. **E2E (late, optional):** Playwright with 3 browser contexts playing a short game, including one game with the RTL fixture.

**Fixtures:** `rtl-fixture` = Arabic letters ا=1 ب=2 ت=2 ك=3 ل=1 م=2 ن=1 ر=1, count 5 each, 2 blanks, `rackSize` 7, `bingoBonus` 50, `locale: ar`, `direction: rtl`. These are test values only, not an official distribution.

---

## 13. Decisions (reviewed and confirmed)

All decisions below were reviewed by the product owner and confirmed. D18 was changed from its original default; every other decision keeps its original default. Nothing here is open.

| ID  | Question                  | Decision                                                                                                                                                                                                                          | Alternative (not chosen)                                                                           |
| --- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| D1  | Who enters a move?        | The mover, on their own device; host can enter for anyone                                                                                                                                                                         | Host only (one person types for everyone)                                                          |
| D2  | Who can undo?             | Host only                                                                                                                                                                                                                         | Mover can undo own last move until the next move is submitted                                      |
| D3  | Word validation           | None (honor system, host undo)                                                                                                                                                                                                    | Bundled dictionary check with challenge flow (stretch)                                             |
| D4  | Tile set storage          | **Server-side shared library** (SQLite), readable by all hosts; JSON import/export; snapshot into the game at start                                                                                                               | Per-device storage only                                                                            |
| D5  | Overtime penalty          | Per started minute x rate (default 10)                                                                                                                                                                                            | Flat penalty, or auto-skip on expiry                                                               |
| D6  | Over-count tiles on board | Warning only                                                                                                                                                                                                                      | Hard block                                                                                         |
| D7  | Room size                 | 2-4 players, 20 spectators                                                                                                                                                                                                        | Up to 6 players                                                                                    |
| D8  | Accounts                  | None                                                                                                                                                                                                                              | Optional login later                                                                               |
| D9  | UI language               | English UI v1, strings centralized; **game content (board, palette, words) supports any script and RTL**                                                                                                                          | Translate the UI; mirror the whole UI chrome for RTL languages                                     |
| D10 | Exchange detail           | Optional tile count in history only                                                                                                                                                                                               | Required count                                                                                     |
| D11 | Scoreless limit reached   | Banner only, host decides                                                                                                                                                                                                         | Auto-end                                                                                           |
| D12 | First player              | Join order; host can reorder or randomize                                                                                                                                                                                         | Random by default                                                                                  |
| D13 | Room expiry               | 24 h with no connected members                                                                                                                                                                                                    | Keep forever, or 1 h                                                                               |
| D14 | Confirmations             | Pass/Exchange confirm; Submit no confirm                                                                                                                                                                                          | Confirm everything                                                                                 |
| D15 | Hosting                   | One Node service serving web + REST + socket + SQLite file (persistent volume required)                                                                                                                                           | Split static host + managed realtime                                                               |
| D16 | What RTL changes          | Mirrors the board, sets reading order and entry direction. **Score values are unchanged** because the premium layout is mirror-symmetric                                                                                          | Direction also affects scoring (needs a non-symmetric premium layout; define exactly what changes) |
| D17 | Library access            | All sets public; edit/delete by owner key (hashed, per browser)                                                                                                                                                                   | Private by default with share links; or accounts                                                   |
| D18 | Symbol rules              | **Confirmed, changed from default:** input is restricted to the active set's symbols, and comparison is simple exact string equality (after NFC). Symbol definitions remain 1-3 graphemes, Unicode L/M/N only, marks not stripped | Allow free-form input and fuzzy matching (more complex comparison, more edge cases)                |
| D19 | Non-English built-ins     | Only English (100) built in; other languages are user-created                                                                                                                                                                     | Ship vetted sets per language (needs a trustworthy source for each)                                |

---

## 14. Tile Distribution & Player Racks (v1.1)

> Every subsection below extends `v1.0` when `distributionMode` is `'manual'`. Nothing in Section 14 alters `distributionMode: 'off'` behavior.

### 14.1 Distribution mode

Rooms and games add `distributionMode?: 'off' | 'manual' | 'auto'` to `LobbySettings`, `UPDATE_SETTINGS`, `GameSettings`, and the `START` event, with a default of `'off'`:

- **`off` (Scorekeeper Only, default):** MUST behave **identically to v1.0** (`SPEC.md` §§1–13). No `racks`, `myRack`, `allRacks`, `rackCounts`, `bagCounts`, `unseenCounts`, or `bagTotal` state is tracked or emitted; moves trigger only soft over-count warnings (**[D6]**); `EXCHANGE` takes only an optional `tileCount` with no tile logic; `BEGIN_ENDING` initializes empty leftovers.
- **`manual` (Manual Racks for physical bag):** Tracks per-player racks up to `tileSet.rackSize` tiles (`'?'` represents a blank). Racks start empty `[]` on `START`, and players type or tap the physical tiles they drew using `SET_RACK` against the remaining unallocated pool (`tileSet - board - allRacks`).
- **`auto` (Auto Deal for digital bag):** Server-managed shuffled digital bag for online rooms (specified in §15). Offline Quick Play remains `'off'` and `'manual'` until Milestone 4.

### 14.2 Roles and permissions

When `distributionMode` is `'manual'`, the server maintains canonical `racks` and projects role-specific snapshots per connected member (`getSnapshotForMember`):

| Role                                             | What they can SEE (`RoomStateSnapshot.game`)                                                                                                                                                                                                                                                                                                                                                              | What rack-mode ACTIONS they can take                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Player** (own turn)                            | Only own `myRack: string[]`; numeric `rackCounts` for all players; combined `unseenCounts` (`tileSet - board - myRack`, i.e. bag + opponent racks combined); `bagTotal`. **MUST NOT** receive canonical `racks`, `allRacks`, `bagCounts`, or opponent tile symbols inside `events` (`SET_RACK`, `HOST_SET_RACK`, `EXCHANGE` `symbols` are redacted for `ev.playerId !== self`, keeping only `tileCount`). | `SET_RACK` (own rack only, `manual` mode only, while `in_progress` or `paused`); `PLAY_MOVE` (validated against `myRack`); `EXCHANGE { symbols }` (validated against `myRack` and `bagTotal`); `BEGIN_ENDING { declaredBy: self }`; `SET_LEFTOVERS` (own leftovers during `ending`).                                                                                                                                                                     |
| **Player** (other player's turn)                 | Same redacted player view as above (own `myRack`, `rackCounts`, `unseenCounts`, `bagTotal`).                                                                                                                                                                                                                                                                                                              | `SET_RACK` (own rack only, `manual` mode only, allowed on any turn while `in_progress` or `paused` so players can log drawn physical tiles while waiting); `BEGIN_ENDING { declaredBy: self }`; `SET_LEFTOVERS` (own leftovers during `ending`). Cannot submit `PLAY_MOVE` or `EXCHANGE` out of turn (`NOT_YOUR_TURN`).                                                                                                                                  |
| **Spectator**                                    | Full open `allRacks: Record<PlayerId, string[]>`; `rackCounts`; exact `bagCounts: Record<Symbol, number>` (`tileSet - board - allRacks`); `bagTotal`; unredacted `events`.                                                                                                                                                                                                                                | Read-only observation. Rejected with `FORBIDDEN` on `SET_RACK`, `HOST_SET_RACK`, `PLAY_MOVE`, and `EXCHANGE`.                                                                                                                                                                                                                                                                                                                                            |
| **Host** (`isHost: true`, independent of `role`) | Sees according to `me.role`: a **spectator** host (Big Screen) sees open `allRacks` and exact `bagCounts`; a **player** host sees only own `myRack` and `unseenCounts` (cannot peek at opponents' racks via socket state).                                                                                                                                                                                | Lobby: `UPDATE_SETTINGS { distributionMode }`. In game (`manual` mode): `HOST_SET_RACK { playerId, symbols }` for any player during `in_progress`, `paused`, or `ending` (rejected with `FORBIDDEN` for non-hosts). Retains `UNDO`, `SKIP_TURN`, `PAUSE`/`RESUME`, `ADJUST_SCORE`, `BEGIN_ENDING`, `CANCEL_ENDING`, `SET_LEFTOVERS`, `FINALIZE` (and in `'off'` mode only, `PLAY_MOVE`/`PASS`/`EXCHANGE` for the active player; see §19 for rack modes). |

### 14.3 Move and exchange rules

When `distributionMode` is `'manual'`:

- **Rack ownership on `MOVE`:** Every placed tile in `PLAY_MOVE` MUST come from the active player's current rack (`racks[playerId]`):
  - A tile with `blank: false` consumes one matching normalized `symbol`.
  - A tile with `blank: true` consumes one `'?'` blank tile.
  - **Failure behavior:** If any placed tile is missing from `racks[playerId]` (tested after board geometry/tile-set validation passes), the move MUST be **hard-rejected** with error code `INVALID_MOVE` and a message naming the missing symbol (prompting the player to update their rack or ask the host to adjust it). No tiles are placed on the board, no score or clock changes occur, no turn advances, and no event is appended.
  - **Success behavior:** The consumed tiles are removed from `racks[playerId]` (preserving relative order of remaining tiles).
- **Manual `EXCHANGE` rules:**
  - `EXCHANGE` MUST include `symbols: string[]` (`1 <= symbols.length <= tileSet.rackSize`); if `tileCount` is also sent, it MUST equal `symbols.length`. Omitting `symbols` in rack mode MUST be rejected with `BAD_REQUEST`.
  - Every symbol in `symbols` MUST exist in the active tile set (`'?'` allowed if `tileSet.blanks > 0`) and MUST be present in `racks[playerId]`.
  - **Bag total rule (`symbols.length` vs `bagTotal`):** `symbols.length` MUST satisfy `symbols.length <= bagTotal`, where `bagTotal = sum(tileSet - board - allRacks)`. Attempting to exchange more tiles than remain unallocated in `bagTotal` MUST be rejected with `BAD_REQUEST`.
  - **Success behavior:** Exchanged `symbols` are removed from `racks[playerId]` (returning them to the unallocated pool) and `consecutiveScoreless` increments by 1. In `manual` mode, the player subsequently enters their newly drawn replacement tiles via `SET_RACK`.

### 14.4 Endgame settlement

When `distributionMode` is `'manual'`:

- **No empty-rack requirement:** A player MAY declare `BEGIN_ENDING { declaredBy }` even while still holding tiles on their rack.
- **Auto-populated leftovers:** On `BEGIN_ENDING`, `ending.leftovers[playerId]` is initialized from each player's tracked rack `racks[playerId]` (preserving `'?'` for blanks).
- **Pool validation & rack sync on `SET_LEFTOVERS`:** During `ending`, `SET_LEFTOVERS { playerId, symbols }` MUST validate `symbols` (`0..tileSet.rackSize`) against the remaining unallocated pool (`tileSet - board - otherPlayersRacks`), and MUST update `racks[playerId]` to `[...symbols]` in addition to updating `ending.leftovers[playerId]`. Host MAY also use `HOST_SET_RACK` during `ending` to update both `racks[playerId]` and `ending.leftovers[playerId]`.
- **Leftover scoring formula on `FINALIZE` (unchanged from v1.0):** Let `leftoverPoints(p)` be the sum of tile point values in `ending.leftovers[p]` (with `'?'` worth 0 points):
  - **When a finisher `f` (`declaredBy`) is set:**
    - Every other player `p != f` loses their own leftover points: `finalScore(p) = baseScore(p) - leftoverPoints(p)` (`finisherBonus = 0`).
    - The finisher `f` gains the sum of all opponents' leftover points: `finalScore(f) = baseScore(f) + sum over p != f of leftoverPoints(p)` (`finisherBonus = sum over p != f of leftoverPoints(p)`, and `f`'s own leftovers are not subtracted).
  - **When no finisher is set (`declaredBy` omitted):**
    - Every player `p` loses their own leftover points: `finalScore(p) = baseScore(p) - leftoverPoints(p)` (`finisherBonus = 0`). No player receives a bonus.

### 14.5 Host rack edit

- **Action & validation:** The host (`actor.isHost === true`) MAY issue `HOST_SET_RACK { playerId, symbols }` in `'manual'` mode during `in_progress`, `paused`, or `ending`. `symbols` (`0..tileSet.rackSize`) are normalized and validated against the active tile set and remaining unallocated pool (`tileSet - board - otherPlayersRacks`). During `ending`, `HOST_SET_RACK` updates both `racks[playerId]` and `ending.leftovers[playerId]`.
- **Audit entry:** Accepted edits append `{ seq, atMs, type: 'HOST_SET_RACK', playerId, symbols, tileCount, byMemberId }` to `GameState.events` (persisted in SQLite).
- **Where it appears:**
  - Included in `GameState.events` (projected: **Spectator** views receive full `symbols` and `tileCount`; **Player** views receive full `symbols` only if `ev.playerId === self`, and `symbols: []` with `tileCount` for any other player).
  - Rendered chronologically in the **Move History / Audit Log** UI and included in **CSV audit exports** with Host override attribution (`byMemberId`). _(UI rendering in `MoveHistory` and CSV export is scheduled for Milestone 2.)_

### 14.6 Undo

- **Undoable events:** `MOVE`, `PASS`, `EXCHANGE`, `SKIP_TURN`, `ADJUST`, `SET_RACK`, and `HOST_SET_RACK`.
  - **Strict LIFO:** Room `UNDO` always undoes the most recent undoable event, per SPEC §5.9 (no target sequence picker).
  - Undoing a `SET_RACK` or `HOST_SET_RACK` removes that rack update and restores the rack and pool counts to their state immediately before that update (keeping the current turn and clock running undisturbed, like `ADJUST`).
  - Because undo is strict LIFO, if a rack edit (`SET_RACK` or `HOST_SET_RACK`) was made after a `MOVE` or `EXCHANGE`, a host room `UNDO` removes the rack edit first (retaining the move), and a second room `UNDO` then removes the move (restoring the pre-move rack state).
- **Non-undoable events:** `START`, `PAUSE`, `RESUME`, `BEGIN_ENDING`, `CANCEL_ENDING`, `SET_LEFTOVERS`, `FINALIZE`, and `UNDO` itself.

---

## 15. Auto Bag Mode (v1.2 — Approved)

> Applies when `distributionMode` is `'auto'`. `distributionMode: 'off'` (§§1–13) and `distributionMode: 'manual'` (§14) remain unchanged.

### 15.1 Bag shuffle and storage

- When starting or rematching a game with `distributionMode: 'auto'`, the server builds the full flattened tile multiset from `settings.tileSet` (each normalized `symbol` repeated `count` times, plus `blanks` copies of `'?'`) and shuffles it via Fisher-Yates using `crypto.randomInt` (passed into the pure engine via an injected `rng(maxExclusive)` callback; `src/engine/` never calls `Math.random()`).
- The initial shuffled sequence `bagOrder: string[]` is stored directly on the `START` event (persisted in SQLite `events`).

### 15.2 Initial 7-tile deal

- On `START` in `'auto'` mode, each player in `players` order (`0 .. players.length - 1`) is dealt sequentially up to `tileSet.rackSize` tiles (default `7`) from the front of `bagOrder` (`min(tileSet.rackSize, remainingBag)`).
- Remaining undealt tiles form `bag: string[]` in `GameState` on the server.

### 15.3 Automatic top-up after each `MOVE`

- `PLAY_MOVE` validates tile ownership against `racks[playerId]` identically to §14.3 and hard-rejects missing tiles with `INVALID_MOVE`.
- On a valid move in `'auto'` mode, the command draws `min(tiles.length, tileSet.rackSize - rackAfterPlay.length, bag.length)` tiles from the front of `bag` and records `drawn?: string[]` (and `tileCount` if needed for redaction) on the `MOVE` event.
- During `foldEvents`, applying `MOVE` removes `event.drawn` from the front of `bag` and appends them to `racks[playerId]`. Replay invariant: for every effective `MOVE` in `'auto'` mode, `event.drawn` equals the front slice of `bag` immediately prior to that move's draw.
- `PASS` and `SKIP_TURN` do not draw from `bag`.
- `SET_RACK` MUST be rejected with `BAD_REQUEST` in `'auto'` mode; manual rack typing and quick-tap controls are not shown.

### 15.4 `EXCHANGE` in auto mode and bag rule

- In `'auto'` mode, `EXCHANGE` is allowed **only when `bag.length >= tileSet.rackSize`** (default `7`) and `1 <= symbols.length <= tileSet.rackSize`. Attempting to exchange when fewer than `tileSet.rackSize` tiles remain in the bag MUST be rejected with `BAD_REQUEST`.
- On a valid exchange:
  1. Draw `symbols.length` replacement tiles from the front of `bag`.
  2. Return the player's exchanged `symbols` into the remaining bag and Fisher-Yates shuffle the combined tiles using the injected `rng` (`crypto.randomInt` on server) to produce `nextBagOrder`.
  3. Record `symbols` (returned tiles), `drawn` (drawn tiles), `tileCount: symbols.length`, and `nextBagOrder` on the `EXCHANGE` event.
- During `foldEvents`, `EXCHANGE` removes `event.symbols` from `racks[playerId]`, appends `event.drawn`, and sets `bag = [...event.nextBagOrder]`.

### 15.5 Endgame prompt and leftover rules

- When a `MOVE` in `'auto'` mode leaves **both** `bag.length === 0` and `racks[activePlayerId].length === 0`, the UI displays a prominent prompt/banner inviting the player or host to declare game end (`BEGIN_ENDING`). The game **does not** transition to `'ending'` or `'finished'` automatically.
- `BEGIN_ENDING` auto-populates `ending.leftovers[playerId]` from the server's tracked `racks[playerId]`.
- `SET_LEFTOVERS` MUST be rejected with `BAD_REQUEST` in `'auto'` mode. Final scoring on `FINALIZE` uses the unchanged v1.0 formula (§14.4).
- Surrender (`BEGIN_ENDING { declaredBy }` while still holding tiles) remains permitted.

### 15.6 Undo and host rack overrides

- Undo is **strict LIFO** per §14.6 (`DECISIONS.md` `RACK-2`).
- Undoing a `MOVE` removes its placed tiles from the board, restores `racks[playerId]` to its exact pre-move tiles, and restores `bag` to its exact pre-move tile order (re-prepending `event.drawn` in order).
- Undoing an `EXCHANGE` restores `racks[playerId]` to its exact pre-exchange tiles and restores `bag` to its exact pre-exchange order before the reshuffle.
- `HOST_SET_RACK` MUST be rejected with `BAD_REQUEST` in `'auto'` mode.

### 15.7 Role visibility and UI scope

- **Bag order secrecy:** Every snapshot or payload emitted to **either a player or a spectator** (initial state broadcast, reconnect via `RESUME_SESSION`, `REMATCH`, and client JSON exports) MUST strip `bag`, `START.bagOrder`, and `EXCHANGE.nextBagOrder`.
- **Player vs Spectator projection:**
  - **Players** receive only `myRack`, `rackCounts`, `unseenCounts` (`tileSet - board - myRack`), and `bagTotal`. Inside `events`, for any `MOVE` or `EXCHANGE` belonging to another player (`ev.playerId !== self`), `drawn` and `symbols` MUST be redacted (`undefined` / omitted, keeping `tileCount` on `EXCHANGE`).
  - **Spectators** receive open `allRacks`, `rackCounts`, unordered `bagCounts`, and `bagTotal`, with `bagOrder` and `nextBagOrder` stripped.
- **UI scope (Milestone 3):** `'auto'` appears in the online room lobby (`LobbyScreen`) only. Offline Quick Play (`LocalGameScreen`) stays limited to `'off'` and `'manual'` until Milestone 4.

## 16. Small Patch v1.3 (DEFERRED, postponed, do not build):

> Add `ADJUST_TIME` and `ADJUST_MOVE` actions. This doesnt change Undo's current timer behavior.

### 16.1 ADJUST_TIME:

host only, chess mode only (otherwise BAD_REQUEST). Sets a player's remaining seconds, an integer 0 to 7200. If that player's clock is running, it keeps running from the new value. Logged in the audit log and CSV. Not undoable.

### 16.2 ADJUST_MOVE:

host only. Edits any effective MOVE's tile positions or blank letters. Later moves are re-scored. If any later move becomes invalid, reject the whole edit, name the first failing move, and change nothing. In `manual` and `auto` modes, the same tiles must be played. Undoable under strict LIFO.

## 17. Offline Distribution & Privacy Curtain (Milestone 4 — Approved)

> Extends offline Quick Play (`LocalGameScreen`) to support `manual` and `auto` modes using §§14–15 rules.

- **Setup & RNG:** Offline setup adds a Distribution Mode selector (`off`, `manual`, `auto`, defaulting to `off`) and uses an injected `crypto.getRandomValues` RNG for `auto` start, rematch, and exchange.
- **Local pool metrics:** Offline strict-rack state supplies accurate `bagTotal`, `rackCounts`, and active-player `unseenCounts` from `bag` / `computeBagCounts` so exchange limits and empty-bag endgame prompts match online rooms.
- **Privacy curtain:** Whenever the active turn begins or advances in offline `manual` or `auto` play, `RackShelf` stays hidden behind a full-panel curtain naming the active player with a reveal button.
- **Curtain controls & resume:** A hide-rack button re-locks the curtain mid-turn, and reloading a saved offline game resumes with the curtain locked.
- **Offline Big Screen:** Switching to Big Screen in offline `manual` or `auto` mode masks opponent racks as face-down tile counts and hides open letters.
- **Host rack edit:** Opening Host Rack Edit in offline `manual` mode requires a host confirmation step before displaying all players' racks.

## 18. Live Rack Reordering & Fixed Draft Slots (Milestone 5 — Approved)

- Rack order is display-only in server memory per room/player and lost on restart.
- Rule 1: On player's turn with no board cursor, a tap bounces a rack tile; tapping a second tile swaps them.
- Rule 2: On player's turn with a board cursor active, a tap places that tile on the board.
- Rule 3: If a tile is bouncing, selecting a board cell places the bouncing tile on that cell.
- Off-turn: Tapping rack tiles bounces or swaps. Reset on rack change, leftovers, or rematch (max 5/sec).

## 19. Host Rack vs. Host Override Controls

- In rack modes (`manual` and `auto`), the host's personal rack (`RackDock`—including tile placement, `Submit Move`, `Pass`, and `Exchange`) is always only for the host's own turn.
- During another player's turn, the host's rack turn actions (`Pass`, `Exchange`, `Submit Move`, and placing tiles onto the board) are disabled in the UI, and `PLAY_MOVE`, `PASS`, and `EXCHANGE` intents sent out of turn by a host (or by a spectator host) are rejected by the server (`NOT_YOUR_TURN` or `FORBIDDEN`).
- When the host passes from their rack on their own turn, it is recorded as a normal player `PASS` (no host-override badge and not a `SKIP_TURN`).
- Any host override during another player's turn—such as skipping that turn (`SKIP_TURN`), pausing or resuming, undoing, editing a player's rack, adjusting scores, or ending the game—is done through `HostBubbles` / Host Controls.
- Scorekeeper-only mode (`off`, where no personal rack exists) keeps v1.0 host entry on `TilePalette` and `MovePreview`.
