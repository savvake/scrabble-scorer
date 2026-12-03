import React, {useState} from 'react';
import {Link, useLocation} from 'react-router-dom';
import {STRINGS} from '../strings.ts';
import {PWAInstallButton} from './PWAInstallButton.tsx';

interface TopBarProps {
  gameMode?: boolean;
  hidden?: boolean;
}

export const TopBar: React.FC<TopBarProps> = ({gameMode = false, hidden = false}) => {
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);

  const navLinkClass = (active: boolean) =>
    `whitespace-nowrap shrink-0 text-sm font-medium transition-colors pb-0.5 ${
      active
        ? 'text-emerald-900 border-b-2 border-emerald-800'
        : 'text-slate-600 hover:text-slate-900'
    }`;

  const header = (
    <header
      className="sticky top-0 z-50 shrink-0 border-b border-slate-200 bg-white/95 backdrop-blur-sm"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-3 sm:gap-8 sm:px-6 h-12 sm:h-14">
        <Link
          to="/"
          onClick={() => setMenuOpen(false)}
          className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          {STRINGS.appName}
        </Link>

        <nav className="flex items-center gap-5 sm:gap-7 overflow-x-auto" aria-label="Main navigation">
          <Link
            to="/"
            onClick={() => setMenuOpen(false)}
            className={navLinkClass(location.pathname === '/')}
          >
            {STRINGS.nav.home}
          </Link>
          <Link
            to="/single"
            onClick={() => setMenuOpen(false)}
            className={navLinkClass(
              location.pathname.startsWith('/single') || location.pathname.startsWith('/local'),
            )}
          >
            {STRINGS.nav.localPlay}
          </Link>
          <Link
            to="/tilesets"
            onClick={() => setMenuOpen(false)}
            className={navLinkClass(location.pathname.startsWith('/tilesets'))}
          >
            {STRINGS.nav.tileSets}
          </Link>
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          <PWAInstallButton />
        </div>
      </div>
    </header>
  );

  if (hidden) return null;
  if (!gameMode) return header;

  return (
    <>
      {/* Desktop: visible whenever it isn't hidden */}
      <div className="hidden sm:block">{header}</div>

      {/* Mobile menu toggle */}
      <button
        type="button"
        onClick={() => setMenuOpen(!menuOpen)}
        aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
        aria-expanded={menuOpen}
        className="sm:hidden fixed top-3 right-3 z-[60] grid h-10 w-10 place-items-center rounded-full border border-white/20 bg-slate-900/75 text-white shadow-lg backdrop-blur-md"
      >
        {menuOpen ? '✕' : '☰'}
      </button>

      {/* Mobile menu */}
      {menuOpen && (
        <div
          className="sm:hidden fixed inset-0 z-40 bg-black/20"
          onClick={() => setMenuOpen(false)}
        >
          {header}
        </div>
      )}
    </>
  );
};
