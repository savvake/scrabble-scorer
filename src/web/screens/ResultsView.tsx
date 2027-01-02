import React, {useMemo} from 'react';
import {useInRouterContext, useLocation, useNavigate} from 'react-router-dom';
import {Film, Play, Save, DoorOpen, RotateCcw, Trophy} from 'lucide-react';
import {buildMatchSummary, stripBagSecretsFromGame} from '../../engine/index.ts';
import type {GameState, Member} from '../../engine/types.ts';
import {Board} from '../components/Board.tsx';
import {FinalResultsCard} from '../components/FinalResultsCard.tsx';
import {MoveHistory} from '../components/MoveHistory.tsx';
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
  const summary = useMemo(() => buildMatchSummary(game), [game]);

  const handleExportJson = () => {
    const exported = game.status === 'finished' ? game : stripBagSecretsFromGame(game);
    downloadBlob(
      `scrabble-results-${Date.now()}.json`,
      JSON.stringify(exported, null, 2),
      'application/json;charset=utf-8',
    );
  };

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
        <section className="lg:col-span-7 flex flex-col gap-6 min-w-0">
          <FinalResultsCard
            game={game}
            rows={summary.rows}
            matchStats={summary.matchStats}
            hasPriorAdjustments={summary.hasPriorAdjustments}
            scrollable={false}
            clockFormat="detailed"
            testId="results-summary-card"
          />
        </section>

        {/* Right: Final Board + Move History */}
        <section className="lg:col-span-5 flex flex-col gap-6 min-w-0">
          <Board game={game} draftTiles={[]} cursor={null} interactive={false} />
          <MoveHistory game={game} members={members} maxHeightClass="max-h-72" />
        </section>
      </div>
    </main>
  );
};
