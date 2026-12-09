import React, {useEffect, useRef, useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {Download, FileUp, History, Play, Trash2} from 'lucide-react';
import {parseExportedGameJson, stripBagSecretsFromGame} from '../../engine/index.ts';
import type {GameState} from '../../engine/types.ts';
import {
  deleteArchivedReplay,
  loadArchivedReplays,
  type ArchivedReplayEntry,
} from '../gameHistoryCache.ts';
import {STRINGS} from '../strings.ts';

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

export const ReplayHistoryCard: React.FC = () => {
  const navigate = useNavigate();
  const [archivedEntries, setArchivedEntries] = useState<ArchivedReplayEntry[]>(() =>
    loadArchivedReplays(),
  );
  const [parseError, setParseError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onStorage = () => setArchivedEntries(loadArchivedReplays());
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const handleLaunchReplay = (game: GameState) => {
    navigate('/replay', {
      state: {
        game: stripBagSecretsFromGame(game),
        returnTo: '/?card=replay',
      },
    });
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
      setParseError(null);
      handleLaunchReplay(parsed.game);
    } catch {
      setParseError('Unable to read the selected JSON file.');
    }
  };

  const handleExportJson = (entry: ArchivedReplayEntry) => {
    const cleanId = entry.id.replace(/[^a-zA-Z0-9_-]/g, '_');
    const filename = `scrabble-replay-${cleanId}.json`;
    const sanitized = stripBagSecretsFromGame(entry.game);
    downloadBlob(filename, JSON.stringify(sanitized, null, 2), 'application/json;charset=utf-8');
  };

  const handleDelete = (id: string) => {
    const updated = deleteArchivedReplay(id);
    setArchivedEntries(updated);
  };

  return (
    <article
      aria-label={STRINGS.home.replayTitle}
      className="h-full min-h-0 flex flex-col justify-between gap-2.5 overflow-hidden rounded-2xl border-2 border-[#5c3e27] bg-[#382518]/95 p-3.5 sm:p-4 text-[#f4ebd0] shadow-xl"
    >
      {/* Header Row */}
      <div className="shrink-0 flex items-center justify-between gap-2 pb-2 border-b border-[#4d3320]">
        <div className="flex items-center gap-2 min-w-0">
          <History className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
          <h2 className="font-display text-sm sm:text-base font-bold text-white truncate">
            {STRINGS.home.replayTitle}
          </h2>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="text-[10px] font-mono text-[#a89078] tabular-nums">
            {archivedEntries.length} saved
          </span>
          <label className="inline-flex items-center gap-1 rounded-lg border border-emerald-600 bg-emerald-800 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 cursor-pointer">
            <FileUp className="w-3 h-3" aria-hidden="true" />
            <span>{STRINGS.replay.importJson}</span>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              aria-label={STRINGS.replay.openJson}
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  void handleFile(file);
                }
                e.target.value = '';
              }}
            />
          </label>
        </div>
      </div>

      {/* Parse Error Alert */}
      {parseError && (
        <div
          role="alert"
          className="shrink-0 flex items-center justify-between rounded-lg border border-red-700 bg-red-950/80 px-2.5 py-1.5 text-xs font-medium text-red-200"
        >
          <span className="truncate">{parseError}</span>
          <button
            type="button"
            onClick={() => setParseError(null)}
            className="ms-2 text-[11px] font-semibold underline text-red-300 hover:text-white cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Dropzone Upload Area */}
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
        onClick={() => fileInputRef.current?.click()}
        className={`shrink-0 rounded-xl border-2 border-dashed p-3 flex items-center gap-2.5 transition-colors cursor-pointer ${
          dragOver
            ? 'border-emerald-500 bg-emerald-950/60'
            : 'border-[#5c3e27] bg-[#24170f]/70 hover:border-emerald-600/70 hover:bg-[#2e1d13]'
        }`}
      >
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-950/80 text-emerald-300 border border-emerald-700/60 shrink-0">
          <FileUp className="w-4 h-4" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold text-white truncate">
            {STRINGS.replay.dropHintTitle}
          </p>
          <p className="text-[10px] text-[#a89078] truncate">
            {STRINGS.replay.dropHintCard}
          </p>
        </div>
      </div>

      {/* Scroll-contained List of Saved Games */}
      <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pe-1 scrollbar-thin">
        {archivedEntries.length === 0 ? (
          <div className="p-4 text-center text-xs text-[#a89078]">
            {STRINGS.replay.savedGamesEmpty}
          </div>
        ) : (
          archivedEntries.map((entry) => (
            <article
              key={entry.id}
              className="rounded-xl border border-[#4d3320] bg-[#24170f]/90 p-2.5 flex flex-col gap-1.5"
            >
              <div className="flex items-center justify-between gap-1.5 min-w-0">
                <div className="font-semibold text-xs sm:text-sm text-white truncate">
                  <bdi>{entry.playerNames.join(', ')}</bdi>
                </div>
                <span className="text-[10px] text-[#a89078] tabular-nums shrink-0">
                  {formatShortDate(entry.savedAtMs)}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#a89078] tabular-nums">
                {entry.winnerName && (
                  <span>
                    Winner:{' '}
                    <strong className="text-emerald-400 font-bold">
                      <bdi>{entry.winnerName}</bdi>
                    </strong>
                    {entry.topScore !== null ? ` (${entry.topScore} pts)` : ''}
                  </span>
                )}
                {entry.winnerName && <span aria-hidden="true">·</span>}
                <span>
                  <bdi>{entry.tileSetName}</bdi>
                </span>
                <span aria-hidden="true">·</span>
                <span>{entry.turnCount} turns</span>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#4d3320]/60">
                <button
                  type="button"
                  onClick={() => handleLaunchReplay(entry.game)}
                  className="inline-flex items-center gap-1 min-h-[32px] rounded-lg bg-emerald-800 px-2.5 py-1 text-xs font-bold text-white hover:bg-emerald-700 cursor-pointer shadow-xs whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{STRINGS.replay.replaySavedAction}</span>
                </button>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    aria-label={`Export ${entry.playerNames.join(', ')}`}
                    title={STRINGS.replay.exportSavedAction}
                    onClick={() => handleExportJson(entry)}
                    className="inline-flex items-center justify-center min-h-[32px] min-w-[32px] rounded-lg border border-[#5c3e27] bg-[#1a110a] text-[#c4b19c] hover:text-white hover:border-emerald-500 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={`${STRINGS.replay.deleteSavedAction} ${entry.playerNames.join(', ')}`}
                    title={STRINGS.replay.deleteSavedAction}
                    onClick={() => handleDelete(entry.id)}
                    className="inline-flex items-center justify-center min-h-[32px] min-w-[32px] rounded-lg border border-[#5c3e27] bg-[#1a110a] text-[#a89078] hover:text-rose-400 hover:border-rose-600/80 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </article>
          ))
        )}
      </div>
    </article>
  );
};
