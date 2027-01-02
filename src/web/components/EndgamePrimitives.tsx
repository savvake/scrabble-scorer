import React from 'react';
import {STRINGS} from '../strings.ts';

export function formatClockCompact(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export interface PlayerStatusBadgesProps {
  isFinisher?: boolean;
  isForfeited?: boolean;
  isAbandoned?: boolean;
}

export const PlayerStatusBadges: React.FC<PlayerStatusBadgesProps> = ({
  isFinisher = false,
  isForfeited = false,
  isAbandoned = false,
}) => (
  <>
    {isFinisher && (
      <span className="rounded bg-emerald-100 border border-emerald-300 px-1 py-0.5 text-[9px] font-semibold leading-none text-emerald-900 shrink-0">
        {STRINGS.replay.finisherBadge}
      </span>
    )}
    {isForfeited && (
      <span className="rounded bg-rose-100 border border-rose-300 px-1 py-0.5 text-[9px] font-semibold leading-none text-rose-900 shrink-0">
        {STRINGS.play.forfeitedBadge}
      </span>
    )}
    {!isForfeited && isAbandoned && (
      <span className="rounded bg-slate-200 px-1 py-0.5 text-[9px] font-semibold leading-none text-slate-700 shrink-0">
        {STRINGS.play.abandonedBadge}
      </span>
    )}
  </>
);

export interface LeftoverTileGridProps {
  tiles: string[];
  dir: 'ltr' | 'rtl';
  isFinisher?: boolean;
  emptyLabel?: string;
}

export const LeftoverTileGrid: React.FC<LeftoverTileGridProps> = ({
  tiles,
  dir,
  isFinisher = false,
  emptyLabel = STRINGS.replay.noLeftoverTiles,
}) => {
  if (tiles.length === 0) {
    return <span className="text-[10px] font-medium text-slate-400">{emptyLabel}</span>;
  }
  return (
    <div className="flex items-center gap-1.5 min-w-0">
      <div
        dir={dir}
        className="inline-grid gap-0 max-w-full overflow-hidden rounded-[3px] border border-[#D9C79E] bg-slate-100/70"
        style={{gridTemplateColumns: `repeat(${tiles.length}, minmax(16px, 22px))`}}
      >
        {tiles.map((sym, idx) => {
          const isBlank = sym === '?';
          return (
            <span
              key={idx}
              title={isBlank ? STRINGS.replay.tileBlankLabel : sym}
              className={`h-[18px] min-w-0 flex items-center justify-center text-[10px] font-bold leading-none border-e border-[#D9C79E]/80 last:border-e-0 ${
                isBlank ? 'bg-[#F5ECCD] text-amber-800 italic' : 'bg-[#FEF9E7] text-slate-900'
              }`}
            >
              <bdi>{sym}</bdi>
            </span>
          );
        })}
      </div>
      {isFinisher && (
        <span className="text-[10px] font-semibold text-emerald-700 shrink-0">
          {STRINGS.replay.keptRack}
        </span>
      )}
    </div>
  );
};

export interface AdjustmentBarProps {
  baseScore: number;
  finalScore: number;
  netAdjustment: number;
  maxScoreScale: number;
  testId?: string;
}

export const AdjustmentBar: React.FC<AdjustmentBarProps> = ({
  baseScore,
  finalScore,
  netAdjustment,
  maxScoreScale,
  testId,
}) => {
  const safeScale = Math.max(1, maxScoreScale);
  const baseVal = Math.max(0, baseScore);
  const finalVal = Math.max(0, finalScore);
  const greyPct =
    netAdjustment < 0 ? (finalVal / safeScale) * 100 : (baseVal / safeScale) * 100;
  const rawTipPct =
    netAdjustment > 0
      ? (Math.max(0, finalVal - baseVal) / safeScale) * 100
      : netAdjustment < 0
        ? (Math.max(0, baseVal - finalVal) / safeScale) * 100
        : 0;
  const tipPct = Math.min(Math.max(0, 100 - greyPct), rawTipPct);

  return (
    <div
      data-testid={testId}
      className="flex h-2 w-full rounded-full bg-slate-200/80 overflow-hidden"
      aria-hidden="true"
    >
      {greyPct > 0 && (
        <div
          className="h-full bg-slate-400 transition-all duration-300"
          style={{width: `${greyPct}%`}}
        />
      )}
      {netAdjustment !== 0 && (tipPct > 0 || (greyPct === 0 && netAdjustment < 0)) && (
        <div
          className={`h-full transition-all duration-300 ${
            netAdjustment > 0 ? 'bg-emerald-500' : 'bg-rose-500'
          }`}
          style={{width: `${tipPct > 0 ? tipPct : 2}%`}}
        />
      )}
    </div>
  );
};
