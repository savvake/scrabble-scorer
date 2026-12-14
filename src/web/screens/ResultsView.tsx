import React from 'react';
import {useInRouterContext, useLocation, useNavigate} from 'react-router-dom';
import {Download, Film, Video, Save, DoorOpen, RotateCcw, Trophy} from 'lucide-react';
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
            game: stripBagSecretsFromGame(game),
            returnTo: location.pathname,
            lobbyPath: location.pathname.startsWith('/r/') ? location.pathname : '/local/lobby',
          },
        })
      }
      className="inline-flex items-center gap-1.5 p-2 rounded-r-lg bg-emerald-900 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer whitespace-nowrap shrink-0"
    >
      <Video className="w-3.5 h-3.5" aria-hidden="true" />
      <span className="hidden sm:inline">{STRINGS.results.replayGame}</span>
    </button>
  );
};

function getResultTime(game: GameState, playerId: string) {
  const {timer} = game.settings;
  if (timer.mode === 'none') return null;

  const activePlayerId = game.players[game.turnIndex]?.id;
  const isActive = activePlayerId === playerId;

  const remaining = getPlayerRemainingSeconds(
    game.clock,
    activePlayerId,
    playerId,
    timer,
    Date.now(),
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
    downloadBlob(
      `scrabble-results-${Date.now()}.json`,
      JSON.stringify(stripBagSecretsFromGame(game), null, 2),
      'application/json;charset=utf-8',
    );
  };

  const csvEscape = (value: string) => value.replace(/"/g, '""');
  const playerName = (id: string) => game.players.find((pl) => pl.id === id)?.name ?? '';
  const memberName = (id: string) =>
    members.find((m) => m.id === id)?.name ??
    game.players.find((pl) => pl.memberId === id)?.name ??
    STRINGS.play.roleHost;

  const handleExportCsv = () => {
    const lines: string[] = ['Rank,Player,Final Score,Leftover Penalty,Finisher Bonus'];
    for (const r of ranking) {
      const name = csvEscape(playerName(r.playerId));
      lines.push(`${r.rank},"${name}",${r.score},-${r.leftoverPoints},+${r.finisherBonus}`);
    }
    lines.push('');
    lines.push('Seq,Type,Player,ByMember,Details,Score,Penalty,Status');
    for (const ev of game.events) {
      if (ev.type === 'START') continue;
      const status = undoneSet.has(ev.seq) ? 'undone' : 'effective';
      const byName = csvEscape(memberName(ev.byMemberId));
      if (ev.type === 'MOVE') {
        const pName = csvEscape(playerName(ev.playerId));
        const moveStatus = retractedSet.has(ev.seq) ? 'retracted' : status;
        const words = csvEscape(
          ev.words.length > 0 ? ev.words.map((w) => w.text).join(' ') : 'cleared (0 tiles)',
        );
        lines.push(
          `${ev.seq},MOVE,"${pName}","${byName}","${words}",${ev.score},-${ev.penalty},${moveStatus}`,
        );
      } else if (ev.type === 'PASS' || ev.type === 'EXCHANGE' || ev.type === 'SKIP_TURN') {
        const pName = csvEscape(playerName(ev.playerId));
        const details = ev.type === 'EXCHANGE' && ev.tileCount ? `${ev.tileCount} tiles` : '';
        lines.push(
          `${ev.seq},${ev.type},"${pName}","${byName}","${details}",0,-${ev.penalty},${status}`,
        );
      } else if (ev.type === 'ADJUST') {
        const pName = csvEscape(playerName(ev.playerId));
        lines.push(
          `${ev.seq},ADJUST,"${pName}","${byName}","${csvEscape(ev.reason)}",${ev.delta},0,${status}`,
        );
      } else if (ev.type === 'ADJUST_TIME') {
        const pName = csvEscape(playerName(ev.playerId));
        const details = `${formatClockSeconds(ev.previousRemainingSeconds)} -> ${formatClockSeconds(ev.remainingSeconds)}`;
        lines.push(`${ev.seq},ADJUST_TIME,"${pName}","${byName}","${details}",0,0,${status}`);
      } else if (ev.type === 'ADJUST_MOVE') {
        const pName = csvEscape(playerName(ev.playerId));
        const prevW = ev.previousWords.length > 0 ? ev.previousWords.join(' ') : 'cleared';
        const nextW = ev.cleared ? 'cleared' : ev.newWords.join(' ');
        const details = `#${ev.targetSeq}: ${prevW} -> ${nextW} (${ev.previousScore} -> ${ev.newScore})`;
        lines.push(
          `${ev.seq},ADJUST_MOVE,"${pName}","${byName}","${csvEscape(details)}",0,0,${status}`,
        );
      } else if (ev.type === 'UNDO') {
        lines.push(`${ev.seq},UNDO,"","${byName}","target:#${ev.targetSeq}",0,0,${status}`);
      } else if (ev.type === 'BEGIN_ENDING') {
        const pName = ev.declaredBy ? csvEscape(playerName(ev.declaredBy)) : '';
        lines.push(`${ev.seq},BEGIN_ENDING,"${pName}","${byName}","",0,0,${status}`);
      } else if (ev.type === 'SET_LEFTOVERS') {
        const pName = csvEscape(playerName(ev.playerId));
        const syms = csvEscape(ev.symbols.join(' '));
        lines.push(`${ev.seq},SET_LEFTOVERS,"${pName}","${byName}","${syms}",0,0,${status}`);
      } else if (ev.type === 'SET_RACK' || ev.type === 'HOST_SET_RACK') {
        const pName = csvEscape(playerName(ev.playerId));
        const count = ev.tileCount ?? ev.symbols.length;
        const summary =
          ev.symbols.length > 0 ? ev.symbols.join(' ') : count > 0 ? `${count} tiles` : 'empty';
        const details = ev.type === 'HOST_SET_RACK' ? `Host override: ${summary}` : summary;
        lines.push(
          `${ev.seq},${ev.type},"${pName}","${byName}","${csvEscape(details)}",0,0,${status}`,
        );
      } else if (ev.type === 'CHALLENGE_RAISED') {
        const cName = csvEscape(playerName(ev.challengerId));
        const dName = csvEscape(playerName(ev.challengedPlayerId));
        lines.push(
          `${ev.seq},CHALLENGE_RAISED,"${cName}","${byName}","target:#${ev.targetSeq} vs ${dName}",0,0,${status}`,
        );
      } else if (ev.type === 'CHALLENGE_RESOLVED') {
        const cName = csvEscape(playerName(ev.challengerId));
        const dName = csvEscape(playerName(ev.challengedPlayerId));
        const wordsText = (ev.wordResults ?? [])
          .map((wr) => `${wr.text}:${wr.valid ? 'OK' : 'INVALID'}`)
          .join(' ');
        const details = `#${ev.targetSeq} ${ev.succeeded ? 'RETRACTED' : 'STOOD'} vs ${dName} (${ev.challengerDelta}/${ev.challengedDelta})${wordsText ? ` [${wordsText}]` : ''}`;
        lines.push(
          `${ev.seq},CHALLENGE_RESOLVED,"${cName}","${byName}","${csvEscape(details)}",0,0,${status}`,
        );
      } else if (ev.type === 'ABANDON') {
        const names = csvEscape(ev.playerIds.map((id) => playerName(id)).join(', '));
        lines.push(`${ev.seq},ABANDON,"${names}","${byName}","abandoned",0,0,${status}`);
      } else {
        lines.push(`${ev.seq},${ev.type},"","${byName}","",0,0,${status}`);
      }
    }
    // UTF-8 BOM per SPEC 10.7
    downloadBlob(
      `scrabble-results-${Date.now()}.csv`,
      '\uFEFF' + lines.join('\r\n'),
      'text/csv;charset=utf-8',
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
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-900 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              {STRINGS.host.rematch}
            </button>
          )}
          {isHost && onBackToLobby && (
            <button
              type="button"
              onClick={onBackToLobby}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-900 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
            >
              <DoorOpen className="w-3.5 h-3.5" aria-hidden="true" />
              {STRINGS.host.backToLobby}
            </button>
          )}
          <div className="flex flex-row items-center gap-1.5 p-2 bg-white rounded rounded-lg">
            <Film className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="text-xs text-slate-600">{STRINGS.results.replay}:</span>
            <div className="gap-0">
              <button
                type="button"
                onClick={handleExportJson}
                className="inline-flex items-center gap-1.5 p-2 border border-emerald-50 rounded-l-lg bg-emerald-900 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Save className="w-3.5 h-3.5" aria-hidden="true" />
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
                return (
                  <li
                    key={p.id}
                    className={`px-5 py-4 flex items-center justify-between gap-4 ${
                      r.rank === 1 ? 'bg-amber-50/60' : ''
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
                        <div className="font-bold text-slate-950 truncate">
                          <bdi>{p.name}</bdi>
                            {tied && (
                              <span className="ms-2 text-xs font-medium text-slate-500">(Tied)</span>
                            )}
                        </div>
                        <div className="text-xs mt-0.5 tabular-nums">
                          {r.finisherBonus > 0 && (
                            <span className="text-green-600">
                              +{r.finisherBonus} pts finisher bonus
                            </span>
                          )}

                          {r.leftoverPoints > 0 && (
                            <span className="text-red-600">
                              {r.finisherBonus > 0 ? ' · ' : ''}
                              -{r.leftoverPoints} pts leftover tiles
                            </span>
                          )}

                          {r.finisherBonus === 0 && r.leftoverPoints === 0 && (
                            <span className="text-slate-500">Even ending</span>
                          )}

                          {(() => {
                            const time = getResultTime(game, r.playerId);
                            return time && (
                              <span className={time.overtime ? 'text-red-600' : 'text-emerald-600'}>
                                {' · '}{time.text}
                              </span>
                            );
                          })()}
                        </div>
                      </div>
                    </div>
                    <span className="font-mono tabular-nums text-2xl font-bold text-emerald-950">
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
