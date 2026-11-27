import React, {useEffect, useMemo, useState} from 'react';
import {AlertTriangle, Monitor, Smartphone, Volume2, VolumeX} from 'lucide-react';
import {STANDARD_LAYOUT} from '../../engine/layout.ts';
import {scoreMove} from '../../engine/scoring.ts';
import {getOvertimeSeconds} from '../../engine/timer.ts';
import type {GameState, Member, PlacedTile, PlayerId} from '../../engine/types.ts';
import {isStrictRackMode} from '../../engine/index.ts';
import {Board} from '../components/Board.tsx';
import {ConfirmDialog} from '../components/ConfirmDialog.tsx';
import {HostControls} from '../components/HostControls.tsx';
import {HostRackEditModal} from '../components/HostRackEditModal.tsx';
import {MoveHistory} from '../components/MoveHistory.tsx';
import {MovePreview} from '../components/MovePreview.tsx';
import {RackShelf} from '../components/RackShelf.tsx';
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
  onHostSetRack?: (playerId: PlayerId, symbols: string[]) => void;
  onKick?: (memberId: string) => void;
  onTransferHost?: (memberId: string) => void;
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
  onHostSetRack,
  onKick,
  onTransferHost,
}) => {
  const {
    draftTiles,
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
    typeText,
    backspaceDraft,
    toggleBlankPending,
    clearDraft,
  } = useAppStore();

  const [hostBarOpen, setHostBarOpen] = useState(false);
  const [rackEditOpen, setRackEditOpen] = useState(false);
  const [confirmOutOpen, setConfirmOutOpen] = useState(false);
  const [focusTick, setFocusTick] = useState(0);
  const [nowBaseMs, setNowBaseMs] = useState(() => Date.now());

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

  const activePlayer = game.players[game.turnIndex];
  const isMyTurn = localMode || (myRole === 'player' && activePlayer?.memberId === myMemberId);
  const canAct = game.status === 'in_progress' && (isMyTurn || isHost);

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

  const isStrictRack = isStrictRackMode(game.settings.distributionMode);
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

  const liveAnnouncement = useMemo(() => {
    if (!activePlayer) return '';
    const lastWordText = lastEffectiveMove
      ? ` Last move: ${lastEffectiveMove.words.map((w) => w.text).join(', ')} for ${lastEffectiveMove.score} points.`
      : '';
    return `Turn ${game.turnNumber}: ${activePlayer.name} to play.${lastWordText}`;
  }, [activePlayer, game.turnNumber, lastEffectiveMove]);

  return (
    <main className="mx-auto max-w-7xl px-3 sm:px-6 py-4 sm:py-6 flex flex-col gap-4">
      <div className="sr-only" aria-live="polite">
        {liveAnnouncement}
      </div>

      {/* Top Workspace Strip: Room/Mode Info + View Switcher + Sound */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs sm:text-sm text-slate-600 flex flex-wrap items-center gap-2">
          {roomCode && <span className="font-mono font-bold text-slate-900">Room {roomCode}</span>}
          {localMode && <span className="font-semibold text-slate-900">Offline Quick Play</span>}
          <span aria-hidden="true">·</span>
          <span>
            <bdi>{game.settings.tileSet.name}</bdi> ({game.settings.tileSet.direction.toUpperCase()}
            )
          </span>
        </div>

        <div className="flex items-center gap-2">
          {game.settings.timer.mode !== 'none' && (
            <button
              type="button"
              onClick={() => setSoundEnabled(!soundEnabled)}
              aria-pressed={soundEnabled}
              title="Toggle 10-second audio alert"
              className="inline-flex items-center gap-1.5 min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              {soundEnabled ? (
                <Volume2 className="w-3.5 h-3.5 text-emerald-800" aria-hidden="true" />
              ) : (
                <VolumeX className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
              )}
              10s Cue
            </button>
          )}

          <div className="inline-flex rounded-lg bg-slate-200/75 p-0.5">
            <button
              type="button"
              onClick={() => setViewModeOverride('play')}
              className={`inline-flex items-center gap-1.5 min-h-[36px] rounded-md px-3 text-xs font-semibold transition-colors cursor-pointer ${
                activeView === 'play'
                  ? 'bg-white text-slate-950 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
              {STRINGS.play.playView}
            </button>
            <button
              type="button"
              onClick={() => setViewModeOverride('board')}
              className={`inline-flex items-center gap-1.5 min-h-[36px] rounded-md px-3 text-xs font-semibold transition-colors cursor-pointer ${
                activeView === 'board'
                  ? 'bg-white text-slate-950 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Monitor className="w-3.5 h-3.5" aria-hidden="true" />
              {STRINGS.play.boardView}
            </button>
          </div>
        </div>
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
          role="status"
          className="rounded-lg border border-emerald-400 bg-emerald-50 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-sm text-emerald-950"
        >
          <span>
            Bag is empty and <bdi className="font-semibold">{emptiedByLastMove.name}</bdi> is out of
            tiles — declare game end when ready.
          </span>
          {(isHost || emptiedByLastMove.memberId === myMemberId) && (
            <button
              type="button"
              onClick={() => onEndGame(emptiedByLastMove.id)}
              className="min-h-[44px] rounded-md bg-emerald-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 cursor-pointer"
            >
              {STRINGS.play.declareGameEnd}
            </button>
          )}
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

      {/* Integrated Turn + Timer + Player Login Banner (visible in both Play and Big Board modes) */}
      {activePlayer && (
        <section
          aria-label="Turn, timer, and signed-in player details"
          className={`rounded-xl border-2 px-4 py-3 flex flex-col gap-2.5 ${
            isMyTurn && game.status === 'in_progress'
              ? inOvertime
                ? 'border-red-600 bg-red-50 animate-turn-pulse'
                : 'border-emerald-700 bg-emerald-50 animate-turn-pulse'
              : 'border-slate-300 bg-white'
          }`}
        >
          <div className="flex items-center justify-between gap-3">
            <div>
              {isMyTurn ? (
                <div
                  className={`flex items-center gap-2 text-xs sm:text-sm font-bold tracking-wide ${
                    inOvertime ? 'text-red-800' : 'text-emerald-900'
                  }`}
                >
                  {inOvertime && <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />}
                  <span>{localMode ? `TURN: ${activePlayer.name}` : STRINGS.play.yourTurn}</span>
                  {inOvertime && (
                    <span className="rounded bg-red-700 px-1.5 py-0.5 text-[10px] font-bold text-white">
                      {STRINGS.play.overtimeBadge}
                    </span>
                  )}
                </div>
              ) : (
                <div className="text-sm font-semibold text-slate-900">
                  {STRINGS.play.notYourTurn} <bdi>{activePlayer.name}</bdi> is playing
                </div>
              )}
            </div>
            {game.settings.timer.mode !== 'none' && (
              <div className="text-end">
                <TimerDisplay
                  game={game}
                  playerId={activePlayer.id}
                  clockOffsetMs={clockOffsetMs}
                />
              </div>
            )}
          </div>

          <div className="border-t border-slate-200/80 pt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-700">
            <span className="inline-flex items-center gap-1.5">
              <span className="font-medium text-slate-500">{STRINGS.play.signedInAs}: </span>
              <strong className="font-semibold text-slate-950">
                <bdi>{myDisplayName}</bdi>
              </strong>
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
          </div>
        </section>
      )}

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
            <SpectatorRackPanel game={game} members={members} />

            {isHost && (
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => setHostBarOpen((o) => !o)}
                  className="self-start text-xs font-semibold text-emerald-900 hover:underline cursor-pointer"
                >
                  {hostBarOpen ? 'Hide Host Controls' : 'Show Host Controls'}
                </button>
                {hostBarOpen && (
                  <HostControls
                    game={game}
                    members={members}
                    myMemberId={myMemberId}
                    onPause={onPause}
                    onResume={onResume}
                    onUndo={onUndo}
                    onSkipTurn={onSkipTurn}
                    onAdjustScore={onAdjustScore}
                    onEndGame={() => onEndGame(undefined)}
                    onOpenRackEdit={() => setRackEditOpen(true)}
                    onKick={onKick}
                    onTransferHost={onTransferHost}
                  />
                )}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* PLAY VIEW (Phone / Active Entry) */
        <div className="flex flex-col gap-4">
          <Scoreboard
            game={game}
            members={members}
            myMemberId={myMemberId}
            clockOffsetMs={clockOffsetMs}
            compact
          />

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <div className="lg:col-span-7">
              <Board
                game={game}
                draftTiles={draftTiles}
                cursor={cursor}
                interactive={canAct}
                focusTick={focusTick}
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
              {currentPlayingPlayer && (
                <RackShelf
                  myRack={myRack}
                  settings={game.settings}
                  board={game.board}
                  unseenCounts={game.unseenCounts}
                  draftTiles={draftTiles}
                  bagTotal={game.bagTotal}
                  canPlace={canAct}
                  onPlaceTile={(sym) => {
                    if (sym === '?') {
                      if (!blankPending) {
                        toggleBlankPending();
                      }
                    } else {
                      placeFromPalette(game, sym);
                    }
                    setFocusTick((t) => t + 1);
                  }}
                  onRecallDraft={() => {
                    clearDraft();
                    setFocusTick((t) => t + 1);
                  }}
                  onSetRack={onSetRack ?? (() => {})}
                  disabled={!canEditMyRack}
                />
              )}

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

              {(!isStrictRack || blankPending) && (
                <div className="rounded-xl border border-slate-200 bg-white p-4">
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

              {(myPlayer || (localMode && activePlayer)) &&
                (game.status === 'in_progress' || game.status === 'paused') && (
                  <button
                    type="button"
                    onClick={() => setConfirmOutOpen(true)}
                    className="w-full min-h-[44px] rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-950 hover:bg-amber-100 cursor-pointer"
                  >
                    {hasTilesOnRack ? STRINGS.play.surrender : STRINGS.play.outOfTiles}
                  </button>
                )}

              {isHost && (
                <div>
                  <button
                    type="button"
                    onClick={() => setHostBarOpen((o) => !o)}
                    className="mb-2 text-xs font-semibold text-emerald-900 hover:underline cursor-pointer"
                  >
                    {hostBarOpen ? 'Hide Host Drawer' : 'Open Host Drawer'}
                  </button>
                  {hostBarOpen && (
                    <HostControls
                      game={game}
                      members={members}
                      myMemberId={myMemberId}
                      onPause={onPause}
                      onResume={onResume}
                      onUndo={onUndo}
                      onSkipTurn={onSkipTurn}
                      onAdjustScore={onAdjustScore}
                      onEndGame={() => onEndGame(undefined)}
                      onOpenRackEdit={() => setRackEditOpen(true)}
                      onKick={onKick}
                      onTransferHost={onTransferHost}
                    />
                  )}
                </div>
              )}

              <MoveHistory game={game} members={members} maxHeightClass="max-h-56" />
            </div>
          </div>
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

      <HostRackEditModal
        game={game}
        isOpen={rackEditOpen}
        onClose={() => setRackEditOpen(false)}
        onHostSetRack={(playerId, symbols) => {
          onHostSetRack?.(playerId, symbols);
        }}
      />
    </main>
  );
};
