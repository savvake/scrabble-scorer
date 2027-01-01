import React, {createContext, useContext, useEffect, useMemo, useState} from 'react';
import {Link, useInRouterContext, useNavigate} from 'react-router-dom';
import {
  House,
  AlarmClockOff,
  ArrowDown,
  ArrowUp,
  Ban,
  BookOpen,
  Check,
  ChessPawn,
  Flame,
  Numbers,
  Copy,
  Gamepad2,
  Hourglass,
  Layers,
  Minus,
  Plus,
  QrCode,
  RotateCcw,
  Settings,
  Scroll,
  ShieldCheck,
  ShieldOff,
  Shuffle,
  Swords,
  Timer,
  Trash2,
  UserCheck,
  Users,
  Zap,
} from 'lucide-react';
import {QRCodeSVG} from 'qrcode.react';
import {DEFAULT_CHALLENGE_SETTINGS, normalizeChallengeSettings} from '../../engine/dictionary.ts';
import {BUILTIN_ARABIC_SET, BUILTIN_ENGLISH_SET, getTileSetTotals} from '../../engine/tileset.ts';
import {
  LIMITS,
  LOBBY_PRESETS,
  applyPreset,
  canRejectInvalid,
  detectLobbyPreset,
  dictionariesForLocale,
  patchChallenge,
  toggleChallengeTurnBurn,
  reconcileDictionary,
  rulesModeOf,
  selectDictionary,
  setJudgeMode,
  setMaxOvertimeSeconds,
  setPenalty,
  setScoreless,
  setRulesMode,
  setTimerMode,
  setTimerSeconds,
  setWindowSeconds,
  toggleRulePerWord,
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
import {Popup} from '../components/Popup.tsx';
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
    overtimeWarning?: 'none' | 'anyone' | 'everyone';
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
  overtimeWarning?: 'none' | 'anyone' | 'everyone';
  distributionMode?: DistributionMode;
  challenge?: ChallengeSettings;
}

type LobbyModalId = 'tileset' | 'dictionary' | 'timer' | 'rules' | 'members' | 'misc' | null;

// ---------- Options and labels ----------

const DEFAULT_PENALTY_PER_MINUTE = 10;
const TIMER_MODES = ['none', 'chess', 'fixed'] as const;
const RULES_MODES = ['free', 'valid_only', 'challenge'] as const;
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
    topPanel: string;
    distTile: string;
    distIconBtn: string;
    presetBox: string;
    paletteGroup: string;
    paletteIconBtn: string;
    paletteTextBtn: string;
    card: string;
    segmentedGroup: string;
    segmentedActive: string;
    syncNotice: string;
  }
> = {
  emerald: {
    main: 'bg-emerald-50/60',
    field:
      'w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 ' +
      'focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 disabled:bg-slate-100 disabled:text-slate-500',
    button:
      'inline-flex items-center gap-1.5 rounded-lg border border-emerald-900 bg-emerald-800 px-3 py-1.5 ' +
      'text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 cursor-pointer ' +
      'disabled:cursor-not-allowed disabled:opacity-40',
    startButton:
      'w-full min-h-[44px] rounded-xl border border-emerald-950 bg-emerald-900 px-4 py-2.5 text-sm font-bold text-white shadow-xs hover:bg-emerald-800 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40',
    moveButton:
      'rounded-md border border-emerald-900 bg-emerald-800 p-1.5 text-white cursor-pointer disabled:cursor-not-allowed disabled:opacity-40',
    topPanel: 'border-emerald-300 bg-emerald-100/90',
    distTile: 'border-emerald-900 bg-emerald-800 text-white shadow-sm',
    distIconBtn: 'bg-emerald-950/60 text-emerald-100 border-emerald-700 hover:bg-emerald-700',
    presetBox: 'border-emerald-300/90 bg-white/85',
    paletteGroup: 'border-emerald-200 bg-emerald-50/70 text-slate-900',
    paletteIconBtn: 'border-emerald-300 bg-emerald-700 text-emerald-100 hover:text-emerald-800 hover:bg-emerald-400',
    paletteTextBtn: 'hover:bg-emerald-100/70 text-slate-900',
    card: 'border-emerald-200/80 bg-white',
    segmentedGroup: 'border-emerald-300 bg-slate-100',
    segmentedActive: 'bg-emerald-800 text-white shadow-xs',
    syncNotice: 'bg-emerald-50 text-emerald-950',
  },
  amber: {
    main: 'bg-amber-50/70',
    field:
      'w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 ' +
      'focus:border-amber-600 focus:ring-1 focus:ring-amber-600 disabled:bg-slate-100 disabled:text-slate-500',
    button:
      'inline-flex items-center gap-1.5 rounded-lg border border-amber-900 bg-amber-800 px-3 py-1.5 ' +
      'text-xs font-semibold text-white shadow-xs hover:bg-amber-700 cursor-pointer ' +
      'disabled:cursor-not-allowed disabled:opacity-40',
    startButton:
      'w-full min-h-[44px] rounded-xl border border-amber-950 bg-amber-900 px-4 py-2.5 text-sm font-bold text-white shadow-xs hover:bg-amber-800 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40',
    moveButton:
      'rounded-md border border-amber-900 bg-amber-800 p-1.5 text-white cursor-pointer disabled:cursor-not-allowed disabled:opacity-40',
    topPanel: 'border-amber-300 bg-amber-100/90',
    distTile: 'border-amber-900 bg-amber-800 text-white shadow-sm',
    distIconBtn: 'bg-amber-950/60 text-amber-100 border-amber-700 hover:bg-amber-700',
    presetBox: 'border-amber-300/90 bg-white/85',
    paletteGroup: 'border-amber-200 bg-amber-50/70 text-slate-900',
    paletteIconBtn: 'border-amber-300 bg-amber-700 text-amber-100 hover:text-amber-700 hover:bg-amber-400',
    paletteTextBtn: 'hover:bg-amber-100/70 text-slate-900',
    card: 'border-amber-200/80 bg-white',
    segmentedGroup: 'border-amber-300 bg-slate-100',
    segmentedActive: 'bg-amber-800 text-white shadow-xs',
    syncNotice: 'bg-amber-50 text-amber-950',
  },
};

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
  options: {value: T; label: React.ReactNode; disabled?: boolean}[];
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

// ---------- Screen ----------

const NavigateToHome: React.FC = () => {
  const navigate = useNavigate();
  useEffect(() => {
    navigate('/', {replace: true});
  }, [navigate]);
  return null;
};

export const LobbyScreen: React.FC<LobbyScreenProps> = ({snapshot, adapter}) => {
  const {sendIntent, leaveRoom, actionError: storeError, clearActionError} = useAppStore();
  const inRouter = useInRouterContext();
  const [shouldGoHome, setShouldGoHome] = useState(false);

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
          overtimeWarning: patch.overtimeWarning,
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
      onExitLobby: () => {
        void leaveRoom().then(() => setShouldGoHome(true));
      },
    };
  }, [adapter, snapshot, storeError, clearActionError, sendIntent, leaveRoom]);

  const [cachedTileSets] = useState<TileSet[]>(() => loadCachedTileSets());
  const [serverTileSets, setServerTileSets] = useState<TileSetSummary[]>([]);
  const [dictionaryOptions, setDictionaryOptions] = useState<DictionarySummary[]>([]);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [tileSetError, setTileSetError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [lastNonZeroPenalty, setLastNonZeroPenalty] = useState<number | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [newPlayerName, setNewPlayerName] = useState('');
  const [addingLocal, setAddingLocal] = useState(false);
  const [activeModal, setActiveModal] = useState<LobbyModalId>(null);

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
        ? listServerDictionaries().catch(() => [] as DictionarySummary[])
        : listOfflineDictionaries().catch(() => [] as DictionarySummary[]);
    loadDicts.then((list) => {
      if (cancelled) return;
      setDictionaryOptions(list);
    });
    return () => {
      cancelled = true;
    };
  }, [resolvedMode]);

  const currentPenaltyPerMinute = resolvedAdapter?.lobbySettings.timer.penaltyPerMinute ?? 0;
  if (currentPenaltyPerMinute > 0 && lastNonZeroPenalty !== currentPenaltyPerMinute) {
    setLastNonZeroPenalty(currentPenaltyPerMinute);
  }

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
    LOBBY_PRESETS.find((p) => p.id === activePreset)?.description ?? 'Modified from preset.';
  const chosenTotals = getTileSetTotals(lobbySettings.tileSet);
  const joinUrl = roomCode ? `${window.location.origin}/r/${roomCode}` : '';

  const activeDictionary =
    currentChallenge.judgeMode === 'dictionary'
      ? (dictMatches.find((d) => d.id === currentChallenge.dictionaryId) ??
        currentChallenge.dictionaryMeta)
      : undefined;

  const findLocalTileSet = (id: string): TileSet | undefined =>
    [BUILTIN_ENGLISH_SET, BUILTIN_ARABIC_SET, ...cachedTileSets, lobbySettings.tileSet].find(
      (t) => t.id === id,
    );

  // ---------- Commits ----------

  const commit = (p: Patch) =>
    onUpdateSettings({
      ...(p.tileSet ? {tileSet: p.tileSet} : {}),
      tileSetId: p.tileSetId ?? p.tileSet?.id ?? lobbySettings.tileSet.id,
      timer: p.timer ?? lobbySettings.timer,
      scorelessTurnLimit: p.scorelessTurnLimit ?? lobbySettings.scorelessTurnLimit,
      overtimeWarning: p.overtimeWarning ?? lobbySettings.overtimeWarning ?? 'none',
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
    const patch = applyPreset(p, dictionaryOptions, locale, currentChallenge);
    commit({
      timer: patch.timer,
      overtimeWarning: patch.overtimeWarning,
      scorelessTurnLimit: patch.scorelessTurnLimit,
      challenge: patch.challenge,
    });
  };

  const cycleTimerMode = () => {
    const idx = TIMER_MODES.indexOf(lobbySettings.timer.mode);
    const next = TIMER_MODES[(idx + 1) % TIMER_MODES.length]!;
    let nextTimer = setTimerMode(lobbySettings.timer, next);
    const currentPenalty = lobbySettings.timer.penaltyPerMinute;
    if (next === 'none') {
      if (currentPenalty > 0) {
        setLastNonZeroPenalty(currentPenalty);
        nextTimer = setPenalty(nextTimer, '0');
      }
    } else if (lobbySettings.timer.mode === 'none') {
      const restore = lastNonZeroPenalty ?? DEFAULT_PENALTY_PER_MINUTE;
      nextTimer = setPenalty(nextTimer, String(restore));
    }
    commit({timer: nextTimer});
  };

  const cycleRulesMode = () => {
    const order: readonly RulesMode[] = canReject ? RULES_MODES : ['free', 'challenge'];
    const idx = order.indexOf(rulesMode);
    const next = order[(idx + 1) % order.length]!;
    commit({challenge: setRulesMode(currentChallenge, next, dictionaryOptions, locale)});
  };

  const toggleTurnBurn = () => {
    commit({challenge: toggleChallengeTurnBurn(currentChallenge)});
  };

  const togglePenalty = () => {
    const current = lobbySettings.timer.penaltyPerMinute;
    if (current > 0) {
      setLastNonZeroPenalty(current);
      commit({timer: setPenalty(lobbySettings.timer, '0')});
    } else {
      const restore = lastNonZeroPenalty ?? DEFAULT_PENALTY_PER_MINUTE;
      commit({timer: setPenalty(lobbySettings.timer, String(restore))});
    }
  };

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

  const copyRoomCode = async () => {
    if (!roomCode) return;
    try {
      await navigator.clipboard.writeText(roomCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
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

  const timerPaletteTop =
    lobbySettings.timer.mode === 'none'
      ? STRINGS.lobby.timerOffShort
      : `${lobbySettings.timer.mode === 'chess' ? STRINGS.lobby.timerChessShort : STRINGS.lobby.timerFixedShort}`;
  const timerMinutes = Number((lobbySettings.timer.seconds / 60).toFixed(1));
  const timerPaletteDesc =
    lobbySettings.timer.mode === 'none'
      ? 'Untimed'
      : `Timer: ${lobbySettings.timer.seconds}s (${timerMinutes}m)`;
  const penaltyPaletteTop =
    lobbySettings.timer.penaltyPerMinute > 0
      ? `-${lobbySettings.timer.penaltyPerMinute} pts/m`
      : 'No penalty';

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

  const membersCardBody = (
    <>
      <div className="flex items-center justify-between border-b border-slate-100 px-3.5 py-2.5 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          {joinUrl && (
            <div className="shrink-0 rounded-md border border-slate-200 bg-white p-1">
              <QRCodeSVG value={joinUrl} size={56} />
            </div>
          )}
          <div className="min-w-0">
            <span className="block text-[10px] font-semibold text-slate-500">
              {STRINGS.lobby.roomCodeLabel}
            </span>
            <div className="flex items-center gap-1.5">
              <span className="font-mono text-xl font-bold tracking-[0.18em] text-slate-950">
                {roomCode}
              </span>
              <button
                type="button"
                onClick={copyRoomCode}
                aria-label={copiedCode ? STRINGS.lobby.codeCopied : STRINGS.lobby.copyCode}
                title={copiedCode ? STRINGS.lobby.codeCopied : STRINGS.lobby.copyCode}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                {copiedCode ? (
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>
        </div>
        <button type="button" onClick={copyJoinLink} className={BUTTON}>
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

      <div className="flex items-center justify-between border-b border-slate-100 px-3.5 py-2 shrink-0">
        <h2 className="font-display text-xs font-bold text-slate-900">
          {STRINGS.lobby.membersTitle}
        </h2>
        <span className="text-xs tabular-nums text-slate-500">
          {members.length}
          {spectatorsCount > 0 ? ` · ${spectatorsCount} spectators` : ''}
        </span>
      </div>

      <ul className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100">
        {members.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                <bdi className="truncate">{m.name}</bdi>
                {m.id === me.memberId && (
                  <span className="text-[11px] font-normal text-slate-500">(you)</span>
                )}
              </div>
              <div className="text-[11px] text-slate-500">
                {m.isHost ? 'Creator · ' : ''}
                {m.role === 'player' ? 'Player' : 'Spectator'}
                {!m.connected ? ' · Offline' : ''}
              </div>
            </div>
            {isHost && (Boolean(onSetMemberRole) || m.id !== me.memberId) && (
              <div className="flex flex-wrap gap-1">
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
                  <button type="button" onClick={() => onTransferHost(m.id)} className={BUTTON}>
                    Make Host
                  </button>
                )}
                {m.id !== me.memberId && onKickMember && (
                  <button
                    type="button"
                    onClick={() => onKickMember(m.id)}
                    className="rounded-lg border border-red-600 bg-white px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-50 cursor-pointer"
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
        <div className="shrink-0 border-t border-slate-100 bg-slate-50 px-3.5 py-2 text-[11px] text-slate-500">
          {STRINGS.host.tokenLossNote}
        </div>
      )}
    </>
  );

  const presetCell = ({
    icon,
    iconLabel,
    onIcon,
    iconDisabled,
    top,
    desc,
    onText,
    textLabel,
    className,
    dim,
    off,
  }: {
    icon: React.ReactNode;
    iconLabel: string;
    onIcon?: () => void;
    iconDisabled?: boolean;
    top: string;
    desc: React.ReactNode;
    onText: () => void;
    textLabel?: string;
    className?: string;
    dim?: boolean;
    off?: boolean;
  }) => {
    const greyed = Boolean(dim || off);
    return (
      <div
        className={`flex min-w-0 flex-col items-stretch overflow-hidden rounded-xl border ${
          greyed ? 'border-slate-200 bg-slate-100 text-slate-400' : themeStyles.paletteGroup
        } ${className ?? ''}`}
      >
        {onIcon ? (
          <button
            type="button"
            aria-label={iconLabel}
            disabled={readOnly || dim || iconDisabled}
            onClick={onIcon}
            className={`flex items-center justify-center border-b py-2 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${
              greyed
                ? `border-slate-200 ${dim ? '' : 'hover:bg-slate-200/60'}`
                : themeStyles.paletteIconBtn
            }`}
          >
            {icon}
          </button>
        ) : (
          <span
            className={`flex items-center justify-center border-b py-1 ${
              greyed ? 'border-slate-200' : ''
            }`}
          >
            {icon}
          </span>
        )}
        <button
          type="button"
          aria-label={textLabel}
          disabled={dim}
          onClick={onText}
          className={`flex min-w-0 flex-col px-1 py-1 text-center leading-tight cursor-pointer disabled:cursor-not-allowed ${
            dim ? '' : greyed ? 'hover:bg-slate-200/60' : themeStyles.paletteTextBtn
          }`}
        >
          <span className="truncate text-[10px] font-bold">{top}</span>{' '}
          <span
            className={`whitespace-normal line-clamp-2 text-[8px] italic ${greyed ? 'text-slate-400' : 'text-slate-600'}`}
          >
            {desc}
          </span>
        </button>
      </div>
    );
  };

  return (
    <LobbyThemeContext.Provider value={lobbyTheme}>
      {inRouter && shouldGoHome && <NavigateToHome />}
      <main
        data-lobby-theme={isFullGame ? 'full-game' : 'score-tracker'}
        className={`mx-auto flex h-full w-full max-w-6xl flex-col gap-2.5 overflow-hidden px-3 py-3 sm:px-5 sm:py-4 transition-colors ${themeStyles.main}`}
      >
        {/* Top Header */}
        <header className="shrink-0 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-lg sm:text-xl font-bold text-slate-950">
              {STRINGS.lobby.title}
            </h1>
            <span
              className={`rounded-md border px-2 py-0.5 text-[9px] font-bold ${
                mode === 'single'
                  ? 'border-amber-400 bg-amber-50 text-amber-950'
                  : 'border-emerald-700 bg-emerald-50 text-emerald-950'
              }`}
            >
              {mode === 'single' ? STRINGS.lobby.singleDeviceBadge : STRINGS.lobby.multiDeviceBadge}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {mode === 'single' && onResetLobby && (
              <button type="button" onClick={onResetLobby} className={BUTTON}>
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={() => (mode === 'multi' ? setConfirmLeave(true) : onExitLobby())}
              className={BUTTON}
            >
              <House className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">
                {mode === 'multi' ? STRINGS.lobby.leaveRoom : STRINGS.lobby.backToHome}
              </span>
            </button>
          </div>
        </header>

        {actionError && (
          <div
            role="alert"
            className="shrink-0 flex items-center justify-between rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-900"
          >
            <span>{actionError}</span>
            <button type="button" onClick={onClearError} className={BUTTON}>
              Dismiss
            </button>
          </div>
        )}

        {/* Top hub: game switch and combined tile set / dictionary palette. Not preset-affected. */}
        <section
          aria-label={STRINGS.lobby.settingsTitle}
          className={`shrink-0 flex flex-wrap items-stretch justify-center items-center gap-2 transition-colors`}
        >
          {/* Distribution tile (unchanged) */}
          <div
            className={`inline-flex items-center gap-2 rounded-xl border-2 px-1.5 transition-colors ${themeStyles.distTile}`}
          >
            <button
              type="button"
              disabled={readOnly}
              onClick={() => commit({distributionMode: isFullGame ? 'off' : 'auto'})}
              aria-label={`Toggle mode: currently ${
                isFullGame ? STRINGS.lobby.modeFullGame : STRINGS.lobby.modeScoreTracker
              }`}
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${themeStyles.distIconBtn}`}
            >
              {isFullGame ? (
                <Gamepad2 className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Scroll className="h-5 w-5" aria-hidden="true" />
              )}
            </button>
            <div className="flex flex-col justify-center leading-tight">
              {isFullGame ? (
                <span className="text-xs font-extrabold">{STRINGS.lobby.modeFullGame}</span>
              ) : (
                <>
                  <span className="text-xs font-extrabold">{STRINGS.lobby.modeScoreTracker}</span>
                  <label className="mt-0.5 inline-flex items-center gap-1.5 text-[11px] font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      className="h-3.5 w-3.5 accent-amber-800"
                      checked={distributionMode === 'manual'}
                      disabled={readOnly}
                      onChange={(e) =>
                        commit({distributionMode: e.target.checked ? 'manual' : 'off'})
                      }
                    />
                    <span>{STRINGS.lobby.withRackLabel}</span>
                  </label>
                </>
              )}
            </div>
          </div>

          {/* Combined palette: top line opens the tile set, bottom line opens the dictionary */}
          <div
            className={`inline-flex min-w-0 flex-1 items-stretch overflow-hidden rounded-xl border ${themeStyles.paletteGroup}`}
          >
            <button
              type="button"
              aria-label={STRINGS.lobby.modalTileSetTitle}
              onClick={() => setActiveModal('tileset')}
              className={`flex w-9 shrink-0 items-center justify-center border-e cursor-pointer ${themeStyles.paletteIconBtn}`}
            >
              <BookOpen className="h-5 w-5" aria-hidden="true" />
            </button>
            <div className="flex min-w-0 flex-1 flex-col">
              <button
                type="button"
                onClick={() => setActiveModal('tileset')}
                className={`flex min-w-0 items-baseline gap-1.5 border-b border-slate-200 px-2.5 py-1 text-left leading-tight cursor-pointer ${themeStyles.paletteTextBtn}`}
              >
                <span className="shrink-0 text-xs font-bold">
                  <bdi>{lobbySettings.tileSet.name}</bdi>
                </span>{' '}
                <span className="truncate text-[9px] text-slate-600">
                  {chosenTotals.tileCount} tiles · {lobbySettings.tileSet.direction.toUpperCase()}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setActiveModal('dictionary')}
                className={`flex min-w-0 items-center gap-1.5 px-2.5 py-1 text-left leading-tight cursor-pointer ${
                  activeDictionary
                    ? themeStyles.paletteTextBtn
                    : 'bg-slate-100 text-slate-400 hover:bg-slate-200/60'
                }`}
              >
                <span className="shrink-0 text-[10px] font-bold">
                  {activeDictionary ? (
                    <bdi>{activeDictionary.name}</bdi>
                  ) : (
                    STRINGS.lobby.dictionaryManualOption
                  )}
                </span>{' '}
                <span
                  className={`truncate text-[9px] ${
                    activeDictionary ? 'text-slate-600' : 'text-slate-400'
                  }`}
                >
                  {activeDictionary
                    ? `${activeDictionary.wordCount.toLocaleString()} words`
                    : dictMatches.length === 0
                      ? `No ${locale} dictionary`
                      : 'Host ruling'}
                </span>
              </button>
            </div>
          </div>

          {/* Misc Button */}
          <div className="flex items-center">
            <button
              type="button"
              aria-label="Other settings"
              title="Other settings"
              onClick={() => setActiveModal('misc')}
              className={`flex items-center h-9 w-9 rounded-full justify-center cursor-pointer ${themeStyles.paletteIconBtn}`}
            >
              <Settings className={`h-6 w-6`} aria-hidden="true" />
            </button>
          </div>
        </section>

        {/* Preset section: every setting in the row is governed by the preset. Preset sits on the border. */}
        <fieldset
          aria-label={STRINGS.lobby.lobbyPresetLabel}
          className={`relative shrink-0 min-w-0 rounded-2xl border px-1 pb-1 pt-1 sm:px-3 ${themeStyles.presetBox}`}
        >
          <legend className="ms-2 flex flex-wrap items-center gap-1 px-1 text-[11px]">
            <span className="font-semibold text-slate-700"></span>
            {LOBBY_PRESETS.map((p, i) => (
              <React.Fragment key={p.id}>
                {i > 0 && <span className="text-slate-400">•</span>}
                <button
                  type="button"
                  disabled={readOnly}
                  aria-pressed={activePreset === p.id}
                  title={activePreset === p.id ? presetDescription : p.description}
                  onClick={() => applyLobbyPreset(p)}
                  className={`rounded px-1 font-semibold cursor-pointer disabled:cursor-not-allowed ${
                    activePreset === p.id
                      ? 'text-slate-950 underline underline-offset-2 hover:font-bold'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {p.label}
                </button>
              </React.Fragment>
            ))}
            {activePreset === 'custom' && (
              <>
                <span className="text-slate-400">•</span>
                <span className="px-1 font-semibold text-slate-400">
                  {STRINGS.lobby.presetCustom}
                </span>
              </>
            )}
            {readOnly && (
              <span className="ms-auto text-[10px] text-slate-500">Host controls settings</span>
            )}
          </legend>

          <div className="grid grid-cols-4">
            {/* Timer: icon cycles the mode, text opens the timer modal */}
            {presetCell({
              off: lobbySettings.timer.mode === 'none',
              icon:
                lobbySettings.timer.mode === 'none' ? (
                  <AlarmClockOff className="h-5 w-5" aria-hidden="true" />
                ) : lobbySettings.timer.mode === 'chess' ? (
                  <ChessPawn className="h-5 w-5" aria-hidden="true" />
                ) : (
                  <Timer className="h-5 w-5" aria-hidden="true" />
                ),
              iconLabel: `Cycle timer mode: ${timerPaletteTop}`,
              className: 'rounded-r-none border-r-0 ml-1',
              onIcon: cycleTimerMode,
              top: timerPaletteTop,
              desc: timerPaletteDesc,
              onText: () => setActiveModal('timer'),
            })}

            {/* Overtime penalty: icon toggles 0 <-> lastValue/default, text opens the timer modal */}
            {presetCell({
              off: lobbySettings.timer.penaltyPerMinute === 0,
              icon: <Ban className="h-5 w-5" aria-hidden="true" />,
              className: 'rounded-l-none mr-1',
              iconLabel: `Toggle overtime penalty: ${
                lobbySettings.timer.penaltyPerMinute > 0
                  ? `${lobbySettings.timer.penaltyPerMinute} pts/m`
                  : 'off'
              }`,
              onIcon: togglePenalty,
              top: penaltyPaletteTop,
              desc: `Calculated from the end total`,
              onText: () => setActiveModal('timer'),
            })}

            {/* Word rules: icon cycles the mode, text opens the rules modal */}
            {presetCell({
              off: rulesMode === 'free',
              icon:
                rulesMode === 'free' ? (
                  <ShieldOff className="h-5 w-5" aria-hidden="true" />
                ) : rulesMode === 'valid_only' ? (
                  <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                ) : (
                  <Swords className="h-5 w-5" aria-hidden="true" />
                ),
                className: 'rounded-r-none border-r-0 ml-1',
              iconLabel: `Toggle rules mode: ${RULE_LABEL[rulesMode]}`,
              onIcon: cycleRulesMode,
              top: RULE_LABEL[rulesMode],
              desc:
                rulesMode === 'valid_only'
                  ? STRINGS.lobby.rulesValidOnlyDesc
                  : rulesMode === 'challenge'
                    ? STRINGS.lobby.rulesChallengeDesc
                    : STRINGS.lobby.rulesFreeDesc,
              onText: () => setActiveModal('rules'),
            })}

            {/* Challenge verdict: icon toggles turn burn, text opens point settings */}
            {presetCell({
              dim: rulesMode !== 'challenge',
              icon: currentChallenge.rules.validChallengerBurn ? (
                <Flame className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Numbers className="h-5 w-5" aria-hidden="true" />
              ),
              iconLabel: `Toggle turn burn: ${currentChallenge.rules.validChallengerBurn ? 'on' : 'off'}`,
              className: 'rounded-l-none mr-1',
              onIcon: toggleTurnBurn,
              top: currentChallenge.rules.validChallengerBurn ? 'Turn Burn' : 'Point only',
              desc: (
                <>
                  Atk:{' '}
                  <span className={currentChallenge.rules.invalidChallengerPts !== 0 ? 'text-green-600' : ''}>
                    {currentChallenge.rules.invalidChallengerPts > 0 ? '+' : ''}{currentChallenge.rules.invalidChallengerPts}
                    {currentChallenge.rules.invalidChallengerPerWord ? '/w' : ''}
                  </span>
                  /
                  <span className={currentChallenge.rules.validChallengerPts !== 0 ? 'text-red-500' : ''}>
                    {currentChallenge.rules.validChallengerPts}
                    {currentChallenge.rules.validChallengerPerWord ? '/w' : ''}
                  </span>
                  <br />
                  Def:{' '}
                  <span className={currentChallenge.rules.invalidChallengedPts !== 0 ? 'text-red-500' : ''}>
                    {currentChallenge.rules.invalidChallengedPts}
                    {currentChallenge.rules.invalidChallengedPerWord ? '/w' : ''}
                  </span>
                  /
                  <span className={currentChallenge.rules.validChallengedPts !== 0 ? 'text-green-600' : ''}>
                    {currentChallenge.rules.validChallengedPts > 0 ? '+' : ''}{currentChallenge.rules.validChallengedPts}
                    {currentChallenge.rules.validChallengedPerWord ? '/w' : ''}
                  </span>
                </>
              ),
              onText: () => setActiveModal('rules'),
            })}
          </div>
        </fieldset>

        {/* Mobile Multi-Device Compact Room Invite Strip */}
        {mode === 'multi' && roomCode && (
          <div
            className={`lg:hidden shrink-0 flex items-center justify-between gap-2 rounded-xl border px-3 py-2 shadow-2xs ${themeStyles.card}`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-[11px] font-semibold text-slate-500">
                {STRINGS.lobby.roomCodeLabel}
              </span>
              <span className="font-mono text-base font-bold tracking-[0.15em] text-slate-950">
                {roomCode}
              </span>
              <button
                type="button"
                onClick={copyRoomCode}
                aria-label={copiedCode ? STRINGS.lobby.codeCopied : STRINGS.lobby.copyCode}
                title={copiedCode ? STRINGS.lobby.codeCopied : STRINGS.lobby.copyCode}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                {copiedCode ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              </button>
            </div>
            <button type="button" onClick={() => setActiveModal('members')} className={BUTTON}>
              <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {STRINGS.lobby.openRoomMembersButton} ({members.length})
              </span>
            </button>
          </div>
        )}

        {/* Main Scroll-Free Content Body */}
        <div
          className={`flex-1 min-h-0 grid gap-3 ${
            mode === 'multi' ? 'lg:grid-cols-12' : 'lg:grid-cols-1'
          }`}
        >
          {/* Desktop Multi-Device QR + Members Column */}
          {mode === 'multi' && roomCode && (
            <aside
              className={`hidden lg:flex lg:col-span-5 flex-col overflow-hidden rounded-xl border shadow-2xs ${themeStyles.card}`}
            >
              {membersCardBody}
            </aside>
          )}

          {/* Players & Turn Order Card */}
          <section
            aria-label={STRINGS.lobby.localPlayersTitle}
            className={`${
              mode === 'multi' ? 'lg:col-span-7' : ''
            } flex min-h-0 flex-col justify-between gap-2.5 overflow-hidden rounded-xl border p-3 sm:p-4 shadow-2xs ${themeStyles.card}`}
          >
            <div className="shrink-0 flex items-center justify-between gap-2">
              <h2 className="font-display text-sm font-bold text-slate-900">
                {STRINGS.lobby.localPlayersTitle} · {totalPlayers} / {LIMITS.maxPlayers}
              </h2>
              {orderedPlayers.length >= 2 && isHost && (
                <button
                  type="button"
                  onClick={() => onSetTurnOrder(shuffleIds(orderedPlayers.map((p) => p.id)))}
                  className={BUTTON}
                >
                  <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
                  {STRINGS.lobby.randomizeOrder}
                </button>
              )}
            </div>

            {orderedPlayers.length === 0 ? (
              <p className="text-sm text-slate-500">No players yet.</p>
            ) : (
              <ol className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-1.5">
                {orderedPlayers.map((p, idx) => {
                  const local = localPlayers.find((lp) => lp.id === p.id);
                  return (
                    <li
                      key={p.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 shrink-0"
                    >
                      <span className="flex min-w-0 items-center gap-2 text-sm font-medium text-slate-900">
                        <span className="font-mono text-xs text-slate-500">{idx + 1}.</span>
                        {local && isHost && onRenameLocalPlayer ? (
                          <DraftInput
                            type="text"
                            maxLength={24}
                            aria-label={`Player ${idx + 1} name`}
                            className="min-h-[30px] w-36 rounded border border-slate-300 bg-white px-2 text-sm"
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
                              className="rounded-md border border-slate-400 bg-white p-1.5 text-slate-700 hover:border-red-500 hover:text-red-700 cursor-pointer"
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
              <div className="shrink-0 flex items-center gap-2 pt-1 border-t border-slate-100">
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
                  className={`${FIELD} min-h-[38px]`}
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
            )}
          </section>
        </div>

        {/* Bottom Action Footer (pinned inside flex column) */}
        <footer className="shrink-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pt-1">
          <div className="flex items-center justify-between text-xs text-slate-600">
            <span>
              {totalPlayers} players ·{' '}
              {LOBBY_PRESETS.find((p) => p.id === activePreset)?.label ??
                STRINGS.lobby.presetCustom}
            </span>
            {isHost && orderedPlayers.length < 2 && (
              <span className="ms-3 font-semibold text-amber-800">{STRINGS.lobby.needPlayers}</span>
            )}
          </div>
          <div className="sm:w-56">
            {isHost ? (
              startButton
            ) : (
              <p className="text-xs font-medium text-slate-600 sm:text-right">
                {STRINGS.lobby.waitingForHost}
              </p>
            )}
          </div>
        </footer>

        {/* ---------- Pop-up Modals for Detailed Controls ---------- */}

        {(activeModal === 'tileset' || activeModal === 'dictionary') && (
          <Popup title={STRINGS.lobby.modalTileSetTitle} onClose={() => setActiveModal(null)}>
            <Field label={STRINGS.lobby.tileSetLabel}>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label={STRINGS.lobby.tileSetLabel}
                  value={lobbySettings.tileSet.id}
                  disabled={readOnly}
                  onChange={(e) => void selectTileSet(e.target.value)}
                  className={`${FIELD} flex-1`}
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
              <span className="text-xs text-slate-500">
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
            <Field label={STRINGS.lobby.dictionaryLabel}>
            <select
              aria-label={STRINGS.lobby.dictionaryLabel}
              value={
                currentChallenge.judgeMode === 'dictionary'
                  ? (currentChallenge.dictionaryId ?? dictMatches[0]?.id ?? '')
                  : ''
              }
              disabled={readOnly || dictMatches.length === 0}
              onChange={(e) => {
                const id = e.target.value;
                if (!id) {
                  const base =
                    rulesMode === 'valid_only'
                      ? {...currentChallenge, strictReject: false, enabled: true}
                      : currentChallenge;
                  commit({
                    challenge: setJudgeMode(base, 'manual', dictionaryOptions, locale),
                  });
                  return;
                }
                const d = dictionaryOptions.find((x) => x.id === id);
                if (d) commit({challenge: selectDictionary(currentChallenge, d)});
              }}
              className={FIELD}
            >
              <option value="">{STRINGS.lobby.dictionaryManualOption}</option>
              {dictMatches.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.wordCount.toLocaleString()} words)
                </option>
              ))}
            </select>
            </Field>

            {dictMatches.length === 0 ? (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-950">
                {STRINGS.lobby.noMatchingDictWarning}
              </p>
            ) : (
              <p className="text-xs text-slate-600">
                Selecting a dictionary automatically enables Dictionary Auto-Judge. Choose Manual to
                rule challenges by Host decision.
              </p>
            )}

            <div className="flex justify-end">
              {inRouter ? (
                <Link to="/dictionaries" className={BUTTON}>
                  {STRINGS.lobby.manageDictionaries}
                </Link>
              ) : (
                <a href="/dictionaries" className={BUTTON}>
                  {STRINGS.lobby.manageDictionaries}
                </a>
              )}
            </div>
          </Popup>
        )}

        {activeModal === 'timer' && (
          <Popup title={STRINGS.lobby.modalTimerTitle} onClose={() => setActiveModal(null)}>
            <Field label={STRINGS.lobby.timerLabel}>
              <Segmented
                label={STRINGS.lobby.timerLabel}
                value={lobbySettings.timer.mode}
                disabled={readOnly}
                options={TIMER_MODES.map((m) => ({
                  value: m,
                  label:
                    m === 'none'
                      ? STRINGS.lobby.timerOffShort
                      : m === 'chess'
                        ? STRINGS.lobby.timerChessShort
                        : STRINGS.lobby.timerFixedShort,
                }))}
                onChange={(m) => {
                  let nextTimer = setTimerMode(lobbySettings.timer, m);
                  const currentPenalty = lobbySettings.timer.penaltyPerMinute;
                  if (m === 'none') {
                    if (currentPenalty > 0) {
                      setLastNonZeroPenalty(currentPenalty);
                      nextTimer = setPenalty(nextTimer, '0');
                    }
                  } else if (lobbySettings.timer.mode === 'none') {
                    const restore = lastNonZeroPenalty ?? DEFAULT_PENALTY_PER_MINUTE;
                    nextTimer = setPenalty(nextTimer, String(restore));
                  }
                  commit({timer: nextTimer});
                }}
              />
            </Field>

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
                <Field label={STRINGS.lobby.maxOvertimeLabel}>
                  <DraftInput
                    type="number"
                    min={LIMITS.maxOvertimeSeconds.min}
                    max={LIMITS.maxOvertimeSeconds.max}
                    aria-label={STRINGS.lobby.maxOvertimeLabel}
                    className={`${FIELD} tabular-nums`}
                    value={String(lobbySettings.timer.maxOvertimeSeconds ?? 300)}
                    disabled={readOnly}
                    onCommit={(d) => commit({timer: setMaxOvertimeSeconds(lobbySettings.timer, d)})}
                  />
                </Field>
              </div>
            )}
          </Popup>
        )}

        {activeModal === 'rules' && (
          <Popup title={STRINGS.lobby.modalRulesTitle} onClose={() => setActiveModal(null)}>
            <Field label={STRINGS.lobby.rulesModeLabel}>
              <Segmented
                label={STRINGS.lobby.rulesModeLabel}
                value={rulesMode}
                disabled={readOnly}
                options={[
                  {value: 'free', label: RULE_LABEL.free},
                  {value: 'valid_only', label: RULE_LABEL.valid_only, disabled: !canReject},
                  {value: 'challenge', label: RULE_LABEL.challenge},
                ]}
                onChange={(m: RulesMode) =>
                  commit({challenge: setRulesMode(currentChallenge, m, dictionaryOptions, locale)})
                }
              />
            </Field>

            {rulesMode === 'free' ? (
              <p className="text-xs text-slate-600">{STRINGS.lobby.rulesFreeHelp}</p>
            ) : rulesMode === 'valid_only' ? (
              <p className="text-xs text-slate-600">{STRINGS.lobby.strictRejectHelp}</p>
            ) : null}

            {rulesMode === 'challenge' && (
              <>
                <h2 className="text-sm font-bold text-slate-900">
                  Challenge point adjustment
                </h2>
                <div className="grid grid-cols-[auto_1fr_1fr] gap-x-1.5 gap-y-3 sm:gap-x-2.5 items-start">
                  <div />
                  <div className="text-center text-xs sm:text-sm font-semibold text-emerald-700">
                    Successful
                  </div>
                  <div className="text-center text-xs sm:text-sm font-semibold text-red-700">
                    Failed
                  </div>

                  {([
                    {
                      rowLabel: 'Challenger',
                      cells: [
                        {
                          key: 'invalidChallengerPts',
                          perWordKey: 'invalidChallengerPerWord',
                          colLabel: 'successful',
                          isPositive: true,
                          burnMode: 'none' as const,
                        },
                        {
                          key: 'validChallengerPts',
                          perWordKey: 'validChallengerPerWord',
                          colLabel: 'failed',
                          isPositive: false,
                          burnMode: 'toggle' as const,
                        },
                      ],
                    },
                    {
                      rowLabel: 'Challenged',
                      cells: [
                        {
                          key: 'invalidChallengedPts',
                          perWordKey: 'invalidChallengedPerWord',
                          colLabel: 'successful',
                          isPositive: false,
                          burnMode: 'locked_on' as const,
                        },
                        {
                          key: 'validChallengedPts',
                          perWordKey: 'validChallengedPerWord',
                          colLabel: 'failed',
                          isPositive: true,
                          burnMode: 'none' as const,
                        },
                      ],
                    },
                  ] as const).map(({rowLabel, cells}) => (
                    <React.Fragment key={rowLabel}>
                      <div className="mt-5 flex h-9 items-center pe-0.5 text-xs sm:text-sm font-medium text-slate-800">
                        {rowLabel}:
                      </div>

                      {cells.map(({key, perWordKey, colLabel, isPositive, burnMode}) => {
                        const label = `${rowLabel} ${colLabel}`;
                        const perWord = Boolean(currentChallenge.rules[perWordKey]);
                        const absVal = Math.abs(currentChallenge.rules[key]);
                        const isNonZero = absVal > 0;
                        const atMin = readOnly || absVal <= 0;
                        const atMax = readOnly || absVal >= LIMITS.challengePoints.max;
                        const updateAbsVal = (nextAbs: number) => {
                          const clamped = Math.max(0, Math.min(LIMITS.challengePoints.max, nextAbs));
                          commit({
                            challenge: patchChallenge(currentChallenge, {
                              rules: {
                                ...currentChallenge.rules,
                                [key]: isPositive ? clamped : clamped === 0 ? 0 : -clamped,
                              },
                            }),
                          });
                        };

                        const groupTone = !isNonZero
                          ? 'border-slate-300 bg-white focus-within:border-slate-500 focus-within:ring-2 focus-within:ring-slate-400/20'
                          : isPositive
                            ? 'border-emerald-300 bg-emerald-50/40 focus-within:border-emerald-500 focus-within:ring-2 focus-within:ring-emerald-500/20'
                            : 'border-red-300 bg-red-50/40 focus-within:border-red-500 focus-within:ring-2 focus-within:ring-red-500/20';

                        const btnTone = !isNonZero
                          ? 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 active:bg-slate-200'
                          : isPositive
                            ? 'border-emerald-200 bg-emerald-50/80 text-emerald-800 hover:bg-emerald-100 active:bg-emerald-200'
                            : 'border-red-200 bg-red-50/80 text-red-800 hover:bg-red-100 active:bg-red-200';

                        const valueTone = !isNonZero
                          ? 'text-slate-500'
                          : isPositive
                            ? 'text-emerald-700'
                            : 'text-red-700';

                        const badgeTone = isPositive
                          ? isNonZero
                            ? 'border-emerald-200 bg-emerald-100 text-emerald-800'
                            : 'border-emerald-200/70 bg-emerald-50/60 text-emerald-700/70'
                          : isNonZero
                            ? 'border-red-200 bg-red-100 text-red-800'
                            : 'border-red-200/70 bg-red-50/60 text-red-700/70';

                        return (
                          <div key={key} className="flex min-w-0 flex-col gap-1">
                            <div className="flex h-4 items-center">
                              <span
                                className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-bold leading-none tracking-wide ${badgeTone}`}
                              >
                                {isPositive ? '+ Bonus' : '− Penalty'}
                              </span>
                            </div>

                            <div
                              className={`flex h-9 items-stretch overflow-hidden rounded-lg border shadow-2xs transition-colors ${groupTone}`}
                            >
                              <button
                                type="button"
                                aria-label={`Decrease ${label}`}
                                disabled={atMin}
                                onClick={() => updateAbsVal(absVal - 1)}
                                className={`inline-flex w-7 sm:w-8 shrink-0 items-center justify-center border-e transition-colors disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-400 disabled:opacity-40 cursor-pointer ${btnTone}`}
                              >
                                <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>

                              <DraftInput
                                type="number"
                                min={0}
                                max={LIMITS.challengePoints.max}
                                aria-label={label}
                                className={`min-w-0 flex-1 bg-transparent px-1 text-center text-sm font-bold tabular-nums focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none ${valueTone}`}
                                value={String(absVal)}
                                disabled={readOnly}
                                onCommit={(d) => {
                                  if (d.trim() === '') return;

                                  const points = Number(d);
                                  if (!Number.isSafeInteger(points) || points < 0) return;

                                  updateAbsVal(points);
                                }}
                              />

                              <button
                                type="button"
                                aria-label={`Increase ${label}`}
                                disabled={atMax}
                                onClick={() => updateAbsVal(absVal + 1)}
                                className={`inline-flex w-7 sm:w-8 shrink-0 items-center justify-center border-s transition-colors disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-400 disabled:opacity-40 cursor-pointer ${btnTone}`}
                              >
                                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            </div>

                            <div className="flex flex-col gap-0.5">
                              <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 cursor-pointer select-none">
                                <input
                                  type="checkbox"
                                  checked={perWord}
                                  disabled={readOnly}
                                  aria-label={`${label} ${STRINGS.lobby.perWordLabel}`}
                                  onChange={() =>
                                    commit({
                                      challenge: toggleRulePerWord(currentChallenge, perWordKey),
                                    })
                                  }
                                />
                                <span>{STRINGS.lobby.perWordLabel}</span>
                              </label>
                              {burnMode === 'toggle' && (
                                <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 cursor-pointer select-none">
                                  <input
                                    type="checkbox"
                                    checked={currentChallenge.rules.validChallengerBurn}
                                    disabled={readOnly}
                                    aria-label={`${label} ${STRINGS.lobby.matrixTurnBurnLabel}`}
                                    onChange={toggleTurnBurn}
                                  />
                                  <span>{STRINGS.lobby.matrixTurnBurnLabel}</span>
                                </label>
                              )}
                              {burnMode === 'locked_on' && (
                                <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-400 select-none">
                                  <input
                                    type="checkbox"
                                    checked={true}
                                    disabled={true}
                                    readOnly
                                    aria-label={`${label} ${STRINGS.lobby.matrixTurnBurnLabel}`}
                                  />
                                  <span>{STRINGS.lobby.matrixTurnBurnLabel}</span>
                                </label>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </React.Fragment>
                  ))}
                </div>
              </>
            )}

            {dictMatches.length === 0 && (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-950">
                {STRINGS.lobby.noMatchingDictWarning}
              </p>
            )}
          </Popup>
        )}

        {activeModal === 'misc' && (
          <Popup title={STRINGS.lobby.modalMiscTitle} onClose={() => setActiveModal(null)}>
            <Field label={STRINGS.lobby.overtimeWarningLabel}>
              <select
                aria-label={STRINGS.lobby.overtimeWarningLabel}
                value={lobbySettings.overtimeWarning ?? 'none'}
                disabled={readOnly}
                onChange={(e) => {
                  const value = pick(e.target.value, ['none', 'anyone', 'everyone'] as const);
                  if (value) commit({overtimeWarning: value});
                }}
                className={FIELD}
              >
                <option value="none">{STRINGS.lobby.overtimeWarningNone}</option>
                <option value="anyone">{STRINGS.lobby.overtimeWarningAnyone}</option>
                <option value="everyone">{STRINGS.lobby.overtimeWarningEveryone}</option>
              </select>
            </Field>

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
            <Field label={STRINGS.lobby.challengerScopeLabel}>
              <select
                aria-label={STRINGS.lobby.challengerScopeLabel}
                value={currentChallenge.challengerScope}
                disabled={readOnly}
                onChange={(e) => {
                  const s = pick(e.target.value, SCOPES);
                  if (s) {
                    commit({
                      challenge: patchChallenge(currentChallenge, {challengerScope: s}),
                    });
                  }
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

          </Popup>
        )}

        {activeModal === 'members' && mode === 'multi' && roomCode && (
          <Popup title={STRINGS.lobby.modalRoomMembersTitle} onClose={() => setActiveModal(null)}>
            <div className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white">
              {membersCardBody}
            </div>
          </Popup>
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
