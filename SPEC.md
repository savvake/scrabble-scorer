# Scrabble Score Keeper: Specification

> **Changelog:** v1.4. Two game types (`gameType`: `'single'`, `'multi'`). `manual` folded into `distributionMode: 'off'` as `trackTiles`. Offline Quick Play removed. Permissions unified across all modes. Pass-and-play handoff added. Rules use code identifiers only; display names live in §12.1. §10.2 adds the Open Host Controls bubble.
> **Source of truth:** This document defines all product rules, protocol contracts, engine behavior, and UI specifications across `gameType: 'single'` and `gameType: 'multi'` games in `distributionMode: 'off'` (with optional `trackTiles`) and `distributionMode: 'auto'`.
> Historical v1.0 baseline is archived in `SPEC.v1.0.md`. `PLAN.md` and `LETTER_DISTRIBUTION_PLAN.md` cover milestone build order; `DECISIONS.md` records engineering and specification resolutions.
> Words in **MUST / SHOULD / MAY** are normative. Items tagged **[D#]** or **[RACK-#]** refer to Section 13.
>
> **Status legend (per section):** ✅ done · 🔧 partial · ⏳ not started · ⚠️ conflict between spec and code · ❔ not yet checked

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

## 1. Product Overview & Modes

> **Status:** ⚠️ conflict. Game type is still implemented as offline Quick Play and lobby, not `gameType`.
> _Updated in v1.4: Added `gameType`, folded `manual` into `distributionMode: 'off'` as `trackTiles`, removed Offline Quick Play, added §1.3._

A browser-first scorekeeper and companion app for **Scrabble** games. Players enter moves on an on-screen 15×15 mirror of the board; the authoritative engine detects all words formed, calculates premiums and bonuses, and tracks turn clocks and cumulative overtime penalties.

### 1.1 Game Types and Modes

> **Status:** ⚠️ conflict (same as §1).

- **`gameType: 'single'`:** runs entirely in the browser. No server, no room code, no logged-in players. All players are proxy players. Autosaved to browser storage after every action. JSON export and import for backup.
- **`gameType: 'multi'`:** runs on the server. Room code, share link, QR code. Logged-in players join from their own phones (and the host may also add proxy players).
- `gameType` is chosen first on the home screen, then `distributionMode`. Both are fixed at creation. A game cannot switch between game types **[D23]**.

**Modes** (display labels: §12.1):

- **`distributionMode: 'off'`** (default): physical board. Optional `trackTiles` (boolean, default `false`). When `trackTiles: true`, the app tracks racks and bag counts, hard-validates moves and exchanges against racks, and auto-fills endgame leftovers. When `trackTiles: false`, only soft warnings apply **[D6]**.
- **`distributionMode: 'auto'`**: digital bag. Tile tracking is always on. Deals initial racks sequentially (`min(rackSize, bag)`), auto-draws replacement tiles on `MOVE`, handles `EXCHANGE` reshuffles when `bag.length >= rackSize`, and keeps bag order secret.
- _Transition note (remove in Milestone 1):_ the code today still accepts `distributionMode: 'manual'`, which means `distributionMode: 'off'` with `trackTiles: true`. Migration: existing `manual` rooms become `off` with `trackTiles: true` **[D22]**.

### 1.2 In Scope & Out of Scope

**In Scope:**

- Multi Device rooms with 5-character code, share link, QR code, and persistent session reconnect.
- Single Device games in the browser, with autosave, export, and import.
- Standard 15×15 board with automatic cross-word detection, premiums, blanks, and bingo bonus.
- Multilingual Unicode tile sets (1–3 grapheme clusters per symbol), LTR & RTL mirrored boards, shared SQLite library with anonymous browser `ownerKey`, browser cache/auto-restore, and JSON import/export.
- Timers (`none`, `chess` bank, `fixed` turn) with cumulative overtime penalties across turns.
- Host interventions, strict LIFO undo, manual score adjustment, endgame settlement (`FINALIZE`), rankings, and UTF-8 JSON / BOM CSV audit exports.

**Out of Scope:**

- Dictionary word validation and formal challenge adjudication (optional Lobby rules; honor system + host Undo remains available when Challenges are `Off` **[D3]**).
- User accounts, passwords, login flows, or public matchmaking **[D8]**.
- Custom board dimensions or non-symmetric premium layout editors **[D16]**.
- Native mobile apps (delivered as an installable PWA).
- Translated or mirrored app UI chrome (menus, buttons, and labels stay English; game content follows the tile set's script and `direction` **[D9]**).
- Peer-to-peer play without the server.
- Switching a game between `gameType` values **[D23]**.

### 1.3 What is Identical and What Differs

- **Identical in both game types, in every mode:** scoring, move validation, timers, undo, endgame, and finalizing.
- **Differs by design:**
  - **Who can see whose racks:** In `gameType: 'multi'`, the server hides logged-in players' racks from others. In `gameType: 'single'`, a shared handoff hides racks between turns instead.
  - **Where the game is stored:** `multi` on the server. `single` in browser storage.
  - **Whether a connection is needed:** `multi` needs one for every action. `single` needs none.
- Behaviour is identical whenever the same people control the same game. Only transport and visibility differ.

---

## 2. Glossary & Coordinate Model

> **Status:** ❔ not yet checked. New terms (Logged-in player, Proxy player) ⏳.
> _Updated in v1.4: Added logged-in player, proxy player, and tile-tracking terms._

| Term                 | Definition                                                                                                                                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Room**             | A `gameType: 'multi'` session identified by a 5-character code, holding members, lobby settings, and one active game at a time.                                    |
| **Member**           | A connected or disconnected `multi` session identity: `{ id, name, role, isHost, connected }`.                                                                     |
| **Logged-in player** | A player who joined from their own device; their turns are theirs alone.                                                                                           |
| **Proxy player**     | A player added and named by the host with no device; controlled by the host.                                                                                       |
| **Player**           | Either a logged-in player or a proxy player in turn order.                                                                                                         |
| **Spectator**        | A logged-in member with `role: 'spectator'` (view only, typically a Big Screen laptop/TV).                                                                         |
| **Host**             | The logged-in member with `isHost: true` (or the device operator in `gameType: 'single'`). **`isHost` is independent of `role`** (may be a player or a spectator). |
| **Tile tracking on** | `distributionMode: 'auto'`, or `distributionMode: 'off'` with `trackTiles: true`.                                                                                  |
| **Move**             | 1 to `rackSize` new tiles placed onto empty board cells in a single turn.                                                                                          |
| **Run / Word**       | A maximal horizontal or vertical sequence of occupied cells; a **Word** is a run of length ≥ 2.                                                                    |
| **Scoreless turn**   | `PASS`, `EXCHANGE`, or `SKIP_TURN`.                                                                                                                                |
| **Tile set**         | Definition of symbols, counts, points, blanks, `rackSize`, `bingoBonus`, `locale`, and `direction`.                                                                |
| **Symbol**           | A tile face: 1–3 grapheme clusters, NFC-normalized and locale-uppercased (e.g. `A`, `ب`, `CH`). Blank tiles use `?` in racks/leftovers.                            |
| **Direction**        | `'ltr'` or `'rtl'` on a tile set; sets horizontal reading order, board column mirroring, and entry flow.                                                           |

### Coordinate System

- Coordinates are zero-indexed `{ r, c }` (`0 <= r, c < 15`), where `r` increases top-to-bottom and `c` increases **along the set's reading direction**:
  - For `'ltr'`, `c = 0` is on the visual **left**.
  - For `'rtl'`, `c = 0` is on the visual **right** (rendered via CSS `dir="rtl"`).
- The pure engine operates exclusively in logical `{ r, c }` coordinates; visual mirroring is purely a rendering concern **[D16]**.

---

## 3. Roles, Permissions & Host Controls

> **Status:** ⚠️ conflict. Host rules still differ by mode. Proxy players ⏳.
> _Updated in v1.4: Unified permissions across all modes, added proxy players, and prohibited host turn actions on logged-in players' turns._

**Mode never changes permissions [D21].** The rules below apply in `distributionMode: 'off'` (with or without `trackTiles`) and `distributionMode: 'auto'` alike.

### 3.1 Member Types

- **Logged-in player:** joined from their own device. Their turns are theirs alone.
- **Proxy player:** added and named by the host, no device. The host can create proxies at any time, from nothing, in the lobby or during play **[D20]**. (In `gameType: 'single'`, all players are proxy players.)
- **Host:** the logged-in member with `isHost` (or the device operator in `gameType: 'single'`). May also be a player, or a spectator.
- **Spectator:** logged-in, view only.

### 3.2 Unified Permissions & Rack Rules

- **Turn actions (`PLAY_MOVE`, `PASS`, `EXCHANGE`, `SET_RACK`, `REORDER_RACK` on own rack):** allowed for the logged-in player on their own turn, and for the host on a proxy player's turn. Anyone else is rejected with `FORBIDDEN`. **The host can never act on a logged-in player's turn.** (`SET_RACK` when `trackTiles: true` and `REORDER_RACK` when tile tracking is on are also allowed off-turn by that player's controller on their own rack.)
- **Host interventions (any turn, any player):** `PAUSE`, `RESUME`, `UNDO`, `SKIP_TURN`, `ADJUST_SCORE`, `ADJUST_TIME` (`chess` and `fixed` timer modes), `ADJUST_MOVE` (`off` and `manual` / `trackTiles: true` modes; disabled in `auto`), `BEGIN_ENDING`, `CANCEL_ENDING`, `FINALIZE`, `KICK`, `TRANSFER_HOST`, lobby settings, `START_GAME`, `REMATCH`, `BACK_TO_LOBBY`.
- **Ending & Early Ending Voting:** A logged-in player may declare their own finisher end with `BEGIN_ENDING { declaredBy: self }` ("Out of tiles"); the host may declare `BEGIN_ENDING { declaredBy }` for a proxy player, or trigger `BEGIN_ENDING {}` (no finisher) directly from Host Controls / Scoreless banner. In addition, any connected player-controlling member (or host) may propose an **Early Ending** vote (`PROPOSE_EARLY_ENDING`) via the HUD banner. The vote targets all currently connected devices that control at least one player (plus the proposer if host spectator); passive spectators and disconnected devices never block consensus. Every eligible connected device confirms or declines (`VOTE_EARLY_ENDING { accept }`); unanimous connected confirmation (or `1` device when no other player devices are connected) appends `BEGIN_ENDING {}` ("Early Ending", no finisher), while any decline cancels the vote. `SET_LEFTOVERS` is entered by the player's controller: the logged-in player for themselves, the host for proxies.
- **Racks (tile tracking on):**
  - A proxy player's rack is visible to the host and spectators. Logged-in players see only counts.
  - A logged-in player's rack is visible to that player and spectators. The host sees counts only and cannot edit it. Corrections go through Undo, or the player fixes their own rack.
  - `HOST_SET_RACK` applies to **proxy players only**, and only when `trackTiles: true`. Rejected in `auto`.
  - Rack counts and the combined unseen pool are visible to everyone.
- **`distributionMode: 'off'` with `trackTiles: false`:**
  - No racks. The host enters moves for proxy players through `MovePreview` and `TilePalette`. Logged-in players enter their own moves on their own device.

---

## 4. Room Lifecycle & User Flows

> **Status:** 🔧 partial. Start rule (2–4 total) ✅. Home screen order ⏳. Single Device placeholders ⏳. Multi Device no placeholders ⏳.
> _Updated in v1.4: Home screen order (`gameType`, then `distributionMode`, then `trackTiles`), Single Device placeholder slots, 2–4 total player rule._

### 4.1 Create & Join

> **Status:** ⏳ not started (home screen order).

- **Home screen, in order:**
  1. Choose `gameType`: Single Device or Multi Device.
  2. Choose `distributionMode`: `'off'` or `'auto'`.
  3. If `distributionMode` is `'off'`, choose `trackTiles`: `false` or `true`.
- **Single Device (`gameType: 'single'`):** Skips the room code and join steps. The operator adds proxy players by name.
- **Multi Device (`gameType: 'multi'`):** Keeps the current create/join flow:
  1. **Create:** Enter host name (1–24 graphemes) and optional `"I'm playing too"` toggle (defaults to **spectator** for a Big Screen laptop). Server returns `{ roomCode, sessionToken, memberId }`.
  2. **Join:** Enter 5-character `roomCode` (or open `/r/<CODE>` / scan QR), enter name, choose **Player** or **Spectator**.
     - Names MUST be unique within the room (case-insensitive after trimming and NFC normalization); otherwise rejected with `NAME_TAKEN`.
     - Bidi control chars (`U+202A–202E`, `U+2066–2069`, `U+200E`, `U+200F`) and other control characters are stripped from names.
     - Joining while a game is already active (`status !== 'lobby'`) is restricted to **Spectator** unless resuming via an existing `sessionToken`.

### 4.2 Lobby (`status: 'lobby'`)

> **Status:** 🔧 partial. Start rule ✅. Single Device placeholders ⏳.

- **Multi Device:** Displays large room code, scannable QR code, copyable join link, member list with role/host/connection badges, and **Leave Room** button.
- **Proxy players:** The host may add or remove proxy players before start (and may create proxies during play). Proxy names follow §4.1 rules (unique, case-insensitive, NFC).
- **Single Device:** When a Single Device game is set up, create two proxy slots named `"Player 1"` and `"Player 2"`. The host may rename them or add proxy players, up to 4 in total. Multi Device creates no placeholders.
- Host configures:
  - **Tile set** (chosen from server library in `multi`, or built-in / browser-cached / imported sets in `single`)
  - **Mode:** `distributionMode` (`'off'` or `'auto'`), and `trackTiles` when `distributionMode` is `'off'`
  - **Timer** (`none`, `chess`, `fixed`, seconds `1..7200`, `penaltyPerMinute` `0..100`)
  - **Scoreless turn limit** (`0..50`, default `6`, `0` disables banner)
  - **Turn order** (reorder buttons and **Randomize**) and member roles (`SET_MEMBER_ROLE` **[D12]**)
- **Start Game:** Requires **2 to 4 players total, counting logged-in and proxy players** **[D7]**. The host may be a spectator, so a Multi Device lobby can start with the host alone plus proxies. Server (or browser state in Single Device) snapshots the chosen `TileSet` into the `START` event.

### 4.3 Active Play (`in_progress` / `paused`)

- Active player's controller (the logged-in player on their own device, or the host for a proxy player) places tiles on the board, inspects live word & score preview, and submits (`PLAY_MOVE`), or chooses `PASS` / `EXCHANGE`.
- In `gameType: 'multi'`, the server validates rules, appends event, updates SQLite before committing memory state, and broadcasts role-projected snapshots to all members.
- Host may create proxy players or issue host interventions: `PAUSE`, `RESUME`, `UNDO`, `SKIP_TURN`, `ADJUST_SCORE`, `ADJUST_TIME`, `ADJUST_MOVE`, `HOST_SET_RACK` (proxy players only, when `trackTiles: true`), `KICK`, `TRANSFER_HOST`, or `BEGIN_ENDING`.

### 4.4 Reconnect & Leaving

- **Multi Device:** Client stores `{ roomCode, sessionToken }` in `localStorage`. Refreshing, reconnecting, or visiting `/`, `/tilesets`, or `/dictionaries` while a room session is active automatically navigates to `/r/:code` and emits `RESUME_SESSION`; invalid or expired tokens clear local storage cleanly back to Home. Disconnecting never auto-pauses the clock and keeps member identity intact. Members may exit an online room via **Leave Room** in the Lobby or active-game side panel (`LEAVE_ROOM` emits `ABANDON` for any controlled player seats so their turns auto-skip immediately and on every subsequent round, transfers Host rights to a remaining member if the Host left while others remain, deletes empty rooms, and clears local stored credentials).
- **Single Device:** Autosaved to browser storage after every action, with JSON export and import for backup. While an unfinished Single Device game (`status !== 'finished'`) exists in storage, visiting `/`, `/tilesets`, or `/dictionaries` automatically redirects to `/single`.

---

## 5. Board, Tile Sets & Multilingual/RTL Rules

> **Status:** ❔ not yet checked. Check D19 (Arabic built-in set) against §5.2 when audited.
> _Updated in v1.4: Single Device replaces the offline reference in §5.4._

### 5.1 Standard 15×15 Board Layout

Premium squares apply only to **newly placed tiles** in the current turn. Center `(7, 7)` is a **DW** star. Must ship as pure data and satisfy symmetry tests under horizontal flip, vertical flip, and transpose:

- **TW (8):** `(0,0) (0,7) (0,14) (7,0) (7,14) (14,0) (14,7) (14,14)`
- **DW (17):** `(1,1) (2,2) (3,3) (4,4) (1,13) (2,12) (3,11) (4,10) (13,1) (12,2) (11,3) (10,4) (13,13) (12,12) (11,11) (10,10) (7,7)`
- **TL (12):** `(1,5) (1,9) (5,1) (5,5) (5,9) (5,13) (9,1) (9,5) (9,9) (9,13) (13,5) (13,9)`
- **DL (24):** `(0,3) (0,11) (2,6) (2,8) (3,0) (3,7) (3,14) (6,2) (6,6) (6,8) (6,12) (7,3) (7,11) (8,2) (8,6) (8,8) (8,12) (11,0) (11,7) (11,14) (12,6) (12,8) (14,3) (14,11)`

### 5.2 Built-In Tile Sets

- **English (100)** (`id: 'builtin-en-100'`, `locale: 'en'`, `direction: 'ltr'`, `rackSize: 7`, `bingoBonus: 50`, `blanks: 2` @ 0 pts):
  `A 9/1, B 2/3, C 2/3, D 4/2, E 12/1, F 2/4, G 3/2, H 2/4, I 9/1, J 1/8, K 1/5, L 4/1, M 2/3, N 6/1, O 8/1, P 2/3, Q 1/10, R 6/1, S 4/1, T 6/1, U 4/1, V 2/4, W 2/4, X 1/8, Y 2/4, Z 1/10`
  _(Required test invariants: total tiles = **100**; total letter points = **187**.)_
- **Arabic (100-official)** (`id: 'builtin-ar-100'`, `locale: 'ar'`, `direction: 'rtl'`, `rackSize: 7`, `bingoBonus: 50`, `blanks: 2` @ 0 pts): seeded alongside `builtin-en-100` in SQLite and exported in `src/engine/tileset.ts` (`UNSPEC-1`).
  _(Conflict note: Decision **[D19]** states only English (100) is built in; see Section 13 and the conflict report.)_

### 5.3 Unicode & Tile Set Validation Rules

- **Model:** `{ id, name, version: 1, builtIn?, locale, direction: 'ltr' | 'rtl', tiles: { symbol, count, points }[], blanks, rackSize, bingoBonus }` (server adds `revision, createdAt, updatedAt, canEdit`).
- **Symbol rules [D18]:**
  - Trimmed, NFC-normalized, locale-uppercased (`toLocaleUpperCase(locale)`, e.g. `tr` `i -> İ`; falls back to root locale if unknown).
  - **1–3 grapheme clusters** (`Intl.Segmenter` grapheme granularity, with fallback `base + \p{M}*`).
  - Allowed Unicode categories: **L, M, N only**. Rejected: whitespace, control/format chars (including bidi controls `U+202A–202E`, `U+2066–2069`, `U+200E`, `U+200F`, ZWJ/ZWNJ), punctuation, symbols, emoji, and `?` (reserved for blank).
  - Combining marks are **never stripped**; uniqueness is checked on the normalized symbol.
  - Game input MUST match a symbol in the active tile set by **exact string equality after NFC normalization** (no fuzzy matching or per-script stripping); unrecognized keys show `"Not in this tile set"`.
- **Limits:** `name` 1–40 graphemes; 1–120 distinct symbols; at least one tile with `count >= 1`; `count` integer `0..99`; `points` integer `0..99`; `blanks` `0..10`; `rackSize` `1..10`; `bingoBonus` `0..200`; `locale` accepted by `Intl.getCanonicalLocales`; JSON payload ≤ 32 KB.

### 5.4 Shared Library, Ownership, Caching & Import/Export

- **SQLite Library:** Shared across all hosts; built-in sets are read-only (duplicate to edit). Running games use a frozen `TileSet` snapshot from `START`.
- **Anonymous Ownership [D17]:** Browser generates a 128-bit `ownerKey` stored in `localStorage` (`scrabble.ownerKey.v1`) and sent in `X-Owner-Key`. Server stores SHA-256 hash; only matching owners may `PUT` (`If-Match: <revision>`, returning `409` on mismatch) or `DELETE`.
- **Limits:** Max 500 custom sets total, 50 per owner key, 10 writes/min per IP.
- **Browser Custom Set Cache (`src/web/tileSetCache.ts`):** Client caches custom (non-built-in) sets in `localStorage` (up to 50 LRU entries), preserves optional non-built-in UUIDs on `POST` (`409` if already exists), auto-restores missing cached sets to the server when opening Library, Editor (`404` fallback), or Lobby, and makes cached sets available in `gameType: 'single'` games. Explicit `DELETE` removes the local cache entry.
- **Editor & Export:** Supports search, locale filter, `"yours"` / `"Built-in"` / `"Saved in browser"` badges, bulk grapheme-splitting letter entry, row reordering, live direction-aware palette/word preview, JSON import (re-validated), and JSON export (server metadata stripped).

---

## 6. Turn Rules, Scoring & Event Log

> **Status:** ✅ done.
> _Updated in v1.4: Mode references use `distributionMode` and `trackTiles`._

### 6.1 Move Input & Validation Order

```ts
type PlacedTile = {r: number; c: number; symbol: string; blank: boolean};
```

Every move MUST be rejected with the **first** failing code in this exact order:

1. `NO_TILES`: 0 tiles placed
2. `TOO_MANY_TILES`: placed tiles > `tileSet.rackSize`
3. `OUT_OF_BOUNDS`: any cell outside `0..14`
4. `DUPLICATE_CELL`: two placed tiles share `(r, c)`
5. `OCCUPIED`: placed tile lands on an existing board tile
6. `UNKNOWN_SYMBOL`: normalized symbol is not in the active tile set (even when `blank: true`)
7. `NOT_IN_LINE`: placed tiles do not share one row or one column
8. `GAP`: empty cell lies between first and last placed tile along the line
9. `SINGLE_TILE_FIRST_MOVE`: board is empty and only 1 tile is placed
10. `CENTER_REQUIRED`: board is empty and no placed tile covers `(7, 7)`
11. `NOT_CONNECTED`: board is non-empty and no placed tile touches an existing tile orthogonally
12. `NO_WORD_FORMED`: no run of length ≥ 2 contains a new tile

**Post-validation checks:**

- When `distributionMode: 'off'` with `trackTiles: false`: emit soft warnings (`SYMBOL_OVER_COUNT`, `BLANK_OVER_COUNT`) without blocking **[D6]**.
- When tile tracking is on (`distributionMode: 'auto'`, or `'off'` with `trackTiles: true`): hard-reject with `INVALID_MOVE` if `racks[playerId]` lacks any non-blank `symbol` or sufficient `'?'` blanks.

### 6.2 Word Finding & Scoring

- **Words:** Multi-tile moves form the main-axis run (containing all new tiles) plus every perpendicular run of length ≥ 2 through a new tile. Single-tile moves check both axes for runs ≥ 2. Words are deduplicated by `(axis, startCell)` and concatenated in logical order (increasing `c` horizontally, increasing `r` vertically).
- **Formula:**
  ```
  wordScore = sum( (cell.blank ? 0 : points(symbol)) * (isNew ? (DL ? 2 : TL ? 3 : 1) : 1) )
            * product_over_new_cells(DW ? 2 : TW ? 3 : 1)
  moveTotal = sum(wordScore) + (placed.length === tileSet.rackSize ? tileSet.bingoBonus : 0)
  ```
  - Existing tiles' premiums are spent (`1x`). Blanks score `0` on letter premiums (`DL`/`TL`) but still activate word multipliers (`DW`/`TW`). Two DWs = `x4`, two TWs = `x9`, DW+TW = `x6`.
- **Golden Examples (required unit tests, English 100 unless noted):**
  - `E1`: `HELLO` row 7 cols 3–7 → H on DL (8+1+1+1+1 = 12), O on center DW (×2) = **24**.
  - `E2`: `HELLO` row 7 cols 7–11 → H on DW, O on DL (4+1+1+1+2 = 9, ×2) = **18**.
  - `E3`: After E1, vertical `JOY` at `(6,7),(7,7)O,(8,7)` → 8+1+4 = **13**.
  - `E4`: After E1, `O(8,6)` + `N(8,7)` → main `ON` (2+1=3) + cross `LO` (1+2=3) + cross `ON` (1+1=2) = **8**.
  - `E5`: After E1, `S(7,8)` → `HELLOS` = **9**.
  - `E6`: `STAINED` row 7 cols 1–7 (7 tiles) → (1+1+2+1+1+1+2)×2 + 50 bingo = **68**.
  - `E7`: E1 with blank `H` → (0+1+1+1+1)×2 = **8**.
  - `E8`: E1 with blank `O` → (8+1+1+1+0)×2 = **22**.
  - `E9`: `HELLO` row 7 cols 8–12 → rejected `CENTER_REQUIRED`.
  - `E10`: Single tile at `(7,7)` → rejected `SINGLE_TILE_FIRST_MOVE`.
  - `E11`: After E1, single tile `(5,7)` → rejected `NOT_CONNECTED`.
  - `E12`: After E1, `(6,3)` + `(4,3)` → rejected `GAP`.
  - `E13`: Two tiles not in one row or column → rejected `NOT_IN_LINE`.
  - `E14`: `rtl-fixture` (`ا=1 ب=2 ت=2 ك=3 ل=1 م=2 ن=1 ر=1`, count 5, 2 blanks): `"كتاب"` row 7 logical cols 4–7 (`ك` c4 .. `ب` c7) → `"كتاب"` = (3+2+1+2)×2 = **16** (identical score if set `direction` is `ltr` **[D16]**).
  - Additional required tests: `x4` (two DWs), `x9` (two TWs), `x6` (DW+TW), one tile forming two cross-words, and single tile scoring both axes.

### 6.3 Event Log & State Folding (`foldEvents`)

All state transitions append immutable `GameEvent` records; current `GameState` is deterministically folded from `[START, ...events]`:

- `START`: `{ settings, players, firstPlayerIndex, bagOrder? }`
- `MOVE`: `{ playerId, tiles, words, score, bingo, drawn?, elapsedSeconds, penalty, byMemberId }`
- `PASS`: `{ playerId, elapsedSeconds, penalty, byMemberId }`
- `EXCHANGE`: `{ playerId, tileCount?, symbols?, drawn?, nextBagOrder?, elapsedSeconds, penalty, byMemberId }`
- `SKIP_TURN`: `{ playerId, elapsedSeconds, penalty, byMemberId }`
- `SET_RACK` / `HOST_SET_RACK`: `{ playerId, symbols, tileCount?, byMemberId }`
- `ADJUST`: `{ playerId, delta /* non-zero int */, reason /* 1..200 chars */, byMemberId }`
- `ADJUST_TIME`: `{ playerId, seconds /* int 0..7200 */, previousSeconds?, byMemberId }`
- `ADJUST_MOVE`: `{ targetSeq, playerId, previousWords, newWords, previousScore, newScore, cleared?, byMemberId }` _(audit log record appended alongside atomic in-place update of affected effective `MOVE` event(s))_
- `UNDO`: `{ targetSeq, byMemberId }`
- `PAUSE` / `RESUME`: `{ byMemberId }`
- `BEGIN_ENDING`: `{ declaredBy?, byMemberId }`
- `CANCEL_ENDING`: `{ byMemberId }`
- `SET_LEFTOVERS`: `{ playerId, symbols, byMemberId }`
- `FINALIZE`: `{ byMemberId }`

**Turn rotation & scoreless counter:**

- `MOVE`, `PASS`, `EXCHANGE`, `SKIP_TURN` advance `turnIndex = (turnIndex + 1) % players.length` and increment `turnNumber`.
- `PASS`, `EXCHANGE`, `SKIP_TURN` increment `consecutiveScoreless`; `MOVE` resets it to `0`. Reaching `scorelessTurnLimit` triggers a banner only (never auto-ends **[D11]**).

**Move Adjustment (`ADJUST_MOVE`) Rules:**

- Host-only during `in_progress`, `paused`, or `ending` in `'off'` (`trackTiles: false` or `true` / `'manual'`) modes; **disabled (`BAD_REQUEST`) in `distributionMode: 'auto'`**.
- Targets any effective (non-undone) `MOVE` and accepts `0..rackSize` normalized `PlacedTile` entries (`0` tiles clears/voids the move to empty `"nothing"` with `words = []`, `score = 0`, `bingo = false`). Supports repositioning `(r, c)`, swapping non-blank symbols, and toggling `blank: true ↔ false`.
- **Strict Counting Across All Modes:** Enforces strict `TileSet` inventory limits (`SYMBOL_OVER_COUNT` / `BLANK_OVER_COUNT` are hard errors even when `trackTiles: false`) plus full rack & pool conservation when `trackTiles: true` (`'manual'`).
- **Atomic Replay & In-Place Update:** Replays deterministically from `START`, re-validating and re-scoring the target `MOVE` and every subsequent effective `MOVE`/`EXCHANGE`/`SET_RACK`/`HOST_SET_RACK`/`SET_LEFTOVERS` (retaining each turn's original `elapsedSeconds` and `penalty`). If any turn or rack check fails, rejects atomically (`INVALID_MOVE` / `BAD_REQUEST`) naming the first failing turn (`Move #<seq> (<Player>)`) and changes nothing. On success, updates affected `MOVE` event(s) in-place and appends the `ADJUST_MOVE` audit log event.

### 6.4 Undo Rules (Strict LIFO)

- **Undoable events:** `MOVE`, `PASS`, `EXCHANGE`, `SKIP_TURN`, `ADJUST`, and (when `trackTiles: true`) `SET_RACK` and `HOST_SET_RACK` **[D2, RACK-2]**.
- **Strict LIFO:** `UNDO` always targets the latest effective (non-undone) undoable event; no target sequence picker. Undone events remain in `events` (listed in `undoneSeqs`) and are rendered struck-through with who undid them.
- **Non-undoable events:** `START`, `PAUSE`, `RESUME`, `ADJUST_TIME`, `ADJUST_MOVE`, `BEGIN_ENDING`, `CANCEL_ENDING`, `SET_LEFTOVERS`, `FINALIZE`, and `UNDO` itself.
- **Restoring state on `UNDO`:**
  - Replays effective events prior to the `UNDO`.
  - **Turn-ending event (`MOVE`/`PASS`/`EXCHANGE`/`SKIP_TURN`):** Restores board, scores (removing its penalty), turn pointer, `consecutiveScoreless`, and exact pre-turn rack/bag state (`auto` prepends `MOVE.drawn` or restores pre-`EXCHANGE` `bag`). Subsequent non-undone rack edits (when `trackTiles: true`) are re-applied via multiset delta (`applyRackEditWithPrior`). Clock returns to the undone player with `carrySeconds = target.elapsedSeconds` and `turnStartedAtMs = undo.atMs` (or `null` if paused/`none`), without refunding spent chess bank time.
  - **Non-turn-ending undoable (`ADJUST`, `SET_RACK`, `HOST_SET_RACK`):** Restores scores/racks/pool without disturbing the active turn or running clock.

---

## 7. Tile Distribution, Racks, Bag & Privacy

> **Status:** 🔧 partial. All rules ✅ except the Single Device pass-and-play cover (§7.5) ⏳.
> _Updated in v1.4: Rack rules apply when tile tracking is on. Proxy visibility in §7.4. Offline curtain replaced by Pass-and-Play Handoff (§7.5)._

### 7.1 Pool & Accounting (`src/engine/rack.ts`)

- When tile tracking is on, total available pool = `tileSet` multiset minus tiles currently on `board`.
- `EXCHANGE` rules when tile tracking is on:
  - **`distributionMode: 'off'` with `trackTiles: true`:** `symbols` (`1..rackSize`) MUST exist in `racks[playerId]`, and `symbols.length <= bagTotal` (`sum(tileSet - board - allRacks)`). Consumed symbols return to the unallocated pool; replacement tiles are then entered via `SET_RACK` (allowed on any turn while `in_progress` or `paused`).
  - **`distributionMode: 'auto'`:** `EXCHANGE` is allowed **only when `bag.length >= tileSet.rackSize`** (default 7). Draw `symbols.length` tiles from the front of `bag`, add returned `symbols` to the remaining bag, and Fisher-Yates shuffle into `nextBagOrder` via injected `rng` (`crypto.randomInt` on the Multi Device server; rejection-sampled `crypto.getRandomValues` in Single Device).

### 7.2 Auto Deal Lifecycle (`distributionMode: 'auto'`)

- **Start / Rematch:** Shuffle full flattened `tileSet` multiset into `START.bagOrder`; deal sequentially `min(rackSize, deck.length)` tiles to each player in `players` order (`0..n-1`); remainder stays in `bag`.
- **After `MOVE`:** Draw `min(tiles.length, rackSize - rackAfterPlay.length, bag.length)` from the front of `bag` and store in `MOVE.drawn`.
- **Forbidden in `auto`:** `SET_RACK`, `HOST_SET_RACK`, and `SET_LEFTOVERS` MUST be rejected with `BAD_REQUEST`.
- **Out of Tiles Auto-Prompt (`manual` / `auto`):** When a `MOVE` in `'manual'` (`trackTiles: true`) or `'auto'` leaves `bagTotal === 0 && racks[lastMove.playerId].length === 0`, auto-open the dismissible **"Out of tiles"** confirmation modal explicitly naming the finishing player (`"<Name> is out of tiles."`, `Cancel` + `Out of tiles` → `BEGIN_ENDING { declaredBy: lastMove.playerId }`), remaining visible even after `turnIndex` advances or a shared-device privacy curtain activates (never transitions automatically).

### 7.3 Live Rack Reordering & Fixed Draft Slots

- **Display-only state:** When tile tracking is on, a player's visual rack slot order is stored transiently in server memory (`rackOrders`) / client local state. It is **not** persisted to SQLite events, not undoable, lost on server restart, and reset when the player's rack mutates (`MOVE`, `EXCHANGE`, `SET_RACK`, `HOST_SET_RACK`, `SET_LEFTOVERS`, `REMATCH`).
- **Rate limit:** `REORDER_RACK` enforces exact multiset equality (`validateRackReorder`) and a 5 req/sec per-player sliding-window limit; `rack_order` broadcasts only to that player and spectators.
- **Fixed Draft Slots & Tap Rules (Rules 1–3):**
  - Placing a tile from rack slot `i` dims slot `i` as a fixed gap until submitted; **Recall Draft** returns drafted tiles to their original slots.
  - **Rule 1:** On player's turn with no board cursor, tapping a rack tile makes it bounce (`selectedSlot`); tapping a second rack tile swaps them.
  - **Rule 2:** On player's turn with an active board cursor, tapping a rack tile places it at the cursor (`?` opens the blank letter modal).
  - **Rule 3:** If a rack tile is currently bouncing, tapping an empty board cell sets the cursor and immediately places that bouncing tile there.
  - **Off-turn:** Tapping rack tiles always bounces/swaps so players can organize their rack while waiting.

### 7.4 Snapshot Projection

- **Multi Device:** Unchanged (`bag`, `START.bagOrder`, and `EXCHANGE.nextBagOrder` stripped from all client snapshots and exports; logged-in players receive only own `myRack`, `rackCounts`, `unseenCounts`, `bagTotal`, and redacted opponent events; spectators receive open `allRacks`, `rackCounts`, `bagCounts`, `bagTotal`, and unredacted events), **except proxy players' racks are visible to the host and spectators**.
- **Single Device:** No snapshots, so nothing to redact.

### 7.5 Pass-and-Play Handoff

> **Status:** ⏳ not started (cover). Draft handling ⏳.

A handoff applies whenever the next turn is taken on a shared device **[D24]**:

- **`gameType: 'single'`:** every turn.
- **`gameType: 'multi'`:** only when the active player is a proxy and the host's device plays that turn. Logged-in players never see a handoff on their own phones.

**Cover & Lock Behavior:**

- Between turns, a full-screen cover hides the whole game: `"Pass to <Name>. Tap when ready."` Nothing from the previous turn is visible, including board, draft, scores, and undo history.
- The handoff re-locks on any turn change, any undo that changes the active turn, a rematch, and page reload.
- A **Hide** button lets the current player re-lock mid-turn.
- On a shared device's Big Screen view, open racks are masked as face-down tile counts.

**Draft Handling:**

- The outgoing player's draft is saved against their name. The incoming player's draft starts empty.
- A saved draft restores when that player's next turn begins, including fixed rack slots when `trackTiles: true`.
- A saved draft is discarded silently if the board changed since it was saved (undo, host action, or another player's move). No notice.
- Saved drafts live only in device storage. They never appear in the game log, snapshots, or exports.

---

## 8. Timers & Overtime Penalties

> **Status:** ❔ not yet checked.

```ts
type TimerMode = 'none' | 'chess' | 'fixed';
interface TimerSettings {
  mode: TimerMode;
  seconds: number;
  penaltyPerMinute: number;
}
interface ClockState {
  banks: Record<PlayerId, number>;
  turnStartedAtMs: number | null;
  carrySeconds: number;
  cumulativeOvertime: Record<PlayerId, number>;
}
```

Defaults: `chess` = **1500 s** (25 min bank), `fixed` = **120 s** per turn, `penaltyPerMinute` = **10** **[D5]** (`seconds >= 1` for timed modes; `0..7200` allowed).

### 8.1 Cumulative Overtime Math (Pure, Injected `nowMs`)

- `elapsed(now) = carrySeconds + (turnStartedAtMs !== null ? max(0, (now - turnStartedAtMs) / 1000) : 0)`
- `allowed = (mode === 'chess') ? banks[active] : (mode === 'fixed') ? seconds : Infinity`
- `turnOvertime(now) = max(0, elapsed - allowed)`
- `totalOvertime(active, now) = (cumulativeOvertime[active] ?? 0) + turnOvertime(now)`
- `projectedPenalty(active, now) = totalOvertime <= 0 || penaltyPerMinute <= 0 ? 0 : ceil(totalOvertime / 60) * penaltyPerMinute`

**On turn end (`MOVE` / `PASS` / `EXCHANGE` / `SKIP_TURN`):**

1. `newCumulative = prevCumulative + turnOvertime`
2. `penalty = computePenalty(newCumulative) - computePenalty(prevCumulative)` _(incremental penalty for this turn event, deducted from player's score)_
3. In `chess` mode: `banks[active] = max(0, banks[active] - elapsed)` _(clamped at 0 so overtime is never penalized twice)_.
4. Next player begins with `carrySeconds = 0`, `turnStartedAtMs = event.atMs`.

**Required unit tests:**

- **Chess (60 s bank, 10/min):** Turn 1 uses 130 s → overtime 70 s → `ceil(70/60) * 10 = -20`, bank = `0`. Turn 2 uses 45 s → cumulative 115 s → total `ceil(115/60) * 10 = 20`, incremental turn penalty = `0`.
- **Fixed (120 s, 10/min):** 120 s → `0`; 121 s → `-10`; 241 s → `-30`.
- **Pause/Resume:** Pausing at 30 s freezes `carrySeconds = 30, turnStartedAtMs = null`; resuming adds post-resume time onto `carrySeconds` and preserves `cumulativeOvertime`.

### 8.2 Clock Sync, Expiry & Display

- Server broadcasts `serverNowMs` on every `state` snapshot; clients compute `offset = serverNowMs - Date.now()` and tick every **250 ms**. Only the server computes authoritative event penalties.
- Timer expiry **MUST NOT** auto-skip turns **[D5]**; overtime counts upward cumulatively in red (accumulating prior turn overtime so returning to negative time resumes from `-totalOvertime`, staying visible between exhausted chess turns) alongside the player's **total cumulative penalty** `(-N pts)` (shown even when paused in overtime).
- Optional **10s Cue** audio toggle (`useTenSecondAudioCue`): emits a gentle 660 Hz tone once per turn when remaining time hits `<= 10 s`.
- **`ADJUST_TIME` (Host Only, Both `chess` & `fixed` Modes):**
  - Allowed during `in_progress`, `paused`, and `ending` whenever `timer.mode !== 'none'` (rejected with `BAD_REQUEST` in `'none'`).
  - Sets `playerId`'s remaining seconds (`0..7200` integer): in `'chess'`, updates `clock.banks[playerId]`; in `'fixed'`, sets a one-turn `clock.fixedOverrides[playerId]` (consumed on that player's next `applyTurnEndClock` so subsequent turns revert to `timer.seconds`).
  - If `playerId` is currently active, resets `carrySeconds = 0` and updates `turnStartedAtMs = (status === 'in_progress' ? event.atMs : null)` so running clocks continue smoothly from the new value. Does not alter `UNDO`'s turn-timer restoration behavior. Logged publicly and non-undoable.

---

## 9. Endgame & Final Scoring

> **Status:** ✅ done.
> _Updated in v1.4: Surrender and leftover controllers unified; leftover rules keyed on `trackTiles`._

### 9.1 Triggering Ending (`status: 'ending'`)

- **Out of tiles (Finisher):** Consistently labeled **"Out of tiles"** across modals, ending controls, Ending view, and history. Declared via `BEGIN_ENDING { declaredBy }`. Auto-opens on a move that leaves `bagTotal === 0 && rack.length === 0` in `'manual'` (`trackTiles: true`) and `'auto'` (identifying `lastEffectiveMove.playerId` even after turn rotation on shared devices), or via the board's `Flag` / `Crown` action once `bagTotal === 0` (and in untracked `'off'` mode via HUD controls defaulting to the most recent mover on shared devices with an optional player selector).
- **Early Ending (No Finisher):** Consistently labeled **"Early Ending"**. Declared via `BEGIN_ENDING {}` (`declaredBy` omitted), where every player subtracts their own remaining tiles. Triggered either directly by the Host (Host Controls or Scoreless banner) or via the always-present **Early Ending** (`Flag`) button in the HUD banner across all modes, which runs a unanimous device-level vote (`PROPOSE_EARLY_ENDING` / `VOTE_EARLY_ENDING`) in Multi-Device rooms (or immediate table confirmation when 0 other player devices are connected).
- **Scoreless Limit Banner:** Reached when `consecutiveScoreless >= scorelessTurnLimit` (`> 0`); informs host without auto-ending **[D11]**.
- **Clock & Cancel:** Entering `'ending'` pauses the clock (`carrySeconds` preserved); `CANCEL_ENDING` returns to `'in_progress'` and resumes the clock.

### 9.2 Leftovers & `FINALIZE` (`status: 'finished'`)

- **`distributionMode: 'off'`, `trackTiles: false`:** Leftovers start empty `[]`; each player's controller (logged-in player for self, host for proxy players) may enter `SET_LEFTOVERS` (`0..20` symbols from active set, `?` = 0 pts).
- **`distributionMode: 'off'`, `trackTiles: true`:** `BEGIN_ENDING` auto-populates `ending.leftovers[playerId]` from `racks[playerId]`. `SET_LEFTOVERS` (controller: logged-in player for self, host for proxy players) and `HOST_SET_RACK` (proxy players only) remain editable (`0..rackSize`), validate against `tileSet - board - otherPlayersRacks`, and keep `racks[playerId]` synced.
- **`distributionMode: 'auto'`:** `BEGIN_ENDING` auto-populates `ending.leftovers[playerId]` from `racks[playerId]`; `SET_LEFTOVERS` is rejected (`BAD_REQUEST`).

**Final Score Calculation (`FINALIZE`):**

- Let `leftoverPoints(p)` = sum of tile values in `ending.leftovers[p]` (`'?'` = 0). Unfinished active turn is discarded without overtime penalty.
- If a **finisher `f`** (`declaredBy`) is set:
  - Every `p !== f`: `finalScore(p) = baseScore(p) - leftoverPoints(p)` (`finisherBonus = 0`).
  - Finisher `f`: `finalScore(f) = baseScore(f) + sum_{p !== f} leftoverPoints(p)` (`f`'s own leftovers, if any on surrender, are **not** subtracted).
- If **no finisher** is set:
  - Every player `p`: `finalScore(p) = baseScore(p) - leftoverPoints(p)` (`finisherBonus = 0`).
- **Ranking:** Sorted descending by `finalScore`; ties share the same `rank`.
- **Worked Example (required test):** `A: 300, B: 280, C: 250`. `A` declares out; `B` holds `{ Q, I, ? }` (11 pts); `C` holds `{ E }` (1 pt). Result: `A = 312`, `B = 269`, `C = 249`.

### 9.3 Exports, Replay, Rematch & Back to Lobby

- **JSON Export & Browser Archive:** Uses `stripBagSecretsFromGame(game)` so `bag`, `START.bagOrder`, and `EXCHANGE.nextBagOrder` are never leaked. Whenever any Single-Device or Multi-Device game reaches `status: 'finished'`, the client automatically saves a secret-stripped snapshot into a bounded browser finished-game archive (`scrabble.gameHistory.v1`, up to 15 newest unique matches with user delete support).
- **CSV Export:** UTF-8 **with BOM (`\uFEFF`)** for spreadsheet compatibility; outputs Final Rankings table plus full chronological Audit Log (`Seq, Type, Player, ByMember, Details, Score, Penalty, Status`) including `HOST_SET_RACK`, `ADJUST_TIME`, `ADJUST_MOVE`, and `Host override` attributions.
- **Replay Game (`ResultsView`):** `ResultsView` exposes a **Replay Game** action navigating directly to `/replay` preloaded with the completed match and offering a **Back to Results** return path.
- **Rematch & Back to Lobby (Host-Only):** On `ResultsView` (`status: 'finished'`), both Single Device and Multi Device expose host-only **Rematch (Reset Scores)** (restarts a fresh game immediately with identical settings and turn order, shuffling a new `bagOrder` when `distributionMode: 'auto'`) and **Back to Lobby** (`BACK_TO_LOBBY` in `multi` clears persisted room events and sets `game: null` so all members return to Lobby with `lobbySettings`, `members`, and local/proxy players preserved; `single` clears the active local game to return to its Lobby). During an active game (`in_progress`, `paused`, `ending`), the Host also has **Exit to Lobby** inside `GameSidePanel` (requiring confirmation), invoking `BACK_TO_LOBBY` / `clearLocalGame()` to end the active session for all connected devices and return everyone to the Lobby.

---

## 10. UI Architecture & Accessibility

> **Status:** ⏳ not started overall. §10.2 🔧 partial.
> _Updated in v1.4: `/single` replaces `/local`; dock selection keyed on `trackTiles`/`auto`; `HostBubbles` vs. `HostCtlModal` split clarified._

### 10.1 Routes & Views

> **Status:** ⏳ not started (`/single` route, dock condition). §10.1 refined in NAV-1: `TopBar` removed; 4-card zero-scroll hub on `/`.

- `/` (`HomeScreen`), `/single` (`gameType: 'single'`; `/local` removed), `/r/:code` (`RoomScreen`, `gameType: 'multi'`), `/replay` (`ReplayScreen`), `/tilesets/new` & `/tilesets/:id` (`TileSetEditorScreen`), plus standalone UI fixture preview routes (`/preview`, `/preview2`).
- **Unified 4-Card Hub (`HomeScreen`):** Replaces legacy top navigation (`TopBar`). Houses four compact, scroll-free cards: **Play / Host** (including a **Replay History** launcher to `/replay`), **Join Room**, **Tile Sets** (`TileSetsLibraryScreen`), and **Dictionaries** (`DictionariesScreen`). When an active Single-Device game exists in browser storage (`status !== 'finished'`), the Single-Device launcher tile displays `"Rejoin active game (X players • Turn N)"`. Routes `/tilesets` and `/dictionaries` navigate to `HomeScreen` focused directly on the respective card (`initialCard`). On mobile, a 4-column bottom icon-grid navigation bar switches active cards; on wide viewports (`lg+`), all 4 cards display side-by-side without scrolling and the bottom nav is hidden.
- **Workspace Views (`GameWorkspace`):**
  - **Board View (`view === 'board'`):** Landscape big screen (`lg:grid-cols-12`), large board alongside `Scoreboard` (names, scores, turn status, clocks), **Last Move** summary (with Host override badge when applicable), `SpectatorRackPanel` / **Remaining Letter Distribution Grid** (showing `Out` exhausted tiles and `Bag Total`), and scrollable `MoveHistory`.
  - **Play View (`view === 'play'`):** Mobile-first compact `Scoreboard` + Timer, interactive `Board`, and entry dock (`RackDock` when tile tracking is on, otherwise `MovePreview` and `TilePalette`), plus a slide-over `LogDrawer` on narrow viewports.
  - Spectators default to Board View; Players default to Play View. Any member can switch views via header toggle.
  - **Screen Parity & Side Panel:** All non-lobby screens (`GameWorkspace`, `EndingView`, `ResultsView`) render consistent UI across `gameType: 'single'` and `gameType: 'multi'`; Multi-Device-specific room code, connected device list, member IDs, roles, and lobby setup actions (`Make Host`, `Kick`) appear only in `LobbyScreen`, while the in-game `GameSidePanel` removes external hub/library links (`Home`, `Single-Device`, `Tile Sets`, install links) to prevent dictionary peeking and exposes only **Exit to Lobby** (Host only, with confirmation), **Leave Room** (Multi-Device, with confirmation), and an extensible **Settings** section (housing the `10s Cue` audio toggle).

### 10.2 Top Sticky Panel & Host Controls

> **Status:** ✅ done.

- **Integrated Status & Turn Banner:** Combines `"Player:"` + current viewer name and turn indicator with active turn/overtime timer (`YOUR TURN` / `Waiting on ...` / `Paused`), View toggle, and a **collapsible details section** containing turn status, distribution mode, active lobby settings (Tile Set, Timer, Scoreless Turn Limit, and Word/Challenge Rules including dictionary and challenge parameters), and ending actions (`Out of tiles` in untracked mode, `Early Ending`). Audio cue preference (`10s Cue`) lives inside the **Settings** section of `GameSidePanel`. Room code, role, member ID, and connected/offline badges are omitted outside the Lobby so Single Device and Multi Device share identical gameplay UI.
- **`HostBubbles` & `HostCtlModal`:**
  - Host bubbles (`HostBubbles`) for one-tap actions: **Pause/Resume**, **Undo**, **Skip Turn**, and **Open Host Controls**, which opens `HostCtlModal`.
  - Modal (`HostCtlModal`) keeps **all accordion sections collapsed by default** when opened generically (`focusSection: 'all'`), opening only the targeted section when launched from a specific bubble (`rack`, `end`). Sections cover: **Edit Rack** (when `trackTiles: true`), **Adjust Score** (`reason` + integer `delta`), **Adjust Time** (`chess` & `fixed` timer modes, using `-1m`, `-10s`, `+10s`, `+1m` steps clamped to `0..7200`), **Adjust Move** (non-`auto` modes, opening the interactive replica-`Board` + `TilePalette` modal editor, also launchable from effective `MOVE` rows in `MoveHistory`), and **End Game**.

### 10.2a Notice Slot

> **Status:** ✅ done.

- **Placement:** One fixed-height slot (`44px`) renders directly under the HUD banner everywhere the HUD renders: the top of the phone screen (Play and Board views), the desktop right column in Play and Board views, and the remote waiting screen. Nothing in normal flow renders above the HUD; the five legacy top banners (connection, paused, scoreless, error, challenge) are replaced by the slot, and the Challenge Verdict popup modal is removed. `MovePreview` remains in the Play View entry dock (`§10.1`). Modals and overlays remain unaffected.
- **Content Waterfall (one message at a time, first match wins):**
  1. **Connection lost or reconnecting** (Multi-Device only).
  2. **Pending challenge:** `"{challenger} is challenging {challenged}"`.
  3. **Action error**, with **Dismiss**.
  4. **Paused**, with **Resume** (host only). *(Outranks Open challenge window so pausing during a countdown keeps Resume accessible and explains the frozen countdown.)*
  5. **Open challenge window:** `"{name} played {words} +{n}"`, with `({s}s)` countdown in countdown mode, and **Challenge** when eligible.
  6. **Scoreless limit reached:** `"Scoreless turns {n}/{limit}"`, with **End game** (host only). Banner only, per **D11**.
  7. **Latest announced event**, kept until the next announced event (no timer), scanning backward past undone events (`undoneSeqs`) and un-announced events (`ADJUST`, `ADJUST_TIME`, `ADJUST_MOVE`, `SET_RACK`, `HOST_SET_RACK`, `PAUSE`, `RESUME`, `BEGIN_ENDING`, `CANCEL_ENDING`, `SET_LEFTOVERS`, `FINALIZE`, and `UNDO` targeting un-announced events):
     - **Move:** `"{name} scored {n} pts"` / `"You scored {n} pts"`.
     - **Pass:** `"{name} passed"` / `"You passed"`.
     - **Exchange:** `"{name} exchanged {n} letters"` (`"1 letter"` when 1, or `"exchanged letters"` when untyped in `'off'` mode) / `"You exchanged ..."`.
     - **Skip:** `"{name} was skipped"` / `"You were skipped"`.
     - **Undo:** `"Host undid {move | pass | exchange | skip}"`.
     - **Challenge result:** `"Challenge succeeded: {name}'s move removed"` (`"your move removed"`) or `"Challenge failed"`.
  8. **Idle (Turn 1 before first announced event):** `"Tap a cell to start"` when the viewer can actively place tiles (`Play` view, active turn, unlocked rack, non-waiting); passive waiting message (`"Waiting for {name}"` or `"Waiting for opening word"`) on Board View, Remote Waiting Screen, locked privacy curtains, or opponent turns.
- **Actions & `"You"` Rule:** At most one trailing action button (`Dismiss`, `Resume`, `Challenge`, or `End game`). `"You"` phrasing applies **only** when `!localMode && controlledPlayers.length === 1` and that player is the subject; Single-Device and shared multi-player devices always use player names. Rack edits, score/time/move adjustments, pause/resume, and ending screens are not announced.

### 10.3 Move Entry & Modals

> **Status:** ⏳ not started (44px removal and Reorder Rack toggle removal in code).

- **Board Cursor & Primary Action Slot:** Tap empty cell → sets cursor (`along` along set direction by default; tapping cursor cell toggles `along` ↔ `down`). Typing (hardware or IME `compositionend`) or tapping tiles places at cursor and advances, skipping occupied cells. `Backspace` removes the last draft tile; tapping a draft tile removes it. Board offers manual **Zoom Board / Fit Board** (`660px` scrollable view) with automatic centering (`useBoardCenter`). Next to **Recall Draft (`Undo2`)**, the board bottom bar's single right-hand primary action slot switches cleanly across 4 alternatives (`flag` = tracked mode with `bagTotal === 0` and held/post-draft rack = `0`, `submit` = valid staged draft): `Pass` (`!flag && !submit`), `Submit` (`!flag && submit`), `Flag` ("Out of tiles", `flag && !submit`), and `Crown` (submits move + auto-opens "Out of tiles", `flag && submit`).
- **HUD Banner Ending Actions:** Across all modes (`off`, `manual`, `auto`), regardless of bag count, the HUD banner always exposes the **Early Ending** (`Flag`) action (opening shared confirmation / device-level Early Ending vote). In untracked `'off'` mode, **"Out of tiles"** finisher entry also remains accessible via the banner/modal (defaulting to the most recent mover on shared devices).
- **Tracked-Rack Entry (`RackDock`):** Used when tile tracking is on; displays fixed rack slots, points, `Submit Move` (valid move only, no confirm), `Recall Draft`, `Pass` (confirm dialog), `Exchange` (`Popup` selecting `1..min(rack, bagTotal)` tiles; requires `bagTotal >= rackSize` in `auto`), and an `Add Drawn Tiles` modal (`trackTiles: true` only: `parseRackInput` + quick-tap symbol grid with remaining pool counts and exhaustion warnings).
- **Untracked `off` Entry (`MovePreview` + `TilePalette`):** Direct quick-type input box, ordered symbol palette, and `MovePreview` (`Submit`, `Clear`, `Pass`, `Exchange` with optional tile count).
- **Unified Blank Modal (`Popup`):** Across `off` and `auto`, tapping the palette `?` button, pressing `?` on the keyboard, or tapping a rack `?` tile opens a shared `Popup` modal to pick the represented symbol from the active tile set; blank tiles render outlined/distinct with `0` points.

### 10.4 Accessibility, Typography, Bidi & PWA

> **Status:** ⏳ not started (44px wording removal).

- Centralized English strings in `src/web/strings.ts` **[D9]**.
- **Bidi & CSS:** Use CSS logical properties (`ms-*`, `me-*`, `text-start`, `inset-inline-end`), set explicit `dir={tileSet.direction}` on board, racks, palette, preview words, history words, and results, and isolate user/set text with `<bdi>`. Latin digits for scores and clocks; `"TW"/"DW"/"TL"/"DL"` remain Latin.
- **Accessibility:** Keyboard entry, `aria-live="polite"` turn announcements, non-hue-only status cues (labels + icons + `Out` / `Turn` text), reduced-motion `@media (prefers-reduced-motion: reduce)` overrides, and Screen Wake Lock request on Board View.
- **Font Stack & PWA:** `Plus Jakarta Sans`, `Bricolage Grotesque`, `JetBrains Mono` with `Noto Sans`, `Noto Naskh Arabic`, `Noto Sans Arabic`, `Noto Sans Hebrew`, `Noto Sans Devanagari` fallbacks; Web App Manifest, icons, and offline Service Worker in `public/` (`PWA-1`).

### 10.5 History Replayer (`/replay`, `REPLAY-1`)

- **Sources & Validation:** Accepts exported game `.json` files (validating `GameState` structure with `START` event, tile set, players, and valid events; handling secret-redacted Multi-Device exports safely) and finished matches stored in the browser archive (`scrabble.gameHistory.v1`). Malformed or unsupported files display an inline dismissible error banner without clearing any currently loaded replay.
- **Full-Timeline Playback (`src/engine/replay.ts`):** Builds `ReplayStep[0..N]` deterministically across the complete chronological `events` array (`START`, `MOVE`, `PASS`, `EXCHANGE`, `SKIP_TURN`, `ADJUST`, `ADJUST_TIME`, `ADJUST_MOVE`, `UNDO`, `PAUSE`, `RESUME`, `CHALLENGE_RAISED`, `CHALLENGE_RESOLVED`, `ABANDON`, `SET_RACK`, `HOST_SET_RACK`, `BEGIN_ENDING`, `CANCEL_ENDING`, `SET_LEFTOVERS`, `FINALIZE`) using pure `foldEvents` logic, precomputing per-step board states, scores, player score deltas, and highlighted newly placed tile cells.
- **Prominent Event Notification Banner:** Directly above the board stage, displays an explicit, high-contrast notification banner for the active step combining icon, non-hue category badge, actor (`<bdi>`-isolated), direction-aware word rendering (`dir={tileSet.direction}`), delta/penalty details, undo target context, challenge adjudication summary, or final ranking headline.
- **Controls & Timeline Sync:** Exposes **First**, **Prev**, **Play / Pause** (`1x` / `2x` speed), **Next**, **Last**, an interactive range scrubber (`0..N`), keyboard shortcuts (`ArrowLeft`, `ArrowRight`, `Space`, `Home`, `End`), live step scoreboard, and clickable timeline rows that jump to any step. Accessible outside `SessionTrapGuard` so finished Multi-Device rooms can launch **Replay Game** directly from `ResultsView`.

---

## 11. Data Model, Protocol, Persistence & NFRs

> **Status:** ❔ not yet checked. `trackTiles` and `gameType` fields ⏳.
> _Updated in v1.4: `DistributionMode` is `'off' | 'auto'`; added `trackTiles` and `gameType`; Single Device vs. Multi Device persistence._

### 11.1 Core Types (`src/engine/types.ts`)

- `GameType = 'single' | 'multi'`
- `DistributionMode = 'off' | 'auto'`
- `GameStatus = 'lobby' | 'in_progress' | 'paused' | 'ending' | 'finished'`
- `BoardTile = { symbol: string; blank: boolean; points: number; moveSeq: number; playerId: PlayerId }`
- `GameSettings = { tileSet: TileSet; timer: TimerSettings; scorelessTurnLimit: number; gameType: GameType; distributionMode?: DistributionMode; trackTiles?: boolean }`
- `GameState` includes `{ status, settings, players, board, scores, turnIndex, turnNumber, consecutiveScoreless, clock, lastMoveSeq, events, undoneSeqs, myRack?, allRacks?, racks?, rackCounts?, bag?, bagCounts?, unseenCounts?, bagTotal?, ending?, result? }`.

### 11.2 Socket.IO Protocol (`src/protocol/`)

All client intents are validated via `zod` (`IntentSchema`) and acknowledged `{ ok: true, data? }` or `{ ok: false, code, message, details? }`:

- **Intents:** `CREATE_ROOM`, `JOIN_ROOM`, `RESUME_SESSION`, `UPDATE_SETTINGS`, `SET_MEMBER_ROLE`, `SET_TURN_ORDER`, `ADD_PROXY` `{ name }`, `REMOVE_PROXY` `{ proxyId }`, `START_GAME`, `PLAY_MOVE`, `PASS`, `EXCHANGE`, `SET_RACK`, `HOST_SET_RACK`, `REORDER_RACK`, `PAUSE`, `RESUME`, `UNDO`, `SKIP_TURN`, `ADJUST_SCORE`, `ADJUST_TIME`, `ADJUST_MOVE`, `RAISE_CHALLENGE` `{ targetSeq, challengerId? }`, `RESOLVE_MANUAL_CHALLENGE` `{ valid }`, `BEGIN_ENDING`, `PROPOSE_EARLY_ENDING`, `VOTE_EARLY_ENDING` `{ accept }`, `CANCEL_ENDING`, `FINALIZE`, `SET_LEFTOVERS`, `KICK`, `TRANSFER_HOST`, `REMATCH`, `BACK_TO_LOBBY`, `LEAVE_ROOM`.
- **Error codes:** `BAD_REQUEST`, `ROOM_NOT_FOUND`, `ROOM_FULL`, `NAME_TAKEN`, `FORBIDDEN`, `WRONG_PHASE`, `NOT_YOUR_TURN`, `INVALID_MOVE`, `RATE_LIMITED`, `NOT_ENOUGH_PLAYERS`.
- **Server pushes:** `state` (`RoomStateSnapshot` with `version, serverNowMs, roomCode, me, members, game, lobbySettings, earlyEndingVote?`), `rack_order` (`{ playerId, symbols }`), `kicked`, `room_closed`.

### 11.3 REST API (`/api/tilesets`, `/api/dictionaries`)

- `GET /api/tilesets?locale=&q=` (summaries with `canEdit`)
- `GET /api/tilesets/:id`
- `POST /api/tilesets` (requires `X-Owner-Key`, optional non-built-in UUID)
- `PUT /api/tilesets/:id` (requires `X-Owner-Key` + `If-Match: <revision>`)
- `DELETE /api/tilesets/:id` (requires `X-Owner-Key`)
- `GET /api/dictionaries?locale=&q=` (metadata summaries only; never returns bulk word lists)
- `POST /api/dictionaries` (upload custom `.txt` / parsed word list with `name`, `locale`; requires `X-Owner-Key`)
- `POST /api/dictionaries/:id/check` (single-word check for Library outside active play)
- `DELETE /api/dictionaries/:id` (requires `X-Owner-Key`; built-ins immutable)
- Status codes: `400`, `403`, `404`, `409`, `413`, `429`.

### 11.4 Persistence, Limits & Architecture

- **Persistence:**
  - **`gameType: 'single'`:** browser storage (`localStorage` for game/lobby autosave; IndexedDB for offline custom/built-in dictionaries), with JSON export/import for backup.
  - **`gameType: 'multi'`:** SQLite WAL (`better-sqlite3`) on the server.
- **Single Node Service [D15, ENV-1, OPS-1]:** Express 4 + Vite/dist + Socket.IO + SQLite WAL on port `3000`.
- **SQLite Tables:** `rooms`, `members`, `events`, `tile_sets`, `dictionaries(id, name, locale, word_count, built_in, owner_key_hash, words_gz, created_at, updated_at)`. Persistence writes commit before in-memory room state updates; server restarts reconstruct rooms via `foldEvents`.
- **Limits & Security:**
  - Room code alphabet: `ABCDEFGHJKMNPQRSTUVWXYZ23456789` (5 chars, no look-alikes).
  - Caps: 200 live rooms, 4 players (logged-in + proxy) + 20 spectators per room, 24 h expiry with no connected members **[D13]**.
  - Rate limits: 10 intents/s per socket, 5 `REORDER_RACK`/s per player, 5 room creates/min per IP, 10 tile-set writes/min per IP.
  - Pure engine (`src/engine/`) has zero Node/browser I/O, zero `Date.now()`, zero `Math.random()`.
  - Performance & browsers: Latest 2 major versions of Chrome, Safari (iOS 16+), Firefox, Edge; `< 300 ms` intent broadcast latency; `< 5 s` reconnect; web initial JS bundle `< 300 KB` gzipped (excluding lazy/optional libs and fonts).

---

## 12. Naming Convention

> **Status:** ⏳ not started (§12.1 labels not yet matched in `strings.ts`).
> _Updated in v1.4: Added §12.1 display-label table. Rules everywhere use identifiers; labels appear only here._

### 12.1 Display Labels (Display Only)

Rules in this spec use code identifiers only. UI text comes from this table, and `src/web/strings.ts` must match it. Display labels carry no rule meaning.

| Identifier                                     | UI label         | Meaning                          |
| ---------------------------------------------- | ---------------- | -------------------------------- |
| `gameType: 'single'`                           | Single Device    | No server, one browser           |
| `gameType: 'multi'`                            | Multi Device     | Server, room code                |
| `distributionMode: 'off'`, `trackTiles: false` | Manual           | Physical board, no tile tracking |
| `distributionMode: 'off'`, `trackTiles: true`  | Manual with rack | Physical board, tile tracking    |
| `distributionMode: 'auto'`                     | Auto             | Digital bag                      |

Scoring-mode wording in the UI follows the same table: "Manual" and "Auto" appear under the label "scoring mode", and "Manual with rack" is offered only when "Manual" is chosen.

---

## 13. Approved Decisions Ledger

> _Updated in v1.4: D7 updated; D20–D24 added; M4 Offline superseded by D23 and D24; D1 superseded by D20._

### 13.1 Core Specification Decisions (`D1`–`D24`)

| ID      | Topic                 | Approved Decision                                                                                                                                                             | Notes / Cross-Ref                                                                          |
| ------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| **D1**  | Move entry authority  | _(Superseded by D20)_ Mover enters on own device; host acts only for proxy players                                                                                            | See §3 and D20.                                                                            |
| **D2**  | Undo authority        | Host only                                                                                                                                                                     | Strict LIFO (§6.4).                                                                        |
| **D3**  | Word validation       | None (honor system + host Undo)                                                                                                                                               | —                                                                                          |
| **D4**  | Tile set storage      | Server-side shared SQLite library + JSON import/export + game-start snapshot                                                                                                  | Client also caches custom sets locally (§5.4).                                             |
| **D5**  | Overtime penalty      | Per started minute × rate (default 10/min), cumulative across turns; never auto-skips                                                                                         | Defaults: chess 1500 s, fixed 120 s (§8.1).                                                |
| **D6**  | Over-count tiles      | Soft warning in `off` mode when `trackTiles` is `false`                                                                                                                       | Hard block against tracked rack when `trackTiles: true` or `auto` (§6.1).                  |
| **D7**  | Room size             | **2 to 4 players total, counting logged-in and proxy players. Up to 20 spectators.**                                                                                          | Updated in v1.4.                                                                           |
| **D8**  | Accounts              | None                                                                                                                                                                          | Anonymous session tokens & owner keys.                                                     |
| **D9**  | UI language           | English UI chrome centralized in `strings.ts`; game content supports any Unicode script & RTL                                                                                 | Display naming convention in §12.1.                                                        |
| **D10** | Exchange detail       | Optional `tileCount` when `trackTiles` is `false`                                                                                                                             | Required `symbols` array when `trackTiles: true` or `auto` (§7.1).                         |
| **D11** | Scoreless limit       | Banner only; host decides whether to end                                                                                                                                      | —                                                                                          |
| **D12** | Turn order            | Join order; host can reorder or randomize in lobby                                                                                                                            | —                                                                                          |
| **D13** | Room expiry           | 24 h with no connected members                                                                                                                                                | —                                                                                          |
| **D14** | Confirmations         | Pass and Exchange confirm; Submit has no confirm (Host Undo covers errors)                                                                                                    | Host `Skip Turn` bubble acts immediately.                                                  |
| **D15** | Hosting               | Single Node process (Express + Socket.IO + SQLite)                                                                                                                            | `OPS-1`                                                                                    |
| **D16** | RTL semantics         | Mirrors board, sets reading order & entry direction; scores unchanged                                                                                                         | —                                                                                          |
| **D17** | Library access        | Public read; edit/delete via hashed browser `ownerKey`                                                                                                                        | —                                                                                          |
| **D18** | Symbol rules          | Active-set symbols only, exact NFC string match, 1–3 graphemes, Unicode L/M/N only, marks preserved                                                                           | Changed from v1.0 draft default.                                                           |
| **D19** | Built-in sets         | Only English (100) built in; other languages user-created                                                                                                                     | **Conflict:** `BUILTIN_ARABIC_SET` (`builtin-ar-100`) is also seeded in code (`UNSPEC-1`). |
| **D20** | Proxy players         | **Proxy players are named players with no device, created and acted for by the host. Supersedes the old D1 entry rule.**                                                      | §3.1, §3.2                                                                                 |
| **D21** | Permission invariance | **Mode never changes permissions.**                                                                                                                                           | §3                                                                                         |
| **D22** | Removal of `manual`   | **`manual` removed as a `distributionMode`. Tile tracking is the `trackTiles` option on `'off'`.**                                                                            | §1.1 (`trackTiles`, default `false`).                                                      |
| **D23** | Two game types        | **Two game types (`gameType`). Single Device is serverless, one browser, proxy players only. Multi Device requires the server. Game type is fixed at creation.**              | §1.1, §1.3                                                                                 |
| **D24** | Pass-and-play handoff | **Pass-and-play handoff. Applies on shared devices (every `single` turn, and proxy turns on the host's device in `multi`). Logged-in players on their own phones have none.** | §7.5                                                                                       |

### 13.2 Architecture, Rack Distribution & UI Decisions

| ID                        | Decision Summary                                                                                                                                                                                                                                                             | Reference                          |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| **ENV-1**                 | Single-workspace module layout (`src/engine`, `src/protocol`, `src/server`, `src/web`) in one root package on port `3000`.                                                                                                                                                   | `DECISIONS.md`                     |
| **PWA-1**                 | Static Web App Manifest, icons, and Service Worker in `public/` (avoiding `vite-plugin-pwa` / Vite 8 peer conflict).                                                                                                                                                         | `DECISIONS.md`                     |
| **QA-1**                  | ESLint 10 (`esbuild` + `espree` parser), Prettier, and Testing Library + `jsdom`.                                                                                                                                                                                            | `DECISIONS.md`                     |
| **OPS-1**                 | Single-process Node deployment with Express 4, Socket.IO, and SQLite WAL.                                                                                                                                                                                                    | `DECISIONS.md`                     |
| **RACK-1 / RACK-2**       | `distributionMode: 'off'` (default) with tile tracking via `trackTiles: true` (formerly `manual`, per D22); strict LIFO Undo includes `SET_RACK`/`HOST_SET_RACK` with multiset-delta replay; `BEGIN_ENDING` allowed with non-empty racks; `SET_LEFTOVERS` synced to `racks`. | `SPEC.v1.0.md` §14, `DECISIONS.md` |
| **RACK-3**                | `distributionMode: 'auto'` digital bag using injected `crypto.randomInt` / `crypto.getRandomValues`, `START.bagOrder`, `EXCHANGE` `bag.length >= rackSize` reshuffle, empty-bag/rack prompt, strict bag-order stripping, and player event redaction.                         | `SPEC.v1.0.md` §15, `DECISIONS.md` |
| **M4 Offline**            | **Superseded by D23 and D24.** _(Previously: Offline Quick Play with privacy curtain and masked Big Screen.)_                                                                                                                                                                | §1.1, §7.5                         |
| **M5 Reorder**            | Live display-only rack reordering (`REORDER_RACK`, 5/sec limit, in-memory only) + fixed draft slots & tap-to-bounce/swap Rules 1–3.                                                                                                                                          | `SPEC.v1.0.md` §18, `PROGRESS.md`  |
| **UNSPEC-1 & UI Updates** | `RackDock`, `HostBubbles`, `HostCtlModal`, `LogDrawer`, unified `Popup` blank modal, collapsible banner `Leave Room`, `"Duplicate & Edit"`, `BUILTIN_ARABIC_SET`, and `/preview` routes.                                                                                     | `DECISIONS.md`, `PROGRESS.md`      |

### 14. Deferred Features

> **Status:** Small Patch v1.3 (`ADJUST_TIME` & `ADJUST_MOVE`) promoted to active spec **`ADJ-1`**; stretch items below remain deferred.

### 14.1 Small Patch v1.3 (`ADJUST_TIME` & `ADJUST_MOVE` — Active `ADJ-1`)

- **`ADJUST_TIME`:** Host only, active phases (`in_progress`, `paused`, `ending`), **`chess` and `fixed`** modes (rejected on `none`). Sets a player's remaining seconds (`0..7200` integer); if their clock is active, resets `carrySeconds = 0` and restarts from the new value (`turnStartedAtMs = status === 'in_progress' ? ev.atMs : null`). In `fixed`, sets a one-turn override for that player. Logged in audit log and CSV; not undoable. Does not alter Undo's current timer behavior.
- **`ADJUST_MOVE`:** Host only, active phases (`in_progress`, `paused`, `ending`), **`off` and `manual`** modes (**disabled/`BAD_REQUEST` in `auto` mode**). Edits any effective `MOVE` (tile positions, non-blank symbols, blank ↔ non-blank toggles, or clearing to `0` tiles) under strict `TileSet` counting (`SYMBOL_OVER_COUNT`/`BLANK_OVER_COUNT` are hard rejections) and rack conservation in `manual`. Atomically validates and re-scores from `START` via dry-run; rejects naming the first failing turn if invalid. Mutates modified effective `MOVE` row(s) in place and appends a non-undoable `ADJUST_MOVE` audit log event.

### 14.2 Stretch Backlog

- Host recovery PIN (if host loses browser `sessionToken`), Playwright E2E suite across 3 browser contexts (including RTL fixture).

---

## 15. Challenge System & Language-Tagged Dictionaries (v1.5 — Active `CHAL-1`)

### 15.1 Lobby Preset, Dictionary & Challenge Configuration (`LobbySettings`, `ChallengeSettings`)

- **Scroll-Free Lobby Hub (`LobbyScreen`):** Setting sections are condensed into independent top-level tiles (**Distribution**, **Tile Set**, **Dictionary**), a parent **Lobby Preset** control (`Official` / `Casual` / `Custom`) with compact child palettes (Timer, Scoreless Limit, Word Rules, Who Can Challenge, Challenge Window), and focused pop-up modals (`Popup`) for detailed numeric/selector editing so the Lobby fits within `100dvh` without page scrolling.
- **Standalone Distribution Tile:** Independent from Lobby Presets. Icon toggles `'off'` (`Score Tracker`) ↔ `'auto'` (`Full Game`); text area renders `Score Tracker` with an inline `with rack` checkbox (`'off'` ↔ `'manual'`) or `Full Game`.
- **Standalone Tile Set & Dictionary Controls:** Changing Tile Set or selecting a Dictionary happens independently outside presets. Selecting a valid language-matching dictionary enables `judgeMode: 'dictionary'`; selecting `"Manual (Host ruling)"` or a language with no matching dictionary uses `judgeMode: 'manual'`.
- **Scoped Lobby Presets (`Official`, `Casual`, `Custom`):** Presets only modify and match the 8 child rule fields: `timer.mode`, `timer.seconds`, `timer.penaltyPerMinute`, `scorelessTurnLimit`, `challenge.strictReject` / `challenge.enabled` / `challenge.rules` (Rules mode & outcome matrix), `challenge.judgeMode`, `challenge.challengerScope`, and `challenge.windowMode` / `challenge.windowSeconds`. Distribution mode, tile set, dictionary ID, players, and turn order are never altered or read by presets.
  - **`official` (`Official`):** 15-minute Chess Clock (`mode: 'chess', seconds: 900, penaltyPerMinute: 0`), `scorelessTurnLimit: 6`, Dictionary Judge On (`judgeMode: 'dictionary'` using an available dictionary matching the active tile set's locale), `strictReject: false`, and Challenges On (`challengerScope: 'any_opponent'`, `windowMode: 'action'`, tournament burn rules). If no dictionary matches the active tile set's locale, `judgeMode` safely falls back to `'manual'` and the preset cancels back to `'custom'`.
  - **`casual` (`Casual`):** No clock (`mode: 'none'`), `scorelessTurnLimit: 0`, Manual Judge (`judgeMode: 'manual'`), `strictReject: false`, Challenges On (`challengerScope: 'next_player'`, `windowMode: 'action'`, void-only single challenge rules).
  - **`custom` (`Custom`):** Selected automatically whenever any preset-governed rule field differs from `Official` and `Casual`, or when a required preset option (such as dictionary judging) is unavailable.
- **Separated Dictionary & Word Judging vs. Challenge Rules:**
  - **Dictionary & Word Judging:** Configures `judgeMode: 'dictionary' | 'manual'`, active language-matching `dictionaryId` / `dictionaryMeta`, and **`strictReject: boolean`** (`Valid only` mode, available when a matching dictionary exists). Built-in **English WESPA** (`builtin-en-wespa`, `locale: 'en'`, CSW21 279,076 words) is seeded from a compact compressed static asset (`public/dictionaries/builtin-en-wespa.txt.gz`). Users may upload `.txt` word lists tagged with a BCP-47 `locale`. Selecting a Tile Set prioritizes dictionaries matching its `locale`; if none exist, Lobby indicates no matching dictionary is available and defaults `judgeMode` to `'manual'`.
  - **Strict Submit Rejection (`strictReject`):** When `judgeMode === 'dictionary'` and `strictReject` is `true`, post-play challenges are disabled (`enabled: false`, no `challengeWindow` is opened on `MOVE`, `RAISE_CHALLENGE` is rejected). Both authoritative server `PLAY_MOVE` and offline `localPlayMove` evaluate every formed word against the active dictionary at submit time and reject moves with any unverified word (`INVALID_WORD`) with zero board, score, turn, or clock mutation.
- **Challenge Rules (when `strictReject` is `false`):**
  - `enabled: boolean`.
  - `challengerScope: 'next_player' | 'any_opponent'`: controls who can challenge an open move before the window closes.
  - `windowMode: 'action' | 'countdown'` (`windowSeconds`: integer `15..120`, default `30`):
    - **`action`** (official rule): opens on any effective `MOVE`; closes when the next player logs any turn action (`PLAY_MOVE`, `PASS`, `EXCHANGE`, `SKIP_TURN`) or `FINALIZE`.
    - **`countdown`**: opens on any effective `MOVE`; displays a non-prominent countdown (`N` seconds) and closes when the countdown reaches `0` OR **any player submits a `PLAY_MOVE`** (or `FINALIZE`). `PASS` / `EXCHANGE` / `SKIP_TURN` do not close `'countdown'`. Pausing the game freezes remaining window milliseconds (`pausedRemainingMs`).
  - **Always-Expanded Outcome Matrix:**
    - **Valid Words (Challenge Fails):** Challenger `{ validChallengerPts: -99..99, validChallengerBurn: boolean }`; Challenged Mover `{ validChallengedPts: -99..99 }`.
    - **Invalid Word (Challenge Succeeds):** Challenger `{ invalidChallengerPts: -99..99 }`; Challenged Mover `{ invalidChallengedPts: -99..99, uneditable Void Move & Lose Turn }`.

### 15.2 Pause Overlay & Adjudication Rules

- **Pause Behavior (All Modes & Game Types):** Whenever `game.status === 'paused'` across all modes (`off`, `manual`, `auto`, Single-Device, Multi-Device), gameplay dims the entire interactive board/entry area and blocks all moves/turn actions, keeping only Host Pause/Resume controls and (if `pendingChallenge` is active) Host-only manual adjudication interactive above the overlay.
- **`dictionary` Mode (`Judge On`):** Raises and resolves instantaneously via `CHALLENGE_RESOLVED` without pausing clocks. Checks every word in `targetMove.words` using locale-normalized uppercase matching; succeeds if _any_ word is invalid, fails if _all_ words are valid.
- **`manual` Mode (`Judge Off`):** Emits `CHALLENGE_RAISED` which pauses the game using the exact Host Pause mechanism (`preChallengeStatus` preserved for `'in_progress'` or `'ending'`, clocks paused, countdown frozen). Only the Host sees the adjudication modal (`Words Valid — Challenge Fails` / `Word Invalid — Retract Move`). Submitting `RESOLVE_MANUAL_CHALLENGE` emits `CHALLENGE_RESOLVED` and automatically resumes the game (returning to `'ending'` if raised during `'ending'` and the move stood, or `'in_progress'` otherwise). While `pendingChallenge` is active, moves/passes/exchanges/finalize remain blocked.
- **Final ("Out of Tiles") Move:** Opponents may challenge the final move on the `Out of tiles` modal or `EndingView` banner prior to `FINALIZE`. If Invalid, `'ending'` exits back to `'in_progress'` with the move retracted.
- **`ADJUST_MOVE` Isolation:** `ADJUST_MOVE` is strictly an audit correction tool and neither opens, closes, nor interacts with challenge windows.

### 15.3 Retraction, Turn Burn & Undo Semantics

- **Invalid Word (`succeeded: true`):** Marks `targetSeq` retracted (`retractedMoveSeqs`), removes its tiles from `board`, subtracts `targetMove.score` (retaining spent clock time & overtime `penalty`), increments `consecutiveScoreless` by `+1`, restores racks (`manual`: restores `tiles` symbols; `auto`: removes available `drawn` symbols, restores `tiles`, and applies reshuffled `nextBagOrder`), exits `'ending'` if applicable, and applies `invalidChallengerPts` / `invalidChallengedPts`.
- **Valid Words (`succeeded: false`):** `targetMove` stands; applies `validChallengerPts` / `validChallengedPts`. If `validChallengerBurn` is `true`, burns challenger's current turn immediately (closing their turn clock at `atMs`) if they are active in `'in_progress'`, or increments `queuedTurnBurns[challengerId]` so their upcoming turn skips automatically (displaying a non-hue `Burn Next Turn` cue on `Scoreboard`). Auto-burned skips increment `consecutiveScoreless` and deduct `0` clock time.
- **Strict LIFO `UNDO`:** `CHALLENGE_RAISED` and `CHALLENGE_RESOLVED` are undoable via Host LIFO `UNDO` (deterministically restoring board, scores, racks, bag, turn pointer, pause/ending status, and queued burns from event replay).

---
