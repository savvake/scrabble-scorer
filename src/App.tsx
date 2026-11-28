import {BrowserRouter, Navigate, Route, Routes} from 'react-router-dom';
import PreviewPlayer from './web/screens/preview.tsx';
import PreviewBigScreen from './web/screens/preview2.tsx';
import {TopBar} from './web/components/TopBar.tsx';
import {HomeScreen} from './web/screens/HomeScreen.tsx';
import {LocalGameScreen} from './web/screens/LocalGameScreen.tsx';
import {RoomScreen} from './web/screens/RoomScreen.tsx';
import {TileSetEditorScreen, TileSetsLibraryScreen} from './web/screens/TileSetsScreen.tsx';

export default function App() {
  return (
    <BrowserRouter>
      <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
        <TopBar />
        <div className="flex-1">
          <Routes>
            <Route path="/" element={<HomeScreen />} />
            <Route path="/r/:code" element={<RoomScreen />} />
            <Route path="/local" element={<LocalGameScreen />} />
            <Route path="/tilesets" element={<TileSetsLibraryScreen />} />
            <Route path="/tilesets/new" element={<TileSetEditorScreen />} />
            <Route path="/tilesets/:id" element={<TileSetEditorScreen />} />
            <Route path="/preview" element={<PreviewPlayer />} />
            <Route path="/preview2" element={<PreviewBigScreen />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </div>
      </div>
    </BrowserRouter>
  );
}
