import React, {useEffect} from 'react';
import {BrowserRouter, Navigate, Route, Routes, useLocation} from 'react-router-dom';
import PreviewPlayer from './web/screens/preview.tsx';
import PreviewBigScreen from './web/screens/preview2.tsx';
import {TopBar} from './web/components/TopBar.tsx';
import {HomeScreen} from './web/screens/HomeScreen.tsx';
import {LocalGameScreen} from './web/screens/LocalGameScreen.tsx';
import {RoomScreen} from './web/screens/RoomScreen.tsx';
import {DictionariesScreen} from './web/screens/DictionariesScreen.tsx';
import {TileSetEditorScreen, TileSetsLibraryScreen} from './web/screens/TileSetsScreen.tsx';
import {loadBuiltInWespaWords} from './web/dictionaryStore.ts';
import {useAppStore} from './web/store/appStore.ts';

function AppShell() {
  const location = useLocation();
  const localGame = useAppStore((s) => s.localGame);
  const room = useAppStore((s) => s.room);

  const isLocalActive =
    (location.pathname.startsWith('/single') || location.pathname.startsWith('/local')) &&
    Boolean(localGame && (localGame.status === 'in_progress' || localGame.status === 'paused'));
  const isRoomActive =
    location.pathname.startsWith('/r/') &&
    Boolean(room?.game && (room.game.status === 'in_progress' || room.game.status === 'paused'));
  const isPreview = location.pathname === '/preview' || location.pathname === '/preview2';

  const isInGame = isLocalActive || isRoomActive;
  const lockViewport = isInGame || isPreview;

  return (
    <div
      className={
        lockViewport
          ? `h-dvh overflow-hidden flex flex-col bg-slate-50 text-slate-900 ${
              isInGame ? 'game-mode' : ''
            }`
          : 'min-h-dvh flex flex-col bg-slate-50 text-slate-900'
      }
    >
      <TopBar hidden={isInGame} />
      <div
        className={
          lockViewport ? 'flex-1 min-h-0 flex flex-col overflow-hidden' : 'flex-1 flex flex-col'
        }
      >
        <Routes>
          <Route path="/" element={<HomeScreen />} />
          <Route path="/r/:code" element={<RoomScreen />} />
          <Route path="/single" element={<LocalGameScreen />} />
          <Route path="/local" element={<LocalGameScreen />} />
          <Route path="/tilesets" element={<TileSetsLibraryScreen />} />
          <Route path="/tilesets/new" element={<TileSetEditorScreen />} />
          <Route path="/tilesets/:id" element={<TileSetEditorScreen />} />
          <Route path="/dictionaries" element={<DictionariesScreen />} />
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
