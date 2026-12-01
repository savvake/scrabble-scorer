import React, {useEffect, useMemo, useState} from 'react';
import {useInRouterContext, useNavigate} from 'react-router-dom';
import type {GameEvent} from '../../engine/types.ts';
import {isStrictRackMode} from '../../engine/index.ts';
import {useAppStore} from '../store/appStore.ts';
import {EndingView} from './EndingView.tsx';
import {GameWorkspace} from './GameWorkspace.tsx';
import {LobbyScreen, type LobbyAdapter} from './LobbyScreen.tsx';
import {ResultsView} from './ResultsView.tsx';

const RouterSafeExitHandler: React.FC<{onNavigateRef: React.MutableRefObject<() => void>}> = ({
  onNavigateRef,
}) => {
  const navigate = useNavigate();
  useEffect(() => {
    onNavigateRef.current = () => navigate('/');
  }, [navigate, onNavigateRef]);
  return null;
};

export const LocalGameScreen: React.FC = () => {
  const inRouter = useInRouterContext();
  const exitActionRef = React.useRef<() => void>(() => {
    window.location.assign('/');
  });

  const {
    localLobby,
    localGame,
    actionError,
    clearActionError,
    updateLocalLobbySettings,
    addLocalLobbyPlayer,
    removeLocalLobbyPlayer,
    renameLocalLobbyPlayer,
    setLocalLobbyTurnOrder,
    startLocalGameFromLobby,
    resetLocalLobby,
    localPlayMove,
    localPass,
    localExchange,
    localPause,
    localResume,
    localUndo,
    localSkipTurn,
    localAdjustScore,
    localBeginEnding,
    localCancelEnding,
    localSetLeftovers,
    localFinalize,
    localSetRack,
    localHostSetRack,
    localReorderRack,
    localRematch,
    clearLocalGame,
  } = useAppStore();

  const [unlockedTurnRef, setUnlockedTurnRef] = useState<{
    startEv: GameEvent | undefined;
    turnNumber: number;
    turnIndex: number;
  } | null>(null);

  const singleAdapter: LobbyAdapter = useMemo(
    () => ({
      mode: 'single',
      me: {memberId: 'local', role: 'player', isHost: true},
      members: [],
      localPlayers: localLobby.lobbySettings.localPlayers ?? [],
      lobbySettings: localLobby.lobbySettings,
      actionError,
      onClearError: clearActionError,
      onUpdateSettings: (patch) =>
        updateLocalLobbySettings({
          ...(patch.tileSet ? {tileSet: patch.tileSet} : {}),
          timer: patch.timer,
          scorelessTurnLimit: patch.scorelessTurnLimit,
          distributionMode: patch.distributionMode,
          ...(patch.trackTiles !== undefined ? {trackTiles: patch.trackTiles} : {}),
        }),
      onAddLocalPlayer: (name) => addLocalLobbyPlayer(name),
      onRemoveLocalPlayer: (playerId) => removeLocalLobbyPlayer(playerId),
      onRenameLocalPlayer: (playerId, name) => renameLocalLobbyPlayer(playerId, name),
      onSetTurnOrder: (playerIds) => setLocalLobbyTurnOrder(playerIds),
      onStartGame: () => {
        setUnlockedTurnRef(null);
        startLocalGameFromLobby();
      },
      onExitLobby: () => exitActionRef.current(),
      onResetLobby: resetLocalLobby,
    }),
    [
      localLobby.lobbySettings,
      actionError,
      clearActionError,
      updateLocalLobbySettings,
      addLocalLobbyPlayer,
      removeLocalLobbyPlayer,
      renameLocalLobbyPlayer,
      setLocalLobbyTurnOrder,
      startLocalGameFromLobby,
      resetLocalLobby,
    ],
  );

  if (localGame) {
    if (localGame.status === 'ending') {
      return (
        <EndingView
          game={localGame}
          isHost
          actionError={actionError}
          onClearError={clearActionError}
          onSetLeftovers={(pid, syms) => localSetLeftovers(pid, syms)}
          onCancelEnding={localCancelEnding}
          onFinalize={localFinalize}
        />
      );
    }
    if (localGame.status === 'finished') {
      return (
        <ResultsView game={localGame} isHost onRematch={localRematch} onExit={clearLocalGame} />
      );
    }
    const isStrictLocal = isStrictRackMode(localGame.settings.distributionMode);
    const currentTurnUnlocked = Boolean(
      unlockedTurnRef &&
      unlockedTurnRef.startEv === localGame.events[0] &&
      unlockedTurnRef.turnNumber === localGame.turnNumber &&
      unlockedTurnRef.turnIndex === localGame.turnIndex,
    );
    const rackLocked = isStrictLocal && !currentTurnUnlocked;

    return (
      <div className="h-full min-h-0 flex flex-col overflow-hidden">
        <GameWorkspace
          game={localGame}
          myRole="player"
          isHost
          clockOffsetMs={0}
          localMode
          rackLocked={rackLocked}
          onResetLocalGame={clearLocalGame}
          onRevealRack={() =>
            setUnlockedTurnRef({
              startEv: localGame.events[0],
              turnNumber: localGame.turnNumber,
              turnIndex: localGame.turnIndex,
            })
          }
          onLockRack={() => setUnlockedTurnRef(null)}
          onSubmitMove={(tiles) => localPlayMove(tiles)}
          onPass={localPass}
          onExchange={(tileCount, symbols) => localExchange(tileCount, symbols)}
          onPause={localPause}
          onResume={localResume}
          onUndo={localUndo}
          onSkipTurn={localSkipTurn}
          onAdjustScore={(pid, delta, reason) => localAdjustScore(pid, delta, reason)}
          onEndGame={(declaredBy) => localBeginEnding(declaredBy)}
          onSetRack={(symbols) => {
            const activePlayer = localGame?.players[localGame.turnIndex];
            if (activePlayer) localSetRack(activePlayer.id, symbols);
          }}
          onReorderRack={(symbols) => {
            const activePlayer = localGame?.players[localGame.turnIndex];
            if (activePlayer) localReorderRack(activePlayer.id, symbols);
          }}
          onHostSetRack={(playerId, symbols) => localHostSetRack(playerId, symbols)}
        />
      </div>
    );
  }

  return (
    <>
      {inRouter && <RouterSafeExitHandler onNavigateRef={exitActionRef} />}
      <LobbyScreen adapter={singleAdapter} />
    </>
  );
};
