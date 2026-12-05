import React, {useState} from 'react';
import {Link, useNavigate} from 'react-router-dom';
import {ArrowRight, BookOpen, Grid3X3, Smartphone, Users} from 'lucide-react';
import {loadRoomSession} from '../ownerKey.ts';
import {useAppStore} from '../store/appStore.ts';
import {STRINGS} from '../strings.ts';

interface HomeScreenProps {
  prefillCode?: string;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({prefillCode = ''}) => {
  const navigate = useNavigate();
  const {createRoom, joinRoom, actionError, clearActionError} = useAppStore();

  const [createName, setCreateName] = useState('');
  const [playingToo, setPlayingToo] = useState(false);
  const [creating, setCreating] = useState(false);

  const [joinCode, setJoinCode] = useState(prefillCode.toUpperCase());
  const [joinName, setJoinName] = useState('');
  const [joinRole, setJoinRole] = useState<'player' | 'spectator'>('player');
  const [joining, setJoining] = useState(false);

  const storedSession = loadRoomSession();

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

  return (
    <main className="mx-auto max-w-6xl px-4 sm:px-6 py-8 sm:py-12">
      {actionError && (
        <div
          role="alert"
          className="mb-6 flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
        >
          <span>{actionError}</span>
          <button
            type="button"
            onClick={clearActionError}
            className="rounded border border-red-400 bg-white px-2.5 py-1 text-xs font-semibold text-red-800 hover:bg-red-100 cursor-pointer ms-4"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Intro + Secondary Modes */}
        <section className="lg:col-span-5 flex flex-col gap-6">
          <div>
            <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-950 text-balance">
              {STRINGS.home.heroTitle}
            </h1>
            <p className="mt-3 text-base text-slate-600 leading-relaxed">
              {STRINGS.home.heroSubtitle}
            </p>
          </div>

          {storedSession && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 flex items-center justify-between gap-4">
              <div>
                <div className="text-xs font-semibold text-emerald-900">Active Room Session</div>
                <div className="text-sm text-slate-700 mt-0.5">
                  Rejoin room <strong className="font-mono">{storedSession.roomCode}</strong>
                </div>
              </div>
              <Link
                to={`/r/${storedSession.roomCode}`}
                className="inline-flex items-center gap-1.5 min-h-[44px] rounded-lg border border-emerald-950 bg-emerald-900 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 whitespace-nowrap"
              >
                Rejoin <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            </div>
          )}

          <div className="flex flex-col gap-4 border-t border-slate-200 pt-6">
            <div className="flex items-start gap-3.5">
              <div className="rounded-lg border border-slate-200 bg-white p-2.5 text-emerald-900 shrink-0">
                <Smartphone className="w-5 h-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="font-display text-base font-bold text-slate-900">
                  {STRINGS.home.offlineTitle}
                </h2>
                <p className="mt-1 text-sm text-slate-600">{STRINGS.home.offlineSubtitle}</p>
                <Link
                  to="/single"
                  className="mt-2.5 inline-flex items-center gap-1.5 min-h-[40px] rounded-lg border border-slate-500 bg-white px-3.5 text-sm font-semibold text-emerald-950 hover:bg-slate-100"
                >
                  {STRINGS.home.offlineAction}{' '}
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </div>
            </div>

            <div className="flex items-start gap-3.5 pt-2">
              <div className="rounded-lg border border-slate-200 bg-white p-2.5 text-emerald-900 shrink-0">
                <Grid3X3 className="w-5 h-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="font-display text-base font-bold text-slate-900">
                  {STRINGS.home.libraryTitle}
                </h2>
                <p className="mt-1 text-sm text-slate-600">{STRINGS.home.librarySubtitle}</p>
                <Link
                  to="/tilesets"
                  className="mt-2.5 inline-flex items-center gap-1.5 min-h-[40px] rounded-lg border border-slate-500 bg-white px-3.5 text-sm font-semibold text-emerald-950 hover:bg-slate-100"
                >
                  {STRINGS.home.libraryAction}{' '}
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </div>
            </div>

            <div className="flex items-start gap-3.5 pt-2">
              <div className="rounded-lg border border-slate-200 bg-white p-2.5 text-emerald-900 shrink-0">
                <BookOpen className="w-5 h-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="font-display text-base font-bold text-slate-900">
                  {STRINGS.home.dictionaryTitle}
                </h2>
                <p className="mt-1 text-sm text-slate-600">{STRINGS.home.dictionarySubtitle}</p>
                <Link
                  to="/dictionaries"
                  className="mt-2.5 inline-flex items-center gap-1.5 min-h-[40px] rounded-lg border border-slate-500 bg-white px-3.5 text-sm font-semibold text-emerald-950 hover:bg-slate-100"
                >
                  {STRINGS.home.dictionaryAction}{' '}
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* Right: Multi-Device Create & Join Cards */}
        <section className="lg:col-span-7 flex flex-col gap-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-display text-lg font-bold text-slate-900">
              {STRINGS.home.multiDeviceTitle}
            </h2>
            <p className="text-xs text-slate-600">{STRINGS.home.multiDeviceSubtitle}</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Create Room */}
            <form
              onSubmit={handleCreate}
              className="rounded-xl border border-slate-200 bg-white p-6 flex flex-col justify-between gap-5"
            >
              <div className="flex flex-col gap-4">
                <div className="flex items-center gap-2 text-slate-900">
                  <Users className="w-4 h-4 text-emerald-800" aria-hidden="true" />
                  <h2 className="font-display text-lg font-bold">{STRINGS.home.createTitle}</h2>
                </div>

                <label className="block text-sm font-medium text-slate-700">
                  {STRINGS.home.yourName}
                  <input
                    type="text"
                    required
                    maxLength={24}
                    value={createName}
                    onChange={(e) => setCreateName(e.target.value)}
                    placeholder="e.g. Host Laptop"
                    className="mt-1.5 w-full min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-emerald-800 focus:outline-none"
                  />
                </label>

                <label className="flex items-start gap-2.5 text-sm text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={playingToo}
                    onChange={(e) => setPlayingToo(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-emerald-800"
                  />
                  <span>{STRINGS.home.playingToo}</span>
                </label>
              </div>

              <button
                type="submit"
                disabled={creating}
                className="w-full min-h-[44px] rounded-lg border border-emerald-950 bg-emerald-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                {creating ? 'Creating…' : STRINGS.home.createAction}
              </button>
            </form>

            {/* Join Room */}
            <form
              onSubmit={handleJoin}
              className="rounded-xl border border-slate-200 bg-white p-6 flex flex-col justify-between gap-5"
            >
              <div className="flex flex-col gap-4">
                <h2 className="font-display text-lg font-bold text-slate-900">
                  {STRINGS.home.joinTitle}
                </h2>

                <label className="block text-sm font-medium text-slate-700">
                  {STRINGS.home.roomCode}
                  <input
                    type="text"
                    required
                    maxLength={5}
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                    placeholder="ABCDE"
                    className="mt-1.5 w-full min-h-[44px] rounded-lg border border-slate-300 px-3 font-mono text-base tracking-widest uppercase text-slate-900 focus:border-emerald-800 focus:outline-none"
                  />
                </label>

                <label className="block text-sm font-medium text-slate-700">
                  {STRINGS.home.yourName}
                  <input
                    type="text"
                    required
                    maxLength={24}
                    value={joinName}
                    onChange={(e) => setJoinName(e.target.value)}
                    placeholder="e.g. Maya"
                    className="mt-1.5 w-full min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-emerald-800 focus:outline-none"
                  />
                </label>

                <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-slate-300 bg-slate-100 p-1">
                  <button
                    type="button"
                    onClick={() => setJoinRole('player')}
                    className={`min-h-[40px] rounded-md text-base font-semibold transition-colors cursor-pointer ${
                      joinRole === 'player'
                        ? 'bg-emerald-700 text-white shadow-xs'
                        : 'border-transparent text-slate-700 hover:border-slate-300 hover:bg-slate-200/50'
                    }`}
                  >
                    {STRINGS.home.joinAsPlayer}
                  </button>
                  <button
                    type="button"
                    onClick={() => setJoinRole('spectator')}
                    className={`min-h-[40px] rounded-md text-base font-semibold transition-colors cursor-pointer border ${
                      joinRole === 'spectator'
                        ? 'bg-emerald-700 text-white shadow-xs'
                        : 'border-transparent text-slate-700 hover:border-slate-300 hover:bg-slate-200/50'
                    }`}
                  >
                    {STRINGS.home.joinAsSpectator}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={joining}
                className="w-full min-h-[44px] rounded-lg border border-slate-900 bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                {joining ? 'Joining…' : STRINGS.home.joinAction}
              </button>
            </form>
          </div>
        </section>
      </div>
    </main>
  );
};
