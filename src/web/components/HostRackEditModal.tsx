import React, {useId, useState} from 'react';
import {isStrictRackMode} from '../../engine/index.ts';
import type {GameState, PlayerId} from '../../engine/types.ts';
import {parseRackInput} from './RackShelf.tsx';

interface HostRackEditModalProps {
  game: GameState;
  isOpen: boolean;
  onClose: () => void;
  onHostSetRack: (playerId: PlayerId, symbols: string[]) => void;
}

export function HostRackEditModal({game, isOpen, onClose, onHostSetRack}: HostRackEditModalProps) {
  const [selectedPlayerId, setSelectedPlayerId] = useState<PlayerId>(game.players[0]?.id ?? '');
  const [inputText, setInputText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const selectId = useId();
  const inputId = useId();

  if (!isOpen || !isStrictRackMode(game.settings.distributionMode)) {
    return null;
  }

  const effectivePlayerId = game.players.some((p) => p.id === selectedPlayerId)
    ? selectedPlayerId
    : (game.players[0]?.id ?? '');

  const currentRack = game.racks?.[effectivePlayerId] ?? game.allRacks?.[effectivePlayerId] ?? [];

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const symbols = parseRackInput(inputText, game.settings.tileSet);
    if (symbols.length > game.settings.tileSet.rackSize) {
      setError(`Rack cannot hold more than ${game.settings.tileSet.rackSize} tiles.`);
      return;
    }
    onHostSetRack(effectivePlayerId, symbols);
    setInputText('');
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="host-rack-edit-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-md rounded-2xl bg-white p-5 sm:p-6 shadow-2xl flex flex-col gap-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h3 id="host-rack-edit-title" className="text-base font-bold text-slate-900">
            Host Rack Override
          </h3>
          <button
            type="button"
            aria-label="Close Host Rack Override"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] text-slate-500 hover:text-slate-800 font-bold text-lg px-2 cursor-pointer"
          >
            ×
          </button>
        </div>

        <div className="flex flex-col gap-2">
          <label
            htmlFor={selectId}
            className="text-xs font-bold text-slate-700 uppercase tracking-wide"
          >
            Select Player
          </label>
          <select
            id={selectId}
            value={effectivePlayerId}
            onChange={(e) => {
              setSelectedPlayerId(e.target.value);
              setInputText('');
              setError(null);
            }}
            className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600"
          >
            {game.players.map((p) => {
              const count =
                game.racks?.[p.id]?.length ??
                game.allRacks?.[p.id]?.length ??
                game.rackCounts?.[p.id] ??
                0;
              return (
                <option key={p.id} value={p.id}>
                  {p.name} ({count} tiles)
                </option>
              );
            })}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold text-slate-500">Current Rack:</span>
          <div
            dir={game.settings.tileSet.direction}
            className="flex flex-wrap gap-1 min-h-[36px] items-center p-2 bg-slate-50 border border-slate-200 rounded-lg"
          >
            {currentRack.length === 0 ? (
              <span className="text-xs text-slate-400 italic">
                {(game.rackCounts?.[effectivePlayerId] ?? 0) > 0
                  ? `${game.rackCounts?.[effectivePlayerId]} hidden tiles`
                  : 'Empty'}
              </span>
            ) : (
              currentRack.map((sym, idx) => (
                <div
                  key={idx}
                  className="w-7 h-7 rounded bg-[#FEF9E7] border border-amber-300 text-amber-950 font-bold text-xs flex items-center justify-center"
                >
                  <bdi>{sym}</bdi>
                </div>
              ))
            )}
          </div>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor={inputId}
              className="text-xs font-bold text-slate-700 uppercase tracking-wide"
            >
              New Rack Symbols (leave empty to clear)
            </label>
            <input
              id={inputId}
              type="text"
              dir={game.settings.tileSet.direction}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder="e.g. AERST? or A, B, ?"
              className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>

          {error && (
            <p role="alert" className="text-xs text-rose-700 font-medium">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 text-sm font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="min-h-[44px] px-4 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold shadow-xs cursor-pointer"
            >
              Apply Override
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
