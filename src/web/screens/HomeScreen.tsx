import React, {useEffect, useRef, useState} from 'react';
import {Link, useNavigate, useSearchParams} from 'react-router-dom';
import {
  ArrowRight,
  BookOpen,
  DoorOpen,
  Wifi,
  Film,
  Layers,
  Smartphone,
  Gamepad2,
  Users,
} from 'lucide-react';
import {PWAInstallButton} from '../components/PWAInstallButton.tsx';
import {loadRoomSession} from '../ownerKey.ts';
import {useAppStore} from '../store/appStore.ts';
import {STRINGS} from '../strings.ts';
import {DictionariesScreen} from './DictionariesScreen.tsx';
import {ReplayHistoryCard} from './ReplayHistoryCard.tsx';
import {TileSetsLibraryScreen} from './TileSetsScreen.tsx';

export type HomeScreenCardId = 'play' | 'join' | 'tilesets' | 'dictionaries' | 'replay';

const CARD_INDEX_MAP: Record<HomeScreenCardId, number> = {
  play: 0,
  join: 1,
  tilesets: 2,
  dictionaries: 3,
  replay: 4,
};

interface HomeScreenProps {
  prefillCode?: string;
  initialCard?: HomeScreenCardId;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({prefillCode = '', initialCard = 'play'}) => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const {localGame, createRoom, joinRoom, actionError, clearActionError} = useAppStore();
  const hasActiveLocalGame = Boolean(localGame && localGame.status !== 'finished');
  const singleDeviceLabel =
    hasActiveLocalGame && localGame
      ? STRINGS.home.offlineRejoinAction(localGame.players.length, localGame.turnNumber)
      : STRINGS.home.offlineAction;

  const [createName, setCreateName] = useState('');
  const [playingToo, setPlayingToo] = useState(false);
  const [creating, setCreating] = useState(false);

  const [joinCode, setJoinCode] = useState(prefillCode.toUpperCase());
  const [joinName, setJoinName] = useState('');
  const [joinRole, setJoinRole] = useState<'player' | 'spectator'>('player');
  const [joining, setJoining] = useState(false);

  const targetFromUrl = searchParams.get('card') as HomeScreenCardId | null;
  const effectiveInitialCard = targetFromUrl || initialCard;

  const [activeCardIndex, setActiveCardIndex] = useState(CARD_INDEX_MAP[effectiveInitialCard] ?? 0);
  const [prevInitialCard, setPrevInitialCard] = useState(effectiveInitialCard);
  if (prevInitialCard !== effectiveInitialCard) {
    setPrevInitialCard(effectiveInitialCard);
    setActiveCardIndex(CARD_INDEX_MAP[effectiveInitialCard] ?? 0);
  }

  const carouselRef = useRef<HTMLDivElement>(null);

  const storedSession = loadRoomSession();

  const scrollToIndex = (idx: number) => {
    if (!carouselRef.current) return;
    const cardWidth = carouselRef.current.clientWidth;
    carouselRef.current.scrollTo({left: cardWidth * idx, behavior: 'smooth'});
    setActiveCardIndex(idx);
  };

  useEffect(() => {
    const targetIdx = CARD_INDEX_MAP[effectiveInitialCard] ?? 0;
    if (carouselRef.current && targetIdx > 0) {
      const cardWidth = carouselRef.current.clientWidth;
      carouselRef.current.scrollTo({left: cardWidth * targetIdx, behavior: 'smooth'});
    }
  }, [effectiveInitialCard]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createName.trim()) return;
    setCreating(true);
    clearActionError();
    const res = await createRoom(createName.trim(), playingToo);
    setCreating(false);
    if (res.ok && res.data) {
      navigate(`/r/${res.data.roomCode}`);
    }
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinCode.trim() || !joinName.trim()) return;
    setJoining(true);
    clearActionError();
    const res = await joinRoom(joinCode.trim().toUpperCase(), joinName.trim(), joinRole);
    setJoining(false);
    if (res.ok && res.data) {
      navigate(`/r/${res.data.roomCode}`);
    }
  };

  const tileLetters = [
    {char: 'S', pts: 1},
    {char: 'C', pts: 3},
    {char: 'R', pts: 1},
    {char: 'A', pts: 1},
    {char: 'B', pts: 3},
    {char: 'B', pts: 3},
    {char: 'L', pts: 1},
    {char: 'E', pts: 1},
  ];

  const navItems = [
    {id: 'play', label: STRINGS.home.navGridPlay, icon: Gamepad2},
    {id: 'join', label: STRINGS.home.navGridJoin, icon: DoorOpen},
    {id: 'tilesets', label: STRINGS.home.navGridTileSets, icon: Layers},
    {id: 'dictionaries', label: STRINGS.home.navGridDictionaries, icon: BookOpen},
    {id: 'replay', label: STRINGS.home.navGridReplays, icon: Film},
  ];

  return (
    <div className="h-full w-full overflow-hidden flex flex-col bg-amber-100 text-[#f4ebd0] p-3 sm:p-4 lg:p-5 select-none">
      {/* Top Header: Wooden Tile Rack Branding + Rejoin + PWA Install */}
      <header className="shrink-0 flex items-center justify-between pb-2.5 border-b border-[#4d3320]">
        <div className="flex items-center gap-1 sm:gap-1.5">
          {tileLetters.map((t, i) => (
            <div
              key={i}
              className="flex h-7 w-7 sm:h-8 sm:w-8 items-center justify-center rounded bg-[#f3e4c0] text-[#24170f] font-display font-black text-xs sm:text-sm border-2 border-[#bfa27a] shadow-[0_2px_4px_rgba(0,0,0,0.4)] relative"
            >
              {t.char}
              <span className="absolute bottom-0.5 right-0.5 text-[8px] font-mono text-[#5c3e24] font-bold leading-none">
                {t.pts}
              </span>
            </div>
          ))}
          <span className="hidden sm:inline-block ms-2 rounded px-2 py-0.5 text-[11px] font-bold bg-emerald-950/80 text-emerald-200 border border-emerald-700/60">
            Live Scorer
          </span>
        </div>

        <div className="flex items-center gap-2">
          {storedSession && (
            <button
              type="button"
              onClick={() => navigate(`/r/${storedSession.roomCode}`)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-600 bg-emerald-800 px-2.5 py-1 text-xs font-bold text-white hover:bg-emerald-700 shadow-sm cursor-pointer whitespace-nowrap animate-pulse"
            >
              <DoorOpen className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Rejoin ({storedSession.roomCode})</span>
            </button>
          )}
          <PWAInstallButton />
        </div>
      </header>

      {actionError && (
        <div
          role="alert"
          className="my-1.5 flex items-center justify-between rounded-xl border border-red-500/50 bg-red-950/90 px-3 py-1.5 text-xs font-medium text-red-200 shrink-0"
        >
          <span>{actionError}</span>
          <button
            type="button"
            onClick={clearActionError}
            className="rounded border border-red-500 bg-red-900 px-2 py-0.5 text-[11px] font-semibold text-white cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Stage (Zero Scroll: Swipeable Cards on Mobile, 4-Column Grid on Desktop) */}
      <main className="flex-1 min-h-0 flex flex-col justify-center py-2 relative overflow-hidden">
        <div
          ref={carouselRef}
          onScroll={(e) => {
            const target = e.currentTarget;
            if (target.clientWidth > 0) {
              const idx = Math.round(target.scrollLeft / target.clientWidth);
              if (idx !== activeCardIndex && idx >= 0 && idx <= 4) {
                setActiveCardIndex(idx);
              }
            }
          }}
          className="flex-1 min-h-0 flex lg:grid lg:grid-cols-5 gap-3 sm:gap-4 overflow-x-auto lg:overflow-visible snap-x snap-mandatory scrollbar-none items-stretch"
        >
          {/* Card 1: Play & Host (Multi-Device + Single-Device launcher) */}
          <section
            aria-label={STRINGS.home.createTitle}
            className="w-full shrink-0 lg:w-auto snap-start h-full min-h-0 flex flex-col justify-between overflow-hidden rounded-2xl border-2 border-[#5c3e27] bg-[#382518]/95 p-3.5 sm:p-4 text-[#f4ebd0] shadow-xl"
          >
            <div className="shrink-0 flex items-center justify-between pb-2 border-b border-[#4d3320]">
              <div className="flex items-center gap-2">
                <Gamepad2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                <h2 className="font-display text-sm sm:text-base font-bold text-white">
                  {STRINGS.home.createTitle}
                </h2>
              </div>
              <span className="text-[10px] font-mono text-[#a89078] uppercase tracking-wider font-bold">
                Multi-Device
              </span>
            </div>

            <div className="flex-1 min-h-0 flex flex-col justify-between py-2 gap-2">
              <form onSubmit={handleCreate} id="create-room-form" className="flex flex-col gap-2.5">
                <label className="block text-xs font-semibold text-[#e0d0b8]">
                  {STRINGS.home.yourName}
                  <input
                    type="text"
                    required
                    maxLength={24}
                    value={createName}
                    onChange={(e) => setCreateName(e.target.value)}
                    placeholder="e.g. Host Tablet"
                    className="mt-1 w-full min-h-[38px] rounded-xl bg-amber-100 px-3 text-xs text-slate-900 placeholder-[#88705c] focus:border-emerald-500 focus:outline-none shadow-[inset_0_2px_4px_rgba(0,0,0,0.25)]"
                  />
                </label>

                <label className="flex items-center gap-2 text-xs text-[#e0d0b8] cursor-pointer select-none py-0.5">
                  <input
                    type="checkbox"
                    checked={playingToo}
                    onChange={(e) => setPlayingToo(e.target.checked)}
                    className="h-4 w-4 rounded border-[#5c3e27] bg-[#1a110a] accent-emerald-600"
                  />
                  <span>{STRINGS.home.playingToo}</span>
                </label>
              </form>

              {/* Single-Device Pass & Play launcher button */}
              <div className="pt-2 border-t border-[#4d3320]/70 flex flex-col gap-1.5">
                <Link
                  to="/single"
                  aria-label={singleDeviceLabel}
                  className="flex items-center justify-between rounded-xl border border-emerald-600 bg-emerald-800 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 transition-colors disabled:opacity-50 cursor-pointer text-left group"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Smartphone className="w-4 h-4 text-white shrink-0" aria-hidden="true" />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-white truncate">
                        {STRINGS.home.offlineTitle}
                      </div>
                      <div
                        className={`text-[10px] truncate ${
                          hasActiveLocalGame ? 'font-semibold text-amber-300' : 'text-white'
                        }`}
                      >
                        {singleDeviceLabel}
                      </div>
                    </div>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-emerald-200 group-hover:text-emerald-400 shrink-0" />
                </Link>
              </div>
            </div>

            <button
              type="submit"
              form="create-room-form"
              disabled={creating}
              className="flex items-center justify-between rounded-xl border border-emerald-600 bg-emerald-800 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 transition-colors disabled:opacity-50 cursor-pointer group"

            >
            <div className="flex items-center text-sm gap-2.5 min-w-0">
              <Wifi className="w-4 h-4 text-white shrink-0" aria-hidden="true" />
              {creating ? 'Creating…' : STRINGS.home.createAction}
            </div>
            </button>
          </section>

          {/* Card 2: Join Room */}
          <section
            aria-label={STRINGS.home.joinTitle}
            className="w-full shrink-0 lg:w-auto snap-start h-full min-h-0 flex flex-col justify-between overflow-hidden rounded-2xl border-2 border-[#5c3e27] bg-[#382518]/95 p-3.5 sm:p-4 text-[#f4ebd0] shadow-xl"
          >
            <div className="shrink-0 flex items-center justify-between pb-2 border-b border-[#4d3320]">
              <div className="flex items-center gap-2">
                <DoorOpen className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                <h2 className="font-display text-sm sm:text-base font-bold text-white">
                  {STRINGS.home.joinTitle}
                </h2>
              </div>
              <span className="text-[10px] font-mono text-[#a89078] uppercase tracking-wider font-bold">
                Multi-Device
              </span>
            </div>

            <form
              onSubmit={handleJoin}
              id="join-room-form"
              className="flex-1 min-h-0 flex flex-col justify-between py-2 gap-2"
            >
              <div className="flex flex-col gap-2.5">
                <label className="block text-xs font-semibold text-[#e0d0b8]">
                  {STRINGS.home.roomCode}
                  <input
                    type="text"
                    required
                    maxLength={5}
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                    placeholder="ABCDE"
                    className="mt-1 w-full min-h-[38px] rounded-xl bg-amber-100 shadow-[inset_0_2px_4px_rgba(0,0,0,0.25)] text-slate-900 px-3 font-mono text-sm tracking-widest uppercase placeholder-[#88705c] focus:border-emerald-500 focus:outline-none"
                  />
                </label>

                <label className="block text-xs font-semibold text-[#e0d0b8]">
                  {STRINGS.home.yourName}
                  <input
                    type="text"
                    required
                    maxLength={24}
                    value={joinName}
                    onChange={(e) => setJoinName(e.target.value)}
                    placeholder="e.g. Maya"
                    className="mt-1 w-full min-h-[38px] rounded-xl bg-amber-100 shadow-[inset_0_2px_4px_rgba(0,0,0,0.25)] px-3 text-xs text-slate-900 placeholder-[#88705c] focus:border-emerald-500 focus:outline-none"
                  />
                </label>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#a89078] mb-1">
                  Join Role
                </label>
                <div className="grid grid-cols-2 gap-1 rounded-xl bg-amber-100 shadow-[inset_0_2px_4px_rgba(0,0,0,0.25)] p-1">
                  <button
                    type="button"
                    onClick={() => setJoinRole('player')}
                    className={`min-h-[32px] rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                      joinRole === 'player'
                        ? 'bg-emerald-800 text-white shadow-xs'
                        : 'text-[#a89078] hover:text-white'
                    }`}
                  >
                    {STRINGS.home.joinAsPlayer}
                  </button>
                  <button
                    type="button"
                    onClick={() => setJoinRole('spectator')}
                    className={`min-h-[32px] rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                      joinRole === 'spectator'
                        ? 'bg-emerald-800 text-white shadow-xs'
                        : 'text-[#a89078] hover:text-white'
                    }`}
                  >
                    {STRINGS.home.joinAsSpectator}
                  </button>
                </div>
              </div>
            </form>

            <button
              type="submit"
              form="join-room-form"
              disabled={joining}
              className="w-full min-h-[38px] rounded-xl border border-emerald-600 bg-emerald-800 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 transition-colors disabled:opacity-50 cursor-pointer shadow-md shrink-0"
            >
              {joining ? 'Joining…' : STRINGS.home.joinAction}
            </button>
          </section>

          {/* Card 3: Tile Sets Library (Self-contained scroll-free card) */}
          <div className="w-full shrink-0 lg:w-auto snap-start h-full min-h-0">
            <TileSetsLibraryScreen />
          </div>

          {/* Card 4: Dictionaries (Self-contained scroll-free card) */}
          <div className="w-full shrink-0 lg:w-auto snap-start h-full min-h-0">
            <DictionariesScreen />
          </div>

          {/* Card 5: Replays (Self-contained scroll-free card) */}
          <div className="w-full shrink-0 lg:w-auto snap-start h-full min-h-0">
            <ReplayHistoryCard />
          </div>
        </div>
      </main>

      {/* Bottom Icon-Grid Nav: 4 tactile wooden tiles (Hidden on desktop lg:hidden as cards are side-by-side) */}
      <nav
        aria-label="Home navigation"
        className="lg:hidden shrink-0 grid grid-cols-5 gap-1.5 pt-2 border-t border-[#4d3320]"
      >
        {navItems.map((item, idx) => {
          const Icon = item.icon;
          const isActive = activeCardIndex === idx;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => scrollToIndex(idx)}
              className={`flex flex-col items-center justify-center py-1.5 px-1 rounded-xl border transition-all cursor-pointer ${
                isActive
                  ? ' border-[#5c3e27] bg-[#1a110a] text-white shadow-md'
                  : 'border-amber-300 bg-amber-100 text-amber-900 hover:text-[#f4ebd0] hover:bg-[#382518]/95'
              }`}
              aria-label={item.label}
              aria-current={isActive ? 'page' : undefined}
            >
              <Icon className="w-6 h-6 mb-0.5 mt-1" aria-hidden="true" />
              <span className="text-[10px] font-semibold tracking-tight truncate max-w-full">
                {item.label}
              </span>
            </button>
          );
        })}
      </nav>
    </div>
  );
};
