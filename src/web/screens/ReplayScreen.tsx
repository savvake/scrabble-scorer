import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Link, Navigate, useLocation} from 'react-router-dom';
import {
  ArrowLeft,
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Clock,
  DoorOpen,
  Eye,
  Flag,
  Home,
  Layers,
  ListOrdered,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  SkipBack,
  SkipForward,
  Sliders,
  Swords,
  Trophy,
  UserMinus,
  X,
  Zap,
} from 'lucide-react';
import {
  buildReplayTimeline,
  type ReplayBannerCategory,
  type ReplayBannerSeverity,
  type ReplayStep,
  type ReplayTimeline,
} from '../../engine/index.ts';
import type {GameState, PlayerId} from '../../engine/types.ts';
import {Board} from '../components/Board.tsx';
import {
  AdjustmentBar,
  LeftoverTileGrid,
  PlayerStatusBadges,
  formatClockCompact as formatReplayClock,
} from '../components/EndgamePrimitives.tsx';
import {FinalResultsCard} from '../components/FinalResultsCard.tsx';
import {STRINGS} from '../strings.ts';

interface ReplayLocationState {
  game?: GameState;
  returnTo?: string;
  lobbyPath?: string;
}

interface ReplayScreenProps {
  initialGame?: GameState;
}

const BANNER_STYLES: Record<ReplayBannerSeverity, string> = {
  info: 'border-sky-200 bg-sky-50/90 text-slate-900',
  success: 'border-emerald-300 bg-emerald-50 text-emerald-950',
  warning: 'border-amber-300 bg-amber-50 text-amber-950',
  danger: 'border-rose-300 bg-rose-50 text-rose-950',
  challenge: 'border-indigo-300 bg-indigo-50 text-indigo-950',
};

const BADGE_STYLES: Record<ReplayBannerSeverity, string> = {
  info: 'bg-sky-200/70 text-sky-950',
  success: 'bg-emerald-200/80 text-emerald-950',
  warning: 'bg-amber-200/80 text-amber-950',
  danger: 'bg-rose-200/80 text-rose-950',
  challenge: 'bg-indigo-200/80 text-indigo-950',
};

function getCurrentActorId(steps: ReplayStep[], stepIndex: number): PlayerId | null {
  const step = steps[stepIndex];
  if (!step) return null;
  const ev = step.event;
  switch (ev.type) {
    case 'MOVE':
    case 'PASS':
    case 'EXCHANGE':
    case 'SKIP_TURN':
    case 'ADJUST':
    case 'ADJUST_TIME':
    case 'ADJUST_MOVE':
    case 'SET_RACK':
    case 'HOST_SET_RACK':
    case 'SET_LEFTOVERS':
      return ev.playerId;
    case 'CHALLENGE_RAISED':
    case 'CHALLENGE_RESOLVED': {
      const undoneSet = new Set(step.game.undoneSeqs);
      for (let i = stepIndex - 1; i >= 0; i--) {
        const prevEv = steps[i]!.event;
        if (
          !undoneSet.has(prevEv.seq) &&
          (prevEv.type === 'MOVE' ||
            prevEv.type === 'PASS' ||
            prevEv.type === 'EXCHANGE' ||
            prevEv.type === 'SKIP_TURN')
        ) {
          return prevEv.playerId;
        }
      }
      return ev.challengedPlayerId;
    }
    case 'BEGIN_ENDING':
      return ev.declaredBy ?? null;
    default:
      return null;
  }
}

function renderCategoryIcon(category: ReplayBannerCategory) {
  const cls = 'w-4 h-4 shrink-0';
  switch (category) {
    case 'start':
      return <Play className={cls} aria-hidden="true" />;
    case 'move':
      return <Zap className={cls} aria-hidden="true" />;
    case 'pass':
      return <ChevronRight className={cls} aria-hidden="true" />;
    case 'exchange':
      return <RefreshCw className={cls} aria-hidden="true" />;
    case 'skip':
      return <SkipForward className={cls} aria-hidden="true" />;
    case 'adjust':
    case 'adjust_move':
    case 'endgame_adjustments':
      return <Sliders className={cls} aria-hidden="true" />;
    case 'adjust_time':
      return <Clock className={cls} aria-hidden="true" />;
    case 'undo':
      return <RotateCcw className={cls} aria-hidden="true" />;
    case 'pause':
      return <Pause className={cls} aria-hidden="true" />;
    case 'resume':
      return <Play className={cls} aria-hidden="true" />;
    case 'challenge_raised':
      return <Swords className={cls} aria-hidden="true" />;
    case 'challenge_resolved':
      return <ShieldAlert className={cls} aria-hidden="true" />;
    case 'abandon':
      return <UserMinus className={cls} aria-hidden="true" />;
    case 'rack':
    case 'leftovers':
      return <Layers className={cls} aria-hidden="true" />;
    case 'ending':
    case 'cancel_ending':
      return <Flag className={cls} aria-hidden="true" />;
    case 'finalize':
      return <Trophy className={cls} aria-hidden="true" />;
  }
}

const ICON_BTN =
  'inline-flex items-center justify-center h-8 w-8 rounded-lg border border-slate-300 bg-emerald-800 text-slate-100 hover:bg-slate-50 hover:text-slate-900 shrink-0';

const NAV_BTN =
  'inline-flex h-8 min-w-0 flex-1 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-800 text-white hover:bg-emerald-700 disabled:opacity-40 shadow-xl cursor-pointer';

export const ReplayScreen: React.FC<ReplayScreenProps> = ({initialGame}) => {
  const location = useLocation();
  const routeState = (location.state as ReplayLocationState | null) ?? null;
  const seedGame = initialGame ?? routeState?.game ?? null;
  const returnTo = routeState?.returnTo ?? null;
  const lobbyPath = routeState?.lobbyPath ?? null;

  const timeline = useMemo<ReplayTimeline | null>(() => {
    if (!seedGame) return null;
    try {
      return buildReplayTimeline(seedGame);
    } catch {
      return null;
    }
  }, [seedGame]);
  const [currentStep, setCurrentStep] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speedMultiplier, setSpeedMultiplier] = useState<1 | 2>(1);
  const [logDrawerOpen, setLogDrawerOpen] = useState(false);
  const [peekStepIndex, setPeekStepIndex] = useState<number | null>(null);

  const activeRowRef = useRef<HTMLButtonElement | null>(null);

  const steps = useMemo(() => timeline?.steps ?? [], [timeline]);
  const totalSteps = steps.length;
  const clampedStepIndex = totalSteps > 0 ? Math.min(currentStep, totalSteps - 1) : 0;
  const activeStep = steps[clampedStepIndex] ?? null;

  const effectivePlaying = isPlaying && totalSteps > 1 && clampedStepIndex < totalSteps - 1;

  const navigateToStep = (next: number | ((prev: number) => number)) => {
    setPeekStepIndex(null);
    setCurrentStep(next);
  };

  useEffect(() => {
    if (!effectivePlaying) return;
    const intervalMs = speedMultiplier === 2 ? 600 : 1200;
    const id = window.setInterval(() => {
      setPeekStepIndex(null);
      setCurrentStep((prev) => {
        if (prev >= totalSteps - 1) {
          setIsPlaying(false);
          return prev;
        }
        const next = prev + 1;
        if (next >= totalSteps - 1) {
          setIsPlaying(false);
        }
        return next;
      });
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [effectivePlaying, totalSteps, speedMultiplier]);

  useEffect(() => {
    if (!activeRowRef.current) return;
    const row = activeRowRef.current as {scrollIntoView?: (opts?: ScrollIntoViewOptions) => void};
    if (typeof row.scrollIntoView === 'function') {
      row.scrollIntoView({block: 'nearest'});
    }
  }, [clampedStepIndex]);

  useEffect(() => {
    if (totalSteps === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName ?? '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        if ((target as HTMLInputElement).type === 'range' && e.key !== ' ') {
          return;
        }
        if (tag !== 'INPUT' || (target as HTMLInputElement).type !== 'range') {
          return;
        }
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setIsPlaying(false);
        navigateToStep((prev) => Math.max(0, prev - 1));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setIsPlaying(false);
        navigateToStep((prev) => Math.min(totalSteps - 1, prev + 1));
      } else if (e.key === 'Home') {
        e.preventDefault();
        setIsPlaying(false);
        navigateToStep(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        setIsPlaying(false);
        navigateToStep(totalSteps - 1);
      } else if (e.key === ' ') {
        e.preventDefault();
        setIsPlaying((playing) => {
          if (!playing && clampedStepIndex >= totalSteps - 1) {
            navigateToStep(0);
          }
          return !playing;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [totalSteps, clampedStepIndex]);

  const handleTogglePlay = () => {
    if (totalSteps <= 1) return;
    if (!effectivePlaying && clampedStepIndex >= totalSteps - 1) {
      navigateToStep(0);
      setIsPlaying(true);
      return;
    }
    setIsPlaying(!effectivePlaying);
  };

  const renderHeaderSummary = () => {
    if (!timeline) return null;
    const playersText = timeline.game.players.map((p) => p.name).join(' vs ');
    return (
      <span className="hidden sm:inline text-xs text-slate-500 truncate">
        · <bdi>{playersText}</bdi> ({timeline.game.turnNumber} turns · {steps.length} events)
      </span>
    );
  };

  const standingsPlayers = useMemo(() => {
    if (!activeStep) return [];
    const g = activeStep.game;
    const rankMap = new Map((g.result?.ranking ?? []).map((r) => [r.playerId, r.rank]));
    if (rankMap.size === g.players.length) {
      return [...g.players].sort((a, b) => (rankMap.get(a.id) ?? 99) - (rankMap.get(b.id) ?? 99));
    }
    return g.players;
  }, [activeStep]);

  const hasBreakdown = Boolean(
    activeStep?.finalizationBreakdown && activeStep.finalizationBreakdown.length > 0,
  );
  const isPeekingBoard = hasBreakdown && peekStepIndex === clampedStepIndex;

  const renderTimelineEvents = (onSelectStep?: () => void) => (
    <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100">
      {steps.map((s) => {
        const isActive = s.index === clampedStepIndex;
        const dimmed = s.banner.isUndoneLater || s.banner.isRetractedLater;
        const tl = s.timeLog;
        return (
          <button
            key={`${s.seq}-${s.index}`}
            ref={isActive ? activeRowRef : undefined}
            type="button"
            onClick={() => {
              setIsPlaying(false);
              navigateToStep(s.index);
              onSelectStep?.();
            }}
            aria-current={isActive ? 'step' : undefined}
            className={`w-full text-start px-3 py-2 flex items-start justify-between gap-2.5 transition-colors cursor-pointer ${
              isActive ? 'bg-emerald-50 ring-1 ring-inset ring-emerald-700' : 'hover:bg-slate-50'
            } ${dimmed && !isActive ? 'opacity-65' : ''}`}
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
                <span className="font-mono tabular-nums text-slate-500">#{s.seq}</span>
                <span className="font-bold text-slate-900">{s.banner.badge}</span>
                <span className="font-mono text-[11px] tabular-nums text-slate-500">
                  @{formatReplayClock(tl.matchElapsedSeconds)}
                  {tl.turnElapsedSeconds !== undefined
                    ? ` (${formatReplayClock(tl.turnElapsedSeconds)})`
                    : ''}
                </span>
                {tl.activeOvertimeSeconds !== undefined && tl.activeOvertimeSeconds > 0 && (
                  <span className="font-mono text-[10px] font-bold tabular-nums text-rose-700">
                    {STRINGS.replay.overtimeShortLabel} -{formatReplayClock(tl.activeOvertimeSeconds)}
                  </span>
                )}
              </div>
              <div
                className={`mt-0.5 text-xs text-slate-700 truncate ${dimmed ? 'line-through' : ''}`}
              >
                {s.banner.actorName && (
                  <>
                    <bdi>{s.banner.actorName}</bdi>{' '}
                  </>
                )}
                <span>{s.banner.headline}</span>
                {s.banner.words && s.banner.words.length > 0 && (
                  <span dir={s.game.settings.tileSet.direction} className="ms-1 font-semibold">
                    ({s.banner.words.map((w) => w.text).join(', ')})
                  </span>
                )}
              </div>
              {s.banner.howSummary && (
                <div className="mt-0.5 text-[11px] text-slate-500 truncate">
                  {s.banner.howSummary}
                </div>
              )}
            </div>
            {s.banner.scoreDelta !== undefined && s.banner.scoreDelta !== 0 && (
              <span
                className={`font-mono text-xs font-bold tabular-nums shrink-0 ${
                  s.banner.scoreDelta > 0 ? 'text-emerald-800' : 'text-rose-700'
                }`}
              >
                {s.banner.scoreDelta > 0 ? `+${s.banner.scoreDelta}` : s.banner.scoreDelta}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );

  const renderStandingsStrip = () => {
    if (!activeStep) return null;
    const game = activeStep.game;
    const ev = activeStep.event;
    const activeTurnPlayer = game.players[game.turnIndex];
    const currentActorId = getCurrentActorId(steps, clampedStepIndex);
    const isLive = game.status === 'in_progress' || game.status === 'paused';
    const racksSnapshot = activeStep.racksSnapshot;
    const dir = game.settings.tileSet.direction;
    // One thin row for up to 4 players; 5+ players wrap into further rows of 4.
    const columns = Math.min(Math.max(standingsPlayers.length, 1), 4);

    const challengeOverlay =
      ev.type === 'CHALLENGE_RAISED' || ev.type === 'CHALLENGE_RESOLVED'
        ? {
            type: ev.type,
            challengerId: ev.challengerId,
            defenderId: ev.challengedPlayerId,
            succeeded: ev.type === 'CHALLENGE_RESOLVED' ? ev.succeeded : undefined,
          }
        : null;

    const renderChallengeOverlay = () => {
      if (!challengeOverlay) return null;
      const fromIdx = standingsPlayers.findIndex((p) => p.id === challengeOverlay.challengerId);
      const toIdx = standingsPlayers.findIndex((p) => p.id === challengeOverlay.defenderId);
      if (fromIdx < 0 || toIdx < 0) return null;

      const challengerName = standingsPlayers[fromIdx]!.name;
      const defenderName = standingsPlayers[toIdx]!.name;
      const sameRow = Math.floor(fromIdx / columns) === Math.floor(toIdx / columns);
      const fromCol = fromIdx % columns;
      const toCol = toIdx % columns;
      const startX = ((fromCol + 0.5) / columns) * 100;
      const endX = ((toCol + 0.5) / columns) * 100;
      const midX = (startX + endX) / 2;

      const isResolved = challengeOverlay.type === 'CHALLENGE_RESOLVED';
      const isWon = challengeOverlay.succeeded === true;
      const strokeColor = !isResolved ? '#4f46e5' : isWon ? '#d97706' : '#e11d48';
      const pillClass = !isResolved
        ? 'border-indigo-400 bg-indigo-600 text-white'
        : isWon
          ? 'border-amber-500 bg-amber-600 text-white'
          : 'border-rose-400 bg-rose-600 text-white';
      const badgeText = !isResolved
        ? STRINGS.replay.challengeLabel
        : isWon
          ? STRINGS.replay.challengeWonLabel
          : STRINGS.replay.challengeLostLabel;

      const pathD = `M ${startX} 20 Q ${midX} 2 ${endX} 20`;

      return (
        <div
          key={`${activeStep.seq}-${activeStep.index}`}
          data-testid="replay-challenge-overlay"
          data-challenger-id={challengeOverlay.challengerId}
          data-defender-id={challengeOverlay.defenderId}
          aria-label={`${challengerName} ${badgeText} ${defenderName}`}
          className="pointer-events-none absolute inset-0 z-20"
        >
          {sameRow && fromCol !== toCol && (
            <>
              <svg
                viewBox="0 0 100 24"
                preserveAspectRatio="none"
                className="absolute inset-x-0 bottom-0 h-6 w-full overflow-visible"
                aria-hidden="true"
              >
                <path
                  d={pathD}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth="2.25"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                  className="animate-challenge-draw"
                />
              </svg>
              <span
                className="absolute bottom-[1px] h-2 w-2 -translate-x-1/2 rounded-full ring-2 ring-white"
                style={{left: `${startX}%`, backgroundColor: strokeColor}}
                aria-hidden="true"
              />
              <span
                className="absolute bottom-[1px] h-2.5 w-2.5 -translate-x-1/2 rounded-full border-2 border-white shadow-xs"
                style={{left: `${endX}%`, backgroundColor: strokeColor}}
                aria-hidden="true"
              />
            </>
          )}
          <div
            style={{left: sameRow && fromCol !== toCol ? `${midX}%` : '50%'}}
            className={`animate-challenge-pop absolute bottom-1 inline-flex max-w-[92%] items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-bold leading-none shadow-md ${pillClass}`}
          >
            <Swords className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="truncate">
              <bdi>{challengerName}</bdi> → <bdi>{defenderName}</bdi>
            </span>
          </div>
        </div>
      );
    };

    return (
      <div className="relative shrink-0 mb-1">
        <div
          data-testid="replay-standings"
          className="grid gap-1"
          style={{gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`}}
        >
          {standingsPlayers.map((p) => {
            const score = game.scores[p.id] ?? 0;
            const delta = activeStep.scoreDeltas[p.id] ?? 0;
            const isAbandoned = (game.abandonedPlayerIds ?? []).includes(p.id);
            const isCurrentTurn = !isAbandoned && currentActorId === p.id;
            const isNextTurn = isLive && activeTurnPlayer?.id === p.id && !isAbandoned;
            const rank = game.result?.ranking.find((r) => r.playerId === p.id)?.rank;
            const rackTiles = racksSnapshot ? (racksSnapshot[p.id] ?? []) : null;
            const slotCount = rackTiles
              ? Math.max(game.settings.tileSet.rackSize, rackTiles.length, 1)
              : 0;

            return (
              <div
                key={p.id}
                data-player-id={p.id}
                data-current-turn={isCurrentTurn ? 'true' : undefined}
                data-next-turn={isNextTurn ? 'true' : undefined}
                className={`relative min-w-0 rounded-lg border px-1.5 pt-1.5 pb-1 ${
                  isCurrentTurn
                    ? 'border-emerald-600 bg-emerald-50 ring-1 ring-emerald-600/40'
                    : isAbandoned
                      ? 'border-slate-200 bg-slate-50 opacity-60'
                      : 'border-slate-200 bg-white'
                }`}
              >
                <span
                  className="absolute inset-x-2 top-0 h-[3px] rounded-b-full"
                  style={{backgroundColor: p.color}}
                  aria-hidden="true"
                />
                <div className="flex items-center gap-1 min-w-0">
                  {rank !== undefined && (
                    <span className="font-mono tabular-nums text-[10px] font-bold text-slate-500 shrink-0">
                      #{rank}
                    </span>
                  )}
                  <span className="truncate text-[11px] font-semibold leading-tight text-slate-700">
                    <bdi>{p.name}</bdi>
                  </span>
                  {isCurrentTurn && (
                    <span className="sr-only">{STRINGS.replay.currentTurnTag}</span>
                  )}
                  {isNextTurn && (
                    <>
                      <span
                        data-testid={`replay-next-dot-${p.id}`}
                        title={STRINGS.replay.activeTurnTag}
                        className="ms-auto w-2 h-2 shrink-0 rounded-full bg-amber-500 ring-1 ring-white/80"
                        aria-hidden="true"
                      />
                      <span className="sr-only">{STRINGS.replay.activeTurnTag}</span>
                    </>
                  )}
                </div>
                <div className="mt-0.5 flex items-baseline gap-1 min-w-0">
                  <span className="font-mono tabular-nums text-lg sm:text-xl font-extrabold leading-none text-slate-950">
                    {score}
                  </span>
                  {delta !== 0 && (
                    <span
                      className={`font-mono tabular-nums text-[11px] font-bold leading-none ${
                        delta > 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {delta > 0 ? `+${delta}` : delta}
                    </span>
                  )}
                  {isAbandoned && (
                    <span className="truncate text-[9px] font-bold uppercase tracking-wide text-rose-700">
                      {STRINGS.replay.abandonedTag}
                    </span>
                  )}
                </div>
                {rackTiles && (
                  <div
                    data-testid={`replay-rack-${p.id}`}
                    dir={dir}
                    className="mt-1 grid gap-0 min-w-0 overflow-hidden rounded-[3px] border border-[#D9C79E] bg-slate-100/70"
                    style={{gridTemplateColumns: `repeat(${slotCount}, minmax(0, 1fr))`}}
                  >
                    {Array.from({length: slotCount}, (_, idx) => {
                      const sym = rackTiles[idx];
                      const isBlank = sym === '?';
                      return (
                        <span
                          key={idx}
                          title={isBlank ? STRINGS.replay.tileBlankLabel : sym}
                          className={`h-[18px] min-w-0 flex items-center justify-center text-[10px] font-bold leading-none border-e border-[#D9C79E]/80 last:border-e-0 ${
                            sym
                              ? isBlank
                                ? 'bg-[#F5ECCD] text-amber-800 italic'
                                : 'bg-[#FEF9E7] text-slate-900'
                              : 'bg-slate-100/70'
                          }`}
                        >
                          {sym ? <bdi>{isBlank ? '?' : sym}</bdi> : null}
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {renderChallengeOverlay()}
      </div>
    );
  };

  const renderEndgameAdjustmentsCard = () => {
    if (!activeStep?.finalizationBreakdown || !timeline) return null;
    const rows = activeStep.finalizationBreakdown;
    const game = activeStep.game;
    const dir = game.settings.tileSet.direction;
    const playerMap = new Map(game.players.map((p) => [p.id, p]));
    const {matchStats} = timeline;
    const endingLabel =
      matchStats.endingType === 'out_of_tiles'
        ? STRINGS.replay.endingOutOfTiles
        : STRINGS.replay.endingEarly;

    const totalLeftoverTiles = rows.reduce((sum, r) => sum + (r.isFinisher ? 0 : r.leftoverTiles.length), 0);
    const totalLeftoverPts = rows.reduce((sum, r) => sum + r.leftoverDeduction, 0);
    const totalFinisherBonus = rows.reduce((sum, r) => sum + r.finisherBonus, 0);
    const totalOtPenalty = rows.reduce((sum, r) => sum + r.overtimePenalty, 0);
    const maxScoreScale = Math.max(
      1,
      ...rows.map((r) => Math.max(Math.abs(r.baseScore), Math.abs(r.finalScore))),
    );
    const {audit} = matchStats;
    const auditChips: string[] = [];
    if (audit.scoreAdjustments > 0) auditChips.push(`${audit.scoreAdjustments} score adj`);
    if (audit.timeAdjustments > 0) auditChips.push(`${audit.timeAdjustments} time edit`);
    if (audit.moveEdits > 0) auditChips.push(`${audit.moveEdits} move edit`);
    if (audit.hostRackEdits > 0) auditChips.push(`${audit.hostRackEdits} rack edit`);
    if (audit.undos > 0) auditChips.push(`${audit.undos} undo${audit.undos === 1 ? '' : 's'}`);
    if (audit.pauses > 0) auditChips.push(`${audit.pauses} pause${audit.pauses === 1 ? '' : 's'}`);

    return (
      <section
        data-testid="replay-finalization-card"
        data-view="adjustments"
        aria-label={STRINGS.replay.adjustmentsTitle}
        className="h-full w-full rounded-xl border border-slate-200 bg-white shadow-xs flex flex-col overflow-hidden p-2.5 sm:p-3.5"
      >
        <div className="shrink-0 flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
          <div className="flex items-center gap-1.5 min-w-0">
            <Sliders className="w-4 h-4 text-slate-700 shrink-0" aria-hidden="true" />
            <h2 className="font-display text-sm sm:text-base font-bold text-slate-950 truncate">
              {STRINGS.replay.adjustmentsTitle}
            </h2>
            <span className="hidden sm:inline rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 shrink-0">
              {endingLabel}
            </span>
            <span className="hidden sm:inline font-mono text-[11px] text-slate-500 tabular-nums shrink-0">
              @{formatReplayClock(activeStep.timeLog.matchElapsedSeconds)}
            </span>
          </div>
          <button
            type="button"
            data-testid="replay-peek-board-btn"
            onClick={() => setPeekStepIndex(clampedStepIndex)}
            className="inline-flex items-center gap-1 rounded-lg border border-emerald-700 bg-emerald-800 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer shrink-0"
          >
            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{STRINGS.replay.peekBoard}</span>
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pt-2.5 pb-1 space-y-2.5">
          {/* Match-wide adjustment summary strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 sm:gap-2">
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5">
              <div className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide">
                {STRINGS.replay.summaryLeftovers}
              </div>
              <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-rose-700">
                {totalLeftoverPts > 0 ? `-${totalLeftoverPts} pts` : '0 pts'}
                <span className="ms-1 text-[10px] font-medium text-slate-500">
                  ({totalLeftoverTiles} tiles)
                </span>
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5">
              <div className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide">
                {STRINGS.replay.summaryFinisherBonus}
              </div>
              <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-emerald-800">
                {totalFinisherBonus > 0 ? `+${totalFinisherBonus} pts` : 'None'}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5">
              <div className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide">
                {STRINGS.replay.summaryOtPenalties}
              </div>
              <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-rose-700">
                {totalOtPenalty > 0 ? `-${totalOtPenalty} pts` : 'None'}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5">
              <div className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide">
                {STRINGS.replay.summaryBagLeft}
              </div>
              <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-slate-900">
                {matchStats.bagRemaining}
              </div>
            </div>
          </div>

          {/* Per-player ledger equation cards */}
          <div className={`grid ${rows.length <= 2 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-2'} gap-2`}>
            {rows.map((row) => {
              const p = playerMap.get(row.playerId);
              const playerName = p?.name ?? 'Player';
              const playerColor = p?.color ?? '#0F5132';
              const netLabel =
                row.netAdjustment > 0 ? `+${row.netAdjustment}` : `${row.netAdjustment}`;

              return (
                <div
                  key={row.playerId}
                  data-testid={`finalization-row-${row.playerId}`}
                  className={`rounded-lg border p-2 flex flex-col gap-1.5 min-w-0 ${
                    row.isForfeited
                      ? 'border-rose-200 bg-rose-50/40'
                      : row.isFinisher
                        ? 'border-emerald-200 bg-emerald-50/35'
                        : 'border-slate-200 bg-slate-50/40'
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0 shrink-0">
                      <span
                        className="w-2.5 h-2.5 rounded-xs shrink-0"
                        style={{backgroundColor: playerColor}}
                        aria-hidden="true"
                      />
                      <span className="font-bold text-sm text-slate-950 truncate">
                        <bdi>{playerName}</bdi>
                      </span>
                      <PlayerStatusBadges
                        isFinisher={row.isFinisher}
                        isForfeited={row.isForfeited}
                        isAbandoned={row.isAbandoned}
                      />
                    </div>

                    <div
                      data-testid={`adj-leftovers-${row.playerId}`}
                      className="ms-auto min-w-0 flex items-center"
                    >
                      <LeftoverTileGrid
                        tiles={row.leftoverTiles}
                        dir={dir}
                        isFinisher={row.isFinisher}
                      />
                    </div>

                    <span
                      className={`shrink-0 rounded-md px-1.5 py-0.5 font-mono text-xs font-extrabold tabular-nums border ${
                        row.netAdjustment > 0
                          ? 'border-emerald-300 bg-emerald-100 text-emerald-900'
                          : row.netAdjustment < 0
                            ? 'border-rose-300 bg-rose-100 text-rose-900'
                            : 'border-slate-200 bg-white text-slate-600'
                      }`}
                    >
                      {netLabel}
                    </span>
                  </div>

                  {/* Equation breakdown + frozen clock */}
                  <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] font-mono tabular-nums border-t border-slate-200/70 pt-1 text-slate-700">
                    <div className="flex flex-wrap items-center gap-x-1.5">
                      <span>
                        <span className="font-sans text-slate-500">{STRINGS.replay.breakdownColBase}</span>{' '}
                        <strong className="text-slate-900">{row.baseScore}</strong>
                      </span>
                      {row.leftoverDeduction > 0 && (
                        <span className="text-rose-700 font-semibold">−{row.leftoverDeduction}</span>
                      )}
                      {row.finisherBonus > 0 && (
                        <span className="text-emerald-800 font-semibold">+{row.finisherBonus}</span>
                      )}
                      {row.overtimePenalty > 0 && (
                        <span className="text-rose-700 font-semibold">
                          −{row.overtimePenalty} {STRINGS.replay.overtimeShortLabel}
                        </span>
                      )}
                      <span className="text-slate-400">→</span>
                      <span className="font-extrabold text-slate-950">{row.finalScore}</span>
                    </div>
                    {row.overtimeSeconds !== undefined && row.overtimeSeconds > 0 ? (
                      <span className="text-[10px] font-semibold text-rose-700">
                        {STRINGS.replay.overtimeShortLabel} -{formatReplayClock(row.overtimeSeconds)}
                      </span>
                    ) : row.remainingSeconds !== undefined ? (
                      <span className="text-[10px] text-slate-500">
                        {formatReplayClock(row.remainingSeconds)} {STRINGS.replay.timeLeftShort}
                      </span>
                    ) : null}
                  </div>

                  {/* Single stacked Base + Adjustment Tip bar */}
                  <AdjustmentBar
                    baseScore={row.baseScore}
                    finalScore={row.finalScore}
                    netAdjustment={row.netAdjustment}
                    maxScoreScale={maxScoreScale}
                    testId={`adj-bar-${row.playerId}`}
                  />
                </div>
              );
            })}
          </div>

          {auditChips.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-2.5 py-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-amber-950">
              <span className="font-semibold">{STRINGS.replay.auditSummaryTitle}:</span>
              <span className="font-mono tabular-nums">{auditChips.join(' · ')}</span>
            </div>
          )}
        </div>
      </section>
    );
  };

  const renderFinalResultsCard = () => {
    if (!activeStep?.finalizationBreakdown || !timeline) return null;
    const hasPriorAdjustments = steps.some((s) => s.event.type === 'ENDGAME_ADJUSTMENTS');
    return (
      <FinalResultsCard
        game={activeStep.game}
        rows={activeStep.finalizationBreakdown}
        matchStats={timeline.matchStats}
        hasPriorAdjustments={hasPriorAdjustments}
        scrollable
        clockFormat="compact"
        testId="replay-finalization-card"
        dataView="results"
        headerAction={
          <button
            type="button"
            data-testid="replay-peek-board-btn"
            onClick={() => setPeekStepIndex(clampedStepIndex)}
            className="inline-flex items-center gap-1 rounded-lg border border-emerald-700 bg-emerald-800 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer shrink-0"
          >
            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{STRINGS.replay.peekBoard}</span>
          </button>
        }
      />
    );
  };

  const renderDetailCard = () => {
    if (!activeStep?.finalizationBreakdown) return null;
    if (activeStep.event.type === 'ENDGAME_ADJUSTMENTS') {
      return renderEndgameAdjustmentsCard();
    }
    return renderFinalResultsCard();
  };

  const renderMoveCard = () => {
    if (!activeStep) return null;
    const {banner, timeLog} = activeStep;
    const delta = banner.scoreDelta ?? 0;
    const words = banner.words ?? [];
    const subjectPlayerName = timeLog.activePlayerId
      ? activeStep.game.players.find((p) => p.id === timeLog.activePlayerId)?.name
      : undefined;

    return (
      <section
        data-testid="replay-event-banner"
        role="status"
        aria-live="polite"
        // Fixed height on phones so the board never resizes between steps;
        // long content scrolls inside the card instead.
        className={`shrink-0 mb-1 rounded-xl border px-2.5 py-1.5 shadow-xs transition-colors h-[112px] overflow-y-auto lg:h-auto lg:min-h-[112px] lg:overflow-visible ${
          BANNER_STYLES[banner.severity]
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0 overflow-hidden">
            {renderCategoryIcon(banner.category)}
            <span
              className={`rounded px-1.5 py-0.5 text-[11px] font-bold leading-none shrink-0 ${
                BADGE_STYLES[banner.severity]
              }`}
            >
              {banner.badge}
            </span>
            {banner.isHostOverride && (
              <span className="rounded bg-white/60 px-1 text-[10px] font-semibold shrink-0">
                {STRINGS.replay.hostOverrideTag}
              </span>
            )}
            {banner.isUndoneLater && (
              <span className="rounded bg-white/60 px-1 text-[10px] font-semibold text-amber-900 shrink-0">
                {STRINGS.replay.undoneLaterTag}
              </span>
            )}
            {banner.isRetractedLater && (
              <span className="rounded bg-white/60 px-1 text-[10px] font-semibold text-rose-900 shrink-0">
                {STRINGS.replay.retractedLaterTag}
              </span>
            )}
          </div>
          <div
            data-testid="replay-banner-timelog"
            className="flex flex-wrap items-center justify-end gap-x-1.5 font-mono text-[11px] tabular-nums shrink-0"
          >
            <span className="opacity-70">
              #{activeStep.seq} · {STRINGS.replay.turnLabel(activeStep.game.turnNumber)}
            </span>
            <span className="opacity-80">@{formatReplayClock(timeLog.matchElapsedSeconds)}</span>
            {timeLog.turnElapsedSeconds !== undefined && (
              <span className="opacity-85">
                · {STRINGS.replay.turnTimeLabel} {formatReplayClock(timeLog.turnElapsedSeconds)}
              </span>
            )}
            {timeLog.activePlayerId !== undefined && timeLog.activeRemainingSeconds !== undefined && (
              <span
                className={
                  timeLog.activeOvertimeSeconds && timeLog.activeOvertimeSeconds > 0
                    ? 'font-bold text-rose-700'
                    : 'opacity-85'
                }
              >
                ·{' '}
                {subjectPlayerName ? (
                  <>
                    <bdi>{subjectPlayerName}</bdi>{' '}
                  </>
                ) : null}
                {timeLog.activeOvertimeSeconds && timeLog.activeOvertimeSeconds > 0
                  ? `${STRINGS.replay.overtimeShortLabel} -${formatReplayClock(timeLog.activeOvertimeSeconds)}`
                  : formatReplayClock(timeLog.activeRemainingSeconds)}
              </span>
            )}
          </div>
        </div>

        <div className="mt-1 flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold leading-snug line-clamp-2">
              {banner.actorName && (
                <>
                  <bdi>{banner.actorName}</bdi>{' '}
                </>
              )}
              <span>{banner.headline}</span>
            </p>

            {banner.howSummary && (
              <p className="mt-0.5 text-[11px] font-semibold opacity-85 line-clamp-1">
                <bdi>{banner.howSummary}</bdi>
              </p>
            )}

            {words.length > 0 && (
              <div dir={activeStep.game.settings.tileSet.direction} className="mt-1 flex flex-wrap gap-1">
                {words.map((w, idx) => (
                  <span
                    key={idx}
                    className={`inline-flex items-baseline gap-1 rounded-md px-1.5 py-0.5 ring-1 ${
                      w.valid === false
                        ? 'bg-rose-100 text-rose-900 ring-rose-300'
                        : 'bg-white/70 ring-black/10'
                    }`}
                  >
                    <bdi className="text-sm font-extrabold">{w.text}</bdi>
                    {w.score !== undefined && (
                      <span className="font-mono text-[11px] font-semibold tabular-nums opacity-80">
                        +{w.score}
                      </span>
                    )}
                    {w.valid !== undefined && (
                      <span className="text-[10px] font-semibold opacity-80">
                        {w.valid ? 'OK' : 'Invalid'}
                      </span>
                    )}
                  </span>
                ))}
              </div>
            )}

            {banner.detail && (
              <p className="mt-1 text-xs font-medium opacity-90 line-clamp-2">
                <bdi>{banner.detail}</bdi>
              </p>
            )}
          </div>

          {delta !== 0 && (
            <div
              className={`shrink-0 font-mono tabular-nums text-2xl font-extrabold leading-none ${
                delta > 0 ? 'text-emerald-800' : 'text-rose-700'
              }`}
            >
              {delta > 0 ? `+${delta}` : delta}
            </div>
          )}
        </div>
      </section>
    );
  };

  // No game to replay (direct visit, refresh, or a timeline that failed to build):
  // the home replay card is where a game gets chosen or imported.
  if (!activeStep) {
    return <Navigate to="/?card=replay" replace />;
  }

  return (
    <main className="h-full w-full max-w-7xl mx-auto flex flex-col overflow-hidden p-1.5 sm:p-2 lg:p-3 text-slate-900 select-none">
      {/* Header: back / lobby / home + title */}
      <header className="h-10 shrink-0 flex items-center gap-2 border-b border-slate-200 pb-1.5 mb-1">
        <div className="flex items-center gap-1 shrink-0">
          {returnTo && returnTo !== '/?card=replay' ? (
            <>
              <Link
                to={returnTo}
                title={STRINGS.replay.backToResults}
                aria-label={STRINGS.replay.backToResults}
                className={ICON_BTN}
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                <span className="sr-only">{STRINGS.replay.backToResults}</span>
              </Link>
              <Link
                to={lobbyPath ?? (returnTo.startsWith('/r/') ? returnTo : '/local/lobby')}
                title={STRINGS.replay.backToLobby}
                aria-label={STRINGS.replay.backToLobby}
                className={ICON_BTN}
              >
                <DoorOpen className="w-4 h-4" aria-hidden="true" />
                <span className="sr-only">{STRINGS.replay.backToLobby}</span>
              </Link>
            </>
          ) : (
            <Link
              to="/?card=replay"
              title={STRINGS.replay.backToReplays}
              aria-label={STRINGS.replay.backToReplays}
              className={ICON_BTN}
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              <span className="sr-only">{STRINGS.replay.backToReplays}</span>
            </Link>
          )}
          <Link
            to="/"
            title={STRINGS.replay.backHome}
            aria-label={STRINGS.replay.backHome}
            className={ICON_BTN}
          >
            <Home className="w-4 h-4" aria-hidden="true" />
            <span className="sr-only">{STRINGS.replay.backHome}</span>
          </Link>
        </div>
        <div className="min-w-0 flex items-baseline gap-1.5 truncate">
          <h1 className="font-display text-base font-bold text-slate-950 truncate shrink-0">
            {STRINGS.replay.title}
          </h1>
          {renderHeaderSummary()}
        </div>
      </header>

      <div className="flex-1 min-h-0 flex flex-col overflow-hidden lg:grid lg:grid-cols-12 lg:grid-rows-[minmax(0,1fr)] lg:gap-4">
        {/* Arena: scoreboard, board (or finalization breakdown card), current move, transport */}
        <section className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden lg:col-span-8">
          {!(hasBreakdown && !isPeekingBoard) && renderStandingsStrip()}

          {/* Stage slot takes all leftover height. */}
          <div className="relative flex-1 min-h-0 pb-1 w-full">
            {hasBreakdown && !isPeekingBoard ? (
              renderDetailCard()
            ) : (
              <>
                <div className="absolute inset-0">
                  <Board
                    game={activeStep.game}
                    draftTiles={[]}
                    cursor={null}
                    interactive={false}
                    fitStage
                  />
                </div>
                {hasBreakdown && isPeekingBoard && (
                  <button
                    type="button"
                    data-testid="replay-view-breakdown-btn"
                    onClick={() => setPeekStepIndex(null)}
                    className="absolute top-1.5 end-1.5 z-10 inline-flex items-center gap-1 rounded-lg border border-emerald-700 bg-emerald-900/95 px-2.5 py-1 text-xs font-semibold text-white shadow-md hover:bg-emerald-700 cursor-pointer"
                  >
                    <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{STRINGS.replay.viewBreakdown}</span>
                  </button>
                )}
              </>
            )}
          </div>

          {!(hasBreakdown && !isPeekingBoard) && renderMoveCard()}

          {/* Transport dock: scrubber row + playback controls */}
          <div
            data-testid="replay-transport"
            className="shrink-0 rounded-xl border border-slate-200 bg-white p-2 shadow-xs flex flex-col gap-1.5"
          >
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={0}
                max={Math.max(0, totalSteps - 1)}
                value={clampedStepIndex}
                aria-label={STRINGS.replay.scrubberLabel}
                onChange={(e) => {
                  setIsPlaying(false);
                  navigateToStep(Number(e.target.value));
                }}
                className="flex-1 accent-emerald-800 cursor-pointer h-6"
              />
              <span className="font-mono text-xs font-semibold text-slate-700 tabular-nums whitespace-nowrap shrink-0">
                {STRINGS.replay.stepCounter(clampedStepIndex + 1, totalSteps)}
              </span>
            </div>

            <div className="mx-auto flex w-full max-w-md items-center gap-1">
              <button
                type="button"
                aria-label={STRINGS.replay.timelineTitle}
                title={STRINGS.replay.timelineTitle}
                onClick={() => setLogDrawerOpen(true)}
                className={`${NAV_BTN} lg:hidden bg-slate-600`}
              >
                <ListOrdered className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label={STRINGS.replay.firstStep}
                title={STRINGS.replay.firstStep}
                disabled={clampedStepIndex === 0}
                onClick={() => {
                  setIsPlaying(false);
                  navigateToStep(0);
                }}
                className={NAV_BTN}
              >
                <SkipBack className="w-5 h-5" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label={STRINGS.replay.prevStep}
                title={STRINGS.replay.prevStep}
                disabled={clampedStepIndex === 0}
                onClick={() => {
                  setIsPlaying(false);
                  navigateToStep((prev) => Math.max(0, prev - 1));
                }}
                className={NAV_BTN}
              >
                <ChevronLeft className="w-6 h-6" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label={effectivePlaying ? STRINGS.replay.pause : STRINGS.replay.play}
                title={effectivePlaying ? STRINGS.replay.pause : STRINGS.replay.play}
                disabled={totalSteps <= 1}
                onClick={handleTogglePlay}
                className="inline-flex h-8 min-w-0 flex-[1.6] items-center justify-center rounded-lg bg-emerald-900 text-white hover:bg-emerald-700 disabled:opacity-40 cursor-pointer"
              >
                {effectivePlaying ? (
                  <Pause className="w-6 h-6" aria-hidden="true" />
                ) : (
                  <Play className="w-6 h-6" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                aria-label={STRINGS.replay.nextStep}
                title={STRINGS.replay.nextStep}
                disabled={clampedStepIndex >= totalSteps - 1}
                onClick={() => {
                  setIsPlaying(false);
                  navigateToStep((prev) => Math.min(totalSteps - 1, prev + 1));
                }}
                className={NAV_BTN}
              >
                <ChevronRight className="w-6 h-6" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label={STRINGS.replay.lastStep}
                title={STRINGS.replay.lastStep}
                disabled={clampedStepIndex >= totalSteps - 1}
                onClick={() => {
                  setIsPlaying(false);
                  navigateToStep(totalSteps - 1);
                }}
                className={NAV_BTN}
              >
                <SkipForward className="w-5 h-5" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Toggle playback speed"
                onClick={() => setSpeedMultiplier((s) => (s === 1 ? 2 : 1))}
                className={`${NAV_BTN} bg-slate-700 font-mono text-xs font-bold tabular-nums`}
              >
                {speedMultiplier === 1 ? STRINGS.replay.speed1x : STRINGS.replay.speed2x}
              </button>
            </div>
          </div>
        </section>

        {/* Desktop chronological events list */}
        <section className="hidden lg:flex lg:col-span-4 min-h-0 flex-col overflow-hidden">
          <div className="flex-1 min-h-0 rounded-xl border border-slate-200 bg-white flex flex-col overflow-hidden">
            <div className="border-b border-slate-100 px-3.5 py-2.5 flex items-center justify-between shrink-0">
              <h2 className="font-display text-sm font-bold text-slate-900">
                {STRINGS.replay.timelineTitle}
              </h2>
              <span className="text-xs text-slate-500 tabular-nums">{steps.length} events</span>
            </div>
            {renderTimelineEvents()}
          </div>
        </section>
      </div>

      {/* Mobile event timeline drawer */}
      {logDrawerOpen && (
        <>
          <div
            className="lg:hidden fixed inset-0 z-40 bg-black/40 backdrop-blur-xs transition-opacity"
            onClick={() => setLogDrawerOpen(false)}
            aria-hidden="true"
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label={STRINGS.replay.timelineTitle}
            className="lg:hidden fixed left-0 top-0 bottom-0 z-50 flex w-80 max-w-[85vw] flex-col border-r border-slate-300 bg-white shadow-2xl animate-in slide-in-from-left duration-200"
          >
            <div className="border-b border-slate-200 px-3.5 py-2.5 flex items-center justify-between shrink-0 bg-slate-50">
              <div className="flex items-center gap-2">
                <ListOrdered className="w-4 h-4 text-slate-700" aria-hidden="true" />
                <h2 className="font-display text-sm font-bold text-slate-900">
                  {STRINGS.replay.timelineTitle}
                </h2>
                <span className="text-xs text-slate-500 tabular-nums font-mono">
                  ({steps.length})
                </span>
              </div>
              <button
                type="button"
                onClick={() => setLogDrawerOpen(false)}
                aria-label="Close event timeline"
                className="inline-flex items-center justify-center h-8 w-8 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              {renderTimelineEvents(() => setLogDrawerOpen(false))}
            </div>
          </aside>
        </>
      )}
    </main>
  );
};
