import React, {useEffect, useState} from 'react';
import {useParams} from 'react-router-dom';
import {isStrictRackMode} from '../../engine/index.ts';
import {useAppStore} from '../store/appStore.ts';
import {EndingView} from './EndingView.tsx';
import {GameWorkspace} from './GameWorkspace.tsx';
import {HomeScreen} from './HomeScreen.tsx';
import {LobbyScreen} from './LobbyScreen.tsx';
import {ResultsView} from './ResultsView.tsx';

export const RoomScreen: React.FC = () => {
  const {code = ''} = useParams<{code: string}>();
  const {
    room,
    clockOffsetMs,
    connectionStatus,
    kickedReason,
    actionError,
    clearActionError,
    clearKickedReason,
    resumeStoredSession,
    sendIntent,
  } = useAppStore();

  const [settledCode, setSettledCode] = useState<string | null>(null);
  const [unlockedTurnRef, setUnlockedTurnRef] = useState<{
    startSeq: number | undefined;
    startAtMs: number | undefined;
    turnNumber: number;
    turnIndex: number;
  } | null>(null);
  const normalizedCode = code.toUpperCase();
  const matchesRoom = Boolean(room && room.roomCode.toUpperCase() === normalizedCode);
  const checkingSession = !matchesRoom && settledCode !== normalizedCode;

  useEffect(() => {
    if (matchesRoom) return;
    let cancelled = false;
    resumeStoredSession(code).finally(() => {
      if (!cancelled) setSettledCode(normalizedCode);
    });
    return () => {
      cancelled = true;
    };
  }, [code, normalizedCode, matchesRoom, resumeStoredSession]);

  if (kickedReason) {
    return (
      <main className="mx-auto max-w-lg px-4 py-12 text-center">
        <div className="rounded-xl border border-red-200 bg-red-50 p-6">
          <h1 className="font-display text-xl font-bold text-red-900">Removed from Room</h1>
          <p className="mt-2 text-sm text-red-800">{kickedReason}</p>
          <button
            type="button"
            onClick={clearKickedReason}
            className="mt-4 min-h-[44px] rounded-lg bg-slate-900 px-5 py-2 text-sm font-semibold text-white cursor-pointer"
          >
            Back to Home
          </button>
        </div>
      </main>
    );
  }

  if (checkingSession) {
    return (
      <main className="mx-auto max-w-lg px-4 py-16 text-center text-sm text-slate-600">
        Connecting to room <strong className="font-mono">{code.toUpperCase()}</strong>…
      </main>
    );
  }

  if (!room || room.roomCode.toUpperCase() !== code.toUpperCase()) {
    return <HomeScreen prefillCode={code} />;
  }

  if (!room.game) {
    return <LobbyScreen snapshot={room} />;
  }

  if (room.game.status === 'ending') {
    return (
      <EndingView
        game={room.game}
        isHost={room.me.isHost}
        myMemberId={room.me.memberId}
        actionError={actionError}
        onClearError={clearActionError}
        onSetLeftovers={(playerId, symbols) =>
          sendIntent({type: 'SET_LEFTOVERS', playerId, symbols})
        }
        onCancelEnding={() => sendIntent({type: 'CANCEL_ENDING'})}
        onFinalize={() => sendIntent({type: 'FINALIZE'})}
        onRaiseChallenge={(targetSeq, challengerId, wordIndices) =>
          sendIntent({
            type: 'RAISE_CHALLENGE',
            ...(targetSeq !== undefined ? {targetSeq} : {}),
            ...(challengerId ? {challengerId} : {}),
            ...(wordIndices ? {wordIndices} : {}),
          })
        }
        onResolveManualChallenge={(valid, wordValids) =>
          sendIntent({
            type: 'RESOLVE_MANUAL_CHALLENGE',
            valid,
            ...(wordValids ? {wordValids} : {}),
          })
        }
      />
    );
  }

  if (room.game.status === 'finished') {
    return (
      <ResultsView
        game={room.game}
        members={room.members}
        isHost={room.me.isHost}
        actionError={actionError}
        onClearError={clearActionError}
        onRematch={() => sendIntent({type: 'REMATCH'})}
        onBackToLobby={() => sendIntent({type: 'BACK_TO_LOBBY'})}
      />
    );
  }

  const activeGame = room.game;
  const myPlayers = activeGame.players.filter(
    (p) => p.memberId === room.me.memberId && (room.me.role === 'player' || Boolean(p.isLocal)),
  );
  const activePlayer = activeGame.players[activeGame.turnIndex];
  const isOwnedActive = Boolean(activePlayer && myPlayers.some((p) => p.id === activePlayer.id));
  const needsPassAndPlayCurtain =
    myPlayers.length >= 2 &&
    isStrictRackMode(activeGame.settings.distributionMode) &&
    isOwnedActive;
  const startEv = activeGame.events[0];
  const currentTurnUnlocked = Boolean(
    unlockedTurnRef &&
    unlockedTurnRef.startSeq === startEv?.seq &&
    unlockedTurnRef.startAtMs === startEv?.atMs &&
    unlockedTurnRef.turnNumber === activeGame.turnNumber &&
    unlockedTurnRef.turnIndex === activeGame.turnIndex,
  );
  const rackLocked = needsPassAndPlayCurtain && !currentTurnUnlocked;

  return (
    <GameWorkspace
      game={activeGame}
      members={room.members}
      myMemberId={room.me.memberId}
      myRole={room.me.role}
      isHost={room.me.isHost}
      clockOffsetMs={clockOffsetMs}
      connectionStatus={connectionStatus}
      roomCode={room.roomCode}
      earlyEndingVote={room.earlyEndingVote}
      rackLocked={rackLocked}
      onRevealRack={() =>
        setUnlockedTurnRef({
          startSeq: startEv?.seq,
          startAtMs: startEv?.atMs,
          turnNumber: activeGame.turnNumber,
          turnIndex: activeGame.turnIndex,
        })
      }
      onLockRack={() => setUnlockedTurnRef(null)}
      onSubmitMove={(tiles) => sendIntent({type: 'PLAY_MOVE', tiles})}
      onPass={() => sendIntent({type: 'PASS'})}
      onExchange={(tileCount, symbols) => sendIntent({type: 'EXCHANGE', tileCount, symbols})}
      onRaiseChallenge={(targetSeq, challengerId, wordIndices) =>
        sendIntent({
          type: 'RAISE_CHALLENGE',
          ...(targetSeq !== undefined ? {targetSeq} : {}),
          ...(challengerId ? {challengerId} : {}),
          ...(wordIndices ? {wordIndices} : {}),
        })
      }
      onResolveManualChallenge={(valid, wordValids) =>
        sendIntent({
          type: 'RESOLVE_MANUAL_CHALLENGE',
          valid,
          ...(wordValids ? {wordValids} : {}),
        })
      }
      onPause={() => sendIntent({type: 'PAUSE'})}
      onResume={() => sendIntent({type: 'RESUME'})}
      onUndo={() => sendIntent({type: 'UNDO'})}
      onSkipTurn={() => sendIntent({type: 'SKIP_TURN'})}
      onAdjustScore={(playerId, delta, reason) =>
        sendIntent({type: 'ADJUST_SCORE', playerId, delta, reason})
      }
      onAdjustTime={(playerId, remainingSeconds) =>
        sendIntent({type: 'ADJUST_TIME', playerId, remainingSeconds})
      }
      onAdjustMove={(targetSeq, tiles) => sendIntent({type: 'ADJUST_MOVE', targetSeq, tiles})}
      onEndGame={(declaredBy) => sendIntent({type: 'BEGIN_ENDING', declaredBy})}
      onProposeEarlyEnding={() => sendIntent({type: 'PROPOSE_EARLY_ENDING'})}
      onVoteEarlyEnding={(accept) => sendIntent({type: 'VOTE_EARLY_ENDING', accept})}
      onSetRack={(symbols, playerId) =>
        sendIntent({type: 'SET_RACK', symbols, ...(playerId ? {playerId} : {})})
      }
      onReorderRack={(symbols, playerId) =>
        sendIntent({type: 'REORDER_RACK', symbols, ...(playerId ? {playerId} : {})})
      }
      onHostSetRack={(playerId, symbols) => sendIntent({type: 'HOST_SET_RACK', playerId, symbols})}
      onKick={(memberId) => sendIntent({type: 'KICK', memberId})}
      onTransferHost={(memberId) => sendIntent({type: 'TRANSFER_HOST', memberId})}
    />
  );
};
