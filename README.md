# Scrabble Score Keeper

A multi-device real-time Scrabble scorekeeper and board mirror (with offline single-device Quick Play, configurable chess/fixed turn timers, and a shared custom Unicode/RTL tile set library). Built with React, Vite, Tailwind CSS, Express 4, Socket.IO, Zod, and SQLite (`better-sqlite3`).

## Architecture Overview

This project uses a single-workspace module layout (`ENV-1` in `DECISIONS.md`) served by one Node process:

- `src/engine/` — Pure deterministic game rules, Unicode grapheme/NFC handling, layout multipliers, move validation & scoring (`scoreMove`), turn/undo/endgame event reducer (`foldEvents`), and timer math.
- `src/protocol/` — Shared `zod` schemas and typed error/ack definitions shared across client and server.
- `src/server/` — Authoritative Express 4 + Socket.IO room gateway, SQLite WAL persistence (event logs + tile set library), sliding-window rate limiters, and REST API (`/api/health`, `/api/tilesets`).
- `src/web/` — React SPA with Play View (phone entry + Quick-Type with IME composition), Board View (big-screen / spectator display), Lobby & Host Controls, Ending/Results CSV+JSON export, Tile Set Builder, and Offline Quick Play.
- `server.ts` — Single Node entrypoint mounting Vite middleware in development and compiled `dist/` + Express 4 SPA fallback in production.

## Local Development

```bash
npm install
npm run dev          # Starts Express + Vite + Socket.IO on http://localhost:3000
```

### Verification & Utility Commands

```bash
npm run typecheck    # TypeScript strict check (tsc --noEmit)
npm run lint         # TypeScript check + ESLint
npm run format:check # Prettier formatting verification
npm test             # Run full Vitest suite (engine, server, DOM components)
npm run demo:engine  # Run pure engine E4 scoring demonstration
npm run build        # Build production client bundle into dist/
```

## Production Build & Single-Node Deployment

```bash
npm run build
NODE_ENV=production PORT=3000 DB_PATH=./data/scrabble.db npm start
```

### Docker (Single Process)

Build and run with a persistent volume mounted at `/data` so rooms and custom tile sets survive container restarts:

```bash
docker build -t scrabble-keeper .
docker run -d \
  -p 3000:3000 \
  -v scrabble-data:/data \
  -e PORT=3000 \
  -e DB_PATH=/data/scrabble.db \
  scrabble-keeper
```

> **HTTPS Note**: Browser Screen Wake Lock (Board View) and PWA installation require HTTPS in production (provided automatically by Cloud Run, Fly.io, Render, Railway, or a TLS reverse proxy).

## Environment Variables

| Variable                 | Default              | Description                                            |
| ------------------------ | -------------------- | ------------------------------------------------------ |
| `PORT`                   | `3000`               | HTTP + WebSocket listening port                        |
| `DB_PATH`                | `./data/scrabble.db` | SQLite database file path (place on persistent volume) |
| `ROOM_TTL_HOURS`         | `24`                 | Inactive room retention window before expiry & cleanup |
| `MAX_ROOMS`              | `200`                | Maximum concurrent active rooms                        |
| `MAX_TILESETS`           | `500`                | Maximum total tile sets in the shared library          |
| `MAX_TILESETS_PER_OWNER` | `50`                 | Maximum tile sets editable per browser owner key       |
| `NODE_ENV`               | `development`        | Set to `production` to serve `dist/` with SPA fallback |

## SQLite Persistence & Backup Runbook

All rooms, game event logs, member session hashes, and custom tile sets live in SQLite with WAL mode enabled (`scrabble.db`, `scrabble.db-wal`, `scrabble.db-shm`).

- **Hot Online Backup (Recommended)**: Use SQLite's online `.backup` API while the server stays running so WAL frames are safely checkpointed:
  ```bash
  sqlite3 /data/scrabble.db ".backup '/backups/scrabble-$(date +%F).db'"
  ```
- **Cold File Copy**: Stop the server process cleanly (`SIGTERM`) so WAL files flush, then copy `scrabble.db`.
- **Restore**: Stop the server, replace `DB_PATH` with the backup `.db` file (removing stale `-wal`/`-shm` files from an older database), and restart the server. Rooms rebuild deterministically from stored event logs on first access.
