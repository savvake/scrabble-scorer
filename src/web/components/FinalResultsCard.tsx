import React from 'react';
import {Trophy, Zap} from 'lucide-react';
import type {
  GameState,
  ReplayFinalizationRow,
  ReplayMatchStats,
} from '../../engine/index.ts';
import {STRINGS} from '../strings.ts';
import {formatClockSeconds} from './TimerDisplay.tsx';
import {
  LeftoverTileGrid,
  PlayerStatusBadges,
  formatClockCompact,
} from './EndgamePrimitives.tsx';

export interface FinalResultsCardProps {
  game: GameState;
  rows: ReplayFinalizationRow[];
  matchStats: ReplayMatchStats;
  hasPriorAdjustments?: boolean;
  headerAction?: React.ReactNode;
  scrollable?: boolean;
  clockFormat?: 'compact' | 'detailed';
  testId?: string;
  dataView?: string;
  className?: string;
}

function formatGameModeTag(game: GameState): string {
  if (game.settings.distributionMode === 'auto') return STRINGS.lobby.distributionAuto;
  if (game.settings.trackTiles) return STRINGS.lobby.distributionManual;
  return STRINGS.lobby.distributionOff;
}

export const FinalResultsCard: React.FC<FinalResultsCardProps> = ({
  game,
  rows,
  matchStats,
  hasPriorAdjustments = false,
  headerAction,
  scrollable = true,
  clockFormat = 'compact',
  testId = 'replay-finalization-card',
  dataView = 'results',
  className,
}) => {
  const dir = game.settings.tileSet.direction;
  const playerMap = new Map(game.players.map((p) => [p.id, p]));
  const endingLabel =
    matchStats.endingType === 'out_of_tiles'
      ? STRINGS.replay.endingOutOfTiles
      : STRINGS.replay.endingEarly;

  const topRank = rows[0]?.rank;
  const winners = rows.filter((r) => r.rank === topRank);
  const runnerUp = rows.find((r) => r.rank > (topRank ?? 1));
  const margin =
    winners.length === 1 && runnerUp ? winners[0]!.finalScore - runnerUp.finalScore : null;
  const maxFinalScore = Math.max(1, ...rows.map((r) => Math.max(0, r.finalScore)));

  const timerTag =
    game.settings.timer.mode === 'none'
      ? 'No Timer'
      : `${game.settings.timer.mode === 'chess' ? 'Chess' : 'Fixed'} ${formatClockCompact(game.settings.timer.seconds)}`;

  const bestMovePlayer = matchStats.bestMove
    ? playerMap.get(matchStats.bestMove.playerId)
    : undefined;
  const highestWordPlayer = matchStats.highestWord
    ? playerMap.get(matchStats.highestWord.playerId)
    : undefined;
  const longestWordPlayer = matchStats.longestWord
    ? playerMap.get(matchStats.longestWord.playerId)
    : undefined;

  const renderClock = (row: ReplayFinalizationRow) => {
    const isDetailed = clockFormat === 'detailed';
    const visClass = isDetailed ? '' : 'hidden sm:inline ';
    if (row.overtimeSeconds !== undefined && row.overtimeSeconds > 0) {
      return (
        <span className={`${visClass}text-[10px] font-semibold text-rose-700`}>
          {isDetailed
            ? `(-${formatClockSeconds(row.overtimeSeconds)}) overtime`
            : `${STRINGS.replay.overtimeShortLabel} -${formatClockCompact(row.overtimeSeconds)}`}
        </span>
      );
    }
    if (row.remainingSeconds !== undefined) {
      return (
        <span className={`${visClass}text-[10px] text-slate-500`}>
          {isDetailed
            ? `${formatClockSeconds(row.remainingSeconds)} time left`
            : `${formatClockCompact(row.remainingSeconds)} ${STRINGS.replay.timeLeftShort}`}
        </span>
      );
    }
    return null;
  };

  return (
    <section
      data-testid={testId}
      data-view={dataView}
      aria-label={STRINGS.replay.finalResultsTitle}
      className={
        className ??
        `w-full rounded-xl border border-slate-200 bg-white shadow-xs flex flex-col p-2.5 sm:p-3.5 ${
          scrollable ? 'h-full overflow-hidden' : ''
        }`
      }
    >
      <div className="shrink-0 flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
        <div className="flex items-center gap-1.5 min-w-0">
          <Trophy className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />
          <h2 className="font-display text-sm sm:text-base font-bold text-slate-950 truncate">
            {STRINGS.replay.finalResultsTitle}
          </h2>
          <span className="hidden sm:inline rounded bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-900 shrink-0">
            {endingLabel}
          </span>
          <span className="hidden md:inline text-[11px] text-slate-500 truncate">
            {game.settings.tileSet.name} · {formatGameModeTag(game)} · {timerTag}
          </span>
        </div>
        {headerAction}
      </div>

      <div
        className={`pt-2.5 pb-1 space-y-3 ${
          scrollable ? 'flex-1 min-h-0 overflow-y-auto overscroll-contain' : ''
        }`}
      >
        {/* Winner / Tie Hero Banner */}
        {winners.length > 0 && (
          <div className="rounded-xl border border-amber-300/90 bg-amber-50/80 px-3 py-2.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-amber-800">
                <Trophy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {winners.length > 1 ? STRINGS.replay.tieForFirst : STRINGS.replay.winnerLabel}
                </span>
              </div>
              <div className="mt-0.5 font-display text-base sm:text-lg font-extrabold text-slate-950 truncate">
                {winners.map((w, idx) => (
                  <React.Fragment key={w.playerId}>
                    {idx > 0 && ' & '}
                    <bdi>{playerMap.get(w.playerId)?.name ?? 'Player'}</bdi>
                  </React.Fragment>
                ))}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono tabular-nums text-amber-950/80">
                <span>{STRINGS.replay.turnLabel(matchStats.totalTurns)}</span>
                <span>· {formatClockCompact(matchStats.durationSeconds)}</span>
                {margin !== null && margin > 0 && (
                  <span className="font-sans font-semibold text-emerald-800">
                    · {STRINGS.replay.wonByMargin(margin)}
                  </span>
                )}
              </div>
            </div>
            <div className="text-end shrink-0">
              <div className="font-mono text-2xl sm:text-3xl font-extrabold tabular-nums text-emerald-950 leading-none">
                {winners[0]!.finalScore}
              </div>
              <div className="mt-0.5 text-[10px] font-semibold text-amber-900/75 uppercase tracking-wide">
                pts
              </div>
            </div>
          </div>
        )}

        {/* Ranked Standings Bars */}
        <div className="space-y-1.5">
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
                className={`rounded-lg border px-2.5 py-2 ${
                  row.isForfeited
                    ? 'border-rose-200 bg-rose-50/40'
                    : row.rank === 1
                      ? 'border-amber-200 bg-amber-50/35'
                      : 'border-slate-200 bg-slate-50/40'
                }`}
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="w-6 font-mono text-xs font-extrabold tabular-nums text-slate-500 shrink-0">
                      #{row.rank}
                    </span>
                    <span
                      className="w-2.5 h-2.5 rounded-xs shrink-0"
                      style={{backgroundColor: playerColor}}
                      aria-hidden="true"
                    />
                    <span className="font-bold text-xs sm:text-sm text-slate-950 truncate">
                      <bdi>{playerName}</bdi>
                    </span>
                    <PlayerStatusBadges
                      isFinisher={row.isFinisher}
                      isForfeited={row.isForfeited}
                      isAbandoned={row.isAbandoned}
                    />
                  </div>
                  <div className="ms-auto flex items-center gap-1.5 shrink-0 font-mono tabular-nums">
                    {renderClock(row)}
                    {row.netAdjustment !== 0 && (
                      <span
                        className={`rounded px-1 py-0.5 text-[10px] font-bold leading-none ${
                          row.netAdjustment > 0
                            ? 'bg-emerald-100 text-emerald-900'
                            : 'bg-rose-100 text-rose-900'
                        }`}
                      >
                        {netLabel}
                      </span>
                    )}
                    <span className="text-sm sm:text-base font-extrabold text-slate-950 min-w-[2.25rem] text-end">
                      {row.finalScore}
                    </span>
                  </div>
                </div>
                <div className="mt-1.5 h-2 w-full rounded-full bg-slate-200/75 overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${Math.max(2, (Math.max(0, row.finalScore) / maxFinalScore) * 100)}%`,
                      backgroundColor: playerColor,
                    }}
                  />
                </div>
                {!hasPriorAdjustments && row.leftoverTiles.length > 0 && (
                  <div className="mt-1.5 flex items-center gap-1.5 text-[10px] text-slate-500">
                    <span>{STRINGS.replay.breakdownColLeftovers}:</span>
                    <LeftoverTileGrid
                      tiles={row.leftoverTiles}
                      dir={dir}
                      isFinisher={row.isFinisher}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Match Highlights */}
        <div className="space-y-1.5">
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            {STRINGS.replay.highlightsTitle}
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 sm:gap-2">
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 min-w-0">
              <div className="flex items-center gap-1 text-[10px] font-semibold text-slate-500 uppercase tracking-wide">
                <Zap className="w-3 h-3 text-emerald-700 shrink-0" aria-hidden="true" />
                <span className="truncate">{STRINGS.replay.bestMoveLabel}</span>
              </div>
              {matchStats.bestMove ? (
                <div className="mt-1">
                  <div className="font-mono text-sm font-extrabold tabular-nums text-emerald-900">
                    +{matchStats.bestMove.score} pts
                  </div>
                  <div dir={dir} className="text-[11px] font-bold text-slate-900 truncate">
                    {matchStats.bestMove.words.join(', ')}
                  </div>
                  <div className="text-[10px] text-slate-500 truncate">
                    <bdi>{bestMovePlayer?.name ?? 'Player'}</bdi> · {matchStats.bestMove.tileCount}t ·{' '}
                    {formatClockCompact(matchStats.bestMove.elapsedSeconds)}
                    {matchStats.bestMove.bingo ? ' · Bingo' : ''}
                  </div>
                </div>
              ) : (
                <div className="mt-1 text-xs text-slate-400">—</div>
              )}
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 min-w-0">
              <div className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide truncate">
                {STRINGS.replay.highestWordLabel}
              </div>
              {matchStats.highestWord ? (
                <div className="mt-1">
                  <div dir={dir} className="text-sm font-extrabold text-slate-950 truncate">
                    <bdi>{matchStats.highestWord.text}</bdi>
                  </div>
                  <div className="font-mono text-[11px] font-bold tabular-nums text-emerald-800">
                    +{matchStats.highestWord.score} pts
                  </div>
                  <div className="text-[10px] text-slate-500 truncate">
                    <bdi>{highestWordPlayer?.name ?? 'Player'}</bdi>
                  </div>
                </div>
              ) : (
                <div className="mt-1 text-xs text-slate-400">—</div>
              )}
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 min-w-0">
              <div className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide truncate">
                {STRINGS.replay.longestWordLabel}
              </div>
              {matchStats.longestWord ? (
                <div className="mt-1">
                  <div dir={dir} className="text-sm font-extrabold text-slate-950 truncate">
                    <bdi>{matchStats.longestWord.text}</bdi>
                  </div>
                  <div className="font-mono text-[11px] font-semibold tabular-nums text-slate-700">
                    {matchStats.longestWord.length} letters · +{matchStats.longestWord.score}
                  </div>
                  <div className="text-[10px] text-slate-500 truncate">
                    <bdi>{longestWordPlayer?.name ?? 'Player'}</bdi>
                  </div>
                </div>
              ) : (
                <div className="mt-1 text-xs text-slate-400">—</div>
              )}
            </div>

            <div
              data-testid="replay-bingos-card"
              className="rounded-lg border border-amber-200/90 bg-amber-50/50 px-2.5 py-2 min-w-0 flex flex-col"
            >
              <div className="flex items-center justify-between gap-1 text-[10px] font-semibold text-amber-800 uppercase tracking-wide">
                <span className="truncate">{STRINGS.replay.bingosLabel}</span>
                <span className="font-mono font-extrabold tabular-nums text-amber-950">
                  {matchStats.totalBingos}
                </span>
              </div>
              {matchStats.bingoMoves.length > 0 ? (
                <div className="mt-1 space-y-0.5 max-h-20 overflow-y-auto text-[10px]">
                  {matchStats.bingoMoves.map((bm) => {
                    const bp = playerMap.get(bm.playerId);
                    return (
                      <div key={bm.seq} className="flex items-baseline justify-between gap-1 min-w-0">
                        <span className="truncate text-slate-900">
                          <span dir={dir} className="font-bold">
                            <bdi>{bm.words.join(', ')}</bdi>
                          </span>{' '}
                          <span className="text-slate-500">
                            (<bdi>{bp?.name ?? 'Player'}</bdi>)
                          </span>
                        </span>
                        <span className="font-mono font-bold tabular-nums text-emerald-800 shrink-0">
                          +{bm.score}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="mt-1 text-[11px] text-slate-400">
                  {STRINGS.replay.noBingosPlayed}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Per-Player Performance Stats (including each player's words played) */}
        <div className="space-y-1.5">
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            {STRINGS.replay.playerStatsTitle}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 sm:gap-2">
            {rows.map((row) => {
              const p = playerMap.get(row.playerId);
              const ps = matchStats.playerStats[row.playerId];
              if (!ps) return null;
              const playerWords = matchStats.allWords.filter((w) => w.playerId === row.playerId);
              return (
                <div
                  key={row.playerId}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2 pb-1 border-b border-slate-100">
                    <span className="flex items-center gap-1.5 font-bold text-slate-900 min-w-0 truncate">
                      <span
                        className="w-2 h-2 rounded-xs shrink-0"
                        style={{backgroundColor: p?.color ?? '#0F5132'}}
                        aria-hidden="true"
                      />
                      <bdi className="truncate">{p?.name ?? 'Player'}</bdi>
                    </span>
                    <span className="font-mono tabular-nums text-slate-500 shrink-0">
                      avg {ps.avgMoveScore}/move
                    </span>
                  </div>
                  <div className="mt-1 grid grid-cols-2 gap-x-2 gap-y-0.5 font-mono tabular-nums text-slate-700">
                    <span>
                      Moves: <strong>{ps.movesPlayed}</strong> ({ps.tilesPlaced}t)
                    </span>
                    <span>
                      Best: <strong>{ps.bestMoveScore}</strong>
                      {ps.bingos > 0 ? ` (${ps.bingos}★)` : ''}
                    </span>
                    <span>
                      Pass/Exch: <strong>{ps.passes}</strong>/<strong>{ps.exchanges}</strong>
                      {ps.tilesExchanged > 0 ? ` (${ps.tilesExchanged}t)` : ''}
                    </span>
                    <span>
                      Time: <strong>{formatClockCompact(ps.totalTurnSeconds)}</strong> (avg{' '}
                      {formatClockCompact(ps.avgTurnSeconds)})
                    </span>
                    {(ps.challengesRaised > 0 || ps.challengeNetPoints !== 0) && (
                      <span className="col-span-2 text-indigo-900">
                        Chal: <strong>{ps.challengesWon}W/{ps.challengesLost}L</strong> (
                        {ps.challengeNetPoints >= 0 ? `+${ps.challengeNetPoints}` : ps.challengeNetPoints}
                        {ps.turnsBurned > 0 ? ` · ${ps.turnsBurned} burned` : ''})
                      </span>
                    )}
                  </div>
                  <div className="mt-1.5 pt-1.5 border-t border-slate-100">
                    <div className="text-[10px] font-semibold text-slate-400 mb-1">
                      {STRINGS.replay.allWordsTitle(playerWords.length)}
                    </div>
                    {playerWords.length > 0 ? (
                      <div
                        data-testid={`replay-player-words-${row.playerId}`}
                        dir={dir}
                        className="flex flex-wrap gap-1"
                      >
                        {playerWords.map((w, idx) => (
                          <span
                            key={`${w.moveSeq}-${w.text}-${idx}`}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px]"
                          >
                            <bdi className="font-bold text-slate-900">{w.text}</bdi>
                            <span className="font-mono text-[10px] font-semibold tabular-nums text-emerald-800">
                              +{w.score}
                            </span>
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="text-[10px] text-slate-400">
                        {STRINGS.replay.noWordsPlayed}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Match Activity Summary */}
        <div
          data-testid="replay-match-activity"
          className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px]"
        >
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            {STRINGS.replay.activityTitle}
          </span>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono tabular-nums text-slate-700">
            <span>
              <strong>{matchStats.effectiveMoves}</strong> moves
            </span>
            <span>
              <strong>{matchStats.totalBingos}</strong> bingo
            </span>
            <span>
              <strong>{matchStats.totalExchanges}</strong> exch
            </span>
            <span>
              <strong>{matchStats.totalPasses}</strong> pass
            </span>
            <span>
              <strong>{matchStats.totalChallenges}</strong> chal
              {matchStats.totalChallenges > 0
                ? ` (${matchStats.challengesWon}W/${matchStats.challengesLost}L)`
                : ''}
            </span>
            <span>
              <strong>{matchStats.audit.undos}</strong> undo
            </span>
          </div>
        </div>
      </div>
    </section>
  );
};
