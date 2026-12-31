import React, {useEffect, useMemo, useState} from 'react';
import {useInRouterContext, useNavigate} from 'react-router-dom';
import {
  BUILTIN_WESPA_DICTIONARY_ID,
  isStrictRackMode,
  normalizeChallengeSettings,
} from '../../engine/index.ts';
import {getCachedDictionaryWords, loadDictionaryWordsForLocalJudge} from '../dictionaryStore.ts';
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
    localRaiseChallenge,
    localResolveManualChallenge,
    localPause,
    localResume,
    localUndo,
    localSkipTurn,
    localAdjustScore,
    localAdjustTime,
    localAdjustMove,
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
    startSeq: number | undefined;
    startAtMs: number | undefined;
    turnNumber: number;
    turnIndex: number;
  } | null>(null);

  const activeDictId = useMemo(() => {
    const rawChallenge = localGame?.settings.challenge ?? localLobby.lobbySettings.challenge;
    if (!rawChallenge) return null;
    const cfg = normalizeChallengeSettings(rawChallenge);
    if (cfg.judgeMode !== 'dictionary') return null;
    return cfg.dictionaryId ?? BUILTIN_WESPA_DICTIONARY_ID;
  }, [localGame?.settings.challenge, localLobby.lobbySettings.challenge]);

  useEffect(() => {
    if (!activeDictId) return;
    void loadDictionaryWordsForLocalJudge(activeDictId).catch(() => {});
  }, [activeDictId]);

  const localStatus = localGame?.status;
  const localTimerMode = localGame?.settings.timer.mode;
  const localMaxOvertimeSeconds = localGame?.settings.timer.maxOvertimeSeconds ?? 0;

  useEffect(() => {
    if (localStatus !== 'in_progress') return;
    if (!localTimerMode || localTimerMode === 'none' || localMaxOvertimeSeconds <= 0) return;
    const interval = setInterval(() => {
      useAppStore.getState().checkLocalOvertimeForfeit();
    }, 500);
    return () => clearInterval(interval);
  }, [localStatus, localTimerMode, localMaxOvertimeSeconds]);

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
          overtimeWarning: patch.overtimeWarning,
          distributionMode: patch.distributionMode,
          ...(patch.trackTiles !== undefined ? {trackTiles: patch.trackTiles} : {}),
          ...(patch.challenge !== undefined ? {challenge: patch.challenge} : {}),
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
          localMode
          actionError={actionError}
          onClearError={clearActionError}
          onSetLeftovers={(pid, syms) => localSetLeftovers(pid, syms)}
          onCancelEnding={localCancelEnding}
          onFinalize={localFinalize}
          onRaiseChallenge={(targetSeq, challengerId, wordIndices) =>
            localRaiseChallenge(targetSeq, challengerId, wordIndices)
          }
          onResolveManualChallenge={(valid, wordValids) =>
            localResolveManualChallenge(valid, wordValids)
          }
        />
      );
    }
    if (localGame.status === 'finished') {
      return (
        <ResultsView
          game={localGame}
          isHost
          actionError={actionError}
          onClearError={clearActionError}
          onRematch={() => {
            setUnlockedTurnRef(null);
            localRematch();
          }}
          onBackToLobby={() => {
            setUnlockedTurnRef(null);
            clearLocalGame();
          }}
        />
      );
    }
    const isStrictLocal = isStrictRackMode(localGame.settings.distributionMode);
    const startEv = localGame.events[0];
    const currentTurnUnlocked = Boolean(
      unlockedTurnRef &&
      unlockedTurnRef.startSeq === startEv?.seq &&
      unlockedTurnRef.startAtMs === startEv?.atMs &&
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
          onRevealRack={() =>
            setUnlockedTurnRef({
              startSeq: startEv?.seq,
              startAtMs: startEv?.atMs,
              turnNumber: localGame.turnNumber,
              turnIndex: localGame.turnIndex,
            })
          }
          onLockRack={() => setUnlockedTurnRef(null)}
          onSubmitMove={(tiles) => {
            const cfg = localGame.settings.challenge
              ? normalizeChallengeSettings(localGame.settings.challenge)
              : null;
            const dictId =
              cfg?.judgeMode === 'dictionary' && cfg.strictReject
                ? (cfg.dictionaryId ?? BUILTIN_WESPA_DICTIONARY_ID)
                : null;
            if (dictId && !getCachedDictionaryWords(dictId)) {
              void loadDictionaryWordsForLocalJudge(dictId)
                .catch(() => null)
                .finally(() => {
                  localPlayMove(tiles);
                });
              return;
            }
            localPlayMove(tiles);
          }}
          onPass={localPass}
          onExchange={(tileCount, symbols) => localExchange(tileCount, symbols)}
          onRaiseChallenge={(targetSeq, challengerId, wordIndices) =>
            localRaiseChallenge(targetSeq, challengerId, wordIndices)
          }
          onResolveManualChallenge={(valid, wordValids) =>
            localResolveManualChallenge(valid, wordValids)
          }
          onPause={localPause}
          onResume={localResume}
          onUndo={localUndo}
          onSkipTurn={localSkipTurn}
          onAdjustScore={(pid, delta, reason) => localAdjustScore(pid, delta, reason)}
          onAdjustTime={(pid, secs) => localAdjustTime(pid, secs)}
          onAdjustMove={(seq, tiles) => localAdjustMove(seq, tiles)}
          onEndGame={(declaredBy) => localBeginEnding(declaredBy)}
          onSetRack={(symbols, playerId) => {
            const targetId = playerId ?? localGame?.players[localGame.turnIndex]?.id;
            if (targetId) localSetRack(targetId, symbols);
          }}
          onReorderRack={(symbols, playerId) => {
            const targetId = playerId ?? localGame?.players[localGame.turnIndex]?.id;
            if (targetId) localReorderRack(targetId, symbols);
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
