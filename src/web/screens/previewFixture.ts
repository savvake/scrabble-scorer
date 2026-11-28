import type {GameState, PlayerInfo} from '../../engine/types.ts';
import {createStartEvent} from '../../engine/events.ts';
import {foldEvents} from '../../engine/reducer.ts';
import {BUILTIN_ENGLISH_SET} from '../../engine/tileset.ts';

function makeGame(timerMode: 'none' | 'fixed' | 'chess' = 'none', startMs = Date.now()): GameState {
    const players: PlayerInfo[] = [
        {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
        {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
    ];
    const ev = createStartEvent(
        {
            tileSet: BUILTIN_ENGLISH_SET,
            distributionMode: 'manual', // turns racks on
            timer:
            timerMode === 'none'
    ? {mode: 'none', seconds: 0, penaltyPerMinute: 0}
    : {mode: timerMode, seconds: 10, penaltyPerMinute: 10},
    scorelessTurnLimit: 6,
        },
        players,
        0,
        startMs,
    );
    return foldEvents([ev])!;
}

export function makePreviewGame(): GameState {
    return makeGame('none');
}
