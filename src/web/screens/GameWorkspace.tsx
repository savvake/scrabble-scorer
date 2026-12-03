import React, {useEffect, useMemo, useState} from 'react';
import {
  AlertTriangle,
  ChevronDown,
  Clock,
  Eye,
  Flag,
  Monitor,
  Smartphone,
  Volume2,
  VolumeX,
  Layers,
} from 'lucide-react';
import {STANDARD_LAYOUT} from '../../engine/layout.ts';
import {scoreMove} from '../../engine/scoring.ts';
import {getOvertimeSeconds} from '../../engine/timer.ts';
import type {GameState, Member, PlacedTile, PlayerId} from '../../engine/types.ts';
import {isStrictRackMode} from '../../engine/index.ts';
import {useBoardCenter} from '../hooks/useBoardCenter.ts';
import {Board} from '../components/Board.tsx';
import {ConfirmDialog} from '../components/ConfirmDialog.tsx';
import {HostCtlModal, type HostModalFocus} from '../components/HostCtlModal.tsx';
import {MoveHistory} from '../components/MoveHistory.tsx';
import {MovePreview} from '../components/MovePreview.tsx';
import {HostBubbles} from '../components/HostBubbles.tsx';
import {LogDrawer} from '../components/LogDrawer.tsx';
import {Popup} from '../components/Popup.tsx';
import {RackDock} from '../components/RackDock.tsx';
import {Scoreboard} from '../components/Scoreboard.tsx';
import {SpectatorRackPanel} from '../components/SpectatorRackPanel.tsx';
import {TilePalette} from '../components/TilePalette.tsx';
import {TimerDisplay} from '../components/TimerDisplay.tsx';
import {useTenSecondAudioCue} from '../hooks/useAudioCue.ts';
import {type ConnectionStatus} from '../net/socketClient.ts';
import {useAppStore, type ViewMode} from '../store/appStore.ts';
import {STRINGS} from '../strings.ts';

interface GameWorkspaceProps {
  game: GameState;
  members?: Member[];
  myMemberId?: string;
  myRole: 'player' | 'spectator';
  isHost: boolean;
  clockOffsetMs: number;
  connectionStatus?: ConnectionStatus;
  roomCode?: string;
  localMode?: boolean;
  onSubmitMove: (tiles: PlacedTile[]) => void;
  onPass: () => void;
  onExchange: (tileCount?: number, symbols?: string[]) => void;
  onPause: () => void;
  onResume: () => void;
  onUndo: () => void;
  onSkipTurn: () => void;
  onAdjustScore: (playerId: PlayerId, delta: number, reason: string) => void;
  onEndGame: (declaredBy?: PlayerId) => void;
  onSetRack?: (symbols: string[], playerId?: PlayerId) => void;
  onReorderRack?: (symbols: string[], playerId?: PlayerId) => void;
  onHostSetRack?: (playerId: PlayerId, symbols: string[]) => void;
  onKick?: (memberId: string) => void;
  onTransferHost?: (memberId: string) => void;
  rackLocked?: boolean;
  onRevealRack?: () => void;
  onLockRack?: () => void;
  onResetLocalGame?: () => void;
}

export const GameWorkspace: React.FC<GameWorkspaceProps> = ({
  game,
  members = [],
  myMemberId,
  myRole,
  isHost,
  clockOffsetMs,
  connectionStatus = 'connected',
  roomCode,
  localMode = false,
  onSubmitMove,
  onPass,
  onExchange,
  onPause,
  onResume,
  onUndo,
  onSkipTurn,
  onAdjustScore,
  onEndGame,
  onSetRack,
  onReorderRack,
  onHostSetRack,
  onKick,
  onTransferHost,
  rackLocked = false,
  onRevealRack,
  onLockRack,
  onResetLocalGame,
}) => {
  const {
    draftTiles,
    draftSlotIndices,
    cursor,
    blankPending,
    entryError,
    actionError,
    clearActionError,
    viewModeOverride,
    setViewModeOverride,
    soundEnabled,
    setSoundEnabled,
    tapCell,
    moveCursorStep,
    placeFromPalette,
    placeFromRackSlot,
    typeText,
    backspaceDraft,
    toggleBlankPending,
    clearDraft,
    clearCursor,
    leaveRoom,
    showHeader,
    setShowHeader,
  } = useAppStore();

  const [hostModalOpen, setHostModalOpen] = useState(false);
  const [hostModalFocus, setHostModalFocus] = useState<HostModalFocus>('all');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [confirmOutOpen, setConfirmOutOpen] = useState(false);
  const [passOpen, setPassOpen] = useState(false);
  const [focusTick, setFocusTick] = useState(0);
  const [nowBaseMs, setNowBaseMs] = useState(() => Date.now());
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 1024px)').matches
      : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);

  const suppressKeyboard = isStrictRackMode(game.settings.distributionMode);

  const myPlayers = useMemo(
    () =>
      game.players.filter(
        (p) => p.memberId === myMemberId && (myRole === 'player' || Boolean(p.isLocal)),
      ),
    [game.players, myMemberId, myRole],
  );
  const myPlayer = myPlayers.find((p) => !p.isLocal) ?? myPlayers[0];

  const canUsePlayView = localMode || isHost || myRole !== 'spectator';

  const defaultView: ViewMode = useMemo(() => {
    if (localMode) return 'play';
    if (myPlayers.length === 0) return 'board';
    return 'play';
  }, [localMode, myPlayers.length]);

  const activeView: ViewMode = !canUsePlayView ? 'board' : (viewModeOverride ?? defaultView);

  useTenSecondAudioCue(game, clockOffsetMs, soundEnabled);

  // Live 250ms tick for overtime banner transitions
  useEffect(() => {
    if (game.settings.timer.mode === 'none' || game.status !== 'in_progress') return;
    const id = setInterval(() => setNowBaseMs(Date.now()), 250);
    return () => clearInterval(id);
  }, [game.settings.timer.mode, game.status]);

  // Screen wake lock on Board View
  useEffect(() => {
    if (activeView !== 'board') return;
    let wakeLock: {release: () => Promise<void>} | null = null;
    const nav = navigator as Navigator & {
      wakeLock?: {request: (type: 'screen') => Promise<{release: () => Promise<void>}>};
    };
    if (nav.wakeLock) {
      nav.wakeLock
        .request('screen')
        .then((wl) => {
          wakeLock = wl;
        })
        .catch(() => {});
    }
    return () => {
      wakeLock?.release().catch(() => {});
    };
  }, [activeView]);

  const isStrictRack = isStrictRackMode(game.settings.distributionMode);
  const activePlayer = game.players[game.turnIndex];
  const isOwnedActive = Boolean(activePlayer && myPlayers.some((p) => p.id === activePlayer.id));
  const isMyTurn = localMode || isOwnedActive;
  const canAct = game.status === 'in_progress' && isMyTurn;
  const inOvertime =
    Boolean(activePlayer) &&
    game.status === 'in_progress' &&
    game.settings.timer.mode !== 'none' &&
    getOvertimeSeconds(
      game.clock,
      activePlayer.id,
      game.settings.timer,
      nowBaseMs + clockOffsetMs,
    ) > 0;

  const isRtl = game.settings.tileSet.direction === 'rtl';

  const submitIfValid = () => {
    if (!canAct || draftTiles.length === 0) return;
    const scored = scoreMove(game.board, STANDARD_LAYOUT, game.settings.tileSet, draftTiles);
    if (scored.ok) {
      onSubmitMove(draftTiles);
    }
  };

  // Workspace keyboard fallback so typing continues smoothly after palette/preview clicks
  useEffect(() => {
    if (activeView !== 'play' || !canAct) return;
    const onWindowKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      const target = e.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) {
          return;
        }
        if (typeof target.closest === 'function' && target.closest('[role="dialog"]')) return;
        if ((e.key === 'Enter' || e.key === ' ') && (tag === 'BUTTON' || tag === 'A')) {
          return;
        }
      }

      if (e.key === 'Backspace') {
        e.preventDefault();
        backspaceDraft();
      } else if (e.key === '?') {
        e.preventDefault();
        toggleBlankPending();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (draftTiles.length > 0) {
          const scored = scoreMove(game.board, STANDARD_LAYOUT, game.settings.tileSet, draftTiles);
          if (scored.ok) {
            onSubmitMove(draftTiles);
          }
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        moveCursorStep(-1, 0);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        moveCursorStep(1, 0);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        moveCursorStep(0, isRtl ? 1 : -1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        moveCursorStep(0, isRtl ? -1 : 1);
      } else if (e.key.length === 1 && cursor) {
        e.preventDefault();
        typeText(game, e.key);
      }
    };

    window.addEventListener('keydown', onWindowKeyDown);
    return () => window.removeEventListener('keydown', onWindowKeyDown);
  }, [
    activeView,
    canAct,
    cursor,
    draftTiles,
    game,
    isRtl,
    backspaceDraft,
    toggleBlankPending,
    moveCursorStep,
    typeText,
    onSubmitMove,
  ]);

  // Tapping anywhere outside interactive buttons/controls deselects the active board cursor
  useEffect(() => {
    if (activeView !== 'play' || !canAct || !cursor) return;
    const onDocumentClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        typeof target.closest === 'function' &&
        target.closest(
          'button, input, select, textarea, a, label, [role="button"], [role="dialog"], [role="grid"]',
        )
      ) {
        return;
      }
      clearCursor();
    };
    document.addEventListener('click', onDocumentClick);
    return () => document.removeEventListener('click', onDocumentClick);
  }, [activeView, canAct, cursor, clearCursor]);

  const myMember = members.find((m) => m.id === myMemberId);
  const myDisplayName =
    myMember?.name ?? myPlayer?.name ?? (localMode ? (activePlayer?.name ?? 'Local') : 'Unknown');
  const myDisplayId = myMemberId ?? myPlayer?.memberId ?? (localMode ? 'local' : '—');
  const myRoleLabel = localMode
    ? STRINGS.play.roleOfflineLocal
    : myRole === 'player'
      ? isHost
        ? `${STRINGS.play.roleHost} · ${STRINGS.play.rolePlayer}`
        : STRINGS.play.rolePlayer
      : isHost
        ? `${STRINGS.play.roleHost} · ${STRINGS.play.roleSpectator}`
        : STRINGS.play.roleSpectator;
  const connStatusLabel = localMode
    ? STRINGS.play.statusOnline
    : connectionStatus === 'reconnecting'
      ? STRINGS.play.statusReconnecting
      : connectionStatus === 'connecting'
        ? STRINGS.play.statusConnecting
        : connectionStatus === 'disconnected' || (myMember && !myMember.connected)
          ? STRINGS.play.statusOffline
          : STRINGS.play.statusOnline;
  const turnPhaseLabel =
    game.status === 'paused'
      ? STRINGS.play.statusPaused
      : isMyTurn
        ? STRINGS.play.statusYourTurn
        : STRINGS.play.statusWaiting;
  const myStatusLabel = localMode ? turnPhaseLabel : `${connStatusLabel} · ${turnPhaseLabel}`;

  const undoneSet = new Set(game.undoneSeqs);
  const lastEffectiveMove = [...game.events]
    .reverse()
    .find((e) => e.type === 'MOVE' && !undoneSet.has(e.seq)) as
    | Extract<(typeof game.events)[number], {type: 'MOVE'}>
    | undefined;
  const lastMovePlayer = lastEffectiveMove
    ? game.players.find((p) => p.id === lastEffectiveMove.playerId)
    : undefined;
  const lastMoveOverrideActor =
    lastEffectiveMove && lastMovePlayer && lastEffectiveMove.byMemberId !== lastMovePlayer.memberId
      ? (members.find((m) => m.id === lastEffectiveMove.byMemberId)?.name ??
        game.players.find((p) => p.memberId === lastEffectiveMove.byMemberId)?.name ??
        STRINGS.play.roleHost)
      : null;

  const currentPlayingPlayer = localMode
    ? activePlayer
    : isOwnedActive
      ? activePlayer
      : myPlayers[0];
  const myRack = currentPlayingPlayer
    ? game.myRacks
      ? (game.myRacks[currentPlayingPlayer.id] ?? [])
      : (game.racks?.[currentPlayingPlayer.id] ??
        game.allRacks?.[currentPlayingPlayer.id] ??
        game.myRack ??
        [])
    : [];
  const hasTilesOnRack = isStrictRack && myRack.length > 0;
  const canEditMyRack =
    Boolean(currentPlayingPlayer) && (game.status === 'in_progress' || game.status === 'paused');

  const hasLocalSeatsOnDevice = !localMode && myPlayers.some((p) => Boolean(p.isLocal));
  const isRemoteLoggedInTurn = Boolean(
    activePlayer && !myPlayers.some((p) => p.id === activePlayer.id),
  );
  const showRemoteWaitingScreen =
    activeView === 'play' &&
    hasLocalSeatsOnDevice &&
    isRemoteLoggedInTurn &&
    (game.status === 'in_progress' || game.status === 'paused');

  const scorelessLimitReached =
    game.settings.scorelessTurnLimit > 0 &&
    game.consecutiveScoreless >= game.settings.scorelessTurnLimit;

  const lastMoveRackCount = lastEffectiveMove
    ? (game.rackCounts?.[lastEffectiveMove.playerId] ??
      (lastEffectiveMove.playerId === currentPlayingPlayer?.id ? myRack.length : undefined))
    : undefined;
  const emptiedByLastMove =
    game.settings.distributionMode === 'auto' &&
    game.status === 'in_progress' &&
    (game.bagTotal ?? 0) === 0 &&
    lastEffectiveMove &&
    lastMoveRackCount === 0
      ? game.players.find((p) => p.id === lastEffectiveMove.playerId)
      : undefined;

  const boardRef = useBoardCenter<HTMLDivElement>(
    activeView === 'play' && !showRemoteWaitingScreen,
    `${game.turnIndex}:${activeView}`,
  );

  const liveAnnouncement = useMemo(() => {
    if (!activePlayer) return '';
    const lastWordText = lastEffectiveMove
      ? ` Last move: ${lastEffectiveMove.words.map((w) => w.text).join(', ')} for ${lastEffectiveMove.score} points.`
      : '';
    return `Turn ${game.turnNumber}: ${activePlayer.name} to play.${lastWordText}`;
  }, [activePlayer, game.turnNumber, lastEffectiveMove]);

  const bannerTone =
    activePlayer && isMyTurn && game.status === 'in_progress'
      ? inOvertime
        ? 'border-red-600 bg-red-500/15 backdrop-blur-sm animate-turn-pulse'
        : 'border-emerald-700 bg-emerald-500/15 backdrop-blur-sm animate-turn-pulse'
      : 'border-slate-300 bg-white/40 backdrop-blur-sm';

  const showSurrender =
    Boolean(currentPlayingPlayer) &&
    !showRemoteWaitingScreen &&
    (game.status === 'in_progress' || game.status === 'paused');

  const isInGame = game.status === 'in_progress' || game.status === 'paused';

  // Pinned Top HUD
  const scored =
    draftTiles.length > 0 ? scoreMove(game.board, STANDARD_LAYOUT, game.settings.tileSet, draftTiles) : null;
  const canSubmit = Boolean(scored && scored.ok && canAct);

  const hud = (
    <section
      aria-label="Turn, timer, and signed-in player details"
      className={`relative shrink-0 z-30 flex flex-col gap-1.5 rounded-xl border-2 px-3 py-2 shadow-sm pe-12 sm:pe-3 ${bannerTone}`}
    >
      {/* Row 1: identity, turn/timer summary, shield host toggle, view toggle, details chevron */}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 flex items-center gap-2 text-xs text-slate-700 truncate">
          <span className="hidden md:inline font-medium text-slate-500 shrink-0">
            {STRINGS.play.signedInAs}:{' '}
          </span>
          <strong className="text-sm sm:text-base font-semibold text-slate-950 truncate">
            <bdi>{myDisplayName}</bdi>
          </strong>
          {activePlayer && (
            <span className="hidden sm:inline font-medium text-slate-500 truncate">
              {isMyTurn ? (
                <>
                  <span className="truncate">
                    {localMode || myPlayers.length >= 2 || activePlayer.isLocal
                      ? `TURN: ${activePlayer.name}`
                      : STRINGS.play.yourTurn}
                  </span>
                  {inOvertime && (
                    <span className="ms-1.5 rounded bg-red-700 px-1.5 py-0.5 text-[9px] font-bold text-white shrink-0">
                      OVERTIME
                    </span>
                  )}
                </>
              ) : (
                `${STRINGS.play.notYourTurn} ${activePlayer.name} is playing`
              )}
            </span>
          )}
          {activePlayer && game.settings.timer.mode !== 'none' && (
            <span
              data-testid="hud-active-timer"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-slate-700 bg-slate-900 text-amber-300 font-mono text-xs sm:text-sm font-bold shadow-xs shrink-0 tabular-nums"
            >
              <Clock className="h-3 w-3 sm:h-3.5 sm:w-3.5 text-amber-400" aria-hidden="true" />
              <TimerDisplay
                game={game}
                playerId={activePlayer.id}
                clockOffsetMs={clockOffsetMs}
                compact
                className={inOvertime ? 'text-red-400' : 'text-amber-300'}
              />
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isHost && (
            <HostBubbles
              game={game}
              hasRackEdit={Boolean(onHostSetRack)}
              onPause={onPause}
              onResume={onResume}
              onUndo={onUndo}
              onSkipTurn={onSkipTurn}
              onOpenEndGame={() => {
                setHostModalFocus('end');
                setHostModalOpen(true);
              }}
              onOpenRackEdit={() => {
                setHostModalFocus('rack');
                setHostModalOpen(true);
              }}
              onOpenHostModal={() => {
                setHostModalFocus('all');
                setHostModalOpen(true);
              }}
            />
          )}

          {canUsePlayView && (
            <button
              type="button"
              onClick={() => setViewModeOverride(activeView === 'play' ? 'board' : 'play')}
              aria-label={activeView === 'play' ? STRINGS.play.boardView : STRINGS.play.playView}
              title={activeView === 'play' ? STRINGS.play.boardView : STRINGS.play.playView}
              className="flex h-9 w-9 items-center justify-center rounded-xl bg-white text-slate-900 shadow-xl hover:bg-slate-100 cursor-pointer"
            >
              {activeView === 'play' ? (
                <Monitor className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Smartphone className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          )}

          {isInGame && (
            <button
            type="button"
            onClick={() => setShowHeader(!showHeader)}
            aria-pressed={showHeader}
            aria-label={showHeader ? 'Hide app header' : 'Show app header'}
            title={showHeader ? 'Hide app header' : 'Show app header'}
            className={`flex h-9 w-9 items-center justify-center rounded-xl shadow-xl cursor-pointer ${
              showHeader
              ? 'bg-emerald-800 text-white hover:bg-emerald-700'
              : 'bg-white text-slate-900 hover:bg-slate-100'
            }`}
            >
              <Layers className="h-4 w-4" aria-hidden="true" />
            </button>
          )}

          {activeView === 'play' && (
            <button
              type="button"
              onClick={() => setDetailsOpen((o) => !o)}
              aria-expanded={detailsOpen}
              aria-label={detailsOpen ? 'Hide details' : 'Show details'}
              title="Details & Settings"
              className="flex h-9 w-9 items-center justify-center rounded-xl bg-white text-slate-900 shadow-xl hover:bg-slate-100 cursor-pointer"
            >
              <ChevronDown
                className={`h-4 w-4 transition-transform ${detailsOpen ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>
          )}
        </div>
      </div>

      {/* Signed-in details & mode info: popover on Play View (prevents board shift), inline on Big Screen */}
      {(activeView === 'board' || detailsOpen) && (
        <div
          className={
            activeView === 'play'
              ? 'absolute inset-x-0 top-full mt-1.5 z-40 flex flex-col gap-3 rounded-xl border-2 border-slate-700 bg-white p-3 text-xs text-slate-800 shadow-2xl'
              : 'flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-slate-200/80 pt-1.5 text-xs text-slate-700'
          }
        >
          {game.settings.timer.mode !== 'none' && (
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              <span className="font-medium text-slate-700">Audio Turn Alert</span>
              <button
                type="button"
                onClick={() => setSoundEnabled(!soundEnabled)}
                aria-pressed={soundEnabled}
                aria-label="Toggle 10-second audio alert"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-bold text-slate-900 hover:bg-slate-100 cursor-pointer"
              >
                {soundEnabled ? (
                  <Volume2 className="h-3.5 w-3.5 text-emerald-800" aria-hidden="true" />
                ) : (
                  <VolumeX className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                )}
                <span>10s Cue ({soundEnabled ? 'On' : 'Off'})</span>
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="inline-flex items-center gap-1.5">
              {roomCode && (
                <span className="font-mono font-bold text-slate-900">Room: {roomCode}</span>
              )}
              {localMode && (
                <span className="font-semibold text-slate-900">
                  {STRINGS.lobby.singleDeviceBadge}
                </span>
              )}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="font-medium text-slate-500">{STRINGS.play.roleLabel}: </span>
              <span className="rounded border border-slate-300 bg-slate-50 px-1.5 py-0.5 font-semibold text-slate-900">
                {myRoleLabel}
              </span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="font-medium text-slate-500">{STRINGS.play.statusLabel}: </span>
              <span
                className={`rounded border px-1.5 py-0.5 font-semibold ${
                  connStatusLabel !== STRINGS.play.statusOnline
                    ? 'border-amber-300 bg-amber-50 text-amber-950'
                    : isMyTurn
                      ? 'border-emerald-300 bg-emerald-100 text-emerald-950'
                      : 'border-slate-300 bg-slate-100 text-slate-800'
                }`}
              >
                {myStatusLabel}
              </span>
            </span>
            <span className="inline-flex items-center gap-1.5 break-all">
              <span className="font-medium text-slate-500">{STRINGS.play.memberIdLabel}: </span>
              <span className="font-mono text-[11px] font-medium text-slate-800">
                {myDisplayId}
              </span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="font-medium text-slate-500">Mode: </span>
              <span className="font-semibold text-slate-900">
                {game.settings.distributionMode === 'auto'
                  ? STRINGS.play.autoModeBadge
                  : game.settings.distributionMode === 'manual'
                    ? STRINGS.play.rackModeBadge
                    : STRINGS.lobby.distributionOff}
              </span>
            </span>
            {!localMode && (
              <button
                type="button"
                onClick={() => leaveRoom()}
                className={`${showSurrender ? '' : 'ms-auto'} inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border-2 border-slate-700 bg-white px-3 text-xs font-bold text-slate-900 hover:bg-slate-100 cursor-pointer whitespace-nowrap shrink-0`}
              >
                {STRINGS.lobby.leaveRoom}
              </button>
            )}
            {localMode && onResetLocalGame && (
              <button
                type="button"
                onClick={onResetLocalGame}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border-2 border-red-800 bg-red-50 px-3 text-xs font-bold text-red-900 hover:bg-red-100 cursor-pointer whitespace-nowrap shrink-0"
              >
                {STRINGS.play.resetLocalGame}
              </button>
            )}
            {showSurrender && (
              <button
                type="button"
                onClick={() => {
                  setDetailsOpen(false);
                  setConfirmOutOpen(true);
                }}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border-2 border-amber-800 bg-amber-400 px-3 text-xs font-bold text-amber-950 hover:bg-amber-300 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                {hasTilesOnRack ? STRINGS.play.surrender : STRINGS.play.outOfTiles}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );

  return (
    <main className="mx-auto flex h-full w-full lg:pl-[21rem] lg:max-w-none max-w-7xl flex-1 flex-col gap-2 overflow-hidden px-2 py-2 sm:px-6 sm:py-3">
      <div className="sr-only" aria-live="polite">
        {liveAnnouncement}
      </div>

      {/* Status Banners */}
      {!localMode && connectionStatus !== 'connected' && (
        <div
          role="status"
          className="shrink-0 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs sm:text-sm font-medium text-amber-950"
        >
          {connectionStatus === 'reconnecting'
            ? STRINGS.play.reconnectingBanner
            : STRINGS.play.offlineBanner}
        </div>
      )}

      {game.status === 'paused' && (
        <div
          role="status"
          className="shrink-0 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 flex items-center justify-between text-xs sm:text-sm font-semibold text-amber-950"
        >
          <span>{STRINGS.play.pausedBanner}</span>
          {isHost && (
            <button
              type="button"
              onClick={onResume}
              className="rounded-xl bg-indigo-800 px-3 py-1 text-xs font-bold text-white hover:bg-indigo-700 cursor-pointer whitespace-nowrap shrink-0"
            >
              {STRINGS.host.resume}
            </button>
          )}
        </div>
      )}

      {scorelessLimitReached && (
        <div
          role="status"
          className="shrink-0 rounded-lg bg-amber-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm text-amber-950"
        >
          <span>
            <strong>
              {STRINGS.play.scorelessBanner}: {game.consecutiveScoreless}/
              {game.settings.scorelessTurnLimit}
            </strong>{' '}
            — Consider ending the game if no playable moves remain.
          </span>
          {isHost && (
            <button
              type="button"
              onClick={() => onEndGame(undefined)}
              className="rounded-xl bg-amber-500 px-3 py-1 text-xs font-bold text-white hover:bg-amber-300 cursor-pointer whitespace-nowrap shrink-0"
            >
              {STRINGS.host.endGame}
            </button>
          )}
        </div>
      )}

      {emptiedByLastMove && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Game end"
        >
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 text-center shadow-2xl">
            <p className="text-lg font-bold text-slate-900">Bag is empty</p>
            <p className="mt-2 text-sm text-slate-700">
              <bdi className="font-semibold">{emptiedByLastMove.name}</bdi> is out of tiles.
            </p>
            {(isHost || emptiedByLastMove.memberId === myMemberId) && (
              <button
                type="button"
                onClick={() => onEndGame(emptiedByLastMove.id)}
                className="mt-5 min-h-[52px] w-full rounded-xl border-2 border-emerald-950 bg-emerald-800 px-4 text-base font-bold text-white hover:bg-emerald-700 cursor-pointer"
              >
                {STRINGS.play.declareGameEnd}
              </button>
            )}
          </div>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="shrink-0 rounded-lg border border-red-200 bg-red-50 px-3 py-2 flex items-center justify-between text-xs sm:text-sm font-medium text-red-800"
        >
          <span>{actionError}</span>
          <button
            type="button"
            onClick={clearActionError}
            className="rounded-lg border-2 border-red-700 bg-white px-2.5 py-1 text-xs font-bold text-red-800 hover:bg-red-100 cursor-pointer ms-4 whitespace-nowrap shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {(!isDesktop || showRemoteWaitingScreen) && hud}
      <aside className="contents lg:fixed lg:bottom-4 lg:left-4 lg:top-4 lg:flex lg:w-80 lg:flex-col lg:gap-3 lg:overflow-y-auto">

      {activeView === 'play' && !showRemoteWaitingScreen && (
        <>
        <div className="hidden lg:block shrink-0">
        <Scoreboard
        game={game}
        members={members}
        myMemberId={myMemberId}
        clockOffsetMs={clockOffsetMs}
        />
        </div>
        <div className="hidden lg:flex lg:min-h-0 lg:flex-1 lg:flex-col overflow-hidden">
        <MoveHistory game={game} members={members} maxHeightClass="max-h-full" />
        </div>
        </>
      )}



      <ConfirmDialog
        open={passOpen}
        title="Pass turn?"
        description="This logs a scoreless pass and advances to the next player."
        confirmLabel="Confirm Pass"
        onCancel={() => setPassOpen(false)}
        onConfirm={() => {
          setPassOpen(false);
          onPass();
        }}
      />
      </aside>

      {/* BOARD VIEW (Big Screen) */}
      {activeView === 'board' ? (
        <div className="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-12 gap-3 lg:gap-5 overflow-hidden">
          <div className="flex-1 min-h-0 lg:col-span-7 flex flex-col items-center justify-center overflow-hidden">
            <Board game={game} draftTiles={[]} cursor={null} interactive={false} fitStage />
          </div>

          <div className="shrink-0 max-h-[38dvh] lg:max-h-none lg:col-span-5 lg:h-full min-h-0 flex flex-col gap-3 overflow-y-auto pe-0.5">
            {isDesktop && hud}
            <Scoreboard
              game={game}
              members={members}
              myMemberId={myMemberId}
              clockOffsetMs={clockOffsetMs}
            />

            {/* Last Move Summary */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 shrink-0">
              <div className="text-xs font-semibold text-slate-500">Last Move</div>
              {lastEffectiveMove ? (
                <>
                  <div className="mt-1 flex items-baseline justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900">
                      <bdi>{lastMovePlayer?.name}</bdi> {STRINGS.history.played}{' '}
                      <span dir={game.settings.tileSet.direction}>
                        {lastEffectiveMove.words.map((w, i) => (
                          <React.Fragment key={i}>
                            {i > 0 && ', '}
                            <bdi className="font-bold">{w.text}</bdi>
                          </React.Fragment>
                        ))}
                      </span>
                    </span>
                    <span className="font-mono tabular-nums text-base font-bold text-emerald-800">
                      +{lastEffectiveMove.score}
                    </span>
                  </div>
                  {lastMoveOverrideActor && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-700">
                      <span className="inline-flex items-center rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-950">
                        {STRINGS.history.hostOverrideBadge}
                      </span>
                      <span>
                        {STRINGS.history.enteredBy}{' '}
                        <bdi className="font-medium text-slate-900">{lastMoveOverrideActor}</bdi>
                      </span>
                    </div>
                  )}
                </>
              ) : (
                <p className="mt-1 text-sm text-slate-500">Waiting for opening word.</p>
              )}
            </div>

            <SpectatorRackPanel game={game} members={members} hideOpenRacks={localMode} />
            <MoveHistory game={game} members={members} maxHeightClass="max-h-72" />
          </div>
        </div>
      ) : showRemoteWaitingScreen && activePlayer ? (
        /* PLAY VIEW — BLANK WAITING SCREEN (Remote Player's Turn) */
        <div className="flex-1 min-h-0 flex flex-col items-center justify-center gap-4 overflow-y-auto py-2">
          <section
            role="status"
            aria-label={STRINGS.play.waitingScreenAriaLabel}
            className="w-full max-w-lg rounded-2xl border-2 border-slate-300 bg-white px-6 py-8 text-center shadow-sm flex flex-col items-center gap-4"
          >
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500">
              <span
                className="h-3 w-3 rounded-xs shrink-0"
                style={{backgroundColor: activePlayer.color}}
                aria-hidden="true"
              />
              <span>
                {game.status === 'paused' ? STRINGS.play.statusPaused : STRINGS.play.statusWaiting}
              </span>
            </div>
            <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-950">
              {STRINGS.play.waitingForPlayer}{' '}
              <span className="text-emerald-900">
                <bdi>{activePlayer.name}</bdi>
              </span>{' '}
              {STRINGS.play.waitingRemoteSuffix}
            </h2>
            <p className="max-w-md text-sm text-slate-600">{STRINGS.play.waitingNoDeviceAction}</p>
            {game.settings.timer.mode !== 'none' && (
              <div className="rounded-xl border border-slate-200 bg-slate-900 px-5 py-3 text-2xl font-black text-amber-300 tabular-nums">
                <TimerDisplay
                  game={game}
                  playerId={activePlayer.id}
                  clockOffsetMs={clockOffsetMs}
                />
              </div>
            )}
          </section>
          <div className="w-full max-w-2xl">
            <Scoreboard
              game={game}
              members={members}
              myMemberId={myMemberId}
              clockOffsetMs={clockOffsetMs}
            />
          </div>
        </div>
      ) : (
        /* PLAY VIEW — VIEWPORT-LOCKED TABLETOP ARENA */
        <>
          <div className="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-12 lg:grid-rows-1 gap-2 lg:gap-5 overflow-hidden">
            <div
              ref={boardRef}
              className="relative flex-1 min-h-0 lg:col-span-7 flex flex-col items-center justify-center overflow-hidden"
            >
              <Board
                game={game}
                draftTiles={draftTiles}
                cursor={cursor}
                interactive={canAct && !rackLocked}
                focusTick={focusTick}
                suppressKeyboard={suppressKeyboard}
                fitStage
                showZoomToggle
                canSubmit={canSubmit && !rackLocked}
                scored={scored}
                onRecallDraft={rackLocked ? undefined : () => {
                  clearDraft();
                  setFocusTick((t) => t + 1);
                }}
                onPass={rackLocked ? undefined : () => setPassOpen(true)}
                onSubmitIfValid={rackLocked ? undefined : submitIfValid}
                onClearCursor={clearCursor}
                onTapCell={(r, c) => tapCell(game, r, c)}
                onTypeText={(text) => typeText(game, text)}
                onBackspace={backspaceDraft}
                onToggleBlank={toggleBlankPending}
                onMoveCursor={(dr, dc) => moveCursorStep(dr, dc)}
              />
            </div>

            <div className="shrink-0 lg:col-span-5 lg:min-h-0 lg:h-full flex flex-col lg:justify-end lg:gap-3 lg:overflow-visible overflow-hidden">
              {isDesktop && hud}
              <div className="shrink-0 p-1 rounded-xl">
                <MovePreview
                  game={game}
                  draftTiles={draftTiles}
                  entryError={entryError}
                />
              </div>

              {isStrictRack &&
                currentPlayingPlayer &&
                (rackLocked ? (
                  <section
                    role="region"
                    aria-label={STRINGS.play.curtainAriaLabel}
                    className="mx-auto flex w-full max-w-lg shrink-0 flex-col items-center gap-3 rounded-2xl border-2 border-slate-700 bg-slate-900 p-4 text-center text-white shadow-xl lg:max-w-none"
                  >
                    <p className="text-sm font-semibold">
                      {STRINGS.play.passDeviceTo}{' '}
                      <strong className="font-bold text-emerald-300">
                        <bdi>{currentPlayingPlayer.name}</bdi>
                      </strong>{' '}
                      — {STRINGS.play.curtainPromptSuffix}
                    </p>
                    <button
                      type="button"
                      onClick={onRevealRack}
                      aria-label={`Reveal ${currentPlayingPlayer.name}'s Rack`}
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border-2 border-emerald-950 bg-emerald-700 px-6 text-sm font-bold text-white shadow-sm hover:bg-emerald-600 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Eye className="h-4 w-4" aria-hidden="true" />
                      {STRINGS.play.revealRack}
                    </button>
                  </section>
                ) : (
                  <RackDock
                    settings={game.settings}
                    board={game.board}
                    myRack={myRack}
                    unseenCounts={game.unseenCounts}
                    bagTotal={game.bagTotal ?? 0}
                    draftTiles={draftTiles}
                    draftSlotIndices={draftSlotIndices}
                    entryError={entryError}
                    canAct={canAct}
                    canEditRack={canEditMyRack}
                    hasCursor={Boolean(cursor)}
                    playerName={currentPlayingPlayer.name}
                    playerColor={currentPlayingPlayer.color}
                    waitingForName={!isMyTurn && activePlayer ? activePlayer.name : undefined}
                    onLockRack={onLockRack}
                    onPlaceTile={(sym, slotIndex) => {
                      placeFromRackSlot(game, sym, slotIndex);
                      setFocusTick((t) => t + 1);
                    }}
                    onRecallDraft={() => {
                      clearDraft();
                      setFocusTick((t) => t + 1);
                    }}
                    onSetRack={(syms) => {
                      if (!onSetRack) return;
                      if (localMode || myPlayers.length >= 2 || currentPlayingPlayer?.isLocal) {
                        onSetRack(syms, currentPlayingPlayer?.id);
                      } else {
                        onSetRack(syms);
                      }
                    }}
                    onReorderRack={
                      onReorderRack
                        ? (syms) => {
                            if (
                              localMode ||
                              myPlayers.length >= 2 ||
                              currentPlayingPlayer?.isLocal
                            ) {
                              onReorderRack(syms, currentPlayingPlayer?.id);
                            } else {
                              onReorderRack(syms);
                            }
                          }
                        : undefined
                    }
                    onSubmit={() => onSubmitMove(draftTiles)}
                    onPass={onPass}
                    onExchange={onExchange}
                  />
                ))}

              {!isStrictRack && (
                <div className="shrink-0 max-h-[26dvh] lg:max-h-none overflow-y-auto rounded-xl border border-slate-300 bg-white p-1.5 lg:p-3">
                  <TilePalette
                    tileSet={game.settings.tileSet}
                    blankPending={blankPending}
                    disabled={!canAct}
                    onSelectSymbol={(sym) => {
                      placeFromPalette(game, sym);
                    }}
                    onToggleBlank={() => {
                      toggleBlankPending();
                    }}
                    onBackspace={() => {
                      backspaceDraft();
                    }}
                  />
                </div>
              )}
            </div>
          </div>

          <LogDrawer
            game={game}
            members={members}
            myMemberId={myMemberId}
            clockOffsetMs={clockOffsetMs}
          />
        </>
      )}

      <ConfirmDialog
        open={confirmOutOpen}
        title={hasTilesOnRack ? STRINGS.play.surrenderConfirmTitle : 'Declare out of tiles?'}
        description={
          hasTilesOnRack
            ? STRINGS.play.surrenderConfirmDesc
            : 'This stops the clocks and moves to ending where players enter their remaining tiles.'
        }
        confirmLabel={hasTilesOnRack ? STRINGS.play.surrender : 'Declare Out'}
        onCancel={() => setConfirmOutOpen(false)}
        onConfirm={() => {
          setConfirmOutOpen(false);
          const finisher = currentPlayingPlayer?.id ?? activePlayer?.id;
          onEndGame(finisher);
        }}
      />

      <HostCtlModal
        game={game}
        members={members}
        myMemberId={myMemberId}
        isOpen={hostModalOpen}
        focusSection={hostModalFocus}
        requireRackConfirm={localMode}
        onClose={() => setHostModalOpen(false)}
        onAdjustScore={onAdjustScore}
        onEndGame={() => onEndGame(undefined)}
        onHostSetRack={onHostSetRack}
        onKick={onKick}
        onTransferHost={onTransferHost}
      />

      {blankPending && activeView === 'play' && canAct && !rackLocked && (
        <Popup
          title={STRINGS.play.blankPrompt}
          onClose={() => {
            toggleBlankPending();
            setFocusTick((t) => t + 1);
          }}
        >
          {entryError && (
            <p role="alert" className="text-xs font-medium text-rose-700">
              {entryError}
            </p>
          )}
          <div
            dir={game.settings.tileSet.direction}
            className="flex flex-wrap gap-1.5"
            role="group"
            aria-label="Blank tile letter choices"
          >
            {game.settings.tileSet.tiles.map((t) => (
              <button
                key={t.symbol}
                type="button"
                aria-label={`Place ${t.symbol} (${t.points} pts)`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  placeFromPalette(game, t.symbol);
                  setFocusTick((tTick) => tTick + 1);
                }}
                className="min-h-[44px] min-w-[44px] px-2 flex items-center justify-center rounded-lg border border-dashed border-amber-400 bg-amber-50 font-bold text-base text-amber-950 shadow-xs hover:bg-amber-100 active:scale-95 transition-transform cursor-pointer"
              >
                <bdi>{t.symbol}</bdi>
              </button>
            ))}
          </div>
        </Popup>
      )}
    </main>
  );
};
