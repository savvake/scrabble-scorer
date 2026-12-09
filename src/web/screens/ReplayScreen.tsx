import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Link, useLocation} from 'react-router-dom';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileUp,
  Flag,
  History,
  Layers,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  SkipBack,
  SkipForward,
  Sliders,
  Swords,
  Trash2,
  Trophy,
  UserMinus,
  Zap,
} from 'lucide-react';
import {
  buildReplayTimeline,
  parseExportedGameJson,
  type ReplayBannerCategory,
  type ReplayBannerSeverity,
  type ReplayTimeline,
} from '../../engine/index.ts';
import type {GameState} from '../../engine/types.ts';
import {Board} from '../components/Board.tsx';
import {
  deleteArchivedReplay,
  loadArchivedReplays,
  type ArchivedReplayEntry,
} from '../gameHistoryCache.ts';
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

function formatShortDate(ms: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return '';
  }
}

export const ReplayScreen: React.FC<ReplayScreenProps> = ({initialGame}) => {
  const location = useLocation();
  const routeState = (location.state as ReplayLocationState | null) ?? null;
  const seedGame = initialGame ?? routeState?.game ?? null;
  const returnTo = routeState?.returnTo ?? null;
  const lobbyPath = routeState?.lobbyPath ?? null;

  const [timeline, setTimeline] = useState<ReplayTimeline | null>(() => {
    if (!seedGame) return null;
    try {
      return buildReplayTimeline(seedGame);
    } catch {
      return null;
    }
  });
  const [currentStep, setCurrentStep] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speedMultiplier, setSpeedMultiplier] = useState<1 | 2>(1);
  const [parseError, setParseError] = useState<string | null>(null);
  const [showPicker, setShowPicker] = useState(() => !seedGame);
  const [dragOver, setDragOver] = useState(false);
  const [archivedEntries, setArchivedEntries] = useState<ArchivedReplayEntry[]>(() =>
    loadArchivedReplays(),
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);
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
  }, [clampedStepIndex, showPicker]);

  useEffect(() => {
    if (showPicker || totalSteps === 0) return;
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
  }, [showPicker, totalSteps, clampedStepIndex]);

  const loadGameIntoReplay = (game: GameState) => {
    try {
      const built = buildReplayTimeline(game);
      setTimeline(built);
      setCurrentStep(0);
      setIsPlaying(false);
      setParseError(null);
      setShowPicker(false);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Could not build replay timeline.');
    }
  };

  const handleFile = async (file: File) => {
    try {
      const text =
        typeof file.text === 'function'
          ? await file.text()
          : await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result ?? ''));
              reader.onerror = () => reject(new Error('Failed reading file.'));
              reader.readAsText(file);
            });
      const parsed = parseExportedGameJson(text);
      if (!parsed.ok) {
        setParseError(parsed.message);
        return;
      }
      loadGameIntoReplay(parsed.game);
    } catch {
      setParseError('Unable to read the selected JSON file.');
    }
  };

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
    const playersText = timeline.game.players.map((p) => p.name).join(', ');
    const tileSetName = timeline.game.settings.tileSet.name;
    return (
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
        <span className="font-semibold text-slate-800">
          <bdi>{playersText}</bdi>
        </span>
        <span aria-hidden="true">·</span>
        <span>
          <bdi>{tileSetName}</bdi>
        </span>
        <span aria-hidden="true">·</span>
        <span className="font-mono tabular-nums">
          {timeline.game.turnNumber} turns · {steps.length} events
        </span>
      </div>
    );
  };

  const standingsPlayers = useMemo(() => {
    if (!activeStep) return [];
    const g = activeStep.game;
    const rankMap = new Map((g.result?.ranking ?? []).map((r) => [r.playerId, r.rank]));
    if (rankMap.size === g.players.length) {
      return [...g.players].sort(
        (a, b) => (rankMap.get(a.id) ?? 99) - (rankMap.get(b.id) ?? 99),
      );
    }
    return g.players;
  }, [activeStep]);

  return (
    <main className="mx-auto w-full max-w-6xl px-4 sm:px-6 py-5 sm:py-7 flex flex-col gap-4 text-slate-900">
      {/* Top Bar */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          {returnTo && returnTo !== '/?card=replay' ? (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Link
                to={returnTo}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                <span>{STRINGS.replay.backToResults}</span>
              </Link>
              <Link
                to={lobbyPath ?? (returnTo.startsWith('/r/') ? returnTo : '/local/lobby')}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <span>{STRINGS.replay.backToLobby}</span>
              </Link>
              <Link
                to="/"
                className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <span>{STRINGS.replay.backHome}</span>
              </Link>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Link
                to="/?card=replay"
                className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                <span>{STRINGS.replay.backToReplays}</span>
              </Link>
              <Link
                to="/"
                className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <span>{STRINGS.replay.backHome}</span>
              </Link>
            </div>
          )}
          <div className="min-w-0">
            <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-950 truncate">
              {STRINGS.replay.title}
            </h1>
            {!showPicker && renderHeaderSummary()}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            aria-label={STRINGS.replay.openJson}
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                void handleFile(file);
              }
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 min-h-[44px] rounded-lg bg-emerald-800 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer whitespace-nowrap shrink-0"
          >
            <FileUp className="w-4 h-4" aria-hidden="true" />
            <span>{STRINGS.replay.openJson}</span>
          </button>
          {timeline && (
            <button
              type="button"
              onClick={() => {
                setArchivedEntries(loadArchivedReplays());
                setShowPicker((prev) => !prev);
              }}
              className="inline-flex items-center gap-1.5 min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
            >
              <History className="w-4 h-4" aria-hidden="true" />
              <span>{showPicker ? 'Back to Replay' : STRINGS.replay.switchGame}</span>
            </button>
          )}
        </div>
      </header>

      {parseError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-900"
        >
          <span>{parseError}</span>
          <button
            type="button"
            onClick={() => setParseError(null)}
            className="text-xs font-semibold underline cursor-pointer shrink-0 min-h-[36px] px-2"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Source Picker View */}
      {showPicker || !activeStep ? (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const file = e.dataTransfer.files?.[0];
              if (file) {
                void handleFile(file);
              }
            }}
            className={`lg:col-span-5 rounded-xl border-2 border-dashed p-6 sm:p-8 flex flex-col items-center justify-center text-center gap-4 transition-colors ${
              dragOver
                ? 'border-emerald-700 bg-emerald-50/70'
                : 'border-slate-300 bg-white'
            }`}
          >
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200">
              <FileUp className="w-6 h-6" aria-hidden="true" />
            </div>
            <div className="space-y-1.5">
              <h2 className="font-display text-lg font-bold text-slate-950">
                {STRINGS.replay.emptyTitle}
              </h2>
              <p className="text-sm text-slate-600 max-w-sm">
                {STRINGS.replay.dropHint}
              </p>
            </div>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 min-h-[44px] rounded-lg bg-emerald-800 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 cursor-pointer whitespace-nowrap shrink-0"
            >
              <FileUp className="w-4 h-4" aria-hidden="true" />
              <span>{STRINGS.replay.openJson}</span>
            </button>
          </div>

          <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-4 py-3 flex items-center justify-between">
              <h2 className="font-display text-sm font-bold text-slate-900">
                {STRINGS.replay.savedGamesTitle}
              </h2>
              <span className="text-xs text-slate-500 tabular-nums">
                {archivedEntries.length} saved
              </span>
            </div>

            {archivedEntries.length === 0 ? (
              <div className="px-4 py-8 text-center text-sm text-slate-500">
                {STRINGS.replay.savedGamesEmpty}
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {archivedEntries.map((entry) => (
                  <li
                    key={entry.id}
                    className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50/70"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="font-semibold text-sm text-slate-950 truncate">
                        <bdi>{entry.playerNames.join(', ')}</bdi>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600 tabular-nums">
                        {entry.winnerName && (
                          <span>
                            Winner: <strong className="text-emerald-900"><bdi>{entry.winnerName}</bdi></strong>
                            {entry.topScore !== null ? ` (${entry.topScore} pts)` : ''}
                          </span>
                        )}
                        {entry.winnerName && <span aria-hidden="true">·</span>}
                        <span><bdi>{entry.tileSetName}</bdi></span>
                        <span aria-hidden="true">·</span>
                        <span>{entry.turnCount} turns</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatShortDate(entry.savedAtMs)}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => loadGameIntoReplay(entry.game)}
                        className="inline-flex items-center gap-1.5 min-h-[44px] rounded-lg bg-emerald-800 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Play className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{STRINGS.replay.replaySavedAction}</span>
                      </button>
                      <button
                        type="button"
                        aria-label={`${STRINGS.replay.deleteSavedAction} ${entry.playerNames.join(', ')}`}
                        onClick={() => setArchivedEntries(deleteArchivedReplay(entry.id))}
                        className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-rose-700 hover:border-rose-300 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      ) : (
        /* Active Replay Workspace */
        <div className="flex flex-col gap-4">
          {/* Prominent Event Notification Banner */}
          <section
            data-testid="replay-event-banner"
            role="status"
            aria-live="polite"
            className={`rounded-xl border px-4 py-3.5 transition-colors ${BANNER_STYLES[activeStep.banner.severity]}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
              <div className="flex flex-wrap items-center gap-2">
                {renderCategoryIcon(activeStep.banner.category)}
                <span
                  className={`rounded px-2 py-0.5 text-xs font-bold ${BADGE_STYLES[activeStep.banner.severity]}`}
                >
                  {activeStep.banner.badge}
                </span>
                <span className="font-mono text-xs tabular-nums opacity-75">
                  #{activeStep.seq}
                </span>
                {activeStep.banner.isHostOverride && (
                  <span className="text-xs font-semibold underline decoration-dotted">
                    {STRINGS.replay.hostOverrideTag}
                  </span>
                )}
                {activeStep.banner.isUndoneLater && (
                  <span className="text-xs font-semibold text-amber-900">
                    ({STRINGS.replay.undoneLaterTag})
                  </span>
                )}
                {activeStep.banner.isRetractedLater && (
                  <span className="text-xs font-semibold text-rose-900">
                    ({STRINGS.replay.retractedLaterTag})
                  </span>
                )}
              </div>
              <span className="font-mono text-xs tabular-nums opacity-75">
                {STRINGS.replay.turnLabel(activeStep.game.turnNumber)}
              </span>
            </div>

            <div className="text-base sm:text-lg font-bold leading-snug">
              {activeStep.banner.actorName && (
                <>
                  <bdi>{activeStep.banner.actorName}</bdi>{' '}
                </>
              )}
              <span>{activeStep.banner.headline}</span>
              {activeStep.banner.words && activeStep.banner.words.length > 0 && (
                <span
                  dir={activeStep.game.settings.tileSet.direction}
                  className="ms-2 inline-flex flex-wrap items-baseline gap-2"
                >
                  {activeStep.banner.words.map((w, idx) => (
                    <span key={idx} className="inline-flex items-baseline gap-1 font-extrabold">
                      {idx > 0 && <span aria-hidden="true">,</span>}
                      <bdi>{w.text}</bdi>
                      {w.score !== undefined && (
                        <span className="font-mono text-xs tabular-nums font-semibold opacity-80">
                          +{w.score}
                        </span>
                      )}
                      {w.valid !== undefined && (
                        <span className="text-xs font-semibold opacity-80">
                          ({w.valid ? 'OK' : 'Invalid'})
                        </span>
                      )}
                    </span>
                  ))}
                </span>
              )}
            </div>

            {activeStep.banner.detail && (
              <p className="mt-1 text-xs sm:text-sm font-medium opacity-85">
                <bdi>{activeStep.banner.detail}</bdi>
              </p>
            )}
          </section>

          {/* Board + Transport Left, Standings + Chronological Log Right */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <section className="lg:col-span-7 flex flex-col gap-3">
              <div className="w-full max-w-[600px] mx-auto lg:mx-0">
                <Board
                  game={activeStep.game}
                  draftTiles={[]}
                  cursor={null}
                  interactive={false}
                />
              </div>

              {/* Transport & Scrubber */}
              <div
                data-testid="replay-transport"
                className="rounded-xl border border-slate-200 bg-white p-3.5 flex flex-col gap-3"
              >
                <div className="flex items-center gap-3">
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
                    className="w-full accent-emerald-800 cursor-pointer"
                  />
                  <span className="font-mono text-xs font-semibold text-slate-700 tabular-nums whitespace-nowrap shrink-0">
                    {STRINGS.replay.stepCounter(clampedStepIndex + 1, totalSteps)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      aria-label={STRINGS.replay.firstStep}
                      title={STRINGS.replay.firstStep}
                      disabled={clampedStepIndex === 0}
                      onClick={() => {
                        setIsPlaying(false);
                        setCurrentStep(0);
                      }}
                      className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                    >
                      <SkipBack className="w-4 h-4" aria-hidden="true" />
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
                      className="inline-flex items-center gap-1 min-h-[44px] px-3 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                      <span>Prev</span>
                    </button>
                    <button
                      type="button"
                      aria-label={effectivePlaying ? STRINGS.replay.pause : STRINGS.replay.play}
                      disabled={totalSteps <= 1}
                      onClick={handleTogglePlay}
                      className="inline-flex items-center gap-1.5 min-h-[44px] px-5 rounded-lg bg-emerald-800 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {effectivePlaying ? (
                        <>
                          <Pause className="w-4 h-4" aria-hidden="true" />
                          <span>{STRINGS.replay.pause}</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-4 h-4" aria-hidden="true" />
                          <span>{STRINGS.replay.play}</span>
                        </>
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
                      className="inline-flex items-center gap-1 min-h-[44px] px-3 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <span>Next</span>
                      <ChevronRight className="w-4 h-4" aria-hidden="true" />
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
                      className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                    >
                      <SkipForward className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>

                  <button
                    type="button"
                    aria-label="Toggle playback speed"
                    onClick={() => setSpeedMultiplier((s) => (s === 1 ? 2 : 1))}
                    className="inline-flex items-center justify-center min-h-[44px] px-3.5 rounded-lg border border-slate-300 bg-white font-mono text-xs font-bold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0 tabular-nums"
                  >
                    {speedMultiplier === 1 ? STRINGS.replay.speed1x : STRINGS.replay.speed2x}
                  </button>
                </div>
              </div>
            </section>

            {/* Standings + Timeline List */}
            <section className="lg:col-span-5 flex flex-col gap-4">
              {/* Standings */}
              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="border-b border-slate-100 px-4 py-3 flex items-center justify-between">
                  <h2 className="font-display text-sm font-bold text-slate-900">
                    {STRINGS.replay.scoresTitle}
                  </h2>
                  <span className="text-xs text-slate-500 capitalize">
                    {activeStep.game.status.replace('_', ' ')}
                  </span>
                </div>
                <ul className="divide-y divide-slate-100">
                  {standingsPlayers.map((p) => {
                    const score = activeStep.game.scores[p.id] ?? 0;
                    const delta = activeStep.scoreDeltas[p.id] ?? 0;
                    const isAbandoned = (activeStep.game.abandonedPlayerIds ?? []).includes(p.id);
                    const activeTurnPlayer = activeStep.game.players[activeStep.game.turnIndex];
                    const isNextTurn =
                      (activeStep.game.status === 'in_progress' ||
                        activeStep.game.status === 'paused') &&
                      activeTurnPlayer?.id === p.id &&
                      !isAbandoned;
                    const rank = activeStep.game.result?.ranking.find(
                      (r) => r.playerId === p.id,
                    )?.rank;

                    return (
                      <li
                        key={p.id}
                        className={`px-4 py-2.5 flex items-center justify-between gap-3 ${
                          isNextTurn ? 'bg-emerald-50/60' : isAbandoned ? 'opacity-65 bg-slate-50' : ''
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {rank !== undefined && (
                            <span className="font-mono tabular-nums text-xs font-bold text-slate-500 w-5 shrink-0">
                              #{rank}
                            </span>
                          )}
                          <span
                            className="w-3 h-3 rounded-xs shrink-0"
                            style={{backgroundColor: p.color}}
                            aria-hidden="true"
                          />
                          <div className="min-w-0 flex flex-wrap items-baseline gap-x-2">
                            <span className="text-sm font-semibold text-slate-950 truncate">
                              <bdi>{p.name}</bdi>
                            </span>
                            {isNextTurn && (
                              <span className="text-xs font-semibold text-emerald-800">
                                {STRINGS.replay.activeTurnTag}
                              </span>
                            )}
                            {isAbandoned && (
                              <span className="text-xs font-semibold text-rose-700">
                                {STRINGS.replay.abandonedTag}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-baseline gap-2 shrink-0 font-mono tabular-nums">
                          {delta !== 0 && (
                            <span
                              className={`text-xs font-bold ${
                                delta > 0 ? 'text-emerald-700' : 'text-rose-700'
                              }`}
                            >
                              {delta > 0 ? `+${delta}` : delta}
                            </span>
                          )}
                          <span className="text-base font-bold text-slate-950">{score}</span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>

              {/* Chronological Events List */}
              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="border-b border-slate-100 px-4 py-3 flex items-center justify-between">
                  <h2 className="font-display text-sm font-bold text-slate-900">
                    {STRINGS.replay.timelineTitle}
                  </h2>
                  <span className="text-xs text-slate-500 tabular-nums">
                    {steps.length} events
                  </span>
                </div>
                <div className="max-h-[380px] overflow-y-auto divide-y divide-slate-100">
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
                        }}
                        aria-current={isActive ? 'step' : undefined}
                        className={`w-full text-start px-4 py-2.5 flex items-start justify-between gap-3 transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-emerald-50 ring-1 ring-inset ring-emerald-700'
                            : 'hover:bg-slate-50'
                        } ${dimmed && !isActive ? 'opacity-65' : ''}`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-xs">
                            <span className="font-mono tabular-nums text-slate-500">
                              #{s.seq}
                            </span>
                            <span className="font-bold text-slate-900">{s.banner.badge}</span>
                          </div>
                          <div
                            className={`mt-0.5 text-xs text-slate-700 truncate ${
                              dimmed ? 'line-through' : ''
                            }`}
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
                            {s.banner.scoreDelta > 0
                              ? `+${s.banner.scoreDelta}`
                              : s.banner.scoreDelta}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>
          </div>
        </div>
      )}
    </main>
  );
};
