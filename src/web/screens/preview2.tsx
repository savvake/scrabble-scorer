import {GameWorkspace} from './GameWorkspace.tsx';
import {makePreviewGame} from './previewFixture.ts';

const noop = () => {};

export default function PreviewBigScreen() {
    return (
        <GameWorkspace
        game={makePreviewGame()}
        members={[]}
        myMemberId="s1"
        myRole="spectator"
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
