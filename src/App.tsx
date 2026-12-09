import React, {useEffect} from 'react';
import {BrowserRouter, Navigate, Route, Routes, useLocation} from 'react-router-dom';
import PreviewPlayer from './web/screens/preview.tsx';
import PreviewBigScreen from './web/screens/preview2.tsx';
import {GameSidePanel} from './web/components/GameSidePanel.tsx';
import {loadRoomSession} from './web/ownerKey.ts';
import {HomeScreen} from './web/screens/HomeScreen.tsx';
import {LocalGameScreen} from './web/screens/LocalGameScreen.tsx';
import {ReplayScreen} from './web/screens/ReplayScreen.tsx';
import {RoomScreen} from './web/screens/RoomScreen.tsx';
import {TileSetEditorScreen} from './web/screens/TileSetsScreen.tsx';
import {loadBuiltInWespaWords} from './web/dictionaryStore.ts';
import {useAppStore} from './web/store/appStore.ts';

export const SessionTrapGuard: React.FC<{children: React.ReactNode}> = ({children}) => {
  const localGame = useAppStore((s) => s.localGame);
  const room = useAppStore((s) => s.room);
  const storedSession = loadRoomSession();

  const activeRoomCode = room?.roomCode ?? storedSession?.roomCode ?? null;
  if (activeRoomCode) {
    return <Navigate to={`/r/${activeRoomCode.toUpperCase()}`} replace />;
  }

  if (localGame && localGame.status !== 'finished') {
    return <Navigate to="/single" replace />;
  }

  return <>{children}</>;
};

export function AppShell() {
  const location = useLocation();
  const localGame = useAppStore((s) => s.localGame);
  const room = useAppStore((s) => s.room);
  const kickedReason = useAppStore((s) => s.kickedReason);

  const isLocalRoute =
    location.pathname.startsWith('/single') || location.pathname.startsWith('/local');
  const isRoomRoute = location.pathname.startsWith('/r/');

  const isLocalPlay =
    isLocalRoute &&
    Boolean(localGame && (localGame.status === 'in_progress' || localGame.status === 'paused'));
  const isRoomPlay =
    isRoomRoute &&
    Boolean(room?.game && (room.game.status === 'in_progress' || room.game.status === 'paused'));

  const isLocalPanelActive =
    isLocalRoute && Boolean(localGame && localGame.status !== 'finished');
  const isRoomPanelActive =
    isRoomRoute && Boolean(room?.game && room.game.status !== 'finished');

  const isPlayGame = isLocalPlay || isRoomPlay;
  const showSidePanel = isLocalPanelActive || isRoomPanelActive;
  const isPreview = location.pathname === '/preview' || location.pathname === '/preview2';
  const isLobby =
    (isLocalRoute && !localGame) || (isRoomRoute && !room?.game && !kickedReason);
  const isHomeHub =
    location.pathname === '/' ||
    location.pathname === '/tilesets' ||
    location.pathname === '/dictionaries';
  const isReplay = location.pathname.startsWith('/replay');
  const lockViewport = isPlayGame || isPreview || isHomeHub || isLobby || isReplay;

  return (
    <div
      className={
        lockViewport
          ? `fixed inset-0 h-dvh overflow-hidden overscroll-none flex flex-col ${
              isLobby || isReplay ? 'bg-slate-50 text-slate-900' : 'bg-amber-100 text-[#f4ebd0]'
            } ${isPlayGame ? 'game-mode' : ''}`
          : 'min-h-dvh flex flex-col bg-slate-50 text-slate-900'
      }
    >
      {showSidePanel && <GameSidePanel />}
      <div
        className={
          lockViewport ? 'flex-1 min-h-0 flex flex-col overflow-hidden' : 'flex-1 flex flex-col'
        }
      >
        <Routes>
          <Route
            path="/"
            element={
              <SessionTrapGuard>
                <HomeScreen />
              </SessionTrapGuard>
            }
          />
          <Route path="/r/:code" element={<RoomScreen />} />
          <Route path="/single" element={<LocalGameScreen />} />
          <Route path="/local" element={<LocalGameScreen />} />
          <Route path="/replay" element={<ReplayScreen />} />
          <Route
            path="/tilesets"
            element={
              <SessionTrapGuard>
                <HomeScreen initialCard="tilesets" />
              </SessionTrapGuard>
            }
          />
          <Route
            path="/tilesets/new"
            element={
              <SessionTrapGuard>
                <TileSetEditorScreen />
              </SessionTrapGuard>
            }
          />
          <Route
            path="/tilesets/:id"
            element={
              <SessionTrapGuard>
                <TileSetEditorScreen />
              </SessionTrapGuard>
            }
          />
          <Route
            path="/dictionaries"
            element={
              <SessionTrapGuard>
                <HomeScreen initialCard="dictionaries" />
              </SessionTrapGuard>
            }
          />
          <Route path="/preview" element={<PreviewPlayer />} />
          <Route path="/preview2" element={<PreviewBigScreen />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </div>
    </div>
  );
}

export default function App() {
  useEffect(() => {
    void loadBuiltInWespaWords().catch(() => {});
  }, []);

  return (
    <BrowserRouter>
      <AppShell />
    </BrowserRouter>
  );
}
