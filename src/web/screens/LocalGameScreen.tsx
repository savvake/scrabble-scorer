import React, {useState} from 'react';
import {Plus, Trash2, Upload} from 'lucide-react';
import {
  BUILTIN_ENGLISH_SET,
  BUILTIN_ARABIC_SET,
  getTileSetTotals,
  RTL_FIXTURE_SET,
  validateTileSetInput,
} from '../../engine/tileset.ts';
import {isStrictRackMode} from '../../engine/index.ts';
import type {
  DistributionMode,
  GameEvent,
  PlayerInfo,
  TileSet,
  TimerMode,
} from '../../engine/types.ts';
import {useAppStore} from '../store/appStore.ts';
import {STRINGS} from '../strings.ts';
import {
  cacheTileSet,
  isValidTileSetUuid,
  loadCachedTileSets,
  removeCachedTileSet,
} from '../tileSetCache.ts';
import {EndingView} from './EndingView.tsx';
import {GameWorkspace} from './GameWorkspace.tsx';
import {ResultsView} from './ResultsView.tsx';

const COLORS = ['#0F5132', '#1D4ED8', '#B45309', '#7C3AED'];

export const LocalGameScreen: React.FC = () => {
  const {
    localGame,
    actionError,
    clearActionError,
    startLocalGame,
    localPlayMove,
    localPass,
    localExchange,
    localPause,
    localResume,
    localUndo,
    localSkipTurn,
    localAdjustScore,
    localBeginEnding,
    localCancelEnding,
    localSetLeftovers,
    localFinalize,
    localSetRack,
    localHostSetRack,
    localReorderRack,
    localRematch,
    clearLocalGame,
  } = useAppStore();

  const [playerNames, setPlayerNames] = useState(['Player 1', 'Player 2']);
  const [cachedSets, setCachedSets] = useState<TileSet[]>(() => loadCachedTileSets());
  const [selectedSetKey, setSelectedSetKey] = useState<string>('en');
  const [customSet, setCustomSet] = useState<TileSet | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [timerMode, setTimerMode] = useState<TimerMode>('none');
  const [timerSecondsDraft, setTimerSecondsDraft] = useState('120');
  const [penaltyDraft, setPenaltyDraft] = useState('10');
  const [distributionMode, setDistributionMode] = useState<DistributionMode>('off');
  const [unlockedTurnRef, setUnlockedTurnRef] = useState<{
    startEv: GameEvent | undefined;
    turnNumber: number;
    turnIndex: number;
  } | null>(null);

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
        : (window.crypto?.randomUUID?.() ?? 'local-imported');
      const res = validateTileSetInput(parsed, {idOverride: resolvedId, builtIn: false});
      if (!res.ok) {
        setImportError(res.message);
      } else {
        const stored = cacheTileSet(res.tileSet);
        const refreshed = loadCachedTileSets();
        setCachedSets(refreshed);
        if (stored && refreshed.some((c) => c.id === stored.id)) {
          setCustomSet(null);
          setSelectedSetKey(`cached:${stored.id}`);
        } else {
          setCustomSet(res.tileSet);
          setSelectedSetKey('custom');
        }
      }
    } catch {
      setImportError('Invalid JSON file.');
    } finally {
      input.value = '';
    }
  };

  if (localGame) {
    if (localGame.status === 'ending') {
      return (
        <EndingView
          game={localGame}
          isHost
          actionError={actionError}
          onClearError={clearActionError}
          onSetLeftovers={(pid, syms) => localSetLeftovers(pid, syms)}
          onCancelEnding={localCancelEnding}
          onFinalize={localFinalize}
        />
      );
    }
    if (localGame.status === 'finished') {
      return (
        <ResultsView game={localGame} isHost onRematch={localRematch} onExit={clearLocalGame} />
      );
    }
    const isStrictLocal = isStrictRackMode(localGame.settings.distributionMode);
    const currentTurnUnlocked = Boolean(
      unlockedTurnRef &&
      unlockedTurnRef.startEv === localGame.events[0] &&
      unlockedTurnRef.turnNumber === localGame.turnNumber &&
      unlockedTurnRef.turnIndex === localGame.turnIndex,
    );
    const rackLocked = isStrictLocal && !currentTurnUnlocked;

    return (
      <div className="flex flex-col">
        <div className="mx-auto w-full max-w-7xl px-4 sm:px-6 pt-3 flex justify-end">
          <button
            type="button"
            onClick={clearLocalGame}
            className="text-xs font-semibold text-slate-500 hover:text-red-700 underline cursor-pointer"
          >
            Reset Offline Game
          </button>
        </div>
        <GameWorkspace
          game={localGame}
          myRole="player"
          isHost
          clockOffsetMs={0}
          localMode
          rackLocked={rackLocked}
          onRevealRack={() =>
            setUnlockedTurnRef({
              startEv: localGame.events[0],
              turnNumber: localGame.turnNumber,
              turnIndex: localGame.turnIndex,
            })
          }
          onLockRack={() => setUnlockedTurnRef(null)}
          onSubmitMove={(tiles) => localPlayMove(tiles)}
          onPass={localPass}
          onExchange={(tileCount, symbols) => localExchange(tileCount, symbols)}
          onPause={localPause}
          onResume={localResume}
          onUndo={localUndo}
          onSkipTurn={localSkipTurn}
          onAdjustScore={(pid, delta, reason) => localAdjustScore(pid, delta, reason)}
          onEndGame={(declaredBy) => localBeginEnding(declaredBy)}
          onSetRack={(symbols) => {
            const activePlayer = localGame?.players[localGame.turnIndex];
            if (activePlayer) localSetRack(activePlayer.id, symbols);
          }}
          onReorderRack={(symbols) => {
            const activePlayer = localGame?.players[localGame.turnIndex];
            if (activePlayer) localReorderRack(activePlayer.id, symbols);
          }}
          onHostSetRack={(playerId, symbols) => localHostSetRack(playerId, symbols)}
        />
      </div>
    );
  }

  const handleStart = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = playerNames.map((n) => n.trim()).filter(Boolean);
    if (cleaned.length < 2) return;

    const cachedMatch = selectedSetKey.startsWith('cached:')
      ? cachedSets.find((c) => c.id === selectedSetKey.slice(7))
      : undefined;

    const tileSet =
      selectedSetKey === 'builtin-ar-100'
        ? BUILTIN_ARABIC_SET
        : cachedMatch
          ? cachedMatch
          : selectedSetKey === 'custom' && customSet
            ? customSet
            : BUILTIN_ENGLISH_SET;

    const players: PlayerInfo[] = cleaned.map((name, i) => ({
      id: `local-${i + 1}`,
      memberId: `local-${i + 1}`,
      name,
      color: COLORS[i % COLORS.length],
    }));

    const parsedSecs = Number(timerSecondsDraft);
    const parsedPenalty = Number(penaltyDraft);
    const validSecs = Number.isFinite(parsedSecs)
      ? Math.max(1, Math.min(7200, Math.round(parsedSecs)))
      : 120;
    const validPenalty = Number.isFinite(parsedPenalty)
      ? Math.max(0, Math.min(100, Math.round(parsedPenalty)))
      : 10;

    setUnlockedTurnRef(null);
    startLocalGame(
      {
        tileSet,
        timer: {
          mode: timerMode,
          seconds: timerMode === 'none' ? 0 : validSecs,
          penaltyPerMinute: timerMode === 'none' ? 0 : validPenalty,
        },
        scorelessTurnLimit: 6,
        distributionMode,
      },
      players,
    );
  };

  return (
    <main className="mx-auto max-w-2xl px-4 sm:px-6 py-8 sm:py-12">
      <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-950">
        Single-Device Offline Play
      </h1>
      <p className="mt-1 text-sm text-slate-600">
        Score a full game on one device with automatic autosave.
      </p>

      <form
        onSubmit={handleStart}
        className="mt-6 rounded-xl border border-slate-200 bg-white p-6 flex flex-col gap-5"
      >
        <div>
          <div className="flex items-center justify-between mb-2">
            <label className="text-sm font-semibold text-slate-900">Players (2–4)</label>
            {playerNames.length < 4 && (
              <button
                type="button"
                onClick={() => setPlayerNames([...playerNames, `Player ${playerNames.length + 1}`])}
                className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-900 hover:underline cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" /> Add Player
              </button>
            )}
          </div>
          <div className="flex flex-col gap-2">
            {playerNames.map((name, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  type="text"
                  required
                  maxLength={24}
                  value={name}
                  onChange={(e) => {
                    const copy = [...playerNames];
                    copy[idx] = e.target.value;
                    setPlayerNames(copy);
                  }}
                  className="flex-1 min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900"
                />
                {playerNames.length > 2 && (
                  <button
                    type="button"
                    onClick={() => setPlayerNames(playerNames.filter((_, i) => i !== idx))}
                    aria-label="Remove player"
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg border border-slate-300 text-slate-600 hover:text-red-700 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="border-t border-slate-100 pt-4">
          <label className="block text-sm font-semibold text-slate-900 mb-2">Tile Set</label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setSelectedSetKey('en')}
              className={`min-h-[44px] rounded-lg border px-3 py-2 text-start text-sm font-medium cursor-pointer ${
                selectedSetKey === 'en'
                  ? 'border-emerald-800 bg-emerald-50 text-emerald-950'
                  : 'border-slate-300 bg-white text-slate-700'
              }`}
            >
              English (100) · LTR
            </button>
            <button
              type="button"
              onClick={() => setSelectedSetKey('rtl')}
              className={`min-h-[44px] rounded-lg border px-3 py-2 text-start text-sm font-medium cursor-pointer ${
                selectedSetKey === 'rtl'
                  ? 'border-emerald-800 bg-emerald-50 text-emerald-950'
                  : 'border-slate-300 bg-white text-slate-700'
              }`}
            >
              Arabic Test Fixture · RTL
            </button>
          </div>

          {cachedSets.length > 0 && (
            <div className="mt-3">
              <div className="text-xs font-semibold text-slate-600 mb-1.5">
                {STRINGS.tileSets.savedInBrowserTitle}
              </div>
              <div className="flex flex-col gap-2">
                {cachedSets.map((cs) => {
                  const key = `cached:${cs.id}`;
                  const selected = selectedSetKey === key;
                  const totals = getTileSetTotals(cs);
                  return (
                    <div key={cs.id} className="flex items-stretch gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedSetKey(key)}
                        className={`flex-1 min-h-[44px] rounded-lg border px-3 py-2 text-start cursor-pointer ${
                          selected
                            ? 'border-emerald-800 bg-emerald-50 text-emerald-950'
                            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <div className="text-sm font-semibold">
                          <bdi>{cs.name}</bdi>
                        </div>
                        <div className="text-xs text-slate-500 tabular-nums mt-0.5">
                          {cs.locale} · {cs.direction.toUpperCase()} · {totals.tileCount} tiles ·{' '}
                          {totals.totalPoints} pts · {STRINGS.tileSets.cachedLocally}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          removeCachedTileSet(cs.id);
                          setCachedSets(loadCachedTileSets());
                          if (selectedSetKey === key) {
                            setSelectedSetKey('en');
                          }
                        }}
                        aria-label={`${STRINGS.tileSets.removeCached} ${cs.name}`}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 hover:text-red-700 hover:bg-red-50 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5 min-h-[44px] rounded-lg border border-slate-300 bg-slate-50 px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer">
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              Import JSON Tile Set
              <input
                type="file"
                accept=".json,application/json"
                onChange={handleImportJsonFile}
                className="sr-only"
              />
            </label>
            {customSet && (
              <span className="text-xs font-medium text-emerald-800">
                Loaded: <bdi>{customSet.name}</bdi> ({customSet.direction.toUpperCase()})
              </span>
            )}
          </div>
          {importError && <p className="mt-1 text-xs text-red-700">{importError}</p>}
        </div>

        <div className="border-t border-slate-100 pt-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="block text-sm font-medium text-slate-700">
            Timer
            <select
              value={timerMode}
              onChange={(e) => {
                const m = e.target.value as TimerMode;
                setTimerMode(m);
                setTimerSecondsDraft(m === 'chess' ? '1500' : m === 'fixed' ? '120' : '0');
              }}
              className="mt-1 w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-2.5 text-sm"
            >
              <option value="none">No timer</option>
              <option value="chess">Chess bank</option>
              <option value="fixed">Fixed per turn</option>
            </select>
          </label>

          {timerMode !== 'none' && (
            <>
              <label className="block text-sm font-medium text-slate-700">
                Seconds
                <input
                  type="number"
                  min={1}
                  max={7200}
                  value={timerSecondsDraft}
                  onChange={(e) => setTimerSecondsDraft(e.target.value)}
                  onBlur={() => {
                    const parsed = Number(timerSecondsDraft);
                    const clamped =
                      timerSecondsDraft.trim() === '' || !Number.isFinite(parsed)
                        ? 120
                        : Math.max(1, Math.min(7200, Math.round(parsed)));
                    setTimerSecondsDraft(String(clamped));
                  }}
                  className="mt-1 w-full min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm tabular-nums"
                />
              </label>
              <label className="block text-sm font-medium text-slate-700">
                Penalty / min
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={penaltyDraft}
                  onChange={(e) => setPenaltyDraft(e.target.value)}
                  onBlur={() => {
                    const parsed = Number(penaltyDraft);
                    const clamped =
                      penaltyDraft.trim() === '' || !Number.isFinite(parsed)
                        ? 0
                        : Math.max(0, Math.min(100, Math.round(parsed)));
                    setPenaltyDraft(String(clamped));
                  }}
                  className="mt-1 w-full min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm tabular-nums"
                />
              </label>
            </>
          )}
        </div>

        <div className="border-t border-slate-100 pt-4">
          <label className="block text-sm font-medium text-slate-700">
            {STRINGS.lobby.distributionLabel}
            <select
              value={distributionMode}
              onChange={(e) => setDistributionMode(e.target.value as DistributionMode)}
              className="mt-1 w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900"
            >
              <option value="off">{STRINGS.lobby.distributionOff}</option>
              <option value="manual">{STRINGS.lobby.distributionManual}</option>
              <option value="auto">{STRINGS.lobby.distributionAuto}</option>
            </select>
          </label>
        </div>

        <button
          type="submit"
          className="w-full min-h-[48px] rounded-lg bg-emerald-900 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-800 cursor-pointer"
        >
          Start Offline Game
        </button>
      </form>
    </main>
  );
};
