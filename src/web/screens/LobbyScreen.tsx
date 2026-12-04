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
  BUILTIN_WESPA_DICTIONARY_ID,
  BUILTIN_WESPA_DICTIONARY_META,
  DEFAULT_CHALLENGE_SETTINGS,
  DEFAULT_CHALLENGE_WINDOW_SECONDS,
  MAX_CHALLENGE_WINDOW_SECONDS,
  MIN_CHALLENGE_WINDOW_SECONDS,
  OFFICIAL_TOURNAMENT_CHALLENGE_SETTINGS,
  formatChallengeRulesSummary,
  normalizeChallengeSettings,
} from '../../engine/dictionary.ts';
import {
  BUILTIN_ARABIC_SET,
  BUILTIN_ENGLISH_SET,
  getTileSetTotals,
  validateTileSetInput,
} from '../../engine/tileset.ts';
import type {
  ChallengeRules,
  ChallengeSettings,
  DictionarySummary,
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
import {listOfflineDictionaries, listServerDictionaries} from '../dictionaryStore.ts';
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
          ...(patch.lobbyPreset !== undefined ? {lobbyPreset: patch.lobbyPreset} : {}),
          ...(patch.challenge !== undefined ? {challenge: patch.challenge} : {}),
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
    field:
      | 'seconds'
      | 'penalty'
      | 'scoreless'
      | 'windowSeconds'
      | 'validChallengerPts'
      | 'validChallengedPts'
      | 'invalidChallengerPts'
      | 'invalidChallengedPts'
      | `name:${string}`;
    value: string;
  } | null>(null);
  const [dictionaryOptions, setDictionaryOptions] = useState<DictionarySummary[]>([]);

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

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      listOfflineDictionaries().catch(() => [] as DictionarySummary[]),
      listServerDictionaries().catch(() => [] as DictionarySummary[]),
    ]).then(([offlineList, serverList]) => {
      if (cancelled) return;
      const byId = new Map<string, DictionarySummary>();
      for (const d of offlineList) byId.set(d.id, d);
      for (const d of serverList) byId.set(d.id, d);
      setDictionaryOptions(Array.from(byId.values()));
    });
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

  const currentChallenge = normalizeChallengeSettings(
    lobbySettings.challenge ?? DEFAULT_CHALLENGE_SETTINGS,
  );
  const tileSetBaseLocale = lobbySettings.tileSet.locale.trim().toLowerCase().split('-')[0] ?? '';
  const tileSetExactLocale = lobbySettings.tileSet.locale.trim().toLowerCase();
  const matchingDictionaries = dictionaryOptions.filter((d) => {
    const dl = d.locale.trim().toLowerCase();
    return dl === tileSetExactLocale || dl.split('-')[0] === tileSetBaseLocale;
  });

  const windowSecondsDraft =
    activeEdit?.field === 'windowSeconds'
      ? activeEdit.value
      : String(currentChallenge.windowSeconds);
  const matrixDraftValue = (
    key:
      | 'validChallengerPts'
      | 'validChallengedPts'
      | 'invalidChallengerPts'
      | 'invalidChallengedPts',
  ) => (activeEdit?.field === key ? activeEdit.value : String(currentChallenge.rules[key]));

  const isTournamentPreset =
    lobbySettings.lobbyPreset === 'tournament' ||
    (lobbySettings.tileSet.id === BUILTIN_ENGLISH_SET.id &&
      lobbySettings.timer.mode === 'chess' &&
      lobbySettings.timer.seconds === 900 &&
      lobbySettings.timer.penaltyPerMinute === 0 &&
      lobbySettings.scorelessTurnLimit === 6 &&
      (lobbySettings.distributionMode ?? 'off') === 'off' &&
      currentChallenge.enabled &&
      currentChallenge.challengerScope === 'any_opponent' &&
      currentChallenge.windowMode === 'action' &&
      currentChallenge.judgeMode === 'dictionary' &&
      !currentChallenge.strictReject &&
      currentChallenge.rules.validChallengerPts === 0 &&
      currentChallenge.rules.validChallengerBurn === true &&
      currentChallenge.rules.validChallengedPts === 0 &&
      currentChallenge.rules.invalidChallengerPts === 0 &&
      currentChallenge.rules.invalidChallengedPts === 0);

  const selectedPreset: 'tournament' | 'custom' = isTournamentPreset ? 'tournament' : 'custom';

  const applyOfficialTournamentPreset = () => {
    const syncMatch = [BUILTIN_ENGLISH_SET, ...cachedTileSets].find(
      (t) => t.id === BUILTIN_ENGLISH_SET.id,
    );
    const matchingWespa =
      dictionaryOptions.find((d) => d.id === BUILTIN_WESPA_DICTIONARY_ID) ??
      BUILTIN_WESPA_DICTIONARY_META;

    onUpdateSettings({
      tileSet: syncMatch ?? BUILTIN_ENGLISH_SET,
      tileSetId: BUILTIN_ENGLISH_SET.id,
      timer: {
        mode: 'chess',
        seconds: 900,
        penaltyPerMinute: 0,
      },
      scorelessTurnLimit: 6,
      distributionMode: 'off',
      trackTiles: false,
      lobbyPreset: 'tournament',
      challenge: normalizeChallengeSettings({
        ...OFFICIAL_TOURNAMENT_CHALLENGE_SETTINGS,
        dictionaryId: matchingWespa.id,
        dictionaryMeta: {
          id: matchingWespa.id,
          name: matchingWespa.name,
          locale: matchingWespa.locale,
          wordCount: matchingWespa.wordCount,
          builtIn: matchingWespa.builtIn,
        },
      }),
    });
  };

  const updateSettings = (patch: {
    tileSet?: TileSet;
    tileSetId?: string;
    timerMode?: TimerMode;
    seconds?: number;
    penaltyPerMinute?: number;
    scorelessTurnLimit?: number;
    distributionMode?: DistributionMode;
    trackTiles?: boolean;
    lobbyPreset?: 'tournament' | 'custom';
    challenge?: ChallengeSettings;
  }) => {
    const nextTimerMode = patch.timerMode ?? lobbySettings.timer.mode;
    let seconds = patch.seconds ?? lobbySettings.timer.seconds;
    if (patch.timerMode && patch.timerMode !== lobbySettings.timer.mode) {
      seconds = patch.timerMode === 'chess' ? 900 : patch.timerMode === 'fixed' ? 120 : 0;
    }

    let nextChallenge = patch.challenge ?? currentChallenge;
    if (patch.tileSet && !patch.challenge) {
      const nextExact = patch.tileSet.locale.trim().toLowerCase();
      const nextBase = nextExact.split('-')[0] ?? '';
      const nextMatches = dictionaryOptions.filter((d) => {
        const dl = d.locale.trim().toLowerCase();
        return dl === nextExact || dl.split('-')[0] === nextBase;
      });
      if (nextMatches.length === 0) {
        if (nextChallenge.judgeMode === 'dictionary') {
          nextChallenge = normalizeChallengeSettings({
            ...nextChallenge,
            judgeMode: 'manual',
            dictionaryId: undefined,
            dictionaryMeta: undefined,
          });
        }
      } else if (!nextMatches.some((d) => d.id === nextChallenge.dictionaryId)) {
        const pick = nextMatches[0]!;
        nextChallenge = normalizeChallengeSettings({
          ...nextChallenge,
          dictionaryId: pick.id,
          dictionaryMeta: {
            id: pick.id,
            name: pick.name,
            locale: pick.locale,
            wordCount: pick.wordCount,
            builtIn: pick.builtIn,
          },
        });
      }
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
      lobbyPreset: patch.lobbyPreset ?? 'custom',
      challenge: normalizeChallengeSettings(nextChallenge),
    });
  };

  const updateChallenge = (nextPartial: Partial<ChallengeSettings>) => {
    updateSettings({
      challenge: normalizeChallengeSettings({
        ...currentChallenge,
        ...nextPartial,
      }),
    });
  };

  const commitWindowSeconds = () => {
    const parsed = Number(windowSecondsDraft);
    const clamped =
      windowSecondsDraft.trim() === '' || !Number.isFinite(parsed)
        ? currentChallenge.windowSeconds
        : Math.max(
            MIN_CHALLENGE_WINDOW_SECONDS,
            Math.min(MAX_CHALLENGE_WINDOW_SECONDS, Math.round(parsed)),
          );
    setActiveEdit(null);
    if (clamped !== currentChallenge.windowSeconds) {
      updateChallenge({windowSeconds: clamped});
    }
  };

  const commitMatrixPts = (
    key:
      | 'validChallengerPts'
      | 'validChallengedPts'
      | 'invalidChallengerPts'
      | 'invalidChallengedPts',
  ) => {
    const raw = matrixDraftValue(key);
    const parsed = Number(raw);
    const clamped =
      raw.trim() === '' || !Number.isFinite(parsed)
        ? currentChallenge.rules[key]
        : Math.max(-99, Math.min(99, Math.trunc(parsed)));
    setActiveEdit(null);
    if (clamped !== currentChallenge.rules[key]) {
      const nextRules: ChallengeRules = {...currentChallenge.rules, [key]: clamped};
      updateChallenge({rules: nextRules});
    }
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
      const chosenMeta = tileSetOptions.find((t) => t.id === tileSetId);
      let nextChallengePatch: ChallengeSettings | undefined;
      if (chosenMeta) {
        const nextExact = chosenMeta.locale.trim().toLowerCase();
        const nextBase = nextExact.split('-')[0] ?? '';
        const nextMatches = dictionaryOptions.filter((d) => {
          const dl = d.locale.trim().toLowerCase();
          return dl === nextExact || dl.split('-')[0] === nextBase;
        });
        if (nextMatches.length === 0 && currentChallenge.judgeMode === 'dictionary') {
          nextChallengePatch = normalizeChallengeSettings({
            ...currentChallenge,
            judgeMode: 'manual',
            dictionaryId: undefined,
            dictionaryMeta: undefined,
          });
        } else if (nextMatches.length > 0 && !nextMatches.some((d) => d.id === currentChallenge.dictionaryId)) {
          const pick = nextMatches[0]!;
          nextChallengePatch = normalizeChallengeSettings({
            ...currentChallenge,
            dictionaryId: pick.id,
            dictionaryMeta: {
              id: pick.id,
              name: pick.name,
              locale: pick.locale,
              wordCount: pick.wordCount,
              builtIn: pick.builtIn,
            },
          });
        }
      }
      updateSettings({tileSetId, ...(nextChallengePatch ? {challenge: nextChallengePatch} : {})});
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
              className="inline-flex items-center gap-1.5 min-h-[44px] rounded-lg border border-emerald-900 bg-emerald-800 px-3.5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 cursor-pointer shadow-xs"
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
              Reset Setup
            </button>
          )}
          <button
            type="button"
            onClick={() => (mode === 'multi' ? setConfirmLeave(true) : onExitLobby())}
            className="min-h-[44px] rounded-lg border border-emerald-900 bg-emerald-800 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 cursor-pointer shadow-xs"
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
              <div className="rounded-2xl border border-emerald-200/80 bg-white p-6 flex flex-col sm:flex-row items-center gap-6 shadow-xs">
                <div className="rounded-lg border border-emerald-100 bg-white p-2 shrink-0">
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
                    className="mt-3 inline-flex items-center gap-1.5 min-h-[40px] rounded-lg border border-emerald-900 bg-emerald-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer shadow-xs"
                  >
                    {copied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-300" aria-hidden="true" />
                        {STRINGS.lobby.copied}
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-white" aria-hidden="true" />
                        {STRINGS.lobby.copyLink}
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="rounded-2xl border border-emerald-200/80 bg-white overflow-hidden shadow-xs">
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
                              className="min-h-[36px] rounded-lg border border-emerald-900 bg-emerald-800 px-2.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer shadow-xs"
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
                                  className="min-h-[36px] rounded-lg border border-emerald-900 bg-emerald-800 px-2.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer shadow-xs"
                                >
                                  Make Host
                                </button>
                              )}
                              {onKickMember && (
                                <button
                                  type="button"
                                  onClick={() => onKickMember(m.id)}
                                  className="min-h-[36px] rounded-lg border border-red-600 bg-white px-2.5 text-xs font-semibold text-red-700 hover:bg-red-50 cursor-pointer"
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
          <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/60 p-5 sm:p-6 flex flex-col gap-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-emerald-200/70 pb-4">
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="font-display text-lg font-bold text-slate-900">
                  {STRINGS.lobby.settingsTitle}
                </h2>
                {isHost && (
                  <div className="flex items-center gap-2">
                    <label htmlFor="lobby-preset-select" className="text-xs font-bold text-emerald-950">
                      {STRINGS.lobby.lobbyPresetLabel}:
                    </label>
                    <select
                      id="lobby-preset-select"
                      aria-label={STRINGS.lobby.lobbyPresetLabel}
                      value={selectedPreset}
                      onChange={(e) => {
                        if (e.target.value === 'tournament') {
                          applyOfficialTournamentPreset();
                        } else {
                          updateSettings({lobbyPreset: 'custom'});
                        }
                      }}
                      className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-900 shadow-2xs focus:border-emerald-600 focus:outline-hidden focus:ring-1 focus:ring-emerald-600 cursor-pointer"
                    >
                      <option value="tournament">{STRINGS.lobby.presetOfficialTournament}</option>
                      <option value="custom">{STRINGS.lobby.presetCustom}</option>
                    </select>
                  </div>
                )}
              </div>
              {inRouter ? (
                <Link
                  to="/tilesets"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-900 bg-emerald-800 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 cursor-pointer whitespace-nowrap"
                >
                  Manage Tile Sets
                </Link>
              ) : (
                <a
                  href="/tilesets"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-900 bg-emerald-800 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 cursor-pointer whitespace-nowrap"
                >
                  Manage Tile Sets
                </a>
              )}
            </div>

            {isHost ? (
              <div className="flex flex-col gap-5">
                {/* 1. Game Basics & Timer */}
                <div className="rounded-xl border border-emerald-200/70 bg-white p-4 sm:p-5 flex flex-col gap-4 shadow-2xs">
                  <h3 className="font-display text-sm font-bold text-slate-900">
                    {STRINGS.lobby.gameBasicsTitle}
                  </h3>

                  <label className="block text-xs font-bold text-slate-700">
                    {STRINGS.lobby.tileSetLabel}
                    <select
                      value={lobbySettings.tileSet.id}
                      onChange={(e) => void handleSelectTileSetId(e.target.value)}
                      className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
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

                  <div className="flex flex-col gap-2">
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="inline-flex items-center gap-1.5 min-h-[38px] rounded-lg border border-emerald-900 bg-emerald-800 px-3 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer shadow-xs">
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
                    {importError && (
                      <p className="text-xs font-medium text-red-700">{importError}</p>
                    )}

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
                                  className={`flex-1 min-h-[40px] rounded-lg border px-3 py-2 text-start cursor-pointer ${
                                    selected
                                      ? 'border-emerald-800 bg-emerald-50 text-emerald-950 font-semibold'
                                      : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                                  }`}
                                >
                                  <div className="text-sm">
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
                                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:border-red-500 hover:text-red-700 hover:bg-red-50 cursor-pointer shrink-0"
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
                      className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 flex items-center justify-between gap-3 text-xs text-emerald-950"
                    >
                      <span>{syncNotice}</span>
                      <button
                        type="button"
                        onClick={() => setSyncNotice(null)}
                        className="rounded-md border border-emerald-800 bg-emerald-800 px-2 py-0.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer shrink-0"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="block text-xs font-bold text-slate-700">
                      {STRINGS.lobby.timerLabel}
                      <select
                        value={lobbySettings.timer.mode}
                        onChange={(e) => updateSettings({timerMode: e.target.value as TimerMode})}
                        className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                      >
                        <option value="none">{STRINGS.lobby.timerNone}</option>
                        <option value="chess">{STRINGS.lobby.timerChess}</option>
                        <option value="fixed">{STRINGS.lobby.timerFixed}</option>
                      </select>
                    </label>

                    <label className="block text-xs font-bold text-slate-700">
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
                        className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 tabular-nums focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                      />
                    </label>

                    {lobbySettings.timer.mode !== 'none' && (
                      <>
                        <label className="block text-xs font-bold text-slate-700">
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
                            onChange={(e) =>
                              setActiveEdit({field: 'seconds', value: e.target.value})
                            }
                            onBlur={commitSeconds}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                commitSeconds();
                              }
                            }}
                            className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 tabular-nums focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                          />
                        </label>

                        <label className="block text-xs font-bold text-slate-700">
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
                            onChange={(e) =>
                              setActiveEdit({field: 'penalty', value: e.target.value})
                            }
                            onBlur={commitPenalty}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                commitPenalty();
                              }
                            }}
                            className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 tabular-nums focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                          />
                        </label>
                      </>
                    )}

                    <label className="block text-xs font-bold text-slate-700 sm:col-span-2">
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
                        className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                      >
                        <option value="off">{STRINGS.lobby.distributionOff}</option>
                        <option value="auto">{STRINGS.lobby.distributionAuto}</option>
                      </select>
                    </label>

                    {lobbySettings.distributionMode !== 'auto' && (
                      <label className="sm:col-span-2 flex items-center gap-2.5 text-xs font-semibold text-slate-800 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={lobbySettings.distributionMode === 'manual'}
                          onChange={(e) =>
                            updateSettings({distributionMode: 'off', trackTiles: e.target.checked})
                          }
                          className="h-4 w-4 rounded border-slate-300 accent-emerald-800"
                        />
                        Track tiles (racks)
                      </label>
                    )}
                  </div>
                </div>

                {/* 2. Dictionary & Word Judging */}
                <div className="rounded-xl border border-emerald-200/70 bg-white p-4 sm:p-5 flex flex-col gap-4 shadow-2xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display text-sm font-bold text-slate-900">
                      {STRINGS.lobby.dictionarySectionTitle}
                    </h3>
                    {inRouter ? (
                      <Link
                        to="/dictionaries"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-900 bg-emerald-800 px-2.5 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 cursor-pointer whitespace-nowrap"
                      >
                        {STRINGS.lobby.manageDictionaries}
                      </Link>
                    ) : (
                      <a
                        href="/dictionaries"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-900 bg-emerald-800 px-2.5 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 cursor-pointer whitespace-nowrap"
                      >
                        {STRINGS.lobby.manageDictionaries}
                      </a>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="block text-xs font-bold text-slate-700">
                      {STRINGS.lobby.judgeModeLabel}
                      <select
                        value={currentChallenge.judgeMode}
                        onChange={(e) => {
                          const nextJudge = e.target.value as ChallengeSettings['judgeMode'];
                          if (nextJudge === 'dictionary' && matchingDictionaries.length > 0) {
                            const pick =
                              matchingDictionaries.find(
                                (d) => d.id === currentChallenge.dictionaryId,
                              ) ?? matchingDictionaries[0]!;
                            updateChallenge({
                              judgeMode: 'dictionary',
                              dictionaryId: pick.id,
                              dictionaryMeta: {
                                id: pick.id,
                                name: pick.name,
                                locale: pick.locale,
                                wordCount: pick.wordCount,
                                builtIn: pick.builtIn,
                              },
                            });
                          } else {
                            updateChallenge({
                              judgeMode: nextJudge,
                              strictReject: false,
                            });
                          }
                        }}
                        className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-2.5 text-sm font-medium text-slate-900 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                      >
                        <option value="dictionary" disabled={matchingDictionaries.length === 0}>
                          {STRINGS.lobby.judgeOn}
                        </option>
                        <option value="manual">{STRINGS.lobby.judgeOff}</option>
                      </select>
                    </label>

                    {currentChallenge.judgeMode === 'dictionary' && (
                      <label className="block text-xs font-bold text-slate-700">
                        {STRINGS.lobby.dictionaryLabel}
                        <select
                          aria-label={STRINGS.lobby.dictionaryLabel}
                          value={
                            currentChallenge.dictionaryId ?? matchingDictionaries[0]?.id ?? ''
                          }
                          onChange={(e) => {
                            const pick = dictionaryOptions.find((d) => d.id === e.target.value);
                            if (pick) {
                              updateChallenge({
                                dictionaryId: pick.id,
                                dictionaryMeta: {
                                  id: pick.id,
                                  name: pick.name,
                                  locale: pick.locale,
                                  wordCount: pick.wordCount,
                                  builtIn: pick.builtIn,
                                },
                              });
                            }
                          }}
                          className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-2.5 text-sm font-medium text-slate-900 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                        >
                          {matchingDictionaries.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.name} ({d.locale} · {d.wordCount.toLocaleString()} words)
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </div>

                  {matchingDictionaries.length === 0 && (
                    <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
                      <span>{STRINGS.lobby.noMatchingDictWarning}</span>
                    </div>
                  )}

                  {/* Strict Reject Option */}
                  <div className="rounded-lg border border-emerald-200/80 bg-emerald-50/50 p-3 flex flex-col gap-1.5">
                    <label className="inline-flex items-center gap-2.5 text-xs font-bold text-slate-900 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={Boolean(currentChallenge.strictReject)}
                        disabled={
                          currentChallenge.judgeMode !== 'dictionary' ||
                          matchingDictionaries.length === 0
                        }
                        onChange={(e) => {
                          const checked = e.target.checked;
                          updateChallenge({
                            strictReject: checked,
                            enabled: checked ? false : currentChallenge.enabled,
                          });
                        }}
                        className="h-4 w-4 rounded border-slate-300 accent-emerald-800 disabled:opacity-50"
                      />
                      <span>{STRINGS.lobby.strictRejectLabel}</span>
                    </label>
                    <p className="text-[11px] text-slate-600 ps-6">
                      {currentChallenge.judgeMode !== 'dictionary'
                        ? STRINGS.lobby.strictRejectRequiresDictionary
                        : STRINGS.lobby.strictRejectHelp}
                    </p>
                  </div>
                </div>

                {/* 3. Challenge Rules */}
                <div className="rounded-xl border border-emerald-200/70 bg-white p-4 sm:p-5 flex flex-col gap-4 shadow-2xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display text-sm font-bold text-slate-900">
                      {STRINGS.lobby.challengeSectionTitle}
                    </h3>

                    {!currentChallenge.strictReject && (
                      <div
                        role="group"
                        aria-label={STRINGS.lobby.challengeSectionTitle}
                        className="inline-flex rounded-lg border border-emerald-900 bg-emerald-950/10 p-0.5"
                      >
                        <button
                          type="button"
                          aria-pressed={!currentChallenge.enabled}
                          onClick={() => updateChallenge({enabled: false})}
                          className={`min-h-[32px] rounded-md px-3 text-xs font-bold cursor-pointer transition-colors ${
                            !currentChallenge.enabled
                              ? 'bg-white text-slate-950 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {STRINGS.lobby.challengeOff}
                        </button>
                        <button
                          type="button"
                          aria-pressed={currentChallenge.enabled}
                          onClick={() => updateChallenge({enabled: true})}
                          className={`min-h-[32px] rounded-md px-3 text-xs font-bold cursor-pointer transition-colors ${
                            currentChallenge.enabled
                              ? 'bg-emerald-800 text-white shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {STRINGS.lobby.challengeOn}
                        </button>
                      </div>
                    )}
                  </div>

                  {currentChallenge.strictReject ? (
                    <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-3 text-xs text-emerald-950 font-medium">
                      {STRINGS.lobby.strictRejectActiveNote}
                    </div>
                  ) : currentChallenge.enabled ? (
                    <div className="flex flex-col gap-4">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <label className="block text-xs font-bold text-slate-700">
                          {STRINGS.lobby.challengerScopeLabel}
                          <select
                            value={currentChallenge.challengerScope}
                            onChange={(e) =>
                              updateChallenge({
                                challengerScope: e.target
                                  .value as ChallengeSettings['challengerScope'],
                              })
                            }
                            className="mt-1 w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-sm font-medium text-slate-900 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                          >
                            <option value="next_player">
                              {STRINGS.lobby.challengerNextPlayer}
                            </option>
                            <option value="any_opponent">
                              {STRINGS.lobby.challengerAnyOpponent}
                            </option>
                          </select>
                        </label>

                        <label className="block text-xs font-bold text-slate-700">
                          {STRINGS.lobby.windowModeLabel}
                          <select
                            value={currentChallenge.windowMode}
                            onChange={(e) =>
                              updateChallenge({
                                windowMode: e.target.value as ChallengeSettings['windowMode'],
                                windowSeconds:
                                  currentChallenge.windowSeconds ||
                                  DEFAULT_CHALLENGE_WINDOW_SECONDS,
                              })
                            }
                            className="mt-1 w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-sm font-medium text-slate-900 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                          >
                            <option value="action">{STRINGS.lobby.windowAction}</option>
                            <option value="countdown">{STRINGS.lobby.windowCountdown}</option>
                          </select>
                        </label>

                        <p className="sm:col-span-2 text-xs text-slate-600">
                          {currentChallenge.windowMode === 'action'
                            ? STRINGS.lobby.windowActionHelp
                            : STRINGS.lobby.windowCountdownHelp}
                        </p>

                        {currentChallenge.windowMode === 'countdown' && (
                          <label className="block text-xs font-bold text-slate-700 sm:col-span-2">
                            {STRINGS.lobby.windowSecondsLabel}
                            <input
                              type="number"
                              min={MIN_CHALLENGE_WINDOW_SECONDS}
                              max={MAX_CHALLENGE_WINDOW_SECONDS}
                              value={windowSecondsDraft}
                              onFocus={() =>
                                setActiveEdit({
                                  field: 'windowSeconds',
                                  value: String(currentChallenge.windowSeconds),
                                })
                              }
                              onChange={(e) =>
                                setActiveEdit({field: 'windowSeconds', value: e.target.value})
                              }
                              onBlur={commitWindowSeconds}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  commitWindowSeconds();
                                }
                              }}
                              className="mt-1 w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900 tabular-nums focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                            />
                          </label>
                        )}
                      </div>

                      {/* Always-expanded 2x2 Outcome Matrix (No challenge-level preset dropdown) */}
                      <div className="flex flex-col gap-1.5">
                        <span className="text-xs font-bold text-slate-700">
                          {STRINGS.lobby.rulesMatrixTitle}
                        </span>
                        <div className="overflow-x-auto rounded-lg border border-slate-300 bg-white">
                          <table className="w-full text-xs text-start border-collapse">
                            <thead>
                              <tr className="border-b border-slate-200 bg-slate-100 text-slate-700">
                                <th className="px-2.5 py-2 font-bold text-start">
                                  {STRINGS.lobby.matrixSideHeader}
                                </th>
                                <th className="px-2.5 py-2 font-bold text-start">
                                  {STRINGS.lobby.matrixChallengerHeader}
                                </th>
                                <th className="px-2.5 py-2 font-bold text-start">
                                  {STRINGS.lobby.matrixChallengedHeader}
                                </th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200">
                              <tr>
                                <th
                                  scope="row"
                                  className="px-2.5 py-2.5 font-semibold text-slate-900 align-top whitespace-nowrap"
                                >
                                  {STRINGS.lobby.matrixValidRow}
                                </th>
                                <td className="px-2.5 py-2.5 align-top">
                                  <div className="flex flex-col gap-1.5">
                                    <label className="inline-flex items-center gap-1.5">
                                      <input
                                        type="number"
                                        min={-99}
                                        max={99}
                                        aria-label="Valid move challenger points"
                                        value={matrixDraftValue('validChallengerPts')}
                                        onFocus={() =>
                                          setActiveEdit({
                                            field: 'validChallengerPts',
                                            value: String(currentChallenge.rules.validChallengerPts),
                                          })
                                        }
                                        onChange={(e) =>
                                          setActiveEdit({
                                            field: 'validChallengerPts',
                                            value: e.target.value,
                                          })
                                        }
                                        onBlur={() => commitMatrixPts('validChallengerPts')}
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter') {
                                            e.preventDefault();
                                            commitMatrixPts('validChallengerPts');
                                          }
                                        }}
                                        className="w-16 min-h-[32px] rounded border border-slate-300 bg-white px-2 text-xs font-mono tabular-nums text-slate-900 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                                      />
                                      <span className="text-slate-500">pts</span>
                                    </label>
                                    <label className="inline-flex items-center gap-1.5 font-medium text-slate-800 cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={currentChallenge.rules.validChallengerBurn}
                                        onChange={(e) =>
                                          updateChallenge({
                                            rules: {
                                              ...currentChallenge.rules,
                                              validChallengerBurn: e.target.checked,
                                            },
                                          })
                                        }
                                        className="h-4 w-4 rounded border-slate-300 accent-emerald-800"
                                      />
                                      <span>{STRINGS.lobby.matrixTurnBurnLabel}</span>
                                    </label>
                                  </div>
                                </td>
                                <td className="px-2.5 py-2.5 align-top">
                                  <label className="inline-flex items-center gap-1.5">
                                    <input
                                      type="number"
                                      min={-99}
                                      max={99}
                                      aria-label="Valid move challenged points"
                                      value={matrixDraftValue('validChallengedPts')}
                                      onFocus={() =>
                                        setActiveEdit({
                                          field: 'validChallengedPts',
                                          value: String(currentChallenge.rules.validChallengedPts),
                                        })
                                      }
                                      onChange={(e) =>
                                        setActiveEdit({
                                          field: 'validChallengedPts',
                                          value: e.target.value,
                                        })
                                      }
                                      onBlur={() => commitMatrixPts('validChallengedPts')}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                          e.preventDefault();
                                          commitMatrixPts('validChallengedPts');
                                        }
                                      }}
                                      className="w-16 min-h-[32px] rounded border border-slate-300 bg-white px-2 text-xs font-mono tabular-nums text-slate-900 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                                    />
                                    <span className="text-slate-500">pts</span>
                                  </label>
                                </td>
                              </tr>
                              <tr>
                                <th
                                  scope="row"
                                  className="px-2.5 py-2.5 font-semibold text-slate-900 align-top whitespace-nowrap"
                                >
                                  {STRINGS.lobby.matrixInvalidRow}
                                </th>
                                <td className="px-2.5 py-2.5 align-top">
                                  <label className="inline-flex items-center gap-1.5">
                                    <input
                                      type="number"
                                      min={-99}
                                      max={99}
                                      aria-label="Invalid move challenger points"
                                      value={matrixDraftValue('invalidChallengerPts')}
                                      onFocus={() =>
                                        setActiveEdit({
                                          field: 'invalidChallengerPts',
                                          value: String(
                                            currentChallenge.rules.invalidChallengerPts,
                                          ),
                                        })
                                      }
                                      onChange={(e) =>
                                        setActiveEdit({
                                          field: 'invalidChallengerPts',
                                          value: e.target.value,
                                        })
                                      }
                                      onBlur={() => commitMatrixPts('invalidChallengerPts')}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                          e.preventDefault();
                                          commitMatrixPts('invalidChallengerPts');
                                        }
                                      }}
                                      className="w-16 min-h-[32px] rounded border border-slate-300 bg-white px-2 text-xs font-mono tabular-nums text-slate-900 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                                    />
                                    <span className="text-slate-500">pts</span>
                                  </label>
                                </td>
                                <td className="px-2.5 py-2.5 align-top">
                                  <div className="flex flex-col gap-1.5">
                                    <label className="inline-flex items-center gap-1.5">
                                      <input
                                        type="number"
                                        min={-99}
                                        max={99}
                                        aria-label="Invalid move challenged points"
                                        value={matrixDraftValue('invalidChallengedPts')}
                                        onFocus={() =>
                                          setActiveEdit({
                                            field: 'invalidChallengedPts',
                                            value: String(
                                              currentChallenge.rules.invalidChallengedPts,
                                            ),
                                          })
                                        }
                                        onChange={(e) =>
                                          setActiveEdit({
                                            field: 'invalidChallengedPts',
                                            value: e.target.value,
                                          })
                                        }
                                        onBlur={() => commitMatrixPts('invalidChallengedPts')}
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter') {
                                            e.preventDefault();
                                            commitMatrixPts('invalidChallengedPts');
                                          }
                                        }}
                                        className="w-16 min-h-[32px] rounded border border-slate-300 bg-white px-2 text-xs font-mono tabular-nums text-slate-900 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                                      />
                                      <span className="text-slate-500">pts</span>
                                    </label>
                                    <span className="inline-flex items-center rounded border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700 w-fit">
                                      {STRINGS.lobby.matrixVoidFixedLabel}
                                    </span>
                                  </div>
                                </td>
                              </tr>
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </div>
                  ) : null}

                  <p className="text-xs text-slate-600">
                    {formatChallengeRulesSummary(currentChallenge)}
                  </p>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-emerald-200/70 bg-white p-4 sm:p-5 flex flex-col gap-4 shadow-2xs">
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                  <div>
                    <dt className="text-slate-500">{STRINGS.lobby.lobbyPresetLabel}</dt>
                    <dd className="font-semibold text-slate-900 mt-0.5">
                      {selectedPreset === 'tournament'
                        ? STRINGS.lobby.presetOfficialTournament
                        : STRINGS.lobby.presetCustom}
                    </dd>
                  </div>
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
                  <div>
                    <dt className="text-slate-500">{STRINGS.lobby.dictionarySectionTitle}</dt>
                    <dd className="font-semibold text-slate-900 mt-0.5">
                      {currentChallenge.judgeMode === 'dictionary'
                        ? `${currentChallenge.dictionaryMeta?.name ?? 'Dictionary'} (${currentChallenge.strictReject ? 'Strict Reject' : 'Challenges Allowed'})`
                        : 'Manual Host Ruling'}
                    </dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-slate-500">{STRINGS.lobby.challengeSectionTitle}</dt>
                    <dd className="font-semibold text-slate-900 mt-0.5">
                      {formatChallengeRulesSummary(currentChallenge)}
                    </dd>
                  </div>
                </dl>
              </div>
            )}

            {/* 4. Turn Order & Start Game */}
            <div className="rounded-xl border border-emerald-200/70 bg-white p-4 sm:p-5 flex flex-col gap-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-bold text-slate-900">
                  {STRINGS.lobby.turnOrderTitle}
                </h3>
                {isHost && orderedPlayers.length >= 2 && (
                  <button
                    type="button"
                    onClick={randomizeOrder}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-900 bg-emerald-800 px-2.5 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 cursor-pointer"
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
                            className="p-1.5 rounded-md border border-emerald-900 bg-emerald-800 text-white hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shadow-xs"
                          >
                            <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === orderedPlayers.length - 1}
                            onClick={() => moveOrder(idx, 1)}
                            aria-label={`Move ${p.name} down`}
                            className="p-1.5 rounded-md border border-emerald-900 bg-emerald-800 text-white hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shadow-xs"
                          >
                            <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      )}
                    </li>
                  ))}
                </ol>
              )}

              {/* Start CTA */}
              {isHost ? (
                <div className="border-t border-slate-100 pt-3 flex flex-col gap-2">
                  {orderedPlayers.length < 2 && (
                    <p className="text-xs font-medium text-amber-800">
                      {STRINGS.lobby.needPlayers}
                    </p>
                  )}
                  <button
                    type="button"
                    disabled={orderedPlayers.length < 2 || orderedPlayers.length > 4}
                    onClick={onStartGame}
                    className="w-full min-h-[48px] rounded-lg border border-emerald-950 bg-emerald-900 px-4 py-3 text-sm font-semibold text-white shadow-xs hover:bg-emerald-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    {STRINGS.lobby.startGame}
                  </button>
                </div>
              ) : (
                <p className="border-t border-slate-100 pt-3 text-sm text-slate-600">
                  {STRINGS.lobby.waitingForHost}
                </p>
              )}
            </div>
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
