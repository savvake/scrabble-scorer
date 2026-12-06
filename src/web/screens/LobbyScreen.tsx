import React, {createContext, useContext, useEffect, useMemo, useState} from 'react';
import {Link, useInRouterContext} from 'react-router-dom';
import {ArrowDown, ArrowUp, Check, Copy, Plus, RotateCcw, Shuffle, Trash2, AlarmClockOff, Timer, ChessPawn} from 'lucide-react';
import {QRCodeSVG} from 'qrcode.react';
import {
  BUILTIN_WESPA_DICTIONARY_META,
  DEFAULT_CHALLENGE_SETTINGS,
  normalizeChallengeSettings,
} from '../../engine/dictionary.ts';
import {BUILTIN_ARABIC_SET, BUILTIN_ENGLISH_SET, getTileSetTotals} from '../../engine/tileset.ts';
import {
  LIMITS,
  LOBBY_PRESETS,
  applyPreset,
  canRejectInvalid,
  detectLobbyPreset,
  dictionariesForLocale,
  patchChallenge,
  reconcileDictionary,
  rulesModeOf,
  setJudgeMode,
  setPenalty,
  setRulePoints,
  setRulesMode,
  setScoreless,
  setTimerMode,
  setTimerSeconds,
  setWindowSeconds,
  withDictionary,
  type ChallengePointKey,
  type LobbyPresetId,
  type RulesMode,
} from '../../engine/lobbyRules.ts';
import type {
  ChallengeSettings,
  DictionarySummary,
  DistributionMode,
  LobbyLocalPlayer,
  LobbySettings,
  Member,
  TileSet,
  TileSetSummary,
  TimerSettings,
} from '../../engine/types.ts';
import type {RoomStateSnapshot} from '../../protocol/state.ts';
import {ConfirmDialog} from '../components/ConfirmDialog.tsx';
import {listOfflineDictionaries, listServerDictionaries} from '../dictionaryStore.ts';
import {getTileSet, listTileSets, restoreMissingTileSets} from '../net/tilesetApi.ts';
import {useAppStore} from '../store/appStore.ts';
import {STRINGS} from '../strings.ts';
import {loadCachedTileSets} from '../tileSetCache.ts';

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
    lobbyPreset?: 'tournament' | 'custom';
    challenge?: ChallengeSettings;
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

interface Patch {
  tileSetId?: string;
  tileSet?: TileSet;
  timer?: TimerSettings;
  scorelessTurnLimit?: number;
  distributionMode?: DistributionMode;
  challenge?: ChallengeSettings;
}

// ---------- Options and labels ----------

const TIMER_MODES = ['none', 'chess', 'fixed'] as const;
const SCOPES = ['next_player', 'any_opponent'] as const;

const RULE_LABEL: Record<RulesMode, string> = {
  free: STRINGS.lobby.rulesFree,
  valid_only: STRINGS.lobby.rulesValidOnly,
  challenge: STRINGS.lobby.rulesChallenge,
};

type LobbyTheme = 'amber' | 'emerald';
const LobbyThemeContext = createContext<LobbyTheme>('amber');

const LOBBY_THEME_STYLES: Record<
  LobbyTheme,
  {
    main: string;
    field: string;
    button: string;
    startButton: string;
    moveButton: string;
    summaryBar: string;
    summaryPill: string;
    summaryText: string;
    summarySubtext: string;
    section: string;
    qrCard: string;
    qrFrame: string;
    qrCodeText: string;
    membersCard: string;
    segmentedGroup: string;
    segmentedActive: string;
    syncNotice: string;
    mobileBar: string;
  }
> = {
  emerald: {
    main: 'bg-emerald-50/40',
    field:
      'w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 ' +
      'focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 disabled:bg-slate-100 disabled:text-slate-500',
    button:
      'inline-flex items-center gap-1.5 rounded-lg border border-emerald-900 bg-emerald-800 px-3 py-1.5 ' +
      'text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 cursor-pointer ' +
      'disabled:cursor-not-allowed disabled:opacity-40',
    startButton:
      'w-full min-h-[48px] rounded-lg border border-emerald-950 bg-emerald-900 px-4 py-3 text-sm font-semibold text-white shadow-xs hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-40',
    moveButton:
      'rounded-md border border-emerald-900 bg-emerald-800 p-1.5 text-white disabled:opacity-40',
    summaryBar: 'bg-emerald-500 border border-emerald-200/70',
    summaryPill: 'border border-emerald-200 bg-emerald-50 text-emerald-950',
    summaryText: 'text-emerald-50',
    summarySubtext: 'text-emerald-100',
    section: 'border-emerald-200/70 bg-emerald-100',
    qrCard: 'border-emerald-200/70 bg-emerald-100',
    qrFrame: 'border-emerald-100',
    qrCodeText: 'text-emerald-950',
    membersCard: 'border-emerald-200/70 bg-white',
    segmentedGroup: 'border-emerald-300 bg-slate-100',
    segmentedActive: 'bg-emerald-800 text-white shadow-xs',
    syncNotice: 'bg-emerald-50 text-emerald-950',
    mobileBar: 'border-emerald-200 bg-emerald-50/95',
  },
  amber: {
    main: 'bg-amber-50/40',
    field:
      'w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 ' +
      'focus:border-amber-600 focus:ring-1 focus:ring-amber-600 disabled:bg-slate-100 disabled:text-slate-500',
    button:
      'inline-flex items-center gap-1.5 rounded-lg border border-amber-900 bg-amber-800 px-3 py-1.5 ' +
      'text-xs font-semibold text-white shadow-xs hover:bg-amber-700 cursor-pointer ' +
      'disabled:cursor-not-allowed disabled:opacity-40',
    startButton:
      'w-full min-h-[48px] rounded-lg border border-amber-950 bg-amber-900 px-4 py-3 text-sm font-semibold text-white shadow-xs hover:bg-amber-800 disabled:cursor-not-allowed disabled:opacity-40',
    moveButton:
      'rounded-md border border-amber-900 bg-amber-800 p-1.5 text-white disabled:opacity-40',
    summaryBar: 'bg-amber-600 border border-amber-300/70',
    summaryPill: 'border border-amber-200 bg-amber-50 text-amber-950',
    summaryText: 'text-amber-50',
    summarySubtext: 'text-amber-100',
    section: 'border-amber-200/80 bg-amber-100',
    qrCard: 'border-amber-200/80 bg-amber-100',
    qrFrame: 'border-amber-100',
    qrCodeText: 'text-amber-950',
    membersCard: 'border-amber-200/80 bg-white',
    segmentedGroup: 'border-amber-300 bg-slate-100',
    segmentedActive: 'bg-amber-800 text-white shadow-xs',
    syncNotice: 'bg-amber-50 text-amber-950',
    mobileBar: 'border-amber-200 bg-amber-50/95',
  },
};

// Returns the matching allowed value, or undefined. No casts needed.
function pick<T extends string>(raw: string, allowed: readonly T[]): T | undefined {
  return allowed.find((a) => a === raw);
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

// ---------- Small UI pieces ----------

// Keeps typing local and commits once on blur or Enter.
function DraftInput({
  value,
  onCommit,
  ...rest
}: Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  'value' | 'onChange' | 'onBlur' | 'onFocus' | 'onKeyDown'
> & {
  value: string;
  onCommit: (draft: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      {...rest}
      value={draft ?? value}
      onFocus={() => setDraft(value)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== null && draft !== value) onCommit(draft);
        setDraft(null);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
    />
  );
}

function Segmented<T extends string>({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: T;
  options: {value: T; label: string; disabled?: boolean}[];
  disabled?: boolean;
  onChange: (v: T) => void;
}) {
  const themeStyles = LOBBY_THEME_STYLES[useContext(LobbyThemeContext)];
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={`inline-flex w-fit flex-wrap gap-1 rounded-lg border p-0.5 ${themeStyles.segmentedGroup}`}
    >
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled || o.disabled}
            onClick={() => onChange(o.value)}
            className={`min-h-[32px] rounded-md px-3 text-xs font-bold cursor-pointer transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
              on ? themeStyles.segmentedActive : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function Field({label, children}: {label: string; children: React.ReactNode}) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-bold text-slate-700">{label}</span>
      {children}
    </div>
  );
}

function Section({
  title,
  defaultOpen = true,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const themeStyles = LOBBY_THEME_STYLES[useContext(LobbyThemeContext)];
  return (
    <details
      open={defaultOpen}
      className={`rounded-xl border p-4 shadow-2xs transition-colors ${themeStyles.section}`}
    >
      <summary className="cursor-pointer list-none font-display text-sm font-bold text-slate-900">
        {title}
      </summary>
      <div className="mt-4 flex flex-col gap-4">{children}</div>
    </details>
  );
}

// ---------- Screen ----------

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
          ...(patch.challenge !== undefined ? {challenge: patch.challenge} : {}),
        });
      },
      onSetMemberRole: (memberId, role) => sendIntent({type: 'SET_MEMBER_ROLE', memberId, role}),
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

  const [cachedTileSets] = useState<TileSet[]>(() => loadCachedTileSets());
  const [serverTileSets, setServerTileSets] = useState<TileSetSummary[]>([]);
  const [dictionaryOptions, setDictionaryOptions] = useState<DictionarySummary[]>([]);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [tileSetError, setTileSetError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [newPlayerName, setNewPlayerName] = useState('');
  const [addingLocal, setAddingLocal] = useState(false);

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

  const resolvedMode = resolvedAdapter?.mode ?? null;

  useEffect(() => {
    if (!resolvedMode) return;
    let cancelled = false;
    const loadDicts =
      resolvedMode === 'multi'
        ? listServerDictionaries().catch((): DictionarySummary[] => [
            {
              ...BUILTIN_WESPA_DICTIONARY_META,
              createdAt: 0,
              updatedAt: 0,
              canDelete: false,
            },
          ])
        : listOfflineDictionaries().catch(() => [] as DictionarySummary[]);
    loadDicts.then((list) => {
      if (cancelled) return;
      setDictionaryOptions(list);
    });
    return () => {
      cancelled = true;
    };
  }, [resolvedMode]);

  const tileSetOptions = useMemo(() => {
    const byId = new Map<string, TileSetSummary>();
    for (const builtin of [BUILTIN_ENGLISH_SET, BUILTIN_ARABIC_SET])
      byId.set(builtin.id, toSummary(builtin));
    for (const cached of cachedTileSets) byId.set(cached.id, toSummary(cached));
    for (const srv of serverTileSets) byId.set(srv.id, srv);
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
  const readOnly = !isHost;

  // ---------- Derived state ----------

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
  const canStart = orderedPlayers.length >= 2 && orderedPlayers.length <= LIMITS.maxPlayers;
  const canRemoveLocal = (): boolean => mode === 'multi' || localPlayers.length > 1;

  const currentChallenge = normalizeChallengeSettings(
    lobbySettings.challenge ?? DEFAULT_CHALLENGE_SETTINGS,
  );
  const locale = lobbySettings.tileSet.locale;
  const dictMatches = dictionariesForLocale(dictionaryOptions, locale);
  const rulesMode = rulesModeOf(currentChallenge);
  const canReject = canRejectInvalid(currentChallenge, dictionaryOptions, locale);
  const activePreset: LobbyPresetId = detectLobbyPreset(lobbySettings);
  const presetDescription =
    LOBBY_PRESETS.find((p) => p.id === activePreset)?.description ?? 'Changed from a preset.';
  const chosenTotals = getTileSetTotals(lobbySettings.tileSet);
  const joinUrl = roomCode ? `${window.location.origin}/r/${roomCode}` : '';

  const findLocalTileSet = (id: string): TileSet | undefined =>
    [BUILTIN_ENGLISH_SET, BUILTIN_ARABIC_SET, ...cachedTileSets, lobbySettings.tileSet].find(
      (t) => t.id === id,
    );

  // ---------- Commits: every settings change goes through these ----------

  const commit = (p: Patch) =>
    onUpdateSettings({
      ...(p.tileSet ? {tileSet: p.tileSet} : {}),
      tileSetId: p.tileSetId ?? p.tileSet?.id ?? lobbySettings.tileSet.id,
      timer: p.timer ?? lobbySettings.timer,
      scorelessTurnLimit: p.scorelessTurnLimit ?? lobbySettings.scorelessTurnLimit,
      distributionMode: p.distributionMode ?? lobbySettings.distributionMode ?? 'off',
      challenge: p.challenge ?? currentChallenge,
    });

  const commitTileSet = (ts: TileSet) =>
    commit({
      tileSet: ts,
      challenge: reconcileDictionary(currentChallenge, dictionaryOptions, ts.locale),
    });

  const selectTileSet = async (id: string) => {
    setTileSetError(null);
    const local = findLocalTileSet(id);
    if (local) {
      commitTileSet(local);
      return;
    }
    if (mode === 'multi') {
      // Server-only sets have no full object here, so only the id and the dictionary follow.
      const meta = tileSetOptions.find((t) => t.id === id);
      commit({
        tileSetId: id,
        challenge: meta
          ? reconcileDictionary(currentChallenge, dictionaryOptions, meta.locale)
          : currentChallenge,
      });
      return;
    }
    try {
      commitTileSet(await getTileSet(id));
    } catch {
      setTileSetError('Failed to load selected tile set.');
    }
  };

  const applyLobbyPreset = (p: (typeof LOBBY_PRESETS)[number]) => {
    const patch = applyPreset(p, dictionaryOptions);
    commit({
      tileSetId: patch.tileSetId,
      tileSet: patch.tileSetId ? findLocalTileSet(patch.tileSetId) : undefined,
      timer: patch.timer,
      scorelessTurnLimit: patch.scorelessTurnLimit,
      distributionMode: patch.distributionMode,
      challenge: patch.challenge,
    });
  };

  const pointInput = (key: ChallengePointKey, label: string) => (
    <DraftInput
      type="number"
      min={LIMITS.challengePoints.min}
      max={LIMITS.challengePoints.max}
      aria-label={label}
      disabled={readOnly}
      className="w-20 min-h-[32px] rounded border border-slate-300 bg-white px-2 text-xs font-mono tabular-nums text-slate-900 disabled:bg-slate-100"
      value={String(currentChallenge.rules[key])}
      onCommit={(d) => commit({challenge: setRulePoints(currentChallenge, key, d)})}
    />
  );

  // ---------- Players ----------

  const addLocal = async () => {
    const name = newPlayerName.trim();
    if (!name || totalPlayers >= LIMITS.maxPlayers || addingLocal) return;
    setAddingLocal(true);
    try {
      const res = await onAddLocalPlayer(name);
      if (!res || res.ok) setNewPlayerName('');
    } finally {
      setAddingLocal(false);
    }
  };

  const renameLocal = (playerId: string, original: string, draft: string) => {
    const name = draft.trim();
    if (!onRenameLocalPlayer || !name || name === original) return;
    onRenameLocalPlayer(playerId, name);
  };

  const moveOrder = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= orderedPlayers.length) return;
    const ids = orderedPlayers.map((p) => p.id);
    [ids[idx], ids[target]] = [ids[target], ids[idx]];
    onSetTurnOrder(ids);
  };

  const copyJoinLink = async () => {
    if (!joinUrl) return;
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard can be blocked; the code is still visible.
    }
  };

  const distributionMode = lobbySettings.distributionMode ?? 'off';
  const isFullGame = distributionMode === 'auto';
  const lobbyTheme: LobbyTheme = isFullGame ? 'emerald' : 'amber';
  const themeStyles = LOBBY_THEME_STYLES[lobbyTheme];
  const FIELD = themeStyles.field;
  const BUTTON = themeStyles.button;

  const startButton = (
    <button
      type="button"
      disabled={!canStart || readOnly}
      onClick={onStartGame}
      className={themeStyles.startButton}
    >
      {STRINGS.lobby.startGame}
    </button>
  );

  // ---------- Summary ----------

  const timerText =
    lobbySettings.timer.mode === 'none'
      ? 'No timer'
      : `${lobbySettings.timer.mode === 'chess' ? 'Chess' : 'Fixed'} ${lobbySettings.timer.seconds}s`;
  const judgeText =
    currentChallenge.judgeMode === 'dictionary' ? 'Dictionary judge' : 'Host ruling';
  const distributionSummaryText =
    distributionMode === 'auto'
      ? STRINGS.lobby.summaryFullGame
      : distributionMode === 'manual'
        ? STRINGS.lobby.summaryScoreTrackerRackOn
        : STRINGS.lobby.summaryScoreTrackerRackOff;
  const summary = [
    lobbySettings.tileSet.name,
    timerText,
    RULE_LABEL[rulesMode],
    rulesMode !== 'free' ? judgeText : null,
    distributionSummaryText,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <LobbyThemeContext.Provider value={lobbyTheme}>
    <main
      data-lobby-theme={isFullGame ? 'full-game' : 'score-tracker'}
      className={`mx-auto flex max-w-6xl flex-col gap-5 rounded-2xl px-4 py-6 pb-28 transition-colors sm:px-6 lg:pb-8 ${themeStyles.main}`}
    >
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="font-display text-2xl font-bold text-slate-950">{STRINGS.lobby.title}</h1>
          <span
            className={`rounded-md border px-2.5 py-0.5 text-xs font-bold ${
              mode === 'single'
                ? 'border-amber-400 bg-amber-50 text-amber-950'
                : 'border-emerald-700 bg-emerald-50 text-emerald-950'
            }`}
          >
            {mode === 'single' ? STRINGS.lobby.singleDeviceBadge : STRINGS.lobby.multiDeviceBadge}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {mode === 'single' && onResetLobby && (
            <button type="button" onClick={onResetLobby} className={BUTTON}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset setup
            </button>
          )}
          <button
            type="button"
            onClick={() => (mode === 'multi' ? setConfirmLeave(true) : onExitLobby())}
            className={BUTTON}
          >
            {mode === 'multi' ? STRINGS.lobby.leaveRoom : STRINGS.lobby.backToHome}
          </button>
        </div>
      </header>


      {actionError && (
        <div
          role="alert"
          className="flex items-center justify-between rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm font-medium text-red-900"
        >
          <span>{actionError}</span>
          <button type="button" onClick={onClearError} className={BUTTON}>
            Dismiss
          </button>
        </div>
      )}

      <div
        className={`sticky top-15 lg:top-17 z-20 flex flex-wrap items-center gap-3 rounded-xl p-3 transition-colors ${themeStyles.summaryBar}`}
      >
        <p
          className={`rounded-xl px-4 py-2.5 text-base font-bold ${themeStyles.summaryPill}`}
        >
          {summary}
        </p>
        <span className={`text-xs font-bold ${themeStyles.summaryText}`}>{STRINGS.lobby.lobbyPresetLabel}</span>
        <select
          aria-label={STRINGS.lobby.lobbyPresetLabel}
          value={activePreset}
          disabled={readOnly}
          onChange={(e) => {
            const p = LOBBY_PRESETS.find((x) => x.id === e.target.value);
            if (p) applyLobbyPreset(p);
          }}
          className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-900 disabled:bg-slate-100"
        >
          {LOBBY_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
          {activePreset === 'custom' && (
            <option value="custom" disabled>
              {STRINGS.lobby.presetCustom}
            </option>
          )}
        </select>
        <span className={`text-xs ${themeStyles.summaryText}`}>{presetDescription}</span>
        {readOnly && (
          <span className={`text-xs ${themeStyles.summarySubtext}`}>Only the host can change these settings.</span>
        )}
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-12">
        {/* Left: room, members, players, start */}
        <aside className="flex flex-col gap-4 lg:col-span-5">
          {mode === 'multi' && roomCode && (
            <div
              className={`flex flex-col gap-4 items-center rounded-xl border p-4 shadow-2xs transition-colors sm:flex-row sm:items-center ${themeStyles.qrCard}`}
            >
              <div className={`shrink-0 rounded-lg bg-white p-2 ${themeStyles.qrFrame}`}>
                <QRCodeSVG value={joinUrl} size={112} />
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <span className="text-xs font-semibold text-slate-500">
                  {STRINGS.lobby.roomCodeLabel}
                </span>
                <span className={`font-mono text-3xl font-bold tracking-[0.2em] ${themeStyles.qrCodeText}`}>
                  {roomCode}
                </span>
                <button type="button" onClick={copyJoinLink} className={`${BUTTON} w-fit`}>
                  {copied ? (
                    <>
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      {STRINGS.lobby.copied}
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      {STRINGS.lobby.copyLink}
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          <Section
            title={`${STRINGS.lobby.localPlayersTitle} · ${totalPlayers} / ${LIMITS.maxPlayers}`}
          >
            {orderedPlayers.length === 0 ? (
              <p className="text-sm text-slate-500">No players yet.</p>
            ) : (
              <ol className="flex flex-col gap-2">
                {orderedPlayers.map((p, idx) => {
                  const local = localPlayers.find((lp) => lp.id === p.id);
                  return (
                    <li
                      key={p.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"
                    >
                      <span className="flex min-w-0 items-center gap-2 text-sm font-medium text-slate-900">
                        <span className="font-mono text-xs text-slate-500">{idx + 1}.</span>
                        {local && isHost && onRenameLocalPlayer ? (
                          <DraftInput
                            type="text"
                            maxLength={24}
                            aria-label={`Player ${idx + 1} name`}
                            className="min-h-[32px] w-36 rounded border border-slate-300 bg-white px-2 text-sm"
                            value={local.name}
                            onCommit={(d) => renameLocal(local.id, local.name, d)}
                          />
                        ) : (
                          <bdi className="truncate">{p.name}</bdi>
                        )}
                        {mode === 'multi' && p.isLocal && (
                          <span className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                            Local
                          </span>
                        )}
                      </span>

                      {isHost && (
                        <span className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveOrder(idx, -1)}
                            aria-label={`Move ${p.name} up`}
                            className={themeStyles.moveButton}
                          >
                            <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === orderedPlayers.length - 1}
                            onClick={() => moveOrder(idx, 1)}
                            aria-label={`Move ${p.name} down`}
                            className={themeStyles.moveButton}
                          >
                            <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          {local && canRemoveLocal() && (
                            <button
                              type="button"
                              onClick={() => onRemoveLocalPlayer(local.id)}
                              aria-label={`Remove ${local.name}`}
                              className="rounded-md border border-slate-400 bg-white p-1.5 text-slate-700 hover:border-red-500 hover:text-red-700"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}

            {isHost && (
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    maxLength={24}
                    value={newPlayerName}
                    disabled={totalPlayers >= LIMITS.maxPlayers}
                    onChange={(e) => setNewPlayerName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void addLocal();
                      }
                    }}
                    placeholder={
                      totalPlayers >= LIMITS.maxPlayers
                        ? `${LIMITS.maxPlayers} / ${LIMITS.maxPlayers} players maximum reached`
                        : STRINGS.lobby.localPlayerPlaceholder
                    }
                    aria-label="New player name"
                    className={`${FIELD} min-h-[40px]`}
                  />
                  <button
                    type="button"
                    disabled={
                      totalPlayers >= LIMITS.maxPlayers || !newPlayerName.trim() || addingLocal
                    }
                    onClick={() => void addLocal()}
                    className={`${BUTTON} shrink-0 whitespace-nowrap`}
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    {STRINGS.lobby.addLocalPlayer}
                  </button>
                </div>
                {orderedPlayers.length >= 2 && isHost && (
                  <button
                    type="button"
                    onClick={() => onSetTurnOrder(shuffleIds(orderedPlayers.map((p) => p.id)))}
                    className={`${BUTTON} w-fit`}
                  >
                    <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
                    {STRINGS.lobby.randomizeOrder}
                  </button>
                )}
              </div>
            )}

            <div className="hidden flex-col gap-2 lg:flex">
              {isHost && orderedPlayers.length < 2 && (
                <p className="text-xs font-medium text-amber-800">{STRINGS.lobby.needPlayers}</p>
              )}
              {isHost ? (
                startButton
              ) : (
                <p className="text-sm text-slate-600">{STRINGS.lobby.waitingForHost}</p>
              )}
            </div>
          </Section>

          {mode === 'multi' && (
            <div className={`overflow-hidden rounded-xl border shadow-2xs ${themeStyles.membersCard}`}>
              <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                <h2 className="font-display text-sm font-bold text-slate-900">
                  {STRINGS.lobby.membersTitle}
                </h2>
                <span className="text-xs tabular-nums text-slate-500">
                  {members.length}
                  {spectatorsCount > 0 ? ` · ${spectatorsCount} spectators` : ''}
                </span>
              </div>
              <ul className="divide-y divide-slate-100">
                {members.map((m) => (
                  <li
                    key={m.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                        <bdi className="truncate">{m.name}</bdi>
                        {m.id === me.memberId && (
                          <span className="text-xs font-normal text-slate-500">(you)</span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500">
                        {m.isHost ? 'Creator · ' : ''}
                        {m.role === 'player' ? 'Player' : 'Spectator'}
                        {!m.connected ? ' · Offline' : ''}
                      </div>
                    </div>
                    {isHost && (Boolean(onSetMemberRole) || m.id !== me.memberId) && (
                      <div className="flex flex-wrap gap-1.5">
                        {onSetMemberRole && (
                          <button
                            type="button"
                            onClick={() =>
                              onSetMemberRole(m.id, m.role === 'player' ? 'spectator' : 'player')
                            }
                            className={BUTTON}
                          >
                            Make {m.role === 'player' ? 'Spectator' : 'Player'}
                          </button>
                        )}
                        {m.id !== me.memberId && onTransferHost && (
                          <button
                            type="button"
                            onClick={() => onTransferHost(m.id)}
                            className={BUTTON}
                          >
                            Make Host
                          </button>
                        )}
                        {m.id !== me.memberId && onKickMember && (
                          <button
                            type="button"
                            onClick={() => onKickMember(m.id)}
                            className="rounded-lg border border-red-600 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                          >
                            Kick
                          </button>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              {isHost && (
                <div className="border-t border-slate-100 bg-slate-50 px-4 py-2 text-[11px] text-slate-500">
                  {STRINGS.host.tokenLossNote}
                </div>
              )}
            </div>
          )}
        </aside>

        {/* Right: settings */}
        <section className="flex flex-col gap-4 lg:col-span-7">
          <Section title={STRINGS.lobby.gameBasicsTitle}>
            <Field label={STRINGS.lobby.tileSetLabel}>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label={STRINGS.lobby.tileSetLabel}
                  value={lobbySettings.tileSet.id}
                  disabled={readOnly}
                  onChange={(e) => void selectTileSet(e.target.value)}
                  className={`${FIELD} min-h-[42px] flex-1`}
                >
                  {!tileSetOptions.some((t) => t.id === lobbySettings.tileSet.id) && (
                    <option value={lobbySettings.tileSet.id}>{lobbySettings.tileSet.name}</option>
                  )}
                  {tileSetOptions.map((ts) => (
                    <option key={ts.id} value={ts.id}>
                      {ts.name} ({ts.locale} · {ts.direction.toUpperCase()} · {ts.tileCount} tiles)
                    </option>
                  ))}
                </select>
                {inRouter ? (
                  <Link to="/tilesets" className={BUTTON}>
                    Manage tile sets
                  </Link>
                ) : (
                  <a href="/tilesets" className={BUTTON}>
                    Manage tile sets
                  </a>
                )}
              </div>
              <span className="text-[11px] text-slate-500">
                {chosenTotals.tileCount} tiles · {chosenTotals.totalPoints} pts
              </span>
            </Field>
            {tileSetError && <p className="text-xs font-medium text-red-700">{tileSetError}</p>}
            {syncNotice && (
              <div
                role="status"
                className={`flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-xs ${themeStyles.syncNotice}`}
              >
                <span>{syncNotice}</span>
                <button type="button" onClick={() => setSyncNotice(null)} className={BUTTON}>
                  Dismiss
                </button>
              </div>
            )}

            <Field label={STRINGS.lobby.timerLabel}>
              <Segmented
                label={STRINGS.lobby.timerLabel}
                value={lobbySettings.timer.mode}
                disabled={readOnly}
                options={TIMER_MODES.map((m) => ({
                  value: m,
                  label:
                    m === 'none'
                      ? (<AlarmClockOff className="w-4 h-4"/>)
                      : m === 'chess'
                        ? (<ChessPawn className="w-4 h-4"/>)
                        : (<Timer className="w-4 h-4"/>),
                }))}
                onChange={(m) => commit({timer: setTimerMode(lobbySettings.timer, m)})}
              />
            </Field>
            <span className="text-slate-800 text-sm italic">
              {TIMER_MODES.map((m) => {
                if (m !== lobbySettings.timer.mode) return null;
                return m === 'none'
                ? STRINGS.lobby.timerNone
                : m === 'chess'
                  ? STRINGS.lobby.timerChess
                  : STRINGS.lobby.timerFixed;
              })}
            </span>

            {lobbySettings.timer.mode !== 'none' && (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={STRINGS.lobby.secondsLabel}>
                  <DraftInput
                    type="number"
                    min={LIMITS.seconds.min}
                    max={LIMITS.seconds.max}
                    aria-label={STRINGS.lobby.secondsLabel}
                    className={`${FIELD} tabular-nums`}
                    value={String(lobbySettings.timer.seconds)}
                    disabled={readOnly}
                    onCommit={(d) => commit({timer: setTimerSeconds(lobbySettings.timer, d)})}
                  />
                </Field>
                <Field label={STRINGS.lobby.penaltyLabel}>
                  <DraftInput
                    type="number"
                    min={LIMITS.penaltyPerMinute.min}
                    max={LIMITS.penaltyPerMinute.max}
                    aria-label={STRINGS.lobby.penaltyLabel}
                    className={`${FIELD} tabular-nums`}
                    value={String(lobbySettings.timer.penaltyPerMinute)}
                    disabled={readOnly}
                    onCommit={(d) => commit({timer: setPenalty(lobbySettings.timer, d)})}
                  />
                </Field>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-2">
                <Field label={STRINGS.lobby.distributionLabel}>
                  <Segmented
                    label={STRINGS.lobby.distributionLabel}
                    value={isFullGame ? 'full_game' : 'score_tracker'}
                    disabled={readOnly}
                    options={[
                      {value: 'score_tracker', label: STRINGS.lobby.modeScoreTracker},
                      {value: 'full_game', label: STRINGS.lobby.modeFullGame},
                    ]}
                    onChange={(nextMode) => {
                      if (nextMode === 'full_game') {
                        if (distributionMode !== 'auto') commit({distributionMode: 'auto'});
                      } else if (distributionMode === 'auto') {
                        commit({distributionMode: 'off'});
                      }
                    }}
                  />
                </Field>
                {!isFullGame && (
                  <Field label={STRINGS.lobby.rackToggleLabel}>
                    <Segmented
                      label={STRINGS.lobby.rackToggleLabel}
                      value={distributionMode === 'manual' ? 'manual' : 'off'}
                      disabled={readOnly}
                      options={[
                        {value: 'off', label: STRINGS.lobby.rackOff},
                        {value: 'manual', label: STRINGS.lobby.rackOn},
                      ]}
                      onChange={(nextRack) => commit({distributionMode: nextRack})}
                    />
                  </Field>
                )}
              </div>
              <Field label={STRINGS.lobby.scorelessLabel}>
                <DraftInput
                  type="number"
                  min={LIMITS.scorelessTurnLimit.min}
                  max={LIMITS.scorelessTurnLimit.max}
                  aria-label={STRINGS.lobby.scorelessLabel}
                  className={`${FIELD} tabular-nums`}
                  value={String(lobbySettings.scorelessTurnLimit)}
                  disabled={readOnly}
                  onCommit={(d) =>
                    commit({scorelessTurnLimit: setScoreless(lobbySettings.scorelessTurnLimit, d)})
                  }
                />
              </Field>
            </div>
          </Section>

          <Section title={STRINGS.lobby.challengeSectionTitle}>
          <Field label={STRINGS.lobby.rulesModeLabel}>
          <Segmented
          label={STRINGS.lobby.rulesModeLabel}
          value={rulesMode}
          disabled={readOnly}
          options={[
            {value: 'valid_only', label: RULE_LABEL.valid_only, disabled: !canReject},
          {value: 'challenge', label: RULE_LABEL.challenge},
          ]}
          onChange={(m: RulesMode) =>
            commit({challenge: setRulesMode(currentChallenge, m, dictionaryOptions, locale)})
          }
          />
          </Field>

          {rulesMode === 'valid_only' && (
            <>
            <p className="text-xs text-slate-600">{STRINGS.lobby.strictRejectHelp}</p>

            <Field label={STRINGS.lobby.dictionaryLabel}>
            <select
            aria-label={STRINGS.lobby.dictionaryLabel}
            value={currentChallenge.dictionaryId ?? dictMatches[0]?.id ?? ''}
            disabled={readOnly || dictMatches.length === 0}
            onChange={(e) => {
              const d = dictionaryOptions.find((x) => x.id === e.target.value);
              if (d) commit({challenge: withDictionary(currentChallenge, d)});
            }}
            className={FIELD}
            >
            {dictMatches.map((d) => (
              <option key={d.id} value={d.id}>
              {d.name} ({d.wordCount.toLocaleString()} words)
              </option>
            ))}
            </select>
            </Field>
            </>
          )}

          {rulesMode === 'challenge' && (
            <>
            <div className="grid gap-3 sm:grid-cols-2">
            <Field label={STRINGS.lobby.judgeModeLabel}>
            <Segmented
            label={STRINGS.lobby.judgeModeLabel}
            value={currentChallenge.judgeMode}
            disabled={readOnly}
            options={[
              {
                value: 'dictionary',
                label: STRINGS.lobby.judgeOn,
                disabled: dictMatches.length === 0,
              },
              {value: 'manual', label: STRINGS.lobby.judgeOff},
            ]}
            onChange={(j) =>
              commit({
                challenge: setJudgeMode(currentChallenge, j, dictionaryOptions, locale),
              })
            }
            />
            </Field>

            {currentChallenge.judgeMode === 'dictionary' && (
              <Field label={STRINGS.lobby.dictionaryLabel}>
              <select
              aria-label={STRINGS.lobby.dictionaryLabel}
              value={currentChallenge.dictionaryId ?? dictMatches[0]?.id ?? ''}
              disabled={readOnly || dictMatches.length === 0}
              onChange={(e) => {
                const d = dictionaryOptions.find((x) => x.id === e.target.value);
                if (d) commit({challenge: withDictionary(currentChallenge, d)});
              }}
              className={FIELD}
              >
              {dictMatches.map((d) => (
                <option key={d.id} value={d.id}>
                {d.name} ({d.wordCount.toLocaleString()} words)
                </option>
              ))}
              </select>
              </Field>
            )}
            </div>

            {dictMatches.length === 0 && (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-950">
              {STRINGS.lobby.noMatchingDictWarning}
              </p>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
            <Field label={STRINGS.lobby.challengerScopeLabel}>
            <select
            aria-label={STRINGS.lobby.challengerScopeLabel}
            value={currentChallenge.challengerScope}
            disabled={readOnly}
            onChange={(e) => {
              const s = pick(e.target.value, SCOPES);
              if (s)
                commit({
                  challenge: patchChallenge(currentChallenge, {challengerScope: s}),
                });
            }}
            className={FIELD}
            >
            <option value="next_player">{STRINGS.lobby.challengerNextPlayer}</option>
            <option value="any_opponent">{STRINGS.lobby.challengerAnyOpponent}</option>
            </select>
            </Field>

            <Field label={STRINGS.lobby.windowModeLabel}>
            <Segmented
            label={STRINGS.lobby.windowModeLabel}
            value={currentChallenge.windowMode}
            disabled={readOnly}
            options={[
              {value: 'action', label: STRINGS.lobby.windowAction},
              {value: 'countdown', label: STRINGS.lobby.windowCountdown},
            ]}
            onChange={(w) =>
              commit({challenge: patchChallenge(currentChallenge, {windowMode: w})})
            }
            />
            </Field>
            </div>

            <p className="text-xs text-slate-600">
            {currentChallenge.windowMode === 'action'
              ? STRINGS.lobby.windowActionHelp
              : STRINGS.lobby.windowCountdownHelp}
              </p>

              {currentChallenge.windowMode === 'countdown' && (
                <Field label={STRINGS.lobby.windowSecondsLabel}>
                <DraftInput
                type="number"
                min={LIMITS.windowSeconds.min}
                max={LIMITS.windowSeconds.max}
                aria-label={STRINGS.lobby.windowSecondsLabel}
                className={`${FIELD} tabular-nums`}
                value={String(currentChallenge.windowSeconds)}
                disabled={readOnly}
                onCommit={(d) => commit({challenge: setWindowSeconds(currentChallenge, d)})}
                />
                </Field>
              )}
              </>
          )}
          </Section>
        </section>
      </div>

      {/* Phone: start bar stays in reach */}
      {isHost && (
        <div
          className={`fixed inset-x-0 bottom-0 z-10 flex items-center justify-between gap-3 border-t px-4 py-3 backdrop-blur lg:hidden ${themeStyles.mobileBar}`}
        >
          <span className="text-xs text-slate-600">
            {totalPlayers} players ·{' '}
            {LOBBY_PRESETS.find((p) => p.id === activePreset)?.label ?? STRINGS.lobby.presetCustom}
          </span>
          <div className="w-44">{startButton}</div>
        </div>
      )}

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
    </LobbyThemeContext.Provider>
  );
};
