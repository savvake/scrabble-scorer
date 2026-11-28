import {GameWorkspace} from './GameWorkspace.tsx';
import {makePreviewGame} from './previewFixture.ts';

const noop = () => {};

export default function PreviewPlayer() {
    return (
        <GameWorkspace
        game={makePreviewGame()}
        members={[]}
        myMemberId="p1"
        myRole="player"
        isHost={false}
        clockOffsetMs={0}
        onSubmitMove={noop}
        onPass={noop}
        onExchange={noop}
        onPause={noop}
        onResume={noop}
        onUndo={noop}
        onSkipTurn={noop}
        onAdjustScore={noop}
        onEndGame={noop}
        />
    );
}
