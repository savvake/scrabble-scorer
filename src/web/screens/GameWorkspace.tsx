import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Crown,
  Eye,
  Flag,
  Monitor,
  Pause,
  ShieldAlert,
  SkipForward,
  Smartphone,
} from 'lucide-react';
import {STANDARD_LAYOUT} from '../../engine/layout.ts';
import {scoreMove} from '../../engine/scoring.ts';
import {getTileSetTotals} from '../../engine/tileset.ts';
import {getOvertimeSeconds} from '../../engine/timer.ts';
import type {GameEvent, GameState, Member, PlacedTile, PlayerId} from '../../engine/types.ts';
import {isStrictRackMode, normalizeChallengeSettings} from '../../engine/index.ts';
import type {EarlyEndingVoteState} from '../../protocol/state.ts';
import {useBoardCenter} from '../hooks/useBoardCenter.ts';
import {AdjustMoveModal} from '../components/AdjustMoveModal.tsx';
import {Board} from '../components/Board.tsx';
import {
  ChallengeModals,
  getChallengeRemainingSeconds,
  useControllableEligibleChallengers,
} from '../components/ChallengeControls.tsx';
import {ConfirmDialog} from '../components/ConfirmDialog.tsx';
import {HostCtlModal, type HostModalFocus} from '../components/HostCtlModal.tsx';
import {MoveHistory} from '../components/MoveHistory.tsx';
import {MoveHistoryItem} from '../components/MoveHistoryItem.tsx';
import {MovePreview} from '../components/MovePreview.tsx';
import {NoticeSlot} from '../components/NoticeSlot.tsx';
import {HostBubbles} from '../components/HostBubbles.tsx';
import {LogDrawer} from '../components/LogDrawer.tsx';
import {Popup} from '../components/Popup.tsx';
import {RackDock} from '../components/RackDock.tsx';
import {Scoreboard} from '../components/Scoreboard.tsx';
import {SpectatorRackPanel} from '../components/SpectatorRackPanel.tsx';
import {TilePalette} from '../components/TilePalette.tsx';
import {formatClockSeconds, TimerDisplay} from '../components/TimerDisplay.tsx';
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
  earlyEndingVote?: EarlyEndingVoteState;
  onSubmitMove: (tiles: PlacedTile[]) => void;
  onPass: () => void;
  onExchange: (tileCount?: number, symbols?: string[]) => void;
  onRaiseChallenge?: (
    targetSeq?: number,
    challengerId?: PlayerId,
    wordIndices?: number[],
  ) => Promise<unknown> | unknown;
  onResolveManualChallenge?: (
    valid: boolean,
    wordValids?: boolean[],
  ) => Promise<unknown> | unknown;
  onPause: () => void;
  onResume: () => void;
  onUndo: () => void;
  onSkipTurn: () => void;
  onAdjustScore: (playerId: PlayerId, delta: number, reason: string) => void;
  onAdjustTime?: (
    playerId: PlayerId,
    remainingSeconds: number,
  ) => Promise<{ok: boolean; message?: string}> | {ok: boolean; message?: string};
  onAdjustMove?: (
    targetSeq: number,
    tiles: PlacedTile[],
  ) => Promise<{ok: boolean; message?: string}> | {ok: boolean; message?: string};
  onEndGame: (declaredBy?: PlayerId) => void;
  onProposeEarlyEnding?: () => void;
  onVoteEarlyEnding?: (accept: boolean) => void;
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
  localMode = false,
  earlyEndingVote,
  onSubmitMove,
  onPass,
  onExchange,
  onRaiseChallenge,
  onResolveManualChallenge,
  onPause,
  onResume,
  onUndo,
  onSkipTurn,
  onAdjustScore,
  onAdjustTime,
  onAdjustMove,
  onEndGame,
  onProposeEarlyEnding,
  onVoteEarlyEnding,
  onSetRack,
  onReorderRack,
  onHostSetRack,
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
    tapCell,
    moveCursorStep,
    placeFromPalette,
    placeFromRackSlot,
    typeText,
    backspaceDraft,
    toggleBlankPending,
    clearDraft,
    clearCursor,
  } = useAppStore();

  const [hostModalOpen, setHostModalOpen] = useState(false);
  const [hostModalFocus, setHostModalFocus] = useState<HostModalFocus>('all');
  const [adjustMoveSeq, setAdjustMoveSeq] = useState<number | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [boardZoomed, setBoardZoomed] = useState(false);
  const swipeStart = useRef<{
    x: number;
    y: number;
    source: 'pointer' | 'touch';
    pointerId?: number;
    triggered?: boolean;
  } | null>(null);
  const swipeRegionRef = useRef<HTMLElement>(null);
  const [dismissedOutModalSeq, setDismissedOutModalSeq] = useState<number | null>(null);
  const [manualOutModalOpen, setManualOutModalOpen] = useState(false);
  const [manualOutFinisherId, setManualOutFinisherId] = useState<PlayerId>('');
  const [earlyEndingConfirmOpen, setEarlyEndingConfirmOpen] = useState(false);
  const [passOpen, setPassOpen] = useState(false);
  const [challengePickerOpen, setChallengePickerOpen] = useState(false);
  const [focusTick, setFocusTick] = useState(0);
  const [nowBaseMs, setNowBaseMs] = useState(() => Date.now());
  const initialMaxSeq = useMemo(() => {
    const nonStart = game.events.filter((e) => e.type !== 'START');
    return nonStart.length > 0 ? Math.max(...nonStart.map((e) => e.seq)) : 0;
  }, [game.events]);

  const [animatingEvent, setAnimatingEvent] = useState<{
    ev: GameEvent;
    phase: 'hold' | 'glide';
    style?: React.CSSProperties;
  } | null>(null);

  const prevMaxSeqRef = useRef<number>(0);
  const initializedRef = useRef(false);

  const eventBySeq = useMemo(() => {
    const map = new Map<number, GameEvent>();
    for (const ev of game.events) {
      map.set(ev.seq, ev);
    }
    return map;
  }, [game.events]);

  useEffect(() => {
    if (!initializedRef.current) {
      initializedRef.current = true;
      prevMaxSeqRef.current = initialMaxSeq;
      return;
    }
    const nonStart = game.events.filter((e) => e.type !== 'START');
    const currentMax = nonStart.length > 0 ? Math.max(...nonStart.map((e) => e.seq)) : 0;
    if (currentMax > prevMaxSeqRef.current) {
      const newEv = nonStart.find((e) => e.seq === currentMax);
      prevMaxSeqRef.current = currentMax;
      if (newEv) {
        queueMicrotask(() => {
          setAnimatingEvent({ev: newEv, phase: 'hold'});
        });
        const holdTimer = setTimeout(() => {
          setAnimatingEvent((curr) => {
            if (!curr || curr.ev.seq !== newEv.seq) return curr;
            const targetEl =
              document.querySelector(`[data-move-history-seq="${newEv.seq}"]`) ||
              document.querySelector('[data-testid="board-log-toggle"]');
            const cardEl = document.getElementById('floating-anim-card');
            if (targetEl && cardEl) {
              const targetRect = targetEl.getBoundingClientRect();
              const cardRect = cardEl.getBoundingClientRect();
              const dx = targetRect.left - cardRect.left;
              const dy = targetRect.top - cardRect.top;
              const scaleX = targetRect.width / cardRect.width;
              const scaleY = targetRect.height / cardRect.height;
              return {
                ev: newEv,
                phase: 'glide',
                style: {
                  transform: `translate3d(${dx}px, ${dy}px, 0) scale(${scaleX || 0.8}, ${scaleY || 0.6})`,
                  opacity: 0.15,
                },
              };
            }
            return null;
          });
        }, 1000);

        const glideTimer = setTimeout(() => {
          setAnimatingEvent((curr) => (curr?.ev.seq === newEv.seq ? null : curr));
        }, 2200);

        return () => {
          clearTimeout(holdTimer);
          clearTimeout(glideTimer);
        };
      }
    }
  }, [game.events, initialMaxSeq]);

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

  const hasChallengeCountdown =
    game.challengeWindow?.expiresAtMs !== null && game.challengeWindow?.expiresAtMs !== undefined;

  // Live 250ms tick for overtime banner transitions and challenge countdown
  useEffect(() => {
    if (
      (game.settings.timer.mode === 'none' && !hasChallengeCountdown) ||
      game.status !== 'in_progress'
    ) {
      return;
    }
    const id = setInterval(() => setNowBaseMs(Date.now()), 250);
    return () => clearInterval(id);
  }, [game.settings.timer.mode, hasChallengeCountdown, game.status]);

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
  // The HUD clock belongs to the player shown in the banner. It follows the active player only
  // when that player is one of mine (or on a shared device), so it never jumps to someone else's clock.
  const hudTimerPlayer = isMyTurn ? activePlayer : (myPlayer ?? activePlayer);
  // Only the active player's clock counts down, and only while the game is running.
  const hudClockOwned = Boolean(hudTimerPlayer) && hudTimerPlayer?.id === activePlayer?.id;
  const canAct = game.status === 'in_progress' && isMyTurn;
  const activeHasCumulativeChessOvertime = Boolean(
    activePlayer &&
    game.settings.timer.mode === 'chess' &&
    (game.clock.banks[activePlayer.id] ?? 0) <= 0 &&
    (game.clock.cumulativeOvertime?.[activePlayer.id] ?? 0) > 0,
  );
  const hudPlayerHasCumulativeOvertime = Boolean(
    hudTimerPlayer &&
    game.settings.timer.mode === 'chess' &&
    (game.clock.banks[hudTimerPlayer.id] ?? 0) <= 0 &&
    (game.clock.cumulativeOvertime?.[hudTimerPlayer.id] ?? 0) > 0,
  );
  const inOvertime =
    Boolean(activePlayer) &&
    game.status === 'in_progress' &&
    game.settings.timer.mode !== 'none' &&
    (activeHasCumulativeChessOvertime ||
      getOvertimeSeconds(
        game.clock,
        activePlayer.id,
        game.settings.timer,
        nowBaseMs + clockOffsetMs,
      ) > 0);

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

  // Hswipe around board region and LogDrawer (including scrollable log entries) toggles LogDrawer
  useEffect(() => {
    const canStartFromTarget = (target: EventTarget | null, clientY: number): boolean => {
      if (boardZoomed) return false;
      const el = target instanceof Element ? target : null;
      if (el) {
        if (el.closest('[role="dialog"], [aria-modal="true"], input, textarea, select')) {
          return false;
        }
        if (el.closest('[data-log-drawer], [data-testid="log-drawer-backdrop"]')) {
          return true;
        }
      }
      const region = swipeRegionRef.current;
      if (!region) return false;
      const rect = region.getBoundingClientRect();
      return clientY >= rect.top && clientY <= rect.bottom;
    };

    const tryTriggerSwipe = (dx: number, dy: number, requireDominant: boolean): boolean => {
      if (Math.abs(dx) < 60 || Math.abs(dy) > 50) return false;
      if (requireDominant && Math.abs(dx) < Math.abs(dy) * 1.25) return false;
      if (!logOpen && dx > 0) {
        setLogOpen(true);
        return true;
      }
      if (logOpen && dx < 0) {
        setLogOpen(false);
        return true;
      }
      return false;
    };

    const handlePointerDown = (e: PointerEvent) => {
      if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
      if (!canStartFromTarget(e.target, e.clientY)) return;
      swipeStart.current = {
        x: e.clientX,
        y: e.clientY,
        source: 'pointer',
        pointerId: e.pointerId,
        triggered: false,
      };
    };

    const handlePointerMove = (e: PointerEvent) => {
      const start = swipeStart.current;
      if (!start || start.source !== 'pointer' || start.pointerId !== e.pointerId || start.triggered) {
        return;
      }
      if (boardZoomed) {
        swipeStart.current = null;
        return;
      }
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (Math.abs(dy) > 24 && Math.abs(dy) > Math.abs(dx)) {
        swipeStart.current = null;
        return;
      }
      if (tryTriggerSwipe(dx, dy, true)) {
        start.triggered = true;
        swipeStart.current = null;
      }
    };

    const handlePointerUp = (e: PointerEvent) => {
      const start = swipeStart.current;
      if (!start || start.source !== 'pointer' || start.pointerId !== e.pointerId) return;
      swipeStart.current = null;
      if (start.triggered || boardZoomed) return;
      tryTriggerSwipe(e.clientX - start.x, e.clientY - start.y, false);
    };

    const handlePointerCancel = (e: PointerEvent) => {
      const start = swipeStart.current;
      if (start && start.source === 'pointer' && start.pointerId === e.pointerId) {
        swipeStart.current = null;
      }
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (swipeStart.current || e.touches.length !== 1) return;
      const t = e.touches[0];
      if (!t || !canStartFromTarget(e.target, t.clientY)) return;
      swipeStart.current = {
        x: t.clientX,
        y: t.clientY,
        source: 'touch',
        triggered: false,
      };
    };

    const handleTouchMove = (e: TouchEvent) => {
      const start = swipeStart.current;
      if (!start || start.source !== 'touch' || start.triggered || e.touches.length !== 1) return;
      if (boardZoomed) {
        swipeStart.current = null;
        return;
      }
      const t = e.touches[0];
      if (!t) return;
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      if (Math.abs(dy) > 24 && Math.abs(dy) > Math.abs(dx)) {
        swipeStart.current = null;
        return;
      }
      if (tryTriggerSwipe(dx, dy, true)) {
        start.triggered = true;
        swipeStart.current = null;
      }
    };

    const handleTouchEnd = (e: TouchEvent) => {
      const start = swipeStart.current;
      if (!start || start.source !== 'touch') return;
      swipeStart.current = null;
      if (start.triggered || boardZoomed) return;
      const t = e.changedTouches[0];
      if (!t) return;
      tryTriggerSwipe(t.clientX - start.x, t.clientY - start.y, false);
    };

    const handleTouchCancel = () => {
      if (swipeStart.current?.source === 'touch') {
        swipeStart.current = null;
      }
    };

    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('pointermove', handlePointerMove, true);
    document.addEventListener('pointerup', handlePointerUp, true);
    document.addEventListener('pointercancel', handlePointerCancel, true);
    document.addEventListener('touchstart', handleTouchStart, {capture: true, passive: true});
    document.addEventListener('touchmove', handleTouchMove, {capture: true, passive: true});
    document.addEventListener('touchend', handleTouchEnd, {capture: true, passive: true});
    document.addEventListener('touchcancel', handleTouchCancel, {capture: true, passive: true});

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('pointermove', handlePointerMove, true);
      document.removeEventListener('pointerup', handlePointerUp, true);
      document.removeEventListener('pointercancel', handlePointerCancel, true);
      document.removeEventListener('touchstart', handleTouchStart, true);
      document.removeEventListener('touchmove', handleTouchMove, true);
      document.removeEventListener('touchend', handleTouchEnd, true);
      document.removeEventListener('touchcancel', handleTouchCancel, true);
    };
  }, [boardZoomed, logOpen]);

  // Tapping anywhere outside the board and rack slots deselects the cursor
  useEffect(() => {
    if (activeView !== 'play' || !canAct || !cursor) return;

    const onDocumentClick = (e: MouseEvent) => {
      const target = e.target;
      if (
        target instanceof Element &&
        target.closest(
          '[role="grid"], [data-rack-slot], [data-cursor-protected], [role="dialog"], [aria-modal="true"]',
        )
      ) {
        return;
      }

      clearCursor();
    };

    document.addEventListener('click', onDocumentClick, true);
    return () => document.removeEventListener('click', onDocumentClick, true);
  }, [activeView, canAct, cursor, clearCursor]);

  const myMember = members.find((m) => m.id === myMemberId);
  const myDisplayName =
    myMember?.name ?? myPlayer?.name ?? (localMode ? (activePlayer?.name ?? 'Local') : 'Unknown');
  const turnPhaseLabel =
    game.status === 'paused'
      ? STRINGS.play.statusPaused
      : isMyTurn
        ? STRINGS.play.statusYourTurn
        : STRINGS.play.statusWaiting;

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

  const lastMoveRackCount = lastEffectiveMove
    ? (game.rackCounts?.[lastEffectiveMove.playerId] ??
      game.racks?.[lastEffectiveMove.playerId]?.length ??
      (lastEffectiveMove.playerId === currentPlayingPlayer?.id ? myRack.length : undefined))
    : undefined;
  const emptiedByLastMove =
    isStrictRack &&
    game.status === 'in_progress' &&
    game.bagTotal === 0 &&
    lastEffectiveMove &&
    lastMoveRackCount === 0
      ? game.players.find((p) => p.id === lastEffectiveMove.playerId)
      : undefined;
  const canConfirmAutoOut = Boolean(
    emptiedByLastMove &&
    (localMode ||
      emptiedByLastMove.memberId === myMemberId ||
      (isHost && Boolean(emptiedByLastMove.isLocal))),
  );
  const showAutoOutModal = Boolean(
    emptiedByLastMove &&
    lastEffectiveMove &&
    dismissedOutModalSeq !== lastEffectiveMove.seq &&
    (canConfirmAutoOut || isHost),
  );

  const connectedPlayerDevices = useMemo(() => {
    if (localMode) return [];
    const controllerIds = new Set(game.players.map((p) => p.memberId));
    return members.filter((m) => m.connected && controllerIds.has(m.id));
  }, [localMode, game.players, members]);
  const otherConnectedPlayerDevicesCount = connectedPlayerDevices.filter(
    (m) => m.id !== myMemberId,
  ).length;

  const boardRef = useBoardCenter<HTMLDivElement>(
    activeView === 'play' && !showRemoteWaitingScreen,
    `${game.turnIndex}:${activeView}`,
  );

  const effectiveNowMs = nowBaseMs + clockOffsetMs;
  const challengeWindow = game.challengeWindow ?? null;
  const challengeRemainingSec = getChallengeRemainingSeconds(game, effectiveNowMs);
  const isChallengeWindowOpen = Boolean(
    challengeWindow &&
    !game.pendingChallenge &&
    game.status === 'in_progress' &&
    (challengeRemainingSec === null || challengeRemainingSec > 0),
  );
  const controllableChallengers = useControllableEligibleChallengers(game, effectiveNowMs, {
    localMode,
    myMemberId,
    myRole,
  });
  const canRaiseChallengeNow = Boolean(
    isChallengeWindowOpen && onRaiseChallenge && controllableChallengers.length > 0,
  );
  const handleTriggerChallenge = () => {
    if (!canRaiseChallengeNow) return;
    setChallengePickerOpen(true);
  };
  const canHostEditMove =
    isHost &&
    game.settings.distributionMode !== 'auto' &&
    Boolean(onAdjustMove) &&
    (game.status === 'in_progress' || game.status === 'paused' || game.status === 'ending');

  const liveAnnouncement = useMemo(() => {
    if (!activePlayer) return '';
    const lastWordText = lastEffectiveMove
      ? lastEffectiveMove.words.length > 0
        ? ` Last move: ${lastEffectiveMove.words.map((w) => w.text).join(', ')} for ${lastEffectiveMove.score} points.`
        : ` Last move: ${STRINGS.history.clearedMove} for 0 points.`
      : '';
    return `Turn ${game.turnNumber}: ${activePlayer.name} to play.${lastWordText}`;
  }, [activePlayer, game.turnNumber, lastEffectiveMove]);

  const bannerTone =
    activePlayer && isMyTurn && game.status === 'in_progress'
      ? inOvertime
        ? 'border-red-600 bg-red-500/70 backdrop-blur-sm animate-turn-pulse'
        : 'border-emerald-700 bg-emerald-500/70 backdrop-blur-sm animate-turn-pulse'
      : 'border-slate-300 bg-white/70 backdrop-blur-sm';

  const showEarlyEndingButton =
    (localMode || isHost || myPlayers.length > 0) &&
    !showRemoteWaitingScreen &&
    (game.status === 'in_progress' || game.status === 'paused');
  const showOffOutOfTilesButton =
    !isStrictRack &&
    Boolean(currentPlayingPlayer) &&
    !showRemoteWaitingScreen &&
    (game.status === 'in_progress' || game.status === 'paused');

  // Pinned Top HUD
  const scored =
    draftTiles.length > 0
      ? scoreMove(game.board, STANDARD_LAYOUT, game.settings.tileSet, draftTiles)
      : null;
  const canSubmit = Boolean(scored && scored.ok && canAct);
  const isBagEmptyStrict = isStrictRack && game.bagTotal === 0;
  const remainingRackAfterDraft = isStrictRack
    ? Math.max(0, myRack.length - draftTiles.length)
    : myRack.length;
  const canCrown = Boolean(
    canSubmit && !rackLocked && isBagEmptyStrict && remainingRackAfterDraft === 0,
  );
  const showOutOfTilesFlag = Boolean(
    canAct &&
    !rackLocked &&
    !canSubmit &&
    isBagEmptyStrict &&
    myRack.length === 0 &&
    draftTiles.length === 0,
  );

  const normalizedChallenge = useMemo(
    () => normalizeChallengeSettings(game.settings.challenge),
    [game.settings.challenge],
  );
  const sSum = STRINGS.play.settingsSummary;
  const tileSetTotals = useMemo(
    () => getTileSetTotals(game.settings.tileSet),
    [game.settings.tileSet],
  );
  const timerSummaryText = useMemo(() => {
    const t = game.settings.timer;
    if (t.mode === 'none') return STRINGS.lobby.timerNone;
    const base =
      t.mode === 'chess'
        ? `${sSum.chessShort} ${formatClockSeconds(t.seconds)}`
        : `${sSum.fixedShort} ${formatClockSeconds(t.seconds)}${sSum.perTurn}`;
    const penalty =
      t.penaltyPerMinute > 0 ? `+${t.penaltyPerMinute} ${sSum.perMinPenalty}` : sSum.noPenalty;
    const forfeit =
      (t.maxOvertimeSeconds ?? 0) > 0
        ? ` · Forfeit ${formatClockSeconds(t.maxOvertimeSeconds)}`
        : ' · No forfeit';
    return `${base} (${penalty})${forfeit}`;
  }, [game.settings.timer, sSum]);

  const overtimeWarningSummaryText = useMemo(() => {
    const mode = game.settings.overtimeWarning ?? 'none';
    if (mode === 'anyone') return STRINGS.lobby.overtimeWarningAnyone;
    if (mode === 'everyone') return STRINGS.lobby.overtimeWarningEveryone;
    return STRINGS.lobby.overtimeWarningNone;
  }, [game.settings.overtimeWarning]);

  const scorelessSummaryText =
    game.settings.scorelessTurnLimit > 0
      ? `${game.settings.scorelessTurnLimit} ${
          game.settings.scorelessTurnLimit === 1 ? sSum.turnSingular : sSum.turnsSuffix
        }`
      : sSum.off;

  const rulesSummaryText = useMemo(() => {
    const ch = normalizedChallenge;
    const dictWordCount = ch.dictionaryMeta?.wordCount
      ? ` · ${ch.dictionaryMeta.wordCount.toLocaleString()} words`
      : '';
    const dictLocale = ch.dictionaryMeta?.locale ? `, ${ch.dictionaryMeta.locale}` : '';
    const dictLabel = ch.dictionaryMeta?.name
      ? `${sSum.dictionaryPrefix} (${ch.dictionaryMeta.name}${dictLocale}${dictWordCount})`
      : sSum.dictionaryPrefix;
    if (ch.strictReject) {
      return ch.dictionaryMeta?.name
        ? `${STRINGS.lobby.rulesValidOnly} · ${ch.dictionaryMeta.name}${dictLocale}${dictWordCount}`
        : STRINGS.lobby.rulesValidOnly;
    }
    if (!ch.enabled) {
      return STRINGS.lobby.rulesFree;
    }
    const judgeLabel = ch.judgeMode === 'dictionary' ? dictLabel : sSum.manualRuling;
    const scopeLabel = ch.challengerScope === 'any_opponent' ? sSum.anyOpponent : sSum.nextPlayer;
    const windowLabel =
      ch.windowMode === 'countdown'
        ? `${sSum.countdownWindow} (${ch.windowSeconds}s)`
        : sSum.actionWindow;
    const fmtDelta = (pts: number, perWord?: boolean) =>
      `${pts > 0 ? `+${pts}` : String(pts)}${perWord ? '/word' : ''}`;
    const r = ch.rules;
    const outcomeDetail =
      `Successful: Challenger ${fmtDelta(r.invalidChallengerPts, r.invalidChallengerPerWord)} / ` +
      `Challenged ${fmtDelta(r.invalidChallengedPts, r.invalidChallengedPerWord)} (move void, turn lost)` +
      ` · Failed: Challenger ${fmtDelta(r.validChallengerPts, r.validChallengerPerWord)}` +
      `${r.validChallengerBurn ? ' + Turn burn' : ''} / ` +
      `Challenged ${fmtDelta(r.validChallengedPts, r.validChallengedPerWord)}`;
    return `${STRINGS.lobby.rulesChallenge} · ${judgeLabel} · ${scopeLabel} · ${windowLabel} · ${outcomeDetail}`;
  }, [normalizedChallenge, sSum]);

  const hud = (
    <section
      aria-label="Turn, timer, and signed-in player details"
      className={`relative shrink-0 flex flex-col gap-1.5 py-2 shadow-sm pr-12 rounded-none border-x-0 border-t-0 border-b-2 px-3 sm:-mx-6 sm:-mt-3 sm:px-6 sm:pr-12 lg:mx-0 lg:mt-0 lg:rounded-xl lg:border-2 lg:px-3 ${bannerTone} ${cursor ? 'z-20' : 'z-60'}`}
    >
      {/* Row 1: identity, turn/timer summary, shield host toggle, view toggle, details chevron */}
      <div className="flex items-center justify-between gap-1.5">
        <div className="shrink-0">
          {activeView === 'play' && (
            <button
              type="button"
              onClick={() => setDetailsOpen((o) => !o)}
              aria-expanded={detailsOpen}
              aria-label={detailsOpen ? 'Hide details' : 'Show details'}
              title="Details & Settings"
              className="flex h-9 w-9 items-center justify-center text-slate-900 hover:slate-800 cursor-pointer"
            >
              <ChevronDown
                className={`h-4 w-4 transition-transform ${detailsOpen ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>
          )}
        </div>
        <div className="min-w-0 flex flex-1 items-center gap-2 text-xs text-slate-700 truncate">
          <span className="inline-flex min-w-0 items-baseline gap-1">
            <span className="hidden sm:inline font-medium text-slate-500 shrink-0">
              {STRINGS.play.playerLabel}:
            </span>
            <strong className="text-sm sm:text-base font-semibold text-slate-950 truncate">
              <bdi>{myDisplayName}</bdi>
            </strong>
          </span>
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
          {hudTimerPlayer && game.settings.timer.mode !== 'none' && (
            <span
              data-testid="hud-active-timer"
              data-owned={hudClockOwned}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border font-mono shrink-0 tabular-nums transition-colors duration-300 ${
                hudClockOwned
                  ? 'text-sm sm:text-base border-slate-700 bg-slate-900 text-amber-300 font-bold shadow-xs'
                  : 'text-xs sm:text-sm border-slate-300 bg-slate-100 text-slate-600 font-semibold'
              }`}
            >
              <Clock
                className={`h-3 w-3 sm:h-3.5 sm:w-3.5 ${hudClockOwned ? 'text-amber-400' : 'text-slate-400'}`}
                aria-hidden="true"
              />
              <TimerDisplay
                game={game}
                playerId={hudTimerPlayer.id}
                clockOffsetMs={clockOffsetMs}
                compact
                className={
                  !hudClockOwned
                    ? hudPlayerHasCumulativeOvertime
                      ? undefined
                      : 'text-slate-600'
                    : inOvertime
                      ? 'text-red-400'
                      : 'text-amber-300'
                }
              />
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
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
        </div>
      </div>

      {/* collapsible lobby details: popover on Play View (prevents board shift), inline on Big Screen */}
      {(activeView === 'board' || detailsOpen) && (
        <div
          className={
            activeView === 'play'
              ? 'absolute inset-x-0 top-full flex flex-col gap-3 border-2 border-slate-700 bg-white/90 p-3 text-xs text-slate-800 backdrop-blur-lg shadow-2xl'
              : 'flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-slate-200/80 pt-1.5 text-xs text-slate-700'
          }
        >
          {(game.settings.timer.mode !== 'none' || showEarlyEndingButton) && (
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              {showEarlyEndingButton && (
                <button
                  type="button"
                  onClick={() => {
                    setDetailsOpen(false);
                    if (
                      !localMode &&
                      otherConnectedPlayerDevicesCount > 0 &&
                      onProposeEarlyEnding
                    ) {
                      onProposeEarlyEnding();
                    } else {
                      setEarlyEndingConfirmOpen(true);
                    }
                  }}
                  className="inline-flex items-center py-1 gap-1.5 rounded-xl border-2 border-amber-800 bg-amber-400 px-3 text-xs font-bold text-amber-950 hover:bg-amber-300 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                  {STRINGS.play.earlyEnding}
                </button>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="inline-flex items-center gap-1.5">
              <span className="font-medium text-slate-500">{STRINGS.play.statusLabel}: </span>
              <span
                className={`rounded border px-1.5 py-0.5 font-semibold ${
                  game.status === 'paused'
                    ? 'border-amber-300 bg-amber-50 text-amber-950'
                    : isMyTurn
                      ? 'border-emerald-300 bg-emerald-100 text-emerald-950'
                      : 'border-slate-300 bg-slate-100 text-slate-800'
                }`}
              >
                {turnPhaseLabel}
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
            {showOffOutOfTilesButton && (
              <button
                type="button"
                onClick={() => {
                  setDetailsOpen(false);
                  const preferred =
                    lastEffectiveMove?.playerId &&
                    (localMode || myPlayers.some((p) => p.id === lastEffectiveMove.playerId))
                      ? lastEffectiveMove.playerId
                      : (currentPlayingPlayer?.id ?? activePlayer?.id ?? '');
                  setManualOutFinisherId(preferred);
                  setManualOutModalOpen(true);
                }}
                className="inline-flex p-2 items-center gap-1.5 rounded-xl border-2 border-emerald-800 bg-emerald-50 px-3 text-xs font-bold text-emerald-950 hover:bg-emerald-100 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Crown className="h-3.5 w-3.5" aria-hidden="true" />
                {STRINGS.play.outOfTiles}
              </button>
            )}
          </div>

          <dl
            data-testid="hud-lobby-settings"
            className={
              activeView === 'play'
                ? 'grid grid-cols-1 gap-x-4 gap-y-1.5 border-t border-slate-200 pt-2 sm:grid-cols-2'
                : 'flex w-full flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-200/80 pt-1.5'
            }
          >
            <div className="inline-flex flex-wrap items-baseline gap-1">
              <dt className="font-medium text-slate-500">{sSum.tileSetLabel}:</dt>
              <dd className="font-semibold text-slate-900">
                <bdi>{game.settings.tileSet.name}</bdi>{' '}
                <span className="font-normal text-slate-600 tabular-nums">
                  ({game.settings.tileSet.locale} · {game.settings.tileSet.direction.toUpperCase()}{' '}
                  · {tileSetTotals.tileCount} tiles · {tileSetTotals.totalPoints} pts ·{' '}
                  {game.settings.tileSet.blanks}{' '}
                  {game.settings.tileSet.blanks === 1 ? 'blank' : 'blanks'} · rack{' '}
                  {game.settings.tileSet.rackSize} · bingo +{game.settings.tileSet.bingoBonus})
                </span>
              </dd>
            </div>
            <div className="inline-flex flex-wrap items-baseline gap-1">
              <dt className="font-medium text-slate-500">{sSum.timerLabel}:</dt>
              <dd className="font-semibold text-slate-900 tabular-nums">{timerSummaryText}</dd>
            </div>
            <div className="inline-flex flex-wrap items-baseline gap-1">
              <dt className="font-medium text-slate-500">{STRINGS.lobby.overtimeWarningLabel}:</dt>
              <dd className="font-semibold text-slate-900">{overtimeWarningSummaryText}</dd>
            </div>
            <div className="inline-flex flex-wrap items-baseline gap-1">
              <dt className="font-medium text-slate-500">{sSum.scorelessLimitLabel}:</dt>
              <dd className="font-semibold text-slate-900 tabular-nums">{scorelessSummaryText}</dd>
            </div>
            <div
              className={`inline-flex flex-wrap items-baseline gap-1 ${
                activeView === 'play' ? 'sm:col-span-2' : ''
              }`}
            >
              <dt className="font-medium text-slate-500">{sSum.rulesLabel}:</dt>
              <dd className="font-semibold text-slate-900">
                <bdi>{rulesSummaryText}</bdi>
              </dd>
            </div>
          </dl>
        </div>
      )}
    </section>
  );

  const canPlaceIdle = activeView === 'play' && !showRemoteWaitingScreen && canAct && !rackLocked;
  const noticeSlot = (
    <NoticeSlot
      game={game}
      nowMs={effectiveNowMs}
      localMode={localMode}
      connectionStatus={connectionStatus}
      actionError={actionError}
      isHost={isHost}
      controlledPlayerIds={myPlayers.map((p) => p.id)}
      canRaiseChallenge={canRaiseChallengeNow}
      canPlaceIdle={canPlaceIdle}
      onDismissError={clearActionError}
      onResume={onResume}
      onChallenge={handleTriggerChallenge}
      onEndGame={() => onEndGame(undefined)}
    />
  );
  const hudWithNotice = (
    <div className="flex flex-col gap-1.5 shrink-0">
      {hud}
      {noticeSlot}
    </div>
  );

  return (
    <main
      ref={swipeRegionRef}
      className="touch-pan-y mx-auto flex h-full w-full lg:pl-[21rem] lg:max-w-none max-w-7xl flex-1 flex-col gap-2 overflow-hidden sm:px-6 sm:py-3"
    >
      <div className="sr-only" aria-live="polite">
        {liveAnnouncement}
      </div>

      {animatingEvent && (
        <div className="fixed inset-0 z-[9999] pointer-events-none flex items-center justify-center p-4">
          <div
            id="floating-anim-card"
            style={animatingEvent.phase === 'glide' ? animatingEvent.style : undefined}
            className={`w-full max-w-md rounded-2xl border-2 border-slate-400 bg-white/70 p-4 shadow-2xl backdrop-blur-sm transition-all duration-[1200ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
              animatingEvent.phase === 'hold' ? 'animate-in fade-in zoom-in-95 duration-200' : ''
            }`}
          >
            <MoveHistoryItem
              game={game}
              members={members}
              ev={animatingEvent.ev}
              eventBySeq={eventBySeq}
            />
          </div>
        </div>
      )}

      {showAutoOutModal && emptiedByLastMove && lastEffectiveMove && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={STRINGS.play.outOfTilesModalTitle}
        >
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 text-center shadow-2xl">
            <h2 className="text-lg font-bold text-slate-900">
              {STRINGS.play.outOfTilesModalTitle}
            </h2>
            <p className="mt-2 text-sm text-slate-700">
              <bdi className="font-semibold">{emptiedByLastMove.name}</bdi>{' '}
              {STRINGS.play.outOfTilesModalDescSuffix}
            </p>
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={() => setDismissedOutModalSeq(lastEffectiveMove.seq)}
                className="min-h-[48px] flex-1 rounded-xl border-2 border-slate-700 bg-white px-4 text-sm font-bold text-slate-900 hover:bg-slate-100 cursor-pointer"
              >
                Cancel
              </button>
              {canConfirmAutoOut && (
                <button
                  type="button"
                  onClick={() => onEndGame(emptiedByLastMove.id)}
                  className="min-h-[48px] flex-1 rounded-xl border-2 border-emerald-950 bg-emerald-800 px-4 text-sm font-bold text-white hover:bg-emerald-700 cursor-pointer"
                >
                  {STRINGS.play.declareGameEnd}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {(!isDesktop || showRemoteWaitingScreen) && hudWithNotice}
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
              <MoveHistory
                game={game}
                members={members}
                maxHeightClass="max-h-full"
                onEditMove={canHostEditMove ? (seq) => setAdjustMoveSeq(seq) : undefined}
              />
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
            {isDesktop && hudWithNotice}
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
                      <bdi>{lastMovePlayer?.name}</bdi>{' '}
                      {lastEffectiveMove.words.length === 0 ? (
                        <span className="font-normal italic text-slate-600">
                          {STRINGS.history.clearedMove}
                        </span>
                      ) : (
                        <>
                          {STRINGS.history.played}{' '}
                          <span dir={game.settings.tileSet.direction}>
                            {lastEffectiveMove.words.map((w, i) => (
                              <React.Fragment key={i}>
                                {i > 0 && ', '}
                                <bdi className="font-bold">{w.text}</bdi>
                              </React.Fragment>
                            ))}
                          </span>
                        </>
                      )}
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

            <SpectatorRackPanel
              game={game}
              members={members}
              hideOpenRacks={localMode || myPlayers.length >= 2}
            />
            <MoveHistory
              game={game}
              members={members}
              maxHeightClass="max-h-72"
              onEditMove={canHostEditMove ? (seq) => setAdjustMoveSeq(seq) : undefined}
            />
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
          {cursor && (
            <div
            aria-hidden
            data-testid="cursor-scrim"
            className="pointer-events-none fixed inset-0 z-30 bg-slate-900/40"
            />
          )}

          <div className="relative flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-12 lg:grid-rows-1 gap-2 lg:gap-5 overflow-hidden">
            <div
              ref={boardRef}
              className="relative z-40 flex min-h-0 flex-1 flex-col items-center justify-start lg:justify-center overflow-hidden lg:col-span-7 lg:h-full"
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
                onZoomChange={setBoardZoomed}
                onSubmitIfValid={rackLocked ? undefined : submitIfValid}
                onClearCursor={clearCursor}
                onTapCell={(r, c) => tapCell(game, r, c)}
                onTypeText={(text) => typeText(game, text)}
                onBackspace={backspaceDraft}
                onToggleBlank={toggleBlankPending}
                onMoveCursor={(dr, dc) => moveCursorStep(dr, dc)}
              />
            </div>

            <div className=" relative z-40 shrink-0 lg:static lg:col-span-5 lg:min-h-0 lg:h-full flex flex-col justify-end lg:gap-2 overflow-hidden flex-none min-h-0">
              {isDesktop && hudWithNotice}
              <div
                data-testid="floating-entry-dock"
                className={
                  rackLocked
                    ? 'flex flex-col lg:gap-3'
                    : 'w-full rounded-2xl flex flex-col lg:gap-3'
                }
              >
                <div className="flex items-center gap-1 shrink-0 px-1 py-1 rounded-xl">
                  <div className="min-w-0 flex-1">
                    <MovePreview game={game} draftTiles={draftTiles} entryError={entryError} />
                  </div>
                  {!rackLocked && canAct && (
                    <div className="flex z-40 items-center gap-1.5 shrink-0">
                      {draftTiles.length > 0 ? (
                        <button
                          type="button"
                          onClick={submitIfValid}
                          disabled={!canSubmit}
                          aria-label={canCrown ? 'Crown game' : 'Submit move'}
                          className="flex z-40 px-2.5 py-2.5 items-center gap-1.5 rounded-xl bg-emerald-700 text-sm font-bold text-white shadow-white shadow-sm hover:bg-emerald-600 disabled:opacity-45 cursor-pointer whitespace-nowrap"
                        >
                          {canCrown ? (
                            <Crown className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            <Check className="h-4 w-4" aria-hidden="true" />
                          )}
                          <span>{canCrown ? 'Crown' : 'Submit'}</span>
                        </button>
                      ) : showOutOfTilesFlag ? (
                        <button
                          type="button"
                          onClick={() => {
                            const candidate =
                              emptiedByLastMove?.id ??
                              currentPlayingPlayer?.id ??
                              activePlayer?.id ??
                              '';
                            setManualOutFinisherId(candidate);
                            setManualOutModalOpen(true);
                          }}
                          aria-label="Declare out of tiles"
                          className="flex z-40 px-2.5 py-2.5 items-center gap-1.5 rounded-xl bg-indigo-600 text-sm font-bold text-white shadow-white shadow-sm hover:bg-indigo-50 cursor-pointer whitespace-nowrap animate-pulse"
                        >
                          <Crown className="h-4 w-4" aria-hidden="true" />
                          <span>Out of Tiles</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setPassOpen(true)}
                          aria-label="Pass turn"
                          className="flex px-2.5 py-2.5 items-center gap-1.5 rounded-xl bg-red-700 text-sm font-bold text-slate-200 shadow-white shadow-sm hover:bg-red-600 cursor-pointer whitespace-nowrap"
                        >
                          <SkipForward className="h-4 w-4" aria-hidden="true" />
                          <span>Pass</span>
                        </button>
                      )}
                    </div>
                  )}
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
                    <div>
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
                    </div>
                  ))}

                {!isStrictRack && (
                  <div className="shrink-0 max-h-[24dvh] lg:max-h-none overflow-y-auto rounded-xl border border-slate-300 bg-white p-1.5 lg:p-3">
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
          </div>

          <LogDrawer
            game={game}
            members={members}
            myMemberId={myMemberId}
            clockOffsetMs={clockOffsetMs}
            open={logOpen}
            onClose={() => setLogOpen(false)}
            onOpen={() => setLogOpen(true)}
            onEditMove={canHostEditMove ? (seq) => setAdjustMoveSeq(seq) : undefined}
          />
        </>
      )}

      {manualOutModalOpen &&
        (() => {
          const selectablePlayers = !isStrictRack ? (localMode ? game.players : myPlayers) : [];
          const resolvedId = selectablePlayers.some((p) => p.id === manualOutFinisherId)
            ? manualOutFinisherId
            : (currentPlayingPlayer?.id ?? activePlayer?.id ?? game.players[0]?.id ?? '');
          const finisherObj = game.players.find((p) => p.id === resolvedId);
          return (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
              role="dialog"
              aria-modal="true"
              aria-label={STRINGS.play.outOfTilesTitle}
              onClick={() => setManualOutModalOpen(false)}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl"
              >
                <h2 className="text-lg font-bold text-slate-900">{STRINGS.play.outOfTilesTitle}</h2>
                <p className="mt-2 text-sm text-slate-700">
                  {finisherObj ? (
                    <>
                      <bdi className="font-semibold">{finisherObj.name}</bdi>{' '}
                      {STRINGS.play.outOfTilesModalDescSuffix}{' '}
                    </>
                  ) : null}
                  {STRINGS.play.outOfTilesManualDesc}
                </p>

                {!isStrictRack && selectablePlayers.length >= 2 && (
                  <div className="mt-3 flex flex-col gap-1">
                    <label
                      htmlFor="manual-out-finisher-select"
                      className="text-xs font-bold text-slate-700"
                    >
                      {STRINGS.play.outOfTilesWhoLabel}
                    </label>
                    <select
                      id="manual-out-finisher-select"
                      value={resolvedId}
                      onChange={(e) => setManualOutFinisherId(e.target.value)}
                      className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900"
                    >
                      {selectablePlayers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="mt-5 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setManualOutModalOpen(false)}
                    className="min-h-[44px] rounded-xl border-2 border-slate-700 bg-white px-4 text-sm font-bold text-slate-900 hover:bg-slate-100 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setManualOutModalOpen(false);
                      if (resolvedId) onEndGame(resolvedId);
                    }}
                    className="min-h-[44px] rounded-xl border-2 border-emerald-950 bg-emerald-800 px-4 text-sm font-bold text-white hover:bg-emerald-700 cursor-pointer"
                  >
                    {STRINGS.play.outOfTiles}
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

      <ConfirmDialog
        open={earlyEndingConfirmOpen}
        title={STRINGS.play.earlyEndingTitle}
        description={STRINGS.play.earlyEndingDesc}
        confirmLabel={STRINGS.play.earlyEnding}
        onCancel={() => setEarlyEndingConfirmOpen(false)}
        onConfirm={() => {
          setEarlyEndingConfirmOpen(false);
          if (!localMode && onProposeEarlyEnding) {
            onProposeEarlyEnding();
          } else {
            onEndGame(undefined);
          }
        }}
      />

      {earlyEndingVote &&
        (game.status === 'in_progress' || game.status === 'paused') &&
        myMemberId &&
        (earlyEndingVote.eligibleMemberIds.includes(myMemberId) ||
          earlyEndingVote.proposedByMemberId === myMemberId) &&
        (() => {
          const hasConfirmed = earlyEndingVote.confirmedMemberIds.includes(myMemberId);
          const confirmedCount = earlyEndingVote.confirmedMemberIds.length;
          const totalCount = earlyEndingVote.eligibleMemberIds.length;
          return (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
              role="dialog"
              aria-modal="true"
              aria-label={STRINGS.play.earlyEndingVoteTitle}
            >
              <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl">
                <h2 className="text-lg font-bold text-slate-900">
                  {STRINGS.play.earlyEndingVoteTitle}
                </h2>
                <p className="mt-2 text-sm text-slate-700">
                  {hasConfirmed ? (
                    STRINGS.play.earlyEndingDesc
                  ) : (
                    <>
                      <bdi className="font-semibold">{earlyEndingVote.proposedByName}</bdi>{' '}
                      {STRINGS.play.earlyEndingVotePromptSuffix}
                    </>
                  )}
                </p>
                <p className="mt-2 text-xs font-semibold text-slate-600 tabular-nums">
                  {confirmedCount} of {totalCount} devices confirmed
                </p>

                <div className="mt-5 flex justify-end gap-2">
                  {hasConfirmed ? (
                    <button
                      type="button"
                      onClick={() => onVoteEarlyEnding?.(false)}
                      className="min-h-[44px] w-full rounded-xl border-2 border-slate-700 bg-white px-4 text-sm font-bold text-slate-900 hover:bg-slate-100 cursor-pointer"
                    >
                      {STRINGS.play.earlyEndingVoteCancelAction}
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => onVoteEarlyEnding?.(false)}
                        className="min-h-[44px] flex-1 rounded-xl border-2 border-slate-700 bg-white px-4 text-sm font-bold text-slate-900 hover:bg-slate-100 cursor-pointer"
                      >
                        {STRINGS.play.earlyEndingVoteDeclineAction}
                      </button>
                      <button
                        type="button"
                        onClick={() => onVoteEarlyEnding?.(true)}
                        className="min-h-[44px] flex-1 rounded-xl border-2 border-amber-800 bg-amber-400 px-4 text-sm font-bold text-amber-950 hover:bg-amber-300 cursor-pointer"
                      >
                        {STRINGS.play.earlyEndingVoteConfirmAction}
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        })()}

      <HostCtlModal
        game={game}
        myMemberId={myMemberId}
        clockOffsetMs={clockOffsetMs}
        isOpen={hostModalOpen}
        focusSection={hostModalFocus}
        requireRackConfirm={localMode || myPlayers.length >= 2}
        onClose={() => setHostModalOpen(false)}
        onAdjustScore={onAdjustScore}
        onAdjustTime={onAdjustTime}
        onOpenAdjustMove={canHostEditMove ? (seq) => setAdjustMoveSeq(seq) : undefined}
        onEndGame={() => onEndGame(undefined)}
        onHostSetRack={onHostSetRack}
      />

      <AdjustMoveModal
        game={game}
        targetSeq={adjustMoveSeq}
        isOpen={adjustMoveSeq !== null}
        onClose={() => setAdjustMoveSeq(null)}
        onApply={(seq, tiles) =>
          onAdjustMove
            ? onAdjustMove(seq, tiles)
            : {ok: false, message: 'Move adjustment unavailable.'}
        }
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

      {game.status === 'paused' && (
        <div
          data-testid="paused-dim-overlay"
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]"
        >
          {!(game.pendingChallenge && isHost) && !hostModalOpen && adjustMoveSeq === null && (
            <div className="w-full max-w-sm rounded-2xl border-2 border-slate-700 bg-white p-5 sm:p-6 text-center shadow-2xl flex flex-col gap-3">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-amber-100 text-amber-900">
                {game.pendingChallenge ? (
                  <ShieldAlert className="h-5 w-5" aria-hidden="true" />
                ) : (
                  <Pause className="h-5 w-5" aria-hidden="true" />
                )}
              </div>
              <h2 className="font-display text-lg font-bold text-slate-950">
                {game.pendingChallenge
                  ? STRINGS.play.pausedChallengeTitle
                  : STRINGS.play.pausedOverlayTitle}
              </h2>
              <p className="text-sm text-slate-600">
                {game.pendingChallenge
                  ? STRINGS.play.pausedChallengeWaitingHost
                  : STRINGS.play.pausedWaitingHost}
              </p>
              {isHost && !game.pendingChallenge && (
                <div className="mt-1 flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={onResume}
                    className="min-h-[44px] w-full rounded-xl border-2 border-emerald-950 bg-emerald-800 px-4 text-sm font-bold text-white hover:bg-emerald-700 cursor-pointer"
                  >
                    {STRINGS.host.resume}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setHostModalFocus('all');
                      setHostModalOpen(true);
                    }}
                    className="min-h-[44px] w-full rounded-xl border border-slate-400 bg-white px-4 text-sm font-semibold text-slate-900 hover:bg-slate-50 cursor-pointer"
                  >
                    {STRINGS.host.openControls}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <ChallengeModals
        game={game}
        isHost={isHost}
        pickerOpen={challengePickerOpen}
        eligibleChallengers={controllableChallengers}
        onClosePicker={() => setChallengePickerOpen(false)}
        onConfirmChallenger={(challengerId, wordIndices) => {
          if (onRaiseChallenge && challengeWindow) {
            void onRaiseChallenge(
              challengeWindow.targetSeq,
              challengerId,
              wordIndices,
            );
          }
        }}
        onResolveManualChallenge={onResolveManualChallenge}
      />
    </main>
  );
};
