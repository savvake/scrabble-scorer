import React, {useEffect, useMemo, useState} from 'react';
import {
  AlertTriangle,
  ChevronDown,
  Eye,
  Flag,
  Monitor,
  Smartphone,
  Volume2,
  VolumeX,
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
  onSetRack?: (symbols: string[]) => void;
  onReorderRack?: (symbols: string[]) => void;
  onHostSetRack?: (playerId: PlayerId, symbols: string[]) => void;
  onKick?: (memberId: string) => void;
  onTransferHost?: (memberId: string) => void;
  rackLocked?: boolean;
  onRevealRack?: () => void;
  onLockRack?: () => void;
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
    leaveRoom,
  } = useAppStore();

  const [hostModalOpen, setHostModalOpen] = useState(false);
  const [hostModalFocus, setHostModalFocus] = useState<HostModalFocus>('all');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [confirmOutOpen, setConfirmOutOpen] = useState(false);
  const [focusTick, setFocusTick] = useState(0);
  const [nowBaseMs, setNowBaseMs] = useState(() => Date.now());

  const suppressKeyboard = isStrictRackMode(game.settings.distributionMode);

  const defaultView: ViewMode = useMemo(() => {
    if (localMode) return 'play';
    if (myRole === 'spectator') return 'board';
    return 'play';
  }, [localMode, myRole]);

  const activeView: ViewMode = viewModeOverride ?? defaultView;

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
  const isMyTurn = localMode || (myRole === 'player' && activePlayer?.memberId === myMemberId);
  const activePlayerIsProxy = game.players[game.turnIndex]?.isProxy === true;
  const canAct = game.status === 'in_progress' && (isMyTurn || (isHost && activePlayerIsProxy));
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

  const myMember = members.find((m) => m.id === myMemberId);
  const myPlayer = game.players.find((p) => p.memberId === myMemberId);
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
    Extract<(typeof game.events)[number], {type: 'MOVE'}> | undefined;
  const lastMovePlayer = lastEffectiveMove
    ? game.players.find((p) => p.id === lastEffectiveMove.playerId)
    : undefined;
  const lastMoveOverrideActor =
    lastEffectiveMove && lastMovePlayer && lastEffectiveMove.byMemberId !== lastMovePlayer.memberId
      ? (members.find((m) => m.id === lastEffectiveMove.byMemberId)?.name ??
        game.players.find((p) => p.memberId === lastEffectiveMove.byMemberId)?.name ??
        STRINGS.play.roleHost)
      : null;

  const currentPlayingPlayer = myPlayer ?? (localMode ? activePlayer : undefined);
  const myRack = currentPlayingPlayer
    ? (game.myRack ??
      game.racks?.[currentPlayingPlayer.id] ??
      game.allRacks?.[currentPlayingPlayer.id] ??
      [])
    : [];
  const hasTilesOnRack = isStrictRack && myRack.length > 0;
  const canEditMyRack =
    Boolean(currentPlayingPlayer) && (game.status === 'in_progress' || game.status === 'paused');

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
    activeView === 'play',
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
    Boolean(myPlayer || (localMode && activePlayer)) &&
    (game.status === 'in_progress' || game.status === 'paused');

  return (
    <main className="mx-auto max-w-7xl px-3 sm:px-6 py-4 sm:py-6 flex flex-col gap-4">
      <div className="sr-only" aria-live="polite">
        {liveAnnouncement}
      </div>

      {/* Status Banners */}
      {!localMode && connectionStatus !== 'connected' && (
        <div
          role="status"
          className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm font-medium text-amber-950"
        >
          {connectionStatus === 'reconnecting'
            ? STRINGS.play.reconnectingBanner
            : STRINGS.play.offlineBanner}
        </div>
      )}

      {game.status === 'paused' && (
        <div
          role="status"
          className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 flex items-center justify-between text-sm font-semibold text-amber-950"
        >
          <span>{STRINGS.play.pausedBanner}</span>
          {isHost && (
            <button
              type="button"
              onClick={onResume}
              className="rounded-md bg-emerald-900 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
            >
              {STRINGS.host.resume}
            </button>
          )}
        </div>
      )}

      {scorelessLimitReached && (
        <div
          role="status"
          className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-sm text-amber-950"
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
              className="rounded-md border border-amber-400 bg-white px-3 py-1 text-xs font-semibold text-amber-950 hover:bg-amber-100 cursor-pointer"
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
                className="mt-5 min-h-[52px] w-full rounded-xl bg-emerald-900 px-4 text-base font-bold text-white hover:bg-emerald-800 cursor-pointer"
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
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 flex items-center justify-between text-sm font-medium text-red-800"
        >
          <span>{actionError}</span>
          <button
            type="button"
            onClick={clearActionError}
            className="text-xs font-semibold underline cursor-pointer ms-4"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Sticky control panel: room, view toggle, turn and timer, host controls, details */}
      <section
        aria-label="Turn, timer, and signed-in player details"
        className={`sticky top-[env(safe-area-inset-top)] z-30 flex flex-col gap-2 rounded-xl border-2 px-3 py-2.5 shadow-lg lg:static lg:shadow-none ${bannerTone}`}
      >
        {/* Row 1: room info, sound cue, view toggle, details chevron */}
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1 truncate text-xs text-slate-700">
            <span className="hidden md:inline font-medium text-slate-500">
              {STRINGS.play.signedInAs}:{' '}
            </span>
            <strong className="text-xl font-semibold text-slate-950">
              <bdi>{myDisplayName}</bdi>
            </strong>
          </div>

          {game.settings.timer.mode !== 'none' && (
            <button
              type="button"
              onClick={() => setSoundEnabled(!soundEnabled)}
              aria-pressed={soundEnabled}
              aria-label="Toggle 10-second audio alert"
              title="Toggle 10-second audio alert"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2 text-xs font-medium text-slate-700 cursor-pointer"
            >
              {soundEnabled ? (
                <Volume2 className="h-4 w-4 text-emerald-800" aria-hidden="true" />
              ) : (
                <VolumeX className="h-4 w-4 text-slate-400" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">10s Cue</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setViewModeOverride(activeView === 'play' ? 'board' : 'play')}
            aria-label={activeView === 'play' ? STRINGS.play.boardView : STRINGS.play.playView}
            title={activeView === 'play' ? STRINGS.play.boardView : STRINGS.play.playView}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800 cursor-pointer"
          >
            {activeView === 'play' ? (
              <Monitor className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Smartphone className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{activeView === 'play' ? STRINGS.play.boardView : STRINGS.play.playView}</span>
          </button>

          {activeView === 'play' && (
            <button
              type="button"
              onClick={() => setDetailsOpen((o) => !o)}
              aria-expanded={detailsOpen}
              aria-label={detailsOpen ? 'Hide details' : 'Show details'}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 cursor-pointer"
            >
              <ChevronDown
                className={`h-4 w-4 transition-transform ${detailsOpen ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>
          )}
        </div>

        {/* Row 2: turn, and timers */}
        {activePlayer && (
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              {isMyTurn ? (
                <div
                  className={`flex items-center gap-2 text-xs sm:text-sm font-bold tracking-wide ${
                    inOvertime ? 'text-red-800' : 'text-emerald-900'
                  }`}
                >
                  {inOvertime && <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />}
                  <span>{localMode ? `TURN: ${activePlayer.name}` : STRINGS.play.yourTurn}</span>
                  {inOvertime && (
                    <span className="rounded bg-red-700 px-1.5 py-0.5 text-[10px] font-bold text-white">
                      {STRINGS.play.overtimeBadge}
                    </span>
                  )}
                </div>
              ) : (
                <div className="text-sm font-semibold text-slate-900">
                  <span className="hidden md:inline">{STRINGS.play.notYourTurn} </span>
                  <bdi>{activePlayer.name}</bdi> is playing
                  {game.settings.timer.mode !== 'none' && (
                    <span className="ms-2 inline-block">
                      <TimerDisplay
                        game={game}
                        playerId={activePlayer.id}
                        clockOffsetMs={clockOffsetMs}
                      />
                    </span>
                  )}
                </div>
              )}
            </div>

            {game.settings.timer.mode !== 'none' && myPlayer && (
              <div
                className={`text-end tabular-nums rounded px-2 py-1 font-black ${
                  isMyTurn
                    ? `text-2xl ${inOvertime ? 'bg-red-900 text-red-300' : 'bg-emerald-950 text-amber-300'}`
                    : 'text-xl bg-slate-800 text-slate-100'
                }`}
              >
                <TimerDisplay game={game} playerId={myPlayer.id} clockOffsetMs={clockOffsetMs} />
              </div>
            )}
          </div>
        )}

        {/* Row 3: host controls (single entry point via HostBubbles) */}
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

        {/* Signed-in details & mode info: collapsed by default on Play View, always visible on Big Screen */}
        {(activeView === 'board' || detailsOpen) && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-slate-200/80 pt-2 text-xs text-slate-700">
            <span className="inline-flex items-center gap-1.5">
              {roomCode && (
                <span className="font-mono font-bold text-slate-900">Room: {roomCode}</span>
              )}
              {localMode && (
                <span className="font-semibold text-slate-900">Offline Quick Play</span>
              )}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="font-medium text-slate-500">{STRINGS.play.roleLabel}: </span>
              <span className="rounded border border-slate-300 bg-white/80 px-1.5 py-0.5 font-semibold text-slate-900">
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
                className={`${showSurrender ? '' : 'ms-auto'} inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer`}
              >
                {STRINGS.lobby.leaveRoom}
              </button>
            )}
            {showSurrender && (
              <button
                type="button"
                onClick={() => setConfirmOutOpen(true)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-2.5 text-xs font-semibold text-amber-950 cursor-pointer"
              >
                <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                {hasTilesOnRack ? STRINGS.play.surrender : STRINGS.play.outOfTiles}
              </button>
            )}
          </div>
        )}
      </section>

      {/* BOARD VIEW (Big Screen) */}
      {activeView === 'board' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7">
            <Board game={game} draftTiles={[]} cursor={null} interactive={false} />
          </div>

          <div className="lg:col-span-5 flex flex-col gap-4">
            <Scoreboard
              game={game}
              members={members}
              myMemberId={myMemberId}
              clockOffsetMs={clockOffsetMs}
            />

            {/* Last Move Summary */}
            <div className="rounded-xl border border-slate-200 bg-white p-4">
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

            <MoveHistory game={game} members={members} maxHeightClass="max-h-72" />
            <SpectatorRackPanel game={game} members={members} hideOpenRacks={localMode} />
          </div>
        </div>
      ) : (
        /* PLAY VIEW (Phone / Active Entry) */
        <div className="flex flex-col gap-4 pb-48 lg:pb-0">
          <div className="hidden lg:block">
            <Scoreboard
              game={game}
              members={members}
              myMemberId={myMemberId}
              clockOffsetMs={clockOffsetMs}
              compact
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <div ref={boardRef} className="lg:col-span-7">
              <Board
                game={game}
                draftTiles={draftTiles}
                cursor={cursor}
                interactive={canAct}
                focusTick={focusTick}
                suppressKeyboard={suppressKeyboard}
                showZoomToggle
                onTapCell={(r, c) => tapCell(game, r, c)}
                onTypeText={(text) => typeText(game, text)}
                onBackspace={backspaceDraft}
                onToggleBlank={toggleBlankPending}
                onMoveCursor={(dr, dc) => moveCursorStep(dr, dc)}
                onSubmitIfValid={submitIfValid}
              />
            </div>

            <div className="lg:col-span-5 flex flex-col gap-4">
              {isStrictRack &&
                currentPlayingPlayer &&
                (rackLocked ? (
                  <section
                    role="region"
                    aria-label={STRINGS.play.curtainAriaLabel}
                    className="fixed inset-x-2 bottom-2 z-30 mx-auto flex max-w-lg flex-col items-center gap-3 rounded-2xl border-2 border-slate-700 bg-slate-900 p-4 text-center text-white shadow-2xl pb-[max(1rem,env(safe-area-inset-bottom))] lg:static lg:max-w-none"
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
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full bg-emerald-600 px-6 text-sm font-bold text-white shadow-lg hover:bg-emerald-500 cursor-pointer"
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
                    onLockRack={onLockRack}
                    onPlaceTile={(sym, slotIndex) => {
                      placeFromRackSlot(game, sym, slotIndex);
                      setFocusTick((t) => t + 1);
                    }}
                    onRecallDraft={() => {
                      clearDraft();
                      setFocusTick((t) => t + 1);
                    }}
                    onSetRack={onSetRack ?? (() => {})}
                    onReorderRack={onReorderRack}
                    onSubmit={() => onSubmitMove(draftTiles)}
                    onPass={onPass}
                    onExchange={onExchange}
                  />
                ))}

              {!isStrictRack && (
                <div className="rounded-xl border border-slate-200 bg-white p-2 lg:p-4">
                  <TilePalette
                    tileSet={game.settings.tileSet}
                    blankPending={blankPending}
                    disabled={!canAct}
                    onSelectSymbol={(sym) => {
                      placeFromPalette(game, sym);
                      setFocusTick((t) => t + 1);
                    }}
                    onToggleBlank={() => {
                      toggleBlankPending();
                      setFocusTick((t) => t + 1);
                    }}
                    onBackspace={() => {
                      backspaceDraft();
                      setFocusTick((t) => t + 1);
                    }}
                  />
                </div>
              )}

              {!isStrictRack && (
                <MovePreview
                  game={game}
                  myRack={myRack}
                  draftTiles={draftTiles}
                  entryError={entryError}
                  canAct={canAct}
                  onSubmit={() => onSubmitMove(draftTiles)}
                  onClear={() => {
                    clearDraft();
                    setFocusTick((t) => t + 1);
                  }}
                  onPass={onPass}
                  onExchange={onExchange}
                  onQuickTypeSubmit={(txt) => typeText(game, txt)}
                />
              )}

              <div className="hidden lg:block">
                <MoveHistory game={game} members={members} maxHeightClass="max-h-56" />
              </div>
            </div>
          </div>

          <LogDrawer
            game={game}
            members={members}
            myMemberId={myMemberId}
            clockOffsetMs={clockOffsetMs}
          />
        </div>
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
          const finisher = myPlayer?.id ?? activePlayer?.id;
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
