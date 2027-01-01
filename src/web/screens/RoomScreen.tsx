import React, {useEffect, useState} from 'react';
import {useNavigate, useParams} from 'react-router-dom';
import {isStrictRackMode} from '../../engine/index.ts';
import {useAppStore} from '../store/appStore.ts';
import {EndingView} from './EndingView.tsx';
import {GameWorkspace} from './GameWorkspace.tsx';
import {LobbyScreen} from './LobbyScreen.tsx';
import {ResultsView} from './ResultsView.tsx';

export const RoomScreen: React.FC = () => {
  const {code = ''} = useParams<{code: string}>();
  const navigate = useNavigate();
  const {
    room,
    clockOffsetMs,
    connectionStatus,
    kickedReason,
    actionError,
    clearActionError,
    clearKickedReason,
    resumeStoredSession,
    joinRoom,
    sendIntent,
  } = useAppStore();

  const [settledCode, setSettledCode] = useState<string | null>(null);
  const [joinName, setJoinName] = useState('');
  const [joinRole, setJoinRole] = useState<'player' | 'spectator'>('player');
  const [joining, setJoining] = useState(false);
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

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinName.trim()) return;
    setJoining(true);
    clearActionError();
    await joinRoom(code.toUpperCase(), joinName.trim(), joinRole);
    setJoining(false);
  };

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
    return (
      <main className="h-dvh w-dvh flex items-center justify-center bg-amber-950 p-4 select-none overflow-y-auto">
        <div 
          data-testid="pre-join-modal"
          className="w-full max-w-md rounded-2xl bg-[#382518] border-2 border-[#bfa27a] p-6 text-[#f4ebd0] shadow-2xl"
        >
          <div className="flex items-center gap-3 mb-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#f3e4c0] text-[#24170f] font-display font-black text-lg border-2 border-[#bfa27a]">
              🚪
            </div>
            <div>
              <h1 className="font-display text-xl font-bold tracking-wide text-white">
                Join Scrabble Room
              </h1>
              <p className="text-xs font-mono text-amber-300/90">
                Code: {code.toUpperCase()}
              </p>
            </div>
          </div>

          <p className="text-sm text-amber-100/90 mb-5 leading-relaxed">
            You have been invited to join this online Scrabble match. Enter your display name and choose your access role below to connect securely.
          </p>

          {actionError && (
            <div className="mb-4 rounded-xl border border-red-500/50 bg-red-950/80 p-3 text-xs text-red-200">
              {actionError}
            </div>
          )}

          <form onSubmit={handleJoinSubmit} className="space-y-4">
            <div>
              <label htmlFor="join-name-input" className="block text-xs font-bold uppercase tracking-wider text-amber-200/80 mb-1">
                Your Display Name
              </label>
              <input
                id="join-name-input"
                type="text"
                required
                maxLength={24}
                value={joinName}
                onChange={(e) => setJoinName(e.target.value)}
                placeholder="e.g. WordMaster"
                autoFocus
                className="w-full rounded-xl bg-[#24170f] border-2 border-[#bfa27a]/60 px-3.5 py-2.5 text-sm font-semibold text-white placeholder-amber-400/30 focus:outline-none focus:border-amber-300"
              />
            </div>

            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-amber-200/80 mb-1.5">
                Join Role
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setJoinRole('player')}
                  className={`min-h-[40px] rounded-xl px-3 py-2 text-xs font-bold border transition cursor-pointer ${
                    joinRole === 'player'
                      ? 'bg-emerald-800 border-emerald-500 text-white shadow-sm'
                      : 'bg-[#24170f] border-[#bfa27a]/40 text-amber-200/70 hover:border-amber-300'
                  }`}
                >
                  Player (Seated)
                </button>
                <button
                  type="button"
                  onClick={() => setJoinRole('spectator')}
                  className={`min-h-[40px] rounded-xl px-3 py-2 text-xs font-bold border transition cursor-pointer ${
                    joinRole === 'spectator'
                      ? 'bg-emerald-800 border-emerald-500 text-white shadow-sm'
                      : 'bg-[#24170f] border-[#bfa27a]/40 text-amber-200/70 hover:border-amber-300'
                  }`}
                >
                  Spectator
                </button>
              </div>
            </div>

            <div className="pt-2 flex items-center gap-3">
              <button
                type="submit"
                disabled={joining || !joinName.trim()}
                className="flex-1 min-h-[44px] rounded-xl bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 px-4 py-2.5 text-sm font-bold text-white shadow-md cursor-pointer transition"
              >
                {joining ? 'Connecting…' : 'Join Room'}
              </button>
              <button
                type="button"
                onClick={() => navigate('/')}
                className="min-h-[44px] rounded-xl bg-[#24170f] border border-[#bfa27a]/40 px-4 py-2.5 text-sm font-bold text-amber-200 hover:bg-[#24170f]/80 cursor-pointer transition"
              >
                Back to Home
              </button>
            </div>
          </form>
        </div>
      </main>
    );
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
