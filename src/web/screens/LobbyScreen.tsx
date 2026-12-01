import React, {useEffect, useMemo, useState} from 'react';
import {Link, useInRouterContext} from 'react-router-dom';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Plus,
  RotateCcw,
  Shuffle,
  Trash2,
  Upload,
} from 'lucide-react';
import {QRCodeSVG} from 'qrcode.react';
import {
  BUILTIN_ARABIC_SET,
  BUILTIN_ENGLISH_SET,
  getTileSetTotals,
  validateTileSetInput,
} from '../../engine/tileset.ts';
import type {
  DistributionMode,
  LobbyLocalPlayer,
  LobbySettings,
  Member,
  TileSet,
  TileSetSummary,
  TimerMode,
  TimerSettings,
} from '../../engine/types.ts';
import type {RoomStateSnapshot} from '../../protocol/state.ts';
import {ConfirmDialog} from '../components/ConfirmDialog.tsx';
import {createTileSet, getTileSet, listTileSets, restoreMissingTileSets} from '../net/tilesetApi.ts';
import {useAppStore} from '../store/appStore.ts';
import {STRINGS} from '../strings.ts';
import {
  cacheTileSet,
  isValidTileSetUuid,
  loadCachedTileSets,
  removeCachedTileSet,
} from '../tileSetCache.ts';

export interface LobbyAdapter {
  mode: 'single' | 'multi';
  roomCode?: string;
  me: {memberId: string; role: 'player' | 'spectator'; isHost: boolean};
  members: Member[];
  localPlayers: LobbyLocalPlayer[];
  lobbySettings: LobbySettings;
  actionError: string | null;
  onClearError: () => void;
  onUpdateSettings: (patch: {
    tileSet?: TileSet;
    tileSetId?: string;
    timer: TimerSettings;
    scorelessTurnLimit: number;
    distributionMode: DistributionMode;
    trackTiles?: boolean;
  }) => void;
  onSetMemberRole?: (memberId: string, role: 'player' | 'spectator') => void;
  onKickMember?: (memberId: string) => void;
  onTransferHost?: (memberId: string) => void;
  onAddLocalPlayer: (
    name: string,
  ) => Promise<{ok: boolean; message?: string} | undefined> | {ok: boolean; message?: string};
  onRemoveLocalPlayer: (playerId: string) => void;
  onRenameLocalPlayer?: (playerId: string, name: string) => {ok: boolean; message?: string} | void;
  onSetTurnOrder: (playerIds: string[]) => void;
  onStartGame: () => void;
  onExitLobby: () => void;
  onResetLobby?: () => void;
}

interface LobbyScreenProps {
  snapshot?: RoomStateSnapshot;
  adapter?: LobbyAdapter;
}

function toSummary(ts: TileSet): TileSetSummary {
  const totals = getTileSetTotals(ts);
  return {
    id: ts.id,
    name: ts.name,
    builtIn: Boolean(ts.builtIn),
    locale: ts.locale,
    direction: ts.direction,
    blanks: ts.blanks,
    rackSize: ts.rackSize,
    bingoBonus: ts.bingoBonus,
    tileCount: totals.tileCount,
    totalPoints: totals.totalPoints,
    canEdit: false,
    revision: 1,
    createdAt: 0,
    updatedAt: 0,
  };
}

function shuffleIds(ids: string[]): string[] {
  const copy = [...ids];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export const LobbyScreen: React.FC<LobbyScreenProps> = ({snapshot, adapter}) => {
  const {sendIntent, leaveRoom, actionError: storeError, clearActionError} = useAppStore();
  const inRouter = useInRouterContext();

  const resolvedAdapter: LobbyAdapter | null = useMemo(() => {
    if (adapter) return adapter;
    if (!snapshot) return null;
    return {
      mode: 'multi',
      roomCode: snapshot.roomCode,
      me: snapshot.me,
      members: snapshot.members,
      localPlayers: snapshot.lobbySettings.localPlayers ?? [],
      lobbySettings: snapshot.lobbySettings,
      actionError: storeError,
      onClearError: clearActionError,
      onUpdateSettings: (patch) => {
        sendIntent({
          type: 'UPDATE_SETTINGS',
          tileSetId: patch.tileSetId ?? snapshot.lobbySettings.tileSet.id,
          timer: patch.timer,
          scorelessTurnLimit: patch.scorelessTurnLimit,
          distributionMode: patch.distributionMode,
          ...(patch.trackTiles !== undefined ? {trackTiles: patch.trackTiles} : {}),
        });
      },
      onSetMemberRole: (memberId, role) =>
        sendIntent({type: 'SET_MEMBER_ROLE', memberId, role}),
      onKickMember: (memberId) => sendIntent({type: 'KICK', memberId}),
      onTransferHost: (memberId) => sendIntent({type: 'TRANSFER_HOST', memberId}),
      onAddLocalPlayer: async (name) => {
        const res = await sendIntent({type: 'ADD_LOCAL_PLAYER', name});
        return res ?? {ok: true};
      },
      onRemoveLocalPlayer: (playerId) => sendIntent({type: 'REMOVE_LOCAL_PLAYER', playerId}),
      onSetTurnOrder: (playerIds) => sendIntent({type: 'SET_TURN_ORDER', playerIds}),
      onStartGame: () => sendIntent({type: 'START_GAME'}),
      onExitLobby: () => leaveRoom(),
    };
  }, [adapter, snapshot, storeError, clearActionError, sendIntent, leaveRoom]);

  const [cachedTileSets, setCachedTileSets] = useState<TileSet[]>(() => loadCachedTileSets());
  const [serverTileSets, setServerTileSets] = useState<TileSetSummary[]>([]);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [newPlayerName, setNewPlayerName] = useState('');
  const [addingLocal, setAddingLocal] = useState(false);

  const [activeEdit, setActiveEdit] = useState<{
    field: 'seconds' | 'penalty' | 'scoreless' | `name:${string}`;
    value: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    listTileSets()
      .then(async (data) => {
        if (cancelled) return;
        setServerTileSets(data);
        const synced = await restoreMissingTileSets(data);
        if (cancelled) return;
        setServerTileSets(synced.sets);
        if (synced.restoredCount > 0) {
          setSyncNotice(STRINGS.tileSets.restoredNotice(synced.restoredCount));
        } else if (synced.syncWarning) {
          setSyncNotice(synced.syncWarning);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const tileSetOptions = useMemo(() => {
    const byId = new Map<string, TileSetSummary>();
    for (const builtin of [BUILTIN_ENGLISH_SET, BUILTIN_ARABIC_SET]) {
      byId.set(builtin.id, toSummary(builtin));
    }
    for (const cached of cachedTileSets) {
      byId.set(cached.id, toSummary(cached));
    }
    for (const srv of serverTileSets) {
      byId.set(srv.id, srv);
    }
    return Array.from(byId.values());
  }, [cachedTileSets, serverTileSets]);

  if (!resolvedAdapter) return null;

  const {
    mode,
    roomCode,
    me,
    members,
    localPlayers,
    lobbySettings,
    actionError,
    onClearError,
    onUpdateSettings,
    onSetMemberRole,
    onKickMember,
    onTransferHost,
    onAddLocalPlayer,
    onRemoveLocalPlayer,
    onRenameLocalPlayer,
    onSetTurnOrder,
    onStartGame,
    onExitLobby,
    onResetLobby,
  } = resolvedAdapter;

  const isHost = me.isHost;
  const secondsDraft =
    activeEdit?.field === 'seconds' ? activeEdit.value : String(lobbySettings.timer.seconds);
  const penaltyDraft =
    activeEdit?.field === 'penalty'
      ? activeEdit.value
      : String(lobbySettings.timer.penaltyPerMinute);
  const scorelessDraft =
    activeEdit?.field === 'scoreless' ? activeEdit.value : String(lobbySettings.scorelessTurnLimit);

  const joinUrl = roomCode ? `${window.location.origin}/r/${roomCode}` : '';

  const copyJoinLink = async () => {
    if (!joinUrl) return;
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const remotePlayers = members.filter((m) => m.role === 'player');
  const spectatorsCount = members.length - remotePlayers.length;

  type CombinedPlayer = {id: string; name: string; isLocal: boolean};
  const allPlayers: CombinedPlayer[] = [
    ...remotePlayers.map((m) => ({id: m.id, name: m.name, isLocal: false})),
    ...localPlayers.map((lp) => ({id: lp.id, name: lp.name, isLocal: true})),
  ];

  const orderedPlayers: CombinedPlayer[] = lobbySettings.turnOrder
    .map((id) => allPlayers.find((p) => p.id === id))
    .filter((p): p is CombinedPlayer => Boolean(p));
  for (const p of allPlayers) {
    if (!orderedPlayers.some((op) => op.id === p.id)) orderedPlayers.push(p);
  }

  const totalPlayers = allPlayers.length;

  const updateSettings = (patch: {
    tileSet?: TileSet;
    tileSetId?: string;
    timerMode?: TimerMode;
    seconds?: number;
    penaltyPerMinute?: number;
    scorelessTurnLimit?: number;
    distributionMode?: DistributionMode;
    trackTiles?: boolean;
  }) => {
    const nextTimerMode = patch.timerMode ?? lobbySettings.timer.mode;
    let seconds = patch.seconds ?? lobbySettings.timer.seconds;
    if (patch.timerMode && patch.timerMode !== lobbySettings.timer.mode) {
      seconds = patch.timerMode === 'chess' ? 1500 : patch.timerMode === 'fixed' ? 120 : 0;
    }
    onUpdateSettings({
      ...(patch.tileSet ? {tileSet: patch.tileSet} : {}),
      tileSetId: patch.tileSetId ?? patch.tileSet?.id ?? lobbySettings.tileSet.id,
      timer: {
        mode: nextTimerMode,
        seconds,
        penaltyPerMinute: patch.penaltyPerMinute ?? lobbySettings.timer.penaltyPerMinute,
      },
      scorelessTurnLimit: patch.scorelessTurnLimit ?? lobbySettings.scorelessTurnLimit,
      distributionMode: patch.distributionMode ?? lobbySettings.distributionMode ?? 'off',
      ...(patch.trackTiles !== undefined ? {trackTiles: patch.trackTiles} : {}),
    });
  };

  const handleSelectTileSetId = async (tileSetId: string) => {
    const syncMatch = [BUILTIN_ENGLISH_SET, BUILTIN_ARABIC_SET, ...cachedTileSets, lobbySettings.tileSet].find(
      (t) => t.id === tileSetId,
    );
    if (syncMatch) {
      updateSettings({tileSet: syncMatch, tileSetId: syncMatch.id});
      return;
    }
    if (mode === 'multi') {
      updateSettings({tileSetId});
      return;
    }
    try {
      const full = await getTileSet(tileSetId);
      updateSettings({tileSet: full, tileSetId: full.id});
    } catch {
      setImportError('Failed to load selected tile set.');
    }
  };

  const handleImportJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    setImportError(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as {id?: unknown};
      const rawId = typeof parsed?.id === 'string' ? parsed.id.trim() : '';
      const resolvedId = isValidTileSetUuid(rawId)
        ? rawId.toLowerCase()
        : (window.crypto?.randomUUID?.() ?? '00000000-0000-4000-8000-000000000001');
      const res = validateTileSetInput(parsed, {idOverride: resolvedId, builtIn: false});
      if (!res.ok) {
        setImportError(res.message);
        return;
      }
      const stored = cacheTileSet(res.tileSet) ?? res.tileSet;
      setCachedTileSets(loadCachedTileSets());

      if (mode === 'multi') {
        try {
          const created = await createTileSet(
            {
              name: stored.name,
              locale: stored.locale,
              direction: stored.direction,
              tiles: stored.tiles,
              blanks: stored.blanks,
              rackSize: stored.rackSize,
              bingoBonus: stored.bingoBonus,
            },
            isValidTileSetUuid(stored.id) ? {id: stored.id} : undefined,
          );
          setServerTileSets(await listTileSets().catch(() => serverTileSets));
          updateSettings({tileSet: created, tileSetId: created.id});
        } catch {
          updateSettings({tileSet: stored, tileSetId: stored.id});
        }
      } else {
        updateSettings({tileSet: stored, tileSetId: stored.id});
      }
    } catch {
      setImportError('Invalid JSON file.');
    } finally {
      input.value = '';
    }
  };

  const handleAddLocalSubmit = async () => {
    const trimmed = newPlayerName.trim();
    if (!trimmed || totalPlayers >= 4 || addingLocal) return;
    setAddingLocal(true);
    try {
      const res = await onAddLocalPlayer(trimmed);
      if (!res || res.ok) {
        setNewPlayerName('');
      }
    } finally {
      setAddingLocal(false);
    }
  };

  const commitScoreless = () => {
    const parsed = Number(scorelessDraft);
    const clamped =
      scorelessDraft.trim() === '' || !Number.isFinite(parsed)
        ? lobbySettings.scorelessTurnLimit
        : Math.max(0, Math.min(50, Math.round(parsed)));
    setActiveEdit(null);
    if (clamped !== lobbySettings.scorelessTurnLimit) {
      updateSettings({scorelessTurnLimit: clamped});
    }
  };

  const commitSeconds = () => {
    const parsed = Number(secondsDraft);
    const clamped =
      secondsDraft.trim() === '' || !Number.isFinite(parsed)
        ? lobbySettings.timer.seconds
        : Math.max(1, Math.min(7200, Math.round(parsed)));
    setActiveEdit(null);
    if (clamped !== lobbySettings.timer.seconds) {
      updateSettings({seconds: clamped});
    }
  };

  const commitPenalty = () => {
    const parsed = Number(penaltyDraft);
    const clamped =
      penaltyDraft.trim() === '' || !Number.isFinite(parsed)
        ? lobbySettings.timer.penaltyPerMinute
        : Math.max(0, Math.min(100, Math.round(parsed)));
    setActiveEdit(null);
    if (clamped !== lobbySettings.timer.penaltyPerMinute) {
      updateSettings({penaltyPerMinute: clamped});
    }
  };

  const commitPlayerRename = (playerId: string, originalName: string) => {
    const draft = activeEdit?.field === `name:${playerId}` ? activeEdit.value : originalName;
    setActiveEdit(null);
    if (!onRenameLocalPlayer) return;
    const trimmed = draft.trim();
    if (!trimmed || trimmed === originalName) return;
    onRenameLocalPlayer(playerId, trimmed);
  };

  const moveOrder = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= orderedPlayers.length) return;
    const ids = orderedPlayers.map((p) => p.id);
    [ids[idx], ids[target]] = [ids[target], ids[idx]];
    onSetTurnOrder(ids);
  };

  const randomizeOrder = () => {
    onSetTurnOrder(shuffleIds(orderedPlayers.map((p) => p.id)));
  };

  const chosenTotals = getTileSetTotals(lobbySettings.tileSet);

  return (
    <main className="mx-auto max-w-6xl px-4 sm:px-6 py-8">
      {actionError && (
        <div
          role="alert"
          className="mb-6 flex items-center justify-between rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm font-medium text-red-900"
        >
          <span>{actionError}</span>
          <button
            type="button"
            onClick={onClearError}
            className="rounded border border-red-500 bg-white px-2.5 py-1 text-xs font-semibold text-red-800 hover:bg-red-100 cursor-pointer ms-4"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-950">
              {STRINGS.lobby.title}
            </h1>
            <span
              className={`inline-flex items-center rounded-md border px-2.5 py-0.5 text-xs font-bold ${
                mode === 'single'
                  ? 'border-amber-400 bg-amber-50 text-amber-950'
                  : 'border-emerald-700 bg-emerald-50 text-emerald-950'
              }`}
            >
              {mode === 'single' ? STRINGS.lobby.singleDeviceBadge : STRINGS.lobby.multiDeviceBadge}
            </span>
          </div>
          <p className="text-sm text-slate-600 mt-1">
            {mode === 'multi'
              ? `${totalPlayers} / 4 players · ${spectatorsCount} spectators`
              : `${totalPlayers} / 4 players · ${STRINGS.lobby.singleDeviceHint}`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {mode === 'single' && onResetLobby && (
            <button
              type="button"
              onClick={onResetLobby}
              className="inline-flex items-center gap-1.5 min-h-[44px] rounded-lg border border-slate-500 bg-white px-3.5 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
              Reset Setup
            </button>
          )}
          <button
            type="button"
            onClick={() => (mode === 'multi' ? setConfirmLeave(true) : onExitLobby())}
            className="min-h-[44px] rounded-lg border border-slate-500 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
          >
            {mode === 'multi' ? STRINGS.lobby.leaveRoom : STRINGS.lobby.backToHome}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Multi-Device Room Info + Members, and Local Pass & Play Players */}
        <section className="lg:col-span-5 flex flex-col gap-6">
          {mode === 'multi' && roomCode && (
            <>
              <div className="rounded-xl border border-slate-200 bg-white p-6 flex flex-col sm:flex-row items-center gap-6">
                <div className="rounded-lg border border-slate-200 bg-white p-2 shrink-0">
                  <QRCodeSVG value={joinUrl} size={120} />
                </div>
                <div className="flex-1 min-w-0 text-center sm:text-start">
                  <div className="text-xs font-semibold text-slate-500">
                    {STRINGS.lobby.roomCodeLabel}
                  </div>
                  <div className="mt-1 font-mono tabular-nums text-4xl font-bold tracking-[0.2em] text-emerald-950">
                    {roomCode}
                  </div>
                  <button
                    type="button"
                    onClick={copyJoinLink}
                    className="mt-3 inline-flex items-center gap-1.5 min-h-[40px] rounded-lg border border-slate-500 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 hover:bg-slate-100 cursor-pointer"
                  >
                    {copied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                        {STRINGS.lobby.copied}
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        {STRINGS.lobby.copyLink}
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="border-b border-slate-100 px-4 py-3 flex items-center justify-between">
                  <h2 className="font-display text-sm font-bold text-slate-900">
                    {STRINGS.lobby.membersTitle}
                  </h2>
                  <span className="text-xs text-slate-500 tabular-nums">{members.length}</span>
                </div>
                <ul className="divide-y divide-slate-100">
                  {members.map((m) => (
                    <li
                      key={m.id}
                      className="px-4 py-3 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                          <bdi className="truncate">{m.name}</bdi>
                          {m.id === me.memberId && (
                            <span className="text-xs font-normal text-slate-500">(you)</span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {m.isHost ? 'Creator · ' : ''}
                          {m.role === 'player' ? 'Player' : 'Spectator'}
                          {!m.connected ? ' · Offline' : ''}
                        </div>
                      </div>

                      {isHost && (
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {onSetMemberRole && (
                            <button
                              type="button"
                              onClick={() =>
                                onSetMemberRole(
                                  m.id,
                                  m.role === 'player' ? 'spectator' : 'player',
                                )
                              }
                              className="min-h-[36px] rounded-md border border-slate-500 bg-white px-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
                            >
                              Make {m.role === 'player' ? 'Spectator' : 'Player'}
                            </button>
                          )}
                          {m.id !== me.memberId && (
                            <>
                              {onTransferHost && (
                                <button
                                  type="button"
                                  onClick={() => onTransferHost(m.id)}
                                  className="min-h-[36px] rounded-md border border-emerald-700 bg-white px-2.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-50 cursor-pointer"
                                >
                                  Make Host
                                </button>
                              )}
                              {onKickMember && (
                                <button
                                  type="button"
                                  onClick={() => onKickMember(m.id)}
                                  className="min-h-[36px] rounded-md border border-red-600 bg-white px-2.5 text-xs font-semibold text-red-700 hover:bg-red-50 cursor-pointer"
                                >
                                  Kick
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
                {isHost && (
                  <div className="border-t border-slate-100 bg-slate-50 px-4 py-2.5 text-[11px] text-slate-500">
                    {STRINGS.host.tokenLossNote}
                  </div>
                )}
              </div>
            </>
          )}

          {/* Local Players (Shared across Single-Device and Multi-Device) */}
          {(mode === 'single' || isHost || localPlayers.length > 0) && (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="border-b border-slate-100 px-4 py-3 flex items-center justify-between gap-2">
                <h2 className="font-display text-sm font-bold text-slate-900">
                  {STRINGS.lobby.localPlayersTitle}
                </h2>
                <span className="text-xs text-slate-500 tabular-nums">
                  {localPlayers.length} {localPlayers.length === 1 ? 'player' : 'players'}
                </span>
              </div>

              {localPlayers.length === 0 ? (
                <p className="px-4 py-3 text-xs text-slate-500">
                  No local players added. Add players sharing this device below.
                </p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {localPlayers.map((lp, idx) => {
                    const nameValue =
                      activeEdit?.field === `name:${lp.id}` ? activeEdit.value : lp.name;
                    const canRemove = mode === 'multi' || localPlayers.length > 1;
                    return (
                      <li
                        key={lp.id}
                        className="px-4 py-2.5 flex items-center justify-between gap-2"
                      >
                        {isHost && onRenameLocalPlayer ? (
                          <input
                            type="text"
                            maxLength={24}
                            aria-label={`Local player ${idx + 1} name`}
                            value={nameValue}
                            onFocus={() =>
                              setActiveEdit({field: `name:${lp.id}`, value: lp.name})
                            }
                            onChange={(e) =>
                              setActiveEdit({field: `name:${lp.id}`, value: e.target.value})
                            }
                            onBlur={() => commitPlayerRename(lp.id, lp.name)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                commitPlayerRename(lp.id, lp.name);
                              }
                            }}
                            className="flex-1 min-h-[40px] rounded-lg border border-slate-400 bg-white px-3 text-sm font-medium text-slate-900"
                          />
                        ) : (
                          <div className="min-w-0 flex items-center gap-2 text-sm font-semibold text-slate-900">
                            <bdi className="truncate">{lp.name}</bdi>
                            {mode === 'multi' && (
                              <span className="rounded border border-slate-300 bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                                Local
                              </span>
                            )}
                          </div>
                        )}

                        {isHost && canRemove && (
                          <button
                            type="button"
                            onClick={() => onRemoveLocalPlayer(lp.id)}
                            aria-label={`Remove ${lp.name}`}
                            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-400 bg-white text-slate-700 hover:border-red-500 hover:bg-red-50 hover:text-red-700 cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-4 h-4" aria-hidden="true" />
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}

              {isHost && (
                <div className="border-t border-slate-100 bg-slate-50/70 p-3">
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      maxLength={24}
                      disabled={totalPlayers >= 4}
                      value={newPlayerName}
                      onChange={(e) => setNewPlayerName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleAddLocalSubmit();
                        }
                      }}
                      placeholder={
                        totalPlayers >= 4
                          ? '4 / 4 players maximum reached'
                          : STRINGS.lobby.localPlayerPlaceholder
                      }
                      aria-label="New local player name"
                      className="flex-1 min-h-[44px] rounded-lg border border-slate-400 bg-white px-3 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                    />
                    <button
                      type="button"
                      disabled={totalPlayers >= 4 || !newPlayerName.trim() || addingLocal}
                      onClick={() => void handleAddLocalSubmit()}
                      className="inline-flex items-center gap-1.5 min-h-[44px] rounded-lg border border-emerald-950 bg-emerald-900 px-3.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer shrink-0 whitespace-nowrap"
                    >
                      <Plus className="w-4 h-4" aria-hidden="true" />
                      {STRINGS.lobby.addLocalPlayer}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Right: Settings, Turn Order, Start */}
        <section className="lg:col-span-7 flex flex-col gap-6">
          <div className="rounded-xl border border-slate-200 bg-white p-6 flex flex-col gap-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-display text-lg font-bold text-slate-900">
                {STRINGS.lobby.settingsTitle}
              </h2>
              {inRouter ? (
                <Link
                  to="/tilesets"
                  className="rounded-md border border-slate-400 bg-white px-2.5 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-slate-50 whitespace-nowrap"
                >
                  Manage Tile Sets
                </Link>
              ) : (
                <a
                  href="/tilesets"
                  className="rounded-md border border-slate-400 bg-white px-2.5 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-slate-50 whitespace-nowrap"
                >
                  Manage Tile Sets
                </a>
              )}
            </div>

            {isHost ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block text-sm font-medium text-slate-700 sm:col-span-2">
                  {STRINGS.lobby.tileSetLabel}
                  <select
                    value={lobbySettings.tileSet.id}
                    onChange={(e) => void handleSelectTileSetId(e.target.value)}
                    className="mt-1.5 w-full min-h-[44px] rounded-lg border border-slate-500 bg-white px-3 text-sm text-slate-900"
                  >
                    {!tileSetOptions.some((t) => t.id === lobbySettings.tileSet.id) && (
                      <option value={lobbySettings.tileSet.id}>{lobbySettings.tileSet.name}</option>
                    )}
                    {tileSetOptions.map((ts) => (
                      <option key={ts.id} value={ts.id}>
                        {ts.name} ({ts.locale} · {ts.direction.toUpperCase()} · {ts.tileCount}{' '}
                        tiles)
                      </option>
                    ))}
                  </select>
                </label>

                <div className="sm:col-span-2 flex flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex items-center gap-1.5 min-h-[44px] rounded-lg border border-slate-500 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer">
                      <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                      Import JSON Tile Set
                      <input
                        type="file"
                        accept=".json,application/json"
                        onChange={handleImportJsonFile}
                        className="sr-only"
                      />
                    </label>
                  </div>
                  {importError && <p className="text-xs font-medium text-red-700">{importError}</p>}

                  {cachedTileSets.length > 0 && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                      <div className="text-xs font-semibold text-slate-600 mb-2">
                        {STRINGS.tileSets.savedInBrowserTitle}
                      </div>
                      <div className="flex flex-col gap-2">
                        {cachedTileSets.map((cs) => {
                          const selected = lobbySettings.tileSet.id === cs.id;
                          const totals = getTileSetTotals(cs);
                          return (
                            <div key={cs.id} className="flex items-stretch gap-2">
                              <button
                                type="button"
                                onClick={() => void handleSelectTileSetId(cs.id)}
                                className={`flex-1 min-h-[44px] rounded-lg border px-3 py-2 text-start cursor-pointer ${
                                  selected
                                    ? 'border-emerald-800 bg-emerald-50 text-emerald-950'
                                    : 'border-slate-400 bg-white text-slate-800 hover:bg-slate-50'
                                }`}
                              >
                                <div className="text-sm font-semibold">
                                  <bdi>{cs.name}</bdi>
                                </div>
                                <div className="text-xs text-slate-500 tabular-nums mt-0.5">
                                  {cs.locale} · {cs.direction.toUpperCase()} · {totals.tileCount}{' '}
                                  tiles · {totals.totalPoints} pts · {STRINGS.tileSets.cachedLocally}
                                </div>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  removeCachedTileSet(cs.id);
                                  setCachedTileSets(loadCachedTileSets());
                                  if (lobbySettings.tileSet.id === cs.id) {
                                    void handleSelectTileSetId(BUILTIN_ENGLISH_SET.id);
                                  }
                                }}
                                aria-label={`${STRINGS.tileSets.removeCached} ${cs.name}`}
                                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg border border-slate-400 bg-white text-slate-700 hover:border-red-500 hover:text-red-700 hover:bg-red-50 cursor-pointer shrink-0"
                              >
                                <Trash2 className="w-4 h-4" aria-hidden="true" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {syncNotice && (
                  <div
                    role="status"
                    className="sm:col-span-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 flex items-center justify-between gap-3 text-xs text-emerald-950"
                  >
                    <span>{syncNotice}</span>
                    <button
                      type="button"
                      onClick={() => setSyncNotice(null)}
                      className="rounded border border-emerald-600 bg-white px-2 py-0.5 text-xs font-semibold text-emerald-950 hover:bg-emerald-50 cursor-pointer shrink-0"
                    >
                      Dismiss
                    </button>
                  </div>
                )}

                <label className="block text-sm font-medium text-slate-700">
                  {STRINGS.lobby.timerLabel}
                  <select
                    value={lobbySettings.timer.mode}
                    onChange={(e) => updateSettings({timerMode: e.target.value as TimerMode})}
                    className="mt-1.5 w-full min-h-[44px] rounded-lg border border-slate-500 bg-white px-3 text-sm text-slate-900"
                  >
                    <option value="none">{STRINGS.lobby.timerNone}</option>
                    <option value="chess">{STRINGS.lobby.timerChess}</option>
                    <option value="fixed">{STRINGS.lobby.timerFixed}</option>
                  </select>
                </label>

                <label className="block text-sm font-medium text-slate-700">
                  {STRINGS.lobby.scorelessLabel}
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={scorelessDraft}
                    onFocus={() =>
                      setActiveEdit({
                        field: 'scoreless',
                        value: String(lobbySettings.scorelessTurnLimit),
                      })
                    }
                    onChange={(e) => setActiveEdit({field: 'scoreless', value: e.target.value})}
                    onBlur={commitScoreless}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitScoreless();
                      }
                    }}
                    className="mt-1.5 w-full min-h-[44px] rounded-lg border border-slate-400 px-3 text-sm text-slate-900 tabular-nums"
                  />
                </label>

                {lobbySettings.timer.mode !== 'none' && (
                  <>
                    <label className="block text-sm font-medium text-slate-700">
                      {STRINGS.lobby.secondsLabel}
                      <input
                        type="number"
                        min={1}
                        max={7200}
                        value={secondsDraft}
                        onFocus={() =>
                          setActiveEdit({
                            field: 'seconds',
                            value: String(lobbySettings.timer.seconds),
                          })
                        }
                        onChange={(e) => setActiveEdit({field: 'seconds', value: e.target.value})}
                        onBlur={commitSeconds}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            commitSeconds();
                          }
                        }}
                        className="mt-1.5 w-full min-h-[44px] rounded-lg border border-slate-400 px-3 text-sm text-slate-900 tabular-nums"
                      />
                    </label>

                    <label className="block text-sm font-medium text-slate-700">
                      {STRINGS.lobby.penaltyLabel}
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={penaltyDraft}
                        onFocus={() =>
                          setActiveEdit({
                            field: 'penalty',
                            value: String(lobbySettings.timer.penaltyPerMinute),
                          })
                        }
                        onChange={(e) => setActiveEdit({field: 'penalty', value: e.target.value})}
                        onBlur={commitPenalty}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            commitPenalty();
                          }
                        }}
                        className="mt-1.5 w-full min-h-[44px] rounded-lg border border-slate-400 px-3 text-sm text-slate-900 tabular-nums"
                      />
                    </label>
                  </>
                )}

                <label className="block text-sm font-medium text-slate-700 sm:col-span-2">
                  {STRINGS.lobby.distributionLabel}
                  <select
                    value={lobbySettings.distributionMode === 'auto' ? 'auto' : 'off'}
                    onChange={(e) => {
                      if (e.target.value === 'auto') {
                        updateSettings({distributionMode: 'auto', trackTiles: false});
                      } else {
                        updateSettings({distributionMode: 'off', trackTiles: false});
                      }
                    }}
                    className="mt-1.5 w-full min-h-[44px] rounded-lg border border-slate-500 bg-white px-3 text-sm text-slate-900"
                  >
                    <option value="off">{STRINGS.lobby.distributionOff}</option>
                    <option value="auto">{STRINGS.lobby.distributionAuto}</option>
                  </select>
                </label>

                {lobbySettings.distributionMode !== 'auto' && (
                  <label className="sm:col-span-2 flex items-center gap-2.5 text-sm font-medium text-slate-800 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={lobbySettings.distributionMode === 'manual'}
                      onChange={(e) =>
                        updateSettings({distributionMode: 'off', trackTiles: e.target.checked})
                      }
                      className="h-4 w-4 rounded border-slate-400 accent-emerald-800"
                    />
                    Track tiles (racks)
                  </label>
                )}
              </div>
            ) : (
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                <div>
                  <dt className="text-slate-500">Tile Set</dt>
                  <dd className="font-semibold text-slate-900 mt-0.5">
                    <bdi>{lobbySettings.tileSet.name}</bdi> · {lobbySettings.tileSet.locale} ·{' '}
                    {lobbySettings.tileSet.direction.toUpperCase()} ({chosenTotals.tileCount} tiles,{' '}
                    {chosenTotals.totalPoints} pts)
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Timer</dt>
                  <dd className="font-semibold text-slate-900 mt-0.5">
                    {lobbySettings.timer.mode === 'none'
                      ? 'No timer'
                      : `${lobbySettings.timer.mode} · ${lobbySettings.timer.seconds}s · -${lobbySettings.timer.penaltyPerMinute}/min`}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Scoreless-Turn Warning Limit</dt>
                  <dd className="font-semibold text-slate-900 mt-0.5 tabular-nums">
                    {lobbySettings.scorelessTurnLimit === 0
                      ? 'Off'
                      : `${lobbySettings.scorelessTurnLimit} turns`}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">{STRINGS.lobby.distributionLabel}</dt>
                  <dd className="font-semibold text-slate-900 mt-0.5">
                    {lobbySettings.distributionMode === 'auto'
                      ? STRINGS.lobby.distributionAuto
                      : lobbySettings.distributionMode === 'manual'
                        ? STRINGS.lobby.distributionManual
                        : STRINGS.lobby.distributionOff}
                  </dd>
                </div>
              </dl>
            )}

            {/* Turn Order */}
            <div className="border-t border-slate-100 pt-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-bold text-slate-900">{STRINGS.lobby.turnOrderTitle}</h3>
                {isHost && orderedPlayers.length >= 2 && (
                  <button
                    type="button"
                    onClick={randomizeOrder}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-500 bg-white px-2.5 py-1.5 text-xs font-semibold text-emerald-950 hover:bg-slate-100 cursor-pointer"
                  >
                    <Shuffle className="w-3.5 h-3.5" aria-hidden="true" />
                    {STRINGS.lobby.randomizeOrder}
                  </button>
                )}
              </div>

              {orderedPlayers.length === 0 ? (
                <p className="text-sm text-slate-500">No players yet.</p>
              ) : (
                <ol className="flex flex-col gap-2">
                  {orderedPlayers.map((p, idx) => (
                    <li
                      key={p.id}
                      className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm"
                    >
                      <span className="font-medium text-slate-900 flex items-center gap-2">
                        <span className="font-mono text-xs text-slate-500">{idx + 1}.</span>
                        <bdi>{p.name}</bdi>
                        {mode === 'multi' && p.isLocal && (
                          <span className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                            Local
                          </span>
                        )}
                      </span>
                      {isHost && (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveOrder(idx, -1)}
                            aria-label={`Move ${p.name} up`}
                            className="p-1.5 rounded border border-slate-500 bg-white text-slate-900 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                          >
                            <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === orderedPlayers.length - 1}
                            onClick={() => moveOrder(idx, 1)}
                            aria-label={`Move ${p.name} down`}
                            className="p-1.5 rounded border border-slate-500 bg-white text-slate-900 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                          >
                            <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </div>

            {/* Start CTA */}
            {isHost ? (
              <div className="border-t border-slate-100 pt-4 flex flex-col gap-2">
                {orderedPlayers.length < 2 && (
                  <p className="text-xs font-medium text-amber-800">{STRINGS.lobby.needPlayers}</p>
                )}
                <button
                  type="button"
                  disabled={orderedPlayers.length < 2 || orderedPlayers.length > 4}
                  onClick={onStartGame}
                  className="w-full min-h-[48px] rounded-lg border border-emerald-950 bg-emerald-900 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  {STRINGS.lobby.startGame}
                </button>
              </div>
            ) : (
              <p className="border-t border-slate-100 pt-4 text-sm text-slate-600">
                {STRINGS.lobby.waitingForHost}
              </p>
            )}
          </div>
        </section>
      </div>

      {mode === 'multi' && (
        <ConfirmDialog
          open={confirmLeave}
          title="Leave this room?"
          description="Your saved session on this browser will be cleared."
          confirmLabel="Leave Room"
          destructive
          onCancel={() => setConfirmLeave(false)}
          onConfirm={() => {
            setConfirmLeave(false);
            onExitLobby();
          }}
        />
      )}
    </main>
  );
};
