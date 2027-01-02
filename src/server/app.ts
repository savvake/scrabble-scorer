import fs from 'fs';
import http from 'http';
import path from 'path';
import express, {type Express} from 'express';
import type Database from 'better-sqlite3';
import type {Server as SocketIOServer} from 'socket.io';
import {openDatabase} from './db.ts';
import {createDictionariesRouter, DictionaryService} from './dictionaries.ts';
import {RoomManager} from './rooms.ts';
import {SlidingWindowLimiter} from './rateLimit.ts';
import {attachSocketServer} from './socket.ts';
import {createTileSetsRouter, TileSetService} from './tilesets.ts';

export interface ServerAppOptions {
  dbPath?: string;
  maxRooms?: number;
  maxTileSets?: number;
  maxTileSetsPerOwner?: number;
  maxDictionaries?: number;
  maxDictionariesPerOwner?: number;
  roomTtlHours?: number;
  skipRateLimit?: boolean;
}

export interface ServerAppInstance {
  app: Express;
  httpServer: http.Server;
  io: SocketIOServer;
  db: Database.Database;
  tileSetService: TileSetService;
  dictionaryService: DictionaryService;
  roomManager: RoomManager;
  emitRoomClosed: (roomCode: string, reason?: string) => void;
  close: () => Promise<void>;
}

export function attachSpaFallback(app: Express, distDir: string): void {
  app.use(express.static(distDir));
  app.get('*', (req, res, next) => {
    if (req.path === '/api' || req.path.startsWith('/api/') || req.path.startsWith('/socket.io/')) {
      next();
      return;
    }
    const indexHtml = path.join(distDir, 'index.html');
    if (fs.existsSync(indexHtml)) {
      res.sendFile(indexHtml);
    } else {
      res.status(404).send('Build output not found.');
    }
  });
}

export function createServerApp(options: ServerAppOptions = {}): ServerAppInstance {
  const dbPath = options.dbPath ?? process.env.DB_PATH ?? './data/scrabble.db';
  const db = openDatabase(dbPath);

  const tileSetService = new TileSetService(db, {
    maxTileSets: options.maxTileSets ?? Number(process.env.MAX_TILESETS ?? 500),
    maxTileSetsPerOwner:
      options.maxTileSetsPerOwner ?? Number(process.env.MAX_TILESETS_PER_OWNER ?? 50),
    skipRateLimit: options.skipRateLimit,
  });

  const dictionaryService = new DictionaryService(db, {
    maxDictionaries: options.maxDictionaries ?? Number(process.env.MAX_DICTIONARIES ?? 200),
    maxDictionariesPerOwner:
      options.maxDictionariesPerOwner ?? Number(process.env.MAX_DICTIONARIES_PER_OWNER ?? 20),
    skipRateLimit: options.skipRateLimit,
  });

  const roomManager = new RoomManager(db, tileSetService, {
    maxRooms: options.maxRooms ?? Number(process.env.MAX_ROOMS ?? 200),
    roomTtlHours: options.roomTtlHours ?? Number(process.env.ROOM_TTL_HOURS ?? 24),
    skipRateLimit: options.skipRateLimit,
    dictionaryService,
  });

  const app = express();
  app.disable('x-powered-by');

  app.get('/api/health', (_req, res) => {
    res.json({ok: true, nowMs: Date.now()});
  });

  const roomLookupLimiter = new SlidingWindowLimiter();
  app.get('/api/rooms/:code', (req, res) => {
    if (!options.skipRateLimit) {
      const ip = req.ip || req.socket.remoteAddress || 'unknown';
      if (!roomLookupLimiter.check(`room-lookup:${ip}`, 60, 60_000)) {
        res.status(429).json({error: 'Too many room lookups. Please wait a moment.'});
        return;
      }
    }
    res.set('Cache-Control', 'no-store');
    const rawCode = typeof req.params.code === 'string' ? req.params.code : '';
    const info = roomManager.getRoomPublicInfo(rawCode);
    if (!info) {
      res.status(404).json({error: 'Room not found.'});
      return;
    }
    res.json(info);
  });

  app.use(
    '/api/tilesets',
    createTileSetsRouter(tileSetService, {
      maxTileSets: options.maxTileSets,
      maxTileSetsPerOwner: options.maxTileSetsPerOwner,
      skipRateLimit: options.skipRateLimit,
    }),
  );

  app.use(
    '/api/dictionaries',
    createDictionariesRouter(dictionaryService, {
      maxDictionaries: options.maxDictionaries,
      maxDictionariesPerOwner: options.maxDictionariesPerOwner,
      skipRateLimit: options.skipRateLimit,
    }),
  );

  const httpServer = http.createServer(app);
  const socketHandle = attachSocketServer(httpServer, roomManager, {
    skipRateLimit: options.skipRateLimit,
  });
  const {io, emitRoomClosed} = socketHandle;

  const pruneInterval = setInterval(() => {
    const removed = roomManager.pruneExpiredRooms();
    for (const code of removed) {
      emitRoomClosed(code);
    }
  }, 10 * 60_000);
  pruneInterval.unref();

  const close = async () => {
    clearInterval(pruneInterval);
    socketHandle.close?.();
    await new Promise<void>((resolve) => io.close(() => resolve()));
    if (httpServer.listening) {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
    db.close();
  };

  return {
    app,
    httpServer,
    io,
    db,
    tileSetService,
    dictionaryService,
    roomManager,
    emitRoomClosed,
    close,
  };
}
