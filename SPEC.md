# Scrabble Score Keeper: Specification

> **Changelog:** v1.7. Adds automatic overtime forfeiture and per-word challenge selection with optional per-word point multipliers.
> **Source of truth:** This document defines all product rules, protocol contracts, engine behavior, and UI specifications across `gameType: 'single'` and `gameType: 'multi'` games in `distributionMode: 'off'` (with optional `trackTiles`) and `distributionMode: 'auto'`.
> Historical v1.0 baseline is archived in `SPEC.v1.0.md`. `PLAN.md` and `LETTER_DISTRIBUTION_PLAN.md` cover milestone build order; `DECISIONS.md` records engineering and specification resolutions.
> Words in **MUST / SHOULD / MAY** are normative. Items tagged **[D#]** or **[RACK-#]** refer to the approved decisions.

---

## Table of Contents

1. [Product Overview & Modes](#1-product-overview--modes)
2. [Glossary & Coordinate Model](#2-glossary--coordinate-model)
3. [Roles, Permissions & Host Controls](#3-roles-permissions--host-controls)
4. [Room Lifecycle & User Flows](#4-room-lifecycle--user-flows)
5. [Board, Tile Sets & Multilingual/RTL Rules](#5-board-tile-sets--multilingualrtl-rules)
6. [Turn Rules, Scoring & Event Log](#6-turn-rules-scoring--event-log)
7. [Tile Distribution, Racks, Bag & Privacy](#7-tile-distribution-racks-bag--privacy)
8. [Timers & Overtime Penalties](#8-timers--overtime-penalties)
9. [Endgame & Final Scoring](#9-endgame--final-scoring)
10. [UI Architecture & Accessibility](#10-ui-architecture--accessibility)
11. [Data Model, Protocol, Persistence & NFRs](#11-data-model-protocol-persistence--nfrs)
12. [Naming Convention & Deferred Features](#12-naming-convention--deferred-features)
13. [Approved Decisions Ledger](#13-approved-decisions-ledger)

---

# Scrabble Score Keeper: SPEC (v1.7)

> Source of truth for behavior. `PLAN.md` covers build order; `DECISIONS.md` records engineering choices.
> MUST / SHOULD / MAY are normative.

**Changelog v1.5 (from v1.4):**
- Board has no action bar. The board is always a clean square.
- Pass / Submit / Crown / Flag are one button that changes state (§6.5).
- Log drawer on phones: slides in from the left edge (§9.4).
- Deselect, zoom, and direction now use separate gestures (§9.2 to §9.3).
- Direction is set by a floating chooser, not by tapping the cursor (§9.1).
- Removed obsolete sections: v1.0 history, v1.3 patch draft, status legend, separate decision ledger.

**Changelog v1.7 (from v1.6):**
- Adds configurable automatic forfeiture after a maximum overtime duration (§4.2, §8.1).
- Adds persistent forfeit state and forfeit-aware result ranking (§6.1, §9.10).
- Adds individual word selection for post-play challenges and optional per-word point multipliers (§6.4).

---

## 1. Product Overview

A browser scorekeeper for a physical Scrabble game. Players enter the tiles they placed on an on-screen 15×15 board. The app finds and scores every word, tracks turns and clocks, and shows everything live on a big screen.

### 1.1 Game types

- **`gameType: 'single'`**: one browser, no server. All players are proxy players. Autosaved locally, with JSON export and import.
- **`gameType: 'multi'`**: server-backed room with a 5-character code, share link, and QR code. Logged-in players join from their own devices, and the host may add proxy players.
- Game type and distribution mode are fixed at creation. Switching is not allowed.

### 1.2 Distribution modes

- **`off`**: physical tiles, no tracking by default. Optional `trackTiles: true` adds racks and bag counts with hard validation.
- **`auto`**: digital bag, always tracked. The app deals racks, draws replacements, and reshuffles on exchange.

### 1.3 Scope

**In scope:** rooms, roles, proxy players, the board and move entry, scoring, timers, undo, host controls, endgame, tile set library (multilingual, LTR/RTL), challenges with an optional dictionary, JSON/CSV exports, history replay, and an installable PWA.

**Out of scope:** user accounts, public matchmaking, custom board layouts, native apps, translated app chrome (English UI; game content follows the tile set's script), switching game types.

---

## 2. Glossary and Coordinates

| Term | Meaning |
|---|---|
| Room | Multi-device session with a code, members, lobby settings, and one game |
| Logged-in player | Plays from their own device |
| Proxy player | Named by the host with no device; the host acts for them |
| Spectator | View-only logged-in member |
| Host | Logged-in member with `isHost` (independent of role). In single games, the device operator |
| Tile tracking | `auto`, or `off` with `trackTiles: true` |
| Move | 1 to `rackSize` new tiles placed in one turn |
| Word | A run of length ≥ 2 on one axis |
| Scoreless turn | PASS, EXCHANGE, or SKIP_TURN |
| Symbol | One tile face: 1–3 grapheme clusters, NFC-normalized, locale-uppercased |
| Direction | `ltr` or `rtl`, a property of the tile set |

**Coordinates:** `{r, c}`, zero-indexed. `r` is row from top. `c` increases along the reading direction: left to right for LTR, right to left for RTL (drawn mirrored). The engine uses logical coordinates only. Mirroring is a rendering concern.

---

## 3. Roles and Permissions

Mode never changes permissions.

**Turn actions** (PLAY_MOVE, PASS, EXCHANGE, SET_RACK, REORDER_RACK): the logged-in player on their own turn, or the host on a proxy player's turn. The host **never** acts on a logged-in player's turn.

**Host-only:** PAUSE, RESUME, UNDO, SKIP_TURN, ADJUST_SCORE, ADJUST_TIME (timed modes), ADJUST_MOVE (not `auto`), BEGIN_ENDING, CANCEL_ENDING, FINALIZE, KICK, TRANSFER_HOST, lobby settings, START_GAME, REMATCH, BACK_TO_LOBBY.

**Endings:**
- A logged-in player may declare their own "Out of tiles" finish.
- The host may declare "Out of tiles" for a proxy player.
- Any connected controlling device may propose an **Early Ending** vote. Every eligible connected device must accept. Any decline cancels it. Passive spectators and disconnected devices do not block it. With no other player devices connected, the proposer ends the game immediately.

**Racks (tile tracking on):**
- A proxy player's rack is visible to the host and spectators.
- A logged-in player's rack is visible to that player and spectators. The host sees counts only.
- HOST_SET_RACK applies to proxy players only, and only when `trackTiles: true`. Rejected in `auto`.

**Rules for `off` without `trackTiles`:** no racks. The host enters proxy moves. Logged-in players enter their own.

---

## 4. Room Lifecycle

### 4.1 Creating and joining (multi)

- **Create:** host name (1–24 graphemes). Default role is spectator (Big Screen laptop); a toggle makes them a player.
- **Join:** code, `/r/<CODE>` link, or QR. Choose player or spectator.
- Names are unique per room, case-insensitive after trimming and NFC normalization. Bidi and control characters are stripped.
- Joining during a game is spectator-only, unless resuming with an existing session token.

### 4.2 Lobby

- Shows the room code, QR, and join link (multi), and the member list with roles and connection state.
- Host sets: tile set, distribution mode and `trackTiles`, timer, maximum overtime duration (`maxOvertimeSeconds`), scoreless limit (0–50, default 6), turn order (reorder or randomize), member roles, and rules (§8).
- `maxOvertimeSeconds` is an integer from 0 to 7200 seconds, default 300 seconds. A value of 0 disables automatic overtime forfeiture.
- **Start:** 2 to 4 players total, counting logged-in and proxy players. The host may be a spectator.

### 4.3 Reconnect and leaving

- Session token is kept in local storage. Refresh or reconnect resumes the session. Disconnects never pause the clock.
- **Leave Room** (multi): abandons the member's seats. Their turns skip without counting as scoreless. Host rights pass to a remaining member. Empty rooms are deleted.
- **Exit to Lobby** (host): returns everyone to the lobby with settings and players kept.
- **Session trap:** while a room session exists, `/`, `/tilesets`, and `/dictionaries` redirect to the room. While an unfinished single game exists, they redirect to `/single`.

---

## 5. Board, Tile Sets, and Scoring

### 5.1 Layout

Premium squares apply only to tiles placed in the current move. The center (7,7) is a DW.

- **TW (8):** (0,0) (0,7) (0,14) (7,0) (7,14) (14,0) (14,7) (14,14)
- **DW (17):** (1,1) (2,2) (3,3) (4,4) (1,13) (2,12) (3,11) (4,10) (13,1) (12,2) (11,3) (10,4) (13,13) (12,12) (11,11) (10,10) and (7,7)
- **TL (12):** (1,5) (1,9) (5,1) (5,5) (5,9) (5,13) (9,1) (9,5) (9,9) (9,13) (13,5) (13,9)
- **DL (24):** (0,3) (0,11) (2,6) (2,8) (3,0) (3,7) (3,14) (6,2) (6,6) (6,8) (6,12) (7,3) (7,11) (8,2) (8,6) (8,8) (8,12) (11,0) (11,7) (11,14) (12,6) (12,8) (14,3) (14,11)

Test: counts 8/17/12/24, and the layout is symmetric under horizontal flip, vertical flip, and transpose.

### 5.2 Built-in tile sets

- **English (100)** (`builtin-en-100`, LTR, rack 7, bingo 50, 2 blanks): A9/1 B2/3 C2/3 D4/2 E12/1 F2/4 G3/2 H2/4 I9/1 J1/8 K1/5 L4/1 M2/3 N6/1 O8/1 P2/3 Q1/10 R6/1 S4/1 T6/1 U4/1 V2/4 W2/4 X1/8 Y2/4 Z1/10. Test: 100 tiles, 187 letter points.
- **Arabic (100)** (`builtin-ar-100`, RTL): seeded at boot. Read-only, like English.

### 5.3 Symbol rules

- Trim, NFC-normalize, locale-uppercase (`tr`: i → İ).
- 1–3 grapheme clusters. Unicode categories L, M, N only. Rejected: whitespace, controls, bidi controls, ZWJ/ZWNJ, punctuation, symbols, emoji, and `?` (reserved for blanks).
- Combining marks are never stripped. Uniqueness is checked after normalization.
- Entry matches the set's symbols by exact string equality after NFC. Other keys show "Not in this tile set."

**Set limits:** name 1–40 graphemes; 1–120 symbols; counts 0–99; points 0–99; blanks 0–10; rack 1–10; bingo 0–200; JSON ≤ 32 KB.

### 5.4 Library

- Shared, server-side, SQLite. Any host can read and use a set. Built-in sets are read-only (duplicate to edit).
- **Ownership:** a browser-generated owner key (hashed server-side) controls edit and delete. A lost key means the set can still be used and duplicated, but not edited.
- Writes use `If-Match` revisions; a mismatch returns 409.
- Limits: 500 sets total, 50 per owner, 10 writes per minute per IP.
- A running game uses a snapshot taken at start. Later edits or deletes don't affect it.
- Custom sets are also cached in browser storage and auto-restored to the server if they go missing.

### 5.5 Direction (LTR / RTL)

- The board mirrors for RTL. Column 0 is drawn on the right.
- Score values do not depend on direction, because the layout is symmetric.
- Direction changes: board mirroring, default entry direction, cursor advance, word reading order, and palette order.

### 5.6 Move validation

Reject with the first failing code, in this order:

1. `NO_TILES`
2. `TOO_MANY_TILES` (more than `rackSize`)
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

**Soft warnings** (`off` without `trackTiles` only): `SYMBOL_OVER_COUNT`, `BLANK_OVER_COUNT`.

**Hard rejections** (tile tracking on): `INVALID_MOVE` if the rack lacks a needed symbol or enough blanks.

### 5.7 Words and scoring

Words: the main run through all new tiles, plus each perpendicular run of length ≥ 2 through a new tile. Single tiles check both axes.

```
letterSum  = Σ cells: (blank ? 0 : points) × (new tile ? (DL 2, TL 3, else 1) : 1)
wordScore  = letterSum × Π new cells (DW 2, TW 3, else 1)
moveTotal  = Σ wordScore + (placed = rackSize ? bingoBonus : 0)
```

Existing tiles count at face value. Blanks score 0 on letter premiums but still trigger word multipliers.

**Golden examples (required tests):**
- E1: HELLO on row 7, cols 3–7 → 24
- E3: after E1, vertical JOY through the O → 13
- E4: after E1, O at (8,6) and N at (8,7) → 8
- E6: STAINED on row 7, cols 1–7 → 68 (includes bingo)
- E7: E1 with blank H → 8
- E9: HELLO on row 7, cols 8–12 → `CENTER_REQUIRED`
- E12: after E1, tiles at (6,3) and (4,3) with (5,3) empty → `GAP`
- E14: RTL fixture "كتاب" at cols 4–7 → 16, identical under LTR

Also test x4, x9, x6, a tile forming two cross-words, and a tile forming words on both axes.

---

## 6. Turns, Events, and Undo

### 6.1 Events

State is a fold over an immutable event log. Event types: START, MOVE, PASS, EXCHANGE, SKIP_TURN, ADJUST, ADJUST_TIME, ADJUST_MOVE, UNDO, PAUSE, RESUME, BEGIN_ENDING, CANCEL_ENDING, SET_LEFTOVERS, SET_RACK, HOST_SET_RACK, CHALLENGE_RAISED, CHALLENGE_RESOLVED, ABANDON, FINALIZE.

Turn-ending events (MOVE, PASS, EXCHANGE, SKIP_TURN) advance the turn and update the scoreless counter. MOVE resets it to 0. Reaching the limit shows a banner only. The game never ends automatically because of the scoreless limit.

`ABANDON` supports an optional `forfeit` flag. When `forfeit: true`, the event marks the affected player as forfeited. Forfeited player IDs are retained in `forfeitedPlayerIds` in core mutable state and survive event replay. A forfeited player is removed from future turn rotation. Forfeit events are not undoable.

### 6.2 Undo (host only, strict LIFO)

- Undoable: MOVE, PASS, EXCHANGE, SKIP_TURN, ADJUST, SET_RACK and HOST_SET_RACK (when tracking is on), CHALLENGE_RAISED and CHALLENGE_RESOLVED.
- Not undoable: START, PAUSE, RESUME, ADJUST_TIME, ADJUST_MOVE, BEGIN_ENDING, CANCEL_ENDING, SET_LEFTOVERS, FINALIZE, ABANDON, UNDO.
- Undoing a turn-ending event restores the board, scores, turn, rack and bag, and removes its penalty. The clock returns to the same player with the time they had already spent. Chess bank time is not refunded.
- Undone events stay in the log and show struck through, with who undid them.

### 6.3 Host adjustments

- **ADJUST_SCORE:** non-zero integer, reason up to 80 characters.
- **ADJUST_TIME** (timed modes): sets a player's remaining seconds, 0–7200. If their clock is running, it restarts from the new value.
- **ADJUST_MOVE** (not `auto`): edits the tiles of any effective move. Later moves are re-scored and re-checked. If any later move becomes invalid, the whole edit is rejected and names the first failing move. Clearing a move to zero tiles is allowed. Audit entry appended.

### 6.4 Challenges (optional)

Rules are set in the lobby (§8.2).

- **Dictionary judge:** words are checked against a language-matched dictionary. With **strict reject** on, invalid words are rejected at submit time, and post-play challenges are disabled.
- **Post-play challenge:** when strict reject is off, the next player or any opponent may challenge a move.
  - **Action window:** closes when the next player acts or the game is finalized.
  - **Countdown window:** 15–120 seconds, default 30. Closes on timeout or on any submitted move. Freezes while paused.
- **Word selection:** word selectors are always shown for the words generated by a move. A challenge MUST select at least one word.
- `wordIndices` contains unique, zero-based indices into the move's generated word list. Every index MUST refer to an existing word. Only selected words are judged for that challenge.
- **Challenge result:** if any selected word is invalid, the entire move is ruled invalid and voided, with the existing invalid-challenge consequences. The move is not partially retained. If all selected words are valid, the move is ruled valid.
- **Manual judge:** a challenge pauses the game. Only the host can rule, using "Words valid" or "Word invalid." The ruling applies to the selected words.
- **Outcome matrix:** each outcome has point adjustments for challenger and mover. "Valid" can burn the challenger's next turn. "Invalid" voids the move and the mover loses their turn.
- **Per-word multiplier:** an optional setting controls point adjustments in challenge resolution. When enabled, both challenger's and mover's point adjustments are multiplied by the number of selected words. When disabled, the configured adjustment is applied once. Turn burns and move/turn consequences are never multiplied.
- Challenges can apply to the final "Out of tiles" move before finalizing.

### 6.5 Submit / Pass / Crown / Flag (one button)

One button next to the MovePreview above the rack. Its label and action change with state. Check in this order:

| Condition | Button | Action |
|---|---|---|
| Valid draft empties the rack and bag is empty | **Crown** | Submit, then open "Out of tiles" |
| Valid draft | **Submit** | Submit move |
| Rack empty and bag empty (no draft) | **Flag** | Declare "Out of tiles" |
| Otherwise | **Pass** | Pass (with confirmation) |

Submit has no confirmation (the host can undo). Pass confirms (D14).

---

## 7. Racks, Bag, and Privacy

### 7.1 Tile tracking

- Pool = tile set minus board tiles. Unallocated pool = pool minus all racks.
- **`off` with `trackTiles: true`:** EXCHANGE needs symbols in the player's rack and `symbols.length ≤ bagTotal`. Replacements are typed in via SET_RACK.
- **`auto`:** EXCHANGE is allowed only when `bag.length ≥ rackSize`. The bag is reshuffled with the returned tiles.

### 7.2 Auto mode

- **Start and rematch:** shuffle the full set with a cryptographic RNG and store the order on START. Deal `min(rackSize, remaining)` tiles to each player in order.
- **After MOVE:** draw replacements from the front of the bag and record them on the move.
- **Forbidden in `auto`:** SET_RACK, HOST_SET_RACK, SET_LEFTOVERS.
- **Out of tiles prompt:** when a move leaves the bag empty and the mover's rack empty, a dismissible "Out of tiles" dialog names that player.

### 7.3 Rack entry and reordering

- **Add drawn tiles:** typed or tapped in a dialog with a live rack preview. Exhausted letters are flagged.
- **Reorder:** display-only, in memory, not logged. Resets when the rack changes. Limited to 5 requests per second per player.
- **Rack taps (on the rack):**
  - Rule 1: no cursor, tap a tile to select it, tap another to swap.
  - Rule 2: cursor active, tap a tile to place it at the cursor. `?` opens the blank chooser.
  - Rule 3: a tile is selected and a board cell is tapped, the selected tile is placed there.
  - Off-turn: tapping organizes the rack only.

### 7.4 Privacy and the handoff

- **Multi:** the server sends each member only what they may see. Bag order, opponent racks (to players), and opponent draws are never sent.
- **Single and shared devices:** a full-screen cover hides the game between turns: "Pass to <Name>. Tap when ready." Nothing from the previous turn shows underneath.
- The cover re-locks on any turn change, undo that changes the turn, rematch, and reload. A Hide button re-locks mid-turn.
- The outgoing player's draft is saved against their name and restored on their next turn. A saved draft is discarded silently if the board changed since.
- Saved drafts live only on the device. They are never logged or exported.

---

## 8. Timers and Lobby Rules

### 8.1 Timers

- **Chess:** a bank per player. Only the active player's bank runs.
- **Fixed:** a set time per turn.
- **Penalty:** per started minute of cumulative overtime, default 10 points per minute. Overtime is cumulative across turns.
- Defaults: chess 1500 s, fixed 120 s.
- `maxOvertimeSeconds` defaults to 300 seconds and applies to chess and fixed timer modes. A value of 0 disables automatic forfeiture. No-clock mode has no overtime deadline.
- When the active player's current-turn overtime reaches `maxOvertimeSeconds`, that player is immediately forfeited through an `ABANDON` event with `forfeit: true`. The check is timer/tick-based and does not wait for a turn-ending event.
- Pausing freezes the overtime deadline; it resumes when the game resumes. The existing cumulative overtime penalty calculation remains independent of the forfeiture deadline.

```
elapsed     = carry + (running ? now - turnStart : 0)
allowed     = chess ? bank[active] : seconds
overtime    = max(0, elapsed - allowed)
cumulative  = prevCumulative + overtime
penalty     = ceil(cumulative/60) × rate − ceil(prevCumulative/60) × rate
```

On turn end, chess banks are reduced by `elapsed` and clamped at 0. Display: a running clock, red when in overtime, with the total penalty shown. In overtime, the negative value counts up from the cumulative overtime.

### 8.2 Lobby presets

Presets set only the timer, scoreless limit, and challenge rules. Distribution, tile set, dictionary, players, and turn order are never changed by a preset.

- **Official:** 15-minute chess clock, scoreless limit 6, dictionary judge (if a matching dictionary exists), any opponent may challenge, action window.
- **Casual:** no clock, scoreless limit 0, manual judge, next player may challenge.
- **Custom:** used when any preset-governed field differs from the two above, or when a required option is unavailable.

Dictionaries: English WESPA is built in. Custom word lists can be uploaded, tagged with a language. Dictionaries are matched to the tile set's locale. With no match, the judge falls back to manual.

---

## 9. Screens and Interaction

### 9.1 Board entry

- Tap an empty cell to select it. The cursor shows the arrow for the current direction.
- A **direction chooser** appears over the selected cell and the board: two floating buttons, → (along) and ↓ (down). Choosing one sets the direction for that run and closes the chooser. The direction persists until changed.
- The chooser stays open until the user picks a direction, types a letter, or deselects the cell.
- If the user types without choosing, the last-used direction applies. The default is along the reading direction.
- Typing places a tile at the cursor and advances, skipping occupied cells. Backspace removes the last new tile. Tapping a new tile removes it.
- Blanks: the `?` key, the palette `?` button, or a rack `?` tile opens a chooser for the represented letter. Blanks show outlined with 0 points.
- The palette shows all symbols in set order, with points. Exceeding a count shows a warning, never a block.
- On desktop, arrow keys also move the cursor.

### 9.2 Deselect

Cursor deselects when:
- The user taps outside the board, except on the entry controls: rack, palette, MovePreview, direction chooser, the Pass/Submit/Crown/Flag button, and the log handle.
- The user taps the selected cell a second time, after the double-tap window (§9.3) passes with no second tap.
- The log drawer opens (§9.4).

### 9.3 Zoom and double-tap

- A **double tap** on the board toggles zoom. The double-tap window is 350 ms (adjustable constant).
- When the window is open after a single tap on a selected cell, deselect waits until the window expires. A second tap inside the window zooms instead.
- A zoomed board pans in both directions and centers the cursor when zoom starts.
- Zoom is for phones and desktop alike.

### 9.4 Log drawer (phone)

- A thin strip on the left edge marks where the log lives.
- A horizontal swipe on the board (right) reveals the log, sliding in from the left. The cursor deselects.
- A swipe back (left) slides the log away.
- The log is **disabled while zoomed**. Horizontal pans inside a zoomed board do not open the log.
- Contents: standings, scrollable move history with undone events struck through, and the adjustment, undo, and endgame entries.
- Tapping a move row (host only) opens the ADJUST_MOVE editor.

### 9.5 Board View (desktop and big screen)

- The board is a clean square, with the log in a right column.
- Click a cell to select it, and double-click to zoom. A click outside the board deselects, following the same exemptions as §9.2.
- The left-side log drawer is phone-only in this version. Desktop layout is out of scope for this revision.

### 9.6 Play view (phone)

- Compact scoreboard and timer at the top.
- Clean square board.
- Under the board, one row: MovePreview (live word list and score, plain-language errors) and the single Pass/Submit/Crown/Flag button.
- Below that, the rack dock (rack tiles, Recall Draft, Add drawn tiles, Exchange).
- The workspace fills the viewport. Nothing scrolls, and no element overlaps the board.

### 9.7 Host controls

- Host bubbles: pause and resume, undo, skip turn, and host controls.
- Host controls open a modal with collapsible sections: rack override (proxy only), adjust time, adjust move, adjust score, end game. All collapsed by default.

### 9.8 Notice slot

A fixed-height slot under the HUD shows one message, first match wins:
1. Connection lost or reconnecting (multi)
2. Pending challenge
3. Action error (dismissable)
4. Paused (host resume)
5. Open challenge window (countdown and challenge button)
6. Scoreless limit reached (host can end)
7. Latest announced event (move, pass, exchange, skip, undo, challenge result)
8. Idle prompt

"You" is used only when a single logged-in player controls this device. Otherwise player names are used.

### 9.9 Ending view

Leftover entry per player, finisher marker, live preview of final scores, and Finalize. Leftovers are read-only in `auto`.

### 9.10 Results

Ranking with ties, per-player breakdown, word list, history. Every non-forfeited player ranks above every forfeited player, regardless of score. Normal score ranking and ties apply within each group. Exports: JSON (secrets stripped) and CSV (UTF-8 with BOM, includes the audit log). Host-only: Rematch (same settings, scores reset, new bag if `auto`) and Back to Lobby. Replay Game opens the replay screen.

### 9.11 Replay

Opens exported JSON files or finished games from the browser archive (up to 15). Shows a board built step by step from the full event log, with a banner for each event, transport controls (first, previous, play/pause at 1× or 2×, next, last), a scrubber, and keyboard shortcuts.

### 9.12 Accessibility and text

- Logical CSS properties throughout. Set and user text is isolated with `<bdi>`. Explicit `dir` on the board, palette, and word lists.
- Premium squares are labeled as text (TW, DW, TL, DL, star), not color only.
- Touch targets 44 px or larger. Reduced motion respected.
- Latin digits for scores and clocks.
- All UI strings live in one module.

---

## 10. Data and Protocol

### 10.1 Protocol

All intents are validated with zod. Each gets an ack of `{ok, data?}` or `{ok:false, code, message}`.

Relevant fields:
- `maxOvertimeSeconds`: lobby timer setting, integer 0–7200.
- `wordIndices`: unique zero-based indices selecting words for a challenge.
- `forfeit`: optional boolean on `ABANDON`; `true` identifies an automatic overtime forfeit.
- `forfeitedPlayerIds`: persistent core game state containing forfeited player IDs.
- `forfeited`: boolean player-state projection indicating whether a player has forfeited.

**Error codes:** BAD_REQUEST, ROOM_NOT_FOUND, ROOM_FULL, NAME_TAKEN, FORBIDDEN, WRONG_PHASE, NOT_YOUR_TURN, INVALID_MOVE, RATE_LIMITED, NOT_ENOUGH_PLAYERS.

**Server pushes:** `state` (full snapshot to each member, with a server time for clock sync), `rack_order`, `kicked`, `room_closed`.

### 10.2 REST

- `GET /api/tilesets?locale=&q=`, `GET /api/tilesets/:id`
- `POST /api/tilesets`, `PUT /api/tilesets/:id` (`If-Match`), `DELETE /api/tilesets/:id`. All writes need `X-Owner-Key`.
- `GET /api/dictionaries?locale=&q=` (metadata only), `POST /api/dictionaries`, `POST /api/dictionaries/:id/check`, `DELETE /api/dictionaries/:id`.
- Status codes: 400, 403, 404, 409, 413, 429.

### 10.3 Persistence and limits

- **Single:** browser storage (`localStorage` for games and lobby, IndexedDB for dictionaries).
- **Multi:** SQLite (WAL) on the server. Rooms rebuild by folding events on restart. Writes commit before in-memory state changes.
- **Deployment:** one Node process (Express, Socket.IO, SQLite) on one port. HTTPS required for wake lock and PWA install. The SQLite file needs a persistent volume.
- **Limits:** 200 live rooms, 4 players and 20 spectators per room, rooms expire after 24 hours with no connected members. Intents are limited to 10 per second per socket, and room creation to 5 per minute per IP.
- The engine has no I/O, no `Date.now()`, and no `Math.random()`. Clocks and RNG are injected.

---

## 11. Testing

- **Engine:** all golden examples, layout symmetry, tile set totals, validation order, and every error code.
- **Timer:** all cases in §8.1, with an injected clock.
- **Reducer:** turn order, scoreless counter, undo chain including penalty and clock carry, persistent forfeit state and ABANDON replay, ADJUST_MOVE re-validation, endgame worked example (A 300 out, B 280 with Q, I, ? left, C 250 with E left: A 312, B 269, C 249).
- **Forfeit ranking:** non-forfeited and forfeited ranking tiers, including ties and score comparisons within each tier.
- **Challenges:** word index validation, selection of one or multiple words, mixed valid/invalid selections voiding the entire move, and point adjustments with the per-word multiplier both enabled and disabled.
- **Overtime forfeiture:** deadline threshold, disabled deadline, pause/resume behavior, and detection across timer ticks in single-device and multi-device games.
- **Gestures:** double-tap window, single tap on selected cell deselects after the window, rack taps keep the cursor, log swipe disabled when zoomed.
- **Server:** multi-client permissions matrix, `NOT_YOUR_TURN`, `NAME_TAKEN`, reconnect with token, snapshot parity across roles, persistence across restart.
- **Tile sets:** Unicode validation, locale uppercasing including `tr`, RTL parity, REST ownership and 409 on stale revision.

---

## 12. Decisions

| ID | Decision |
|---|---|
| D1 | Proxy players are acted for by the host. Logged-in players act on their own devices. |
| D2 | Undo is host-only and strict LIFO. |
| D3 | No automatic dictionary check. Honor system plus host undo, unless a dictionary judge is set in the lobby. |
| D4 | Tile sets are stored on the server. Games snapshot the set at start. |
| D5 | Overtime penalty is per started minute, cumulative, and never auto-skips. |
| D6 | Over-count tiles are a warning in untracked mode, a hard block in tracked mode. |
| D7 | 2 to 4 players total, up to 20 spectators. |
| D8 | No accounts. Anonymous session tokens and owner keys. |
| D9 | English UI; game content supports any script and direction. |
| D11 | The scoreless limit shows a banner. The host decides. |
| D14 | Pass confirms. Submit does not. |
| D15 | One Node process serves the web app, REST, Socket.IO, and SQLite. |
| D16 | RTL changes presentation and reading order only. Scores do not change. |
| D17 | Library is public to read. Edit and delete are limited by owner key. |
| D18 | Symbol input matches the set exactly after NFC. |
| D19 | English and Arabic are built in. Other languages are user-created. |
| D22 | `manual` is now `off` with `trackTiles: true`. |
| D23 | Game type is fixed at creation. |
| D24 | Handoff covers shared devices only. |
| D25 | Automatic overtime forfeiture occurs after 300 seconds of overtime by default. A value of 0 disables it. Forfeited players rank below all non-forfeited players, regardless of score. Forfeiture is recorded through a non-undoable `ABANDON` event and persists in game state. |
| CHAL-3 | Challenges select one or more generated words by zero-based `wordIndices`. If any selected word is invalid, the entire move is invalid and voided. The optional per-word multiplier multiplies both players' point adjustments by the number of selected words; it does not multiply turn consequences. |
| G1 | Action bar removed. Pass/Submit/Crown/Flag is one state-changing button (§6.5). |
| G2 | Direction is set by a floating chooser, not by tapping the cursor. |
| G3 | Zoom is a double tap on the board. Deselect is a tap outside the board or a second tap on the cursor after the double-tap window. |
| G4 | Log is a left-edge drawer on phones, revealed by a swipe. Disabled while zoomed. |
