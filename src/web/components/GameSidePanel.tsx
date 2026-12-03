import React from 'react';
import {Link} from 'react-router-dom';
import {Menu, X} from 'lucide-react';
import {STRINGS} from '../strings.ts';
import {useAppStore} from '../store/appStore.ts';
import {PWAInstallButton} from './PWAInstallButton.tsx';

const STRIP_BTN =
  'flex h-10 w-10 items-center justify-center rounded-xl cursor-pointer';
const STRIP_IDLE = 'bg-white text-slate-900 hover:bg-slate-100';
const STRIP_ON = 'bg-emerald-800 text-white hover:bg-emerald-700';
const LINK = 'rounded-lg px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100';

export const GameSidePanel: React.FC = () => {
  const panelOpen = useAppStore((s) => s.sidePanelOpen);
  const setPanelOpen = useAppStore((s) => s.setSidePanelOpen);
  const close = () => setPanelOpen(false);

  return (
    <>
      <div
        role="toolbar"
        aria-label="Game controls"
        className="fixed end-1 top-1 z-50"
      >
        <button
          type="button"
          onClick={() => setPanelOpen(!panelOpen)}
          aria-pressed={panelOpen}
          aria-label={panelOpen ? 'Close side panel' : 'Open side panel'}
          title="Menu"
          className={`${STRIP_BTN} ${panelOpen ? STRIP_ON : STRIP_IDLE}`}
        >
          <Menu className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {panelOpen && (
        <aside
          aria-label="Side panel"
          className="fixed inset-y-0 end-0 z-40 flex w-64 max-w-[80vw] flex-col gap-4 border-s-2 border-slate-700 bg-white p-4 pe-16 shadow-2xl"
        >
          <div className="flex items-center justify-between">
            <span className="font-display text-lg font-bold text-slate-900">
              {STRINGS.appName}
            </span>
          </div>

          <nav aria-label="Main navigation" className="flex flex-col gap-1">
            <Link to="/" onClick={close} className={LINK}>
              {STRINGS.nav.home}
            </Link>
            <Link to="/single" onClick={close} className={LINK}>
              {STRINGS.nav.localPlay}
            </Link>
            <Link to="/tilesets" onClick={close} className={LINK}>
              {STRINGS.nav.tileSets}
            </Link>
          </nav>

          <PWAInstallButton />
        </aside>
      )}
    </>
  );
};
