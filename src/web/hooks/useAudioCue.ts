import {useEffect, useRef} from 'react';
import {getAllowedSeconds, getElapsedSeconds} from '../../engine/timer.ts';
import type {GameState} from '../../engine/types.ts';

function playSoftBeep() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as {webkitAudioContext: typeof AudioContext}).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 660;
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.26);
    setTimeout(() => ctx.close().catch(() => {}), 350);
  } catch {
    // ignore audio errors
  }
}

export function useTenSecondAudioCue(
  game: GameState | null,
  clockOffsetMs: number,
  enabled: boolean,
): void {
  const beepedForTurnRef = useRef<string | null>(null);

  useEffect(() => {
    if (!enabled || !game || game.status !== 'in_progress' || game.settings.timer.mode === 'none') {
      return;
    }

    const activePlayer = game.players[game.turnIndex];
    if (!activePlayer) return;
    const turnKey = `${game.turnNumber}-${activePlayer.id}`;

    const id = setInterval(() => {
      const now = Date.now() + clockOffsetMs;
      const elapsed = getElapsedSeconds(game.clock, now);
      const allowed = getAllowedSeconds(game.clock, activePlayer.id, game.settings.timer);
      const remaining = allowed - elapsed;
      if (remaining <= 10 && remaining > 0 && beepedForTurnRef.current !== turnKey) {
        beepedForTurnRef.current = turnKey;
        playSoftBeep();
      }
    }, 250);

    return () => clearInterval(id);
  }, [game, clockOffsetMs, enabled]);
}
