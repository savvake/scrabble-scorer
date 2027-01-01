import React from 'react';
import {useInRouterContext, useLocation, useNavigate} from 'react-router-dom';
import {Film, Play, Save, DoorOpen, RotateCcw, Trophy} from 'lucide-react';
import {stripBagSecretsFromGame} from '../../engine/index.ts';
import type {GameState, Member} from '../../engine/types.ts';
import {Board} from '../components/Board.tsx';
import {MoveHistory} from '../components/MoveHistory.tsx';
import {formatClockSeconds} from '../components/TimerDisplay.tsx';
import {getPlayerRemainingSeconds} from '../../engine/timer.ts';
import {STRINGS} from '../strings.ts';

interface ResultsViewProps {
  game: GameState;
  members?: Member[];
  isHost: boolean;
  actionError?: string | null;
  onClearError?: () => void;
  onRematch?: () => void;
  onBackToLobby?: () => void;
}

function downloadBlob(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], {type: mimeType});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

const ResultsReplayLink: React.FC<{game: GameState}> = ({game}) => {
  const navigate = useNavigate();
  const location = useLocation();
  return (
    <button
      type="button"
      onClick={() =>
        navigate('/replay', {
          state: {
            game: game.status === 'finished' ? game : stripBagSecretsFromGame(game),
            returnTo: location.pathname,
            lobbyPath: location.pathname.startsWith('/r/') ? location.pathname : '/local/lobby',
          },
        })
      }
      className="inline-flex items-center gap-1.5 p-2 rounded-r-lg bg-emerald-900 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer whitespace-nowrap shrink-0"
    >
      <Play className="w-4 h-4" aria-hidden="true" />
      <span className="hidden sm:inline">{STRINGS.results.replayGame}</span>
    </button>
  );
};

function getResultTime(game: GameState, playerId: string) {
  const {timer} = game.settings;
  if (timer.mode === 'none') return null;

  const activePlayerId = game.players[game.turnIndex]?.id;
  const isActive = activePlayerId === playerId;
  const endAtMs = game.events[game.events.length - 1]?.atMs ?? 0;

  const remaining = getPlayerRemainingSeconds(
    game.clock,
    activePlayerId,
    playerId,
    timer,
    endAtMs,
    true,
  );

  const cumulative = game.clock.cumulativeOvertime?.[playerId] ?? 0;

  if (remaining < 0) {
    return {
      text: `(-${formatClockSeconds(cumulative + Math.abs(remaining))}) overtime`,
      overtime: true,
    };
  }

  if (cumulative > 0 && (timer.mode === 'chess' || !isActive)) {
    return {
      text: `(-${formatClockSeconds(cumulative)}) overtime`,
      overtime: true,
    };
  }

  if (timer.mode === 'fixed' && !isActive) return null;

  return {
    text: `${formatClockSeconds(remaining)} time left`,
    overtime: false,
  };
}

export const ResultsView: React.FC<ResultsViewProps> = ({
  game,
  members = [],
  isHost,
  actionError,
  onClearError,
  onRematch,
  onBackToLobby,
}) => {
  const inRouter = useInRouterContext();
  const ranking = game.result?.ranking ?? [];
  const undoneSet = new Set(game.undoneSeqs);
  const retractedSet = new Set(game.retractedMoveSeqs ?? []);
  const effectiveMoves = game.events.filter(
    (e): e is Extract<typeof e, {type: 'MOVE'}> =>
      e.type === 'MOVE' && !undoneSet.has(e.seq) && !retractedSet.has(e.seq),
  );

  const bestMove = effectiveMoves
    .filter((m) => m.words.length > 0)
    .reduce<Extract<(typeof effectiveMoves)[number], {type: 'MOVE'}> | null>(
      (best, cur) => (!best || cur.score > best.score ? cur : best),
      null,
    );

  const allWords = effectiveMoves.flatMap((m) =>
    m.words.map((w) => ({
      text: w.text,
      score: w.score,
      playerName: game.players.find((p) => p.id === m.playerId)?.name ?? '',
    })),
  );

  const handleExportJson = () => {
    const exported = game.status === 'finished' ? game : stripBagSecretsFromGame(game);
    downloadBlob(
      `scrabble-results-${Date.now()}.json`,
      JSON.stringify(exported, null, 2),
      'application/json;charset=utf-8',
    );
  };

  const dir = game.settings.tileSet.direction;

  return (
    <main className="mx-auto max-w-6xl px-4 sm:px-6 py-8 flex flex-col gap-6">
      {actionError && (
        <div
          role="alert"
          className="flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
        >
          <span>{actionError}</span>
          {onClearError && (
            <button
              type="button"
              onClick={onClearError}
              className="text-xs font-semibold underline cursor-pointer ms-4"
            >
              Dismiss
            </button>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Trophy className="w-6 h-6 text-amber-600" aria-hidden="true" />
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-950">
            {STRINGS.results.title}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isHost && onRematch && (
            <button
              type="button"
              onClick={onRematch}
              className="inline-flex items-center gap-1.5 h-[44px] rounded-lg bg-emerald-900 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
              {STRINGS.host.rematch}
            </button>
          )}
          {isHost && onBackToLobby && (
            <button
              type="button"
              onClick={onBackToLobby}
              className="inline-flex items-center gap-1.5 h-[44px] rounded-lg bg-emerald-900 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
            >
              <DoorOpen className="w-4 h-4" aria-hidden="true" />
              {STRINGS.host.backToLobby}
            </button>
          )}
          <div className="flex flex-row border border-emerald-100 items-center gap-1.5  h-[44px] px-1.5 bg-white rounded rounded-lg">
            <Film className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="text-xs text-slate-600">{STRINGS.results.replay}:</span>
            <div className="gap-0">
              <button
                type="button"
                onClick={handleExportJson}
                className="inline-flex items-center gap-1.5 p-2 border border-emerald-50 rounded-l-lg bg-emerald-900 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Save className="w-4 h-4" aria-hidden="true" />
                <span className="hidden sm:inline">{STRINGS.results.exportJson}</span>
              </button>
              {inRouter && <ResultsReplayLink game={game} />}
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-6 flex flex-col gap-6">
          {/* Ranking */}
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <ul className="divide-y divide-slate-100">
              {ranking.map((r) => {
                const p = game.players.find((pl) => pl.id === r.playerId)!;
                const tied = ranking.filter((x) => x.rank === r.rank).length > 1;
                const isForfeited = Boolean(
                  r.forfeited || (game.forfeitedPlayerIds ?? []).includes(p.id),
                );
                const resultTime = getResultTime(game, p.id);
                return (
                  <li
                    key={p.id}
                    className={`px-5 py-4 flex items-center justify-between gap-4 ${
                      isForfeited ? 'bg-red-50/40' : r.rank === 1 ? 'bg-amber-50/60' : ''
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="font-mono tabular-nums text-base font-bold text-slate-500 w-8 shrink-0">
                        #{r.rank}
                      </span>
                      <span
                        className="w-3 h-3 rounded-xs shrink-0"
                        style={{backgroundColor: p.color}}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-bold text-slate-950">
                          <span className="truncate">
                            <bdi>{p.name}</bdi>
                          </span>
                          {tied && (
                            <span className="text-xs font-medium text-slate-500">(Tied)</span>
                          )}
                          {isForfeited && (
                            <span className="rounded border border-red-300 bg-red-100 px-1.5 py-0.5 text-[11px] font-semibold text-red-800">
                              {STRINGS.play.forfeitedBadge}
                            </span>
                          )}
                        </div>
                        {resultTime && (
                          <div
                            className={`mt-0.5 font-mono tabular-nums text-xs ${
                              resultTime.overtime ? 'font-semibold text-red-700' : 'text-slate-500'
                            }`}
                          >
                            {resultTime.text}
                          </div>
                        )}
                      </div>
                    </div>
                    <span className="font-mono tabular-nums text-2xl font-bold text-emerald-950 shrink-0">
                      {r.score}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Best Move & Word List */}
          {bestMove && (
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-semibold text-slate-500">{STRINGS.results.bestMove}</div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="text-base font-bold text-slate-950">
                  <bdi>{game.players.find((p) => p.id === bestMove.playerId)?.name}</bdi> —{' '}
                  <span dir={dir}>
                    {bestMove.words.map((w, i) => (
                      <React.Fragment key={i}>
                        {i > 0 && ', '}
                        <bdi>{w.text}</bdi>
                      </React.Fragment>
                    ))}
                  </span>
                </span>
                <span className="font-mono tabular-nums text-lg font-bold text-emerald-800">
                  +{bestMove.score} pts
                </span>
              </div>
            </div>
          )}

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="font-display text-sm font-bold text-slate-900 mb-3">
              {STRINGS.results.wordList} ({allWords.length})
            </h2>
            {allWords.length === 0 ? (
              <p className="text-sm text-slate-500">No words played.</p>
            ) : (
              <div dir={dir} className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm">
                {allWords.map((w, i) => (
                  <span key={i} className="text-slate-800">
                    <strong className="font-semibold">
                      <bdi>{w.text}</bdi>
                    </strong>{' '}
                    <span className="font-mono tabular-nums text-xs text-slate-500">{w.score}</span>
                  </span>
                ))}
              </div>
            )}
          </div>

          <MoveHistory game={game} members={members} maxHeightClass="max-h-72" />
        </section>

        {/* Right: Final Board */}
        <section className="lg:col-span-6">
          <Board game={game} draftTiles={[]} cursor={null} interactive={false} />
        </section>
      </div>
    </main>
  );
};
