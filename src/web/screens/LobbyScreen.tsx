import React, {useEffect, useState} from 'react';
import {Link} from 'react-router-dom';
import {ArrowDown, ArrowUp, Check, Copy, Shuffle} from 'lucide-react';
import {QRCodeSVG} from 'qrcode.react';
import {getTileSetTotals} from '../../engine/tileset.ts';
import type {DistributionMode, TileSetSummary, TimerMode} from '../../engine/types.ts';
import type {RoomStateSnapshot} from '../../protocol/state.ts';
import {ConfirmDialog} from '../components/ConfirmDialog.tsx';
import {listTileSets, restoreMissingTileSets} from '../net/tilesetApi.ts';
import {useAppStore} from '../store/appStore.ts';
import {STRINGS} from '../strings.ts';

interface LobbyScreenProps {
  snapshot: RoomStateSnapshot;
}

function shuffleIds(ids: string[]): string[] {
  const copy = [...ids];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export const LobbyScreen: React.FC<LobbyScreenProps> = ({snapshot}) => {
  const {sendIntent, leaveRoom, actionError, clearActionError} = useAppStore();
  const [tileSets, setTileSets] = useState<TileSetSummary[]>([]);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [proxyName, setProxyName] = useState('');

  const {me, members, lobbySettings, roomCode} = snapshot;
  const isHost = me.isHost;

  const [activeEdit, setActiveEdit] = useState<{
    field: 'seconds' | 'penalty' | 'scoreless';
    value: string;
  } | null>(null);

  const secondsDraft =
    activeEdit?.field === 'seconds' ? activeEdit.value : String(lobbySettings.timer.seconds);
  const penaltyDraft =
    activeEdit?.field === 'penalty'
      ? activeEdit.value
      : String(lobbySettings.timer.penaltyPerMinute);
  const scorelessDraft =
    activeEdit?.field === 'scoreless' ? activeEdit.value : String(lobbySettings.scorelessTurnLimit);

  useEffect(() => {
    let cancelled = false;
    listTileSets()
      .then(async (data) => {
        if (cancelled) return;
        setTileSets(data);
        const synced = await restoreMissingTileSets(data);
        if (cancelled) return;
        setTileSets(synced.sets);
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

  const joinUrl = `${window.location.origin}/r/${roomCode}`;

  const copyJoinLink = async () => {
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const players = members.filter((m) => m.role === 'player');
  const proxyPlayers = lobbySettings.proxyPlayers ?? [];
  const allParticipantItems = [
    ...players.map((m) => ({id: m.id, name: m.name, role: 'player' as const, isProxy: false})),
    ...proxyPlayers.map((p) => ({id: p.id, name: p.name, role: 'player' as const, isProxy: true})),
  ];
  const orderedPlayers = lobbySettings.turnOrder
    .map((id) => allParticipantItems.find((p) => p.id === id))
    .filter((p): p is NonNullable<typeof p> => Boolean(p));
  for (const p of allParticipantItems) {
    if (!orderedPlayers.some((op) => op.id === p.id)) orderedPlayers.push(p);
  }

  const updateSettings = (patch: {
    tileSetId?: string;
    timerMode?: TimerMode;
    seconds?: number;
    penaltyPerMinute?: number;
    scorelessTurnLimit?: number;
    distributionMode?: DistributionMode;
    trackTiles?: boolean;
  }) => {
    const mode = patch.timerMode ?? lobbySettings.timer.mode;
    let seconds = patch.seconds ?? lobbySettings.timer.seconds;
    if (patch.timerMode && patch.timerMode !== lobbySettings.timer.mode) {
      seconds = patch.timerMode === 'chess' ? 1500 : patch.timerMode === 'fixed' ? 120 : 0;
    }
    sendIntent({
      type: 'UPDATE_SETTINGS',
      tileSetId: patch.tileSetId ?? lobbySettings.tileSet.id,
      timer: {
        mode,
        seconds,
        penaltyPerMinute: patch.penaltyPerMinute ?? lobbySettings.timer.penaltyPerMinute,
      },
      scorelessTurnLimit: patch.scorelessTurnLimit ?? lobbySettings.scorelessTurnLimit,
      distributionMode: patch.distributionMode ?? lobbySettings.distributionMode ?? 'off',
      ...(patch.trackTiles !== undefined ? {trackTiles: patch.trackTiles} : {}),
    });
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

  const moveOrder = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= orderedPlayers.length) return;
    const ids = orderedPlayers.map((p) => p.id);
    [ids[idx], ids[target]] = [ids[target], ids[idx]];
    sendIntent({type: 'SET_TURN_ORDER', playerIds: ids});
  };

  const randomizeOrder = () => {
    sendIntent({type: 'SET_TURN_ORDER', playerIds: shuffleIds(orderedPlayers.map((p) => p.id))});
  };

  const chosenTotals = getTileSetTotals(lobbySettings.tileSet);

  return (
    <main className="mx-auto max-w-6xl px-4 sm:px-6 py-8">
      {actionError && (
        <div
          role="alert"
          className="mb-6 flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
        >
          <span>{actionError}</span>
          <button
            type="button"
            onClick={clearActionError}
            className="rounded border border-red-400 bg-white px-2.5 py-1 text-xs font-semibold text-red-800 hover:bg-red-100 cursor-pointer ms-4"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-950">
            {STRINGS.lobby.title}
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            {players.length} / 4 players · {members.length - players.length} spectators
          </p>
        </div>

        <button
          type="button"
          onClick={() => setConfirmLeave(true)}
          className="min-h-[44px] rounded-lg border border-slate-400 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
        >
          {STRINGS.lobby.leaveRoom}
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Room Code, QR, and Members */}
        <section className="lg:col-span-5 flex flex-col gap-6">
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
                className="mt-3 inline-flex items-center gap-1.5 min-h-[40px] rounded-lg border border-slate-400 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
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
                      {m.isHost ? 'Host · ' : ''}
                      {m.role === 'player' ? 'Player' : 'Spectator'}
                      {!m.connected ? ' · Offline' : ''}
                    </div>
                  </div>

                  {isHost && (
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          sendIntent({
                            type: 'SET_MEMBER_ROLE',
                            memberId: m.id,
                            role: m.role === 'player' ? 'spectator' : 'player',
                          })
                        }
                        className="min-h-[36px] rounded-md border border-slate-400 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        Make {m.role === 'player' ? 'Spectator' : 'Player'}
                      </button>
                      {m.id !== me.memberId && (
                        <>
                          <button
                            type="button"
                            onClick={() => sendIntent({type: 'TRANSFER_HOST', memberId: m.id})}
                            className="min-h-[36px] rounded-md border border-emerald-600 bg-white px-2.5 text-xs font-medium text-emerald-800 hover:bg-emerald-50 cursor-pointer"
                          >
                            Make Host
                          </button>
                          <button
                            type="button"
                            onClick={() => sendIntent({type: 'KICK', memberId: m.id})}
                            className="min-h-[36px] rounded-md border border-red-500 bg-white px-2.5 text-xs font-medium text-red-700 hover:bg-red-50 cursor-pointer"
                          >
                            Kick
                          </button>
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
        </section>

        {/* Right: Settings, Turn Order, Start */}
        <section className="lg:col-span-7 flex flex-col gap-6">
          <div className="rounded-xl border border-slate-200 bg-white p-6 flex flex-col gap-5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-slate-900">
                {STRINGS.lobby.settingsTitle}
              </h2>
              <Link
                to="/tilesets"
                className="text-xs font-semibold text-emerald-900 hover:underline"
              >
                Manage Tile Sets
              </Link>
            </div>

            {isHost ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block text-sm font-medium text-slate-700 sm:col-span-2">
                  {STRINGS.lobby.tileSetLabel}
                  <select
                    value={lobbySettings.tileSet.id}
                    onChange={(e) => updateSettings({tileSetId: e.target.value})}
                    className="mt-1.5 w-full min-h-[44px] rounded-lg border border-slate-400 bg-white px-3 text-sm text-slate-900"
                  >
                    {!tileSets.some((t) => t.id === lobbySettings.tileSet.id) && (
                      <option value={lobbySettings.tileSet.id}>{lobbySettings.tileSet.name}</option>
                    )}
                    {tileSets.map((ts) => (
                      <option key={ts.id} value={ts.id}>
                        {ts.name} ({ts.locale} · {ts.direction.toUpperCase()} · {ts.tileCount}{' '}
                        tiles)
                      </option>
                    ))}
                  </select>
                </label>

                {syncNotice && (
                  <div
                    role="status"
                    className="sm:col-span-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 flex items-center justify-between gap-3 text-xs text-emerald-950"
                  >
                    <span>{syncNotice}</span>
                    <button
                      type="button"
                      onClick={() => setSyncNotice(null)}
                      className="rounded border border-emerald-500 bg-white px-2 py-0.5 text-xs font-semibold text-emerald-950 hover:bg-emerald-50 cursor-pointer shrink-0"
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
                    className="mt-1.5 w-full min-h-[44px] rounded-lg border border-slate-400 bg-white px-3 text-sm text-slate-900"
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
                    className="mt-1.5 w-full min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 tabular-nums"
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
                        className="mt-1.5 w-full min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 tabular-nums"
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
                        className="mt-1.5 w-full min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 tabular-nums"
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
                    className="mt-1.5 w-full min-h-[44px] rounded-lg border border-slate-400 bg-white px-3 text-sm text-slate-900"
                  >
                    <option value="off">Manual</option>
                    <option value="auto">{STRINGS.lobby.distributionAuto}</option>
                  </select>
                </label>
                {lobbySettings.distributionMode !== 'auto' && (
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={lobbySettings.distributionMode === 'manual'}
                      onChange={(e) =>
                        updateSettings({distributionMode: 'off', trackTiles: e.target.checked})
                      }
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
                        ? 'Manual with rack'
                        : 'Manual'}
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
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-400 bg-white px-2.5 py-1 text-xs font-semibold text-emerald-900 hover:bg-slate-50 cursor-pointer"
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
                        <span className="font-mono text-xs text-slate-400">{idx + 1}.</span>
                        <bdi>{p.name}</bdi>
                        {p.isProxy && (
                          <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                            Proxy
                          </span>
                        )}
                      </span>
                      {isHost && (
                        <div className="flex items-center gap-1">
                          {p.isProxy && (
                            <button
                              type="button"
                              onClick={() => sendIntent({type: 'REMOVE_PROXY', proxyId: p.id})}
                              className="min-h-[32px] rounded border border-red-400 bg-white px-2 text-xs font-semibold text-red-700 hover:bg-red-50 cursor-pointer me-1"
                            >
                              Remove
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveOrder(idx, -1)}
                            aria-label={`Move ${p.name} up`}
                            className="p-1.5 rounded border border-slate-400 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                          >
                            <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === orderedPlayers.length - 1}
                            onClick={() => moveOrder(idx, 1)}
                            aria-label={`Move ${p.name} down`}
                            className="p-1.5 rounded border border-slate-400 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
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

            {/* Add Proxy Player (Host only) */}
            {isHost && orderedPlayers.length < 4 && (
              <div className="border-t border-slate-100 pt-4">
                <h3 className="text-sm font-bold text-slate-900 mb-2">Add Proxy Player</h3>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!proxyName.trim()) return;
                    sendIntent({type: 'ADD_PROXY', name: proxyName.trim()});
                    setProxyName('');
                  }}
                  className="flex gap-2"
                >
                  <input
                    type="text"
                    placeholder="Proxy player name"
                    value={proxyName}
                    onChange={(e) => setProxyName(e.target.value)}
                    maxLength={24}
                    className="flex-1 min-h-[40px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900"
                  />
                  <button
                    type="submit"
                    disabled={!proxyName.trim()}
                    className="min-h-[40px] rounded-lg border border-slate-900 bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    Add Proxy
                  </button>
                </form>
              </div>
            )}

            {/* Start CTA */}
            {isHost ? (
              <div className="border-t border-slate-100 pt-4 flex flex-col gap-2">
                {orderedPlayers.length < 2 && (
                  <p className="text-xs font-medium text-amber-800">{STRINGS.lobby.needPlayers}</p>
                )}
                <button
                  type="button"
                  disabled={orderedPlayers.length < 2 || orderedPlayers.length > 4}
                  onClick={() => sendIntent({type: 'START_GAME'})}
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

      <ConfirmDialog
        open={confirmLeave}
        title="Leave this room?"
        description="Your saved session on this browser will be cleared."
        confirmLabel="Leave Room"
        destructive
        onCancel={() => setConfirmLeave(false)}
        onConfirm={() => {
          setConfirmLeave(false);
          leaveRoom();
        }}
      />
    </main>
  );
};
