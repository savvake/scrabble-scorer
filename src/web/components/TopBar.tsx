import React from 'react';
import {Link, useLocation} from 'react-router-dom';
import {STRINGS} from '../strings.ts';
import {PWAInstallButton} from './PWAInstallButton.tsx';

interface TopBarProps {
  hidden?: boolean;
}

export const TopBar: React.FC<TopBarProps> = ({hidden = false}) => {
  const location = useLocation();

  if (hidden) return null;

  const navLinkClass = (active: boolean) =>
    `whitespace-nowrap shrink-0 text-sm font-medium transition-colors pb-0.5 ${
      active
        ? 'text-emerald-900 border-b-2 border-emerald-800'
        : 'text-slate-600 hover:text-slate-900'
    }`;

  return (
    <header className="sticky top-0 z-50 shrink-0 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-3 sm:gap-8 sm:px-6 h-12 sm:h-14">
        <Link
          to="/"
          className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          {STRINGS.appName}
        </Link>

        <nav
          className="flex items-center gap-5 sm:gap-7 overflow-x-auto"
          aria-label="Main navigation"
        >
          <Link to="/" className={navLinkClass(location.pathname === '/')}>
            {STRINGS.nav.home}
          </Link>
          <Link
            to="/single"
            className={navLinkClass(
              location.pathname.startsWith('/single') || location.pathname.startsWith('/local'),
            )}
          >
            {STRINGS.nav.localPlay}
          </Link>
          <Link to="/tilesets" className={navLinkClass(location.pathname.startsWith('/tilesets'))}>
            {STRINGS.nav.tileSets}
          </Link>
          <Link
            to="/dictionaries"
            className={navLinkClass(location.pathname.startsWith('/dictionaries'))}
          >
            {STRINGS.nav.dictionaries}
          </Link>
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          <PWAInstallButton />
        </div>
      </div>
    </header>
  );
};
