import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Link, Navigate, useLocation} from 'react-router-dom';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Clock,
  DoorOpen,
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
  type ReplayTimeline,
} from '../../engine/index.ts';
import type {GameState} from '../../engine/types.ts';
import {Board} from '../components/Board.tsx';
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

  const activeRowRef = useRef<HTMLButtonElement | null>(null);

  const steps = useMemo(() => timeline?.steps ?? [], [timeline]);
  const totalSteps = steps.length;
  const clampedStepIndex = totalSteps > 0 ? Math.min(currentStep, totalSteps - 1) : 0;
  const activeStep = steps[clampedStepIndex] ?? null;

  const effectivePlaying = isPlaying && totalSteps > 1 && clampedStepIndex < totalSteps - 1;

  useEffect(() => {
    if (!effectivePlaying) return;
    const intervalMs = speedMultiplier === 2 ? 600 : 1200;
    const id = window.setInterval(() => {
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
        setCurrentStep((prev) => Math.max(0, prev - 1));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setIsPlaying(false);
        setCurrentStep((prev) => Math.min(totalSteps - 1, prev + 1));
      } else if (e.key === 'Home') {
        e.preventDefault();
        setIsPlaying(false);
        setCurrentStep(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        setIsPlaying(false);
        setCurrentStep(totalSteps - 1);
      } else if (e.key === ' ') {
        e.preventDefault();
        setIsPlaying((playing) => {
          if (!playing && clampedStepIndex >= totalSteps - 1) {
            setCurrentStep(0);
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
      setCurrentStep(0);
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

  const renderTimelineEvents = (onSelectStep?: () => void) => (
    <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100">
      {steps.map((s) => {
        const isActive = s.index === clampedStepIndex;
        const dimmed = s.banner.isUndoneLater || s.banner.isRetractedLater;
        return (
          <button
            key={`${s.seq}-${s.index}`}
            ref={isActive ? activeRowRef : undefined}
            type="button"
            onClick={() => {
              setIsPlaying(false);
              setCurrentStep(s.index);
              onSelectStep?.();
            }}
            aria-current={isActive ? 'step' : undefined}
            className={`w-full text-start px-3 py-2 flex items-start justify-between gap-2.5 transition-colors cursor-pointer ${
              isActive ? 'bg-emerald-50 ring-1 ring-inset ring-emerald-700' : 'hover:bg-slate-50'
            } ${dimmed && !isActive ? 'opacity-65' : ''}`}
          >
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs">
                <span className="font-mono tabular-nums text-slate-500">#{s.seq}</span>
                <span className="font-bold text-slate-900">{s.banner.badge}</span>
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
    const activeTurnPlayer = game.players[game.turnIndex];
    const isLive = game.status === 'in_progress' || game.status === 'paused';
    // One thin row for up to 4 players; 5+ players wrap into further rows of 4.
    const columns = Math.min(Math.max(standingsPlayers.length, 1), 4);

    return (
      <div
        data-testid="replay-standings"
        className="shrink-0 grid gap-1 mb-1"
        style={{gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`}}
      >
        {standingsPlayers.map((p) => {
          const score = game.scores[p.id] ?? 0;
          const delta = activeStep.scoreDeltas[p.id] ?? 0;
          const isAbandoned = (game.abandonedPlayerIds ?? []).includes(p.id);
          const isNextTurn = isLive && activeTurnPlayer?.id === p.id && !isAbandoned;
          const rank = game.result?.ranking.find((r) => r.playerId === p.id)?.rank;

          return (
            <div
              key={p.id}
              className={`relative min-w-0 rounded-lg border px-1.5 pt-1.5 pb-1 ${
                isNextTurn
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
                {isNextTurn && (
                  <>
                    <span
                      className="ms-auto w-1.5 h-1.5 shrink-0 rounded-full bg-emerald-600"
                      aria-hidden="true"
                    />
                    <span className="sr-only">{STRINGS.replay.activeTurnTag}</span>
                  </>
                )}
              </div>
              <div className="mt-0.5 flex items-baseline gap-1 min-w-0">
                <span className="font-mono tabular-nums text-xl font-extrabold leading-none text-slate-950">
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
            </div>
          );
        })}
      </div>
    );
  };

  const renderMoveCard = () => {
    if (!activeStep) return null;
    const {banner} = activeStep;
    const delta = banner.scoreDelta ?? 0;
    const words = banner.words ?? [];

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
          <span className="font-mono text-[11px] tabular-nums opacity-70 shrink-0">
            #{activeStep.seq} · {STRINGS.replay.turnLabel(activeStep.game.turnNumber)}
          </span>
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
        {/* Arena: scoreboard, board, current move, transport */}
        <section className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden lg:col-span-8">
          {renderStandingsStrip()}

          {/* Board slot takes all leftover height. The board is absolutely placed inside
              so it always measures a definite box and fits it entirely. */}
          <div className="relative flex-1 min-h-0 pb-1 w-full">
            <div className="absolute inset-0">
              <Board
                game={activeStep.game}
                draftTiles={[]}
                cursor={null}
                interactive={false}
                fitStage
              />
            </div>
          </div>

          {renderMoveCard()}

          {/* Transport dock: scrubber row + one row of 44px-tall controls */}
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
                  setCurrentStep(Number(e.target.value));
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
                  setCurrentStep(0);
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
                  setCurrentStep((prev) => Math.max(0, prev - 1));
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
                  setCurrentStep((prev) => Math.min(totalSteps - 1, prev + 1));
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
                  setCurrentStep(totalSteps - 1);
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
