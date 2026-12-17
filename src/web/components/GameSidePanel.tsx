import React, {useEffect, useState} from 'react';
import {useInRouterContext, useLocation, useNavigate} from 'react-router-dom';
import {DoorOpen, LogOut, Settings, Volume2, VolumeX} from 'lucide-react';
import {STRINGS} from '../strings.ts';
import {useAppStore} from '../store/appStore.ts';
import {ConfirmDialog} from './ConfirmDialog.tsx';

const STRIP_BTN = 'flex h-10 w-10 items-center justify-center rounded-xl cursor-pointer';
const STRIP_IDLE = 'text-emerald-200 hover:bg-emerald-700';
const STRIP_ON = 'bg-emerald-800 text-white hover:bg-emerald-700';

const RouterSafeHooks: React.FC<{
  onRouteState: (pathname: string, goHome: () => void) => void;
}> = ({onRouteState}) => {
  const location = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    onRouteState(location.pathname, () => navigate('/', {replace: true}));
  }, [location.pathname, navigate, onRouteState]);
  return null;
};

export const GameSidePanel: React.FC = () => {
  const inRouter = useInRouterContext();
  const [pathname, setPathname] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname : '',
  );
  const goHomeRef = React.useRef<() => void>(() => {
    window.location.assign('/');
  });

  const handleRouteState = React.useCallback((nextPath: string, goHome: () => void) => {
    setPathname(nextPath);
    goHomeRef.current = goHome;
  }, []);

  const panelOpen = useAppStore((s) => s.sidePanelOpen);
  const setPanelOpen = useAppStore((s) => s.setSidePanelOpen);
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const setSoundEnabled = useAppStore((s) => s.setSoundEnabled);
  const room = useAppStore((s) => s.room);
  const localGame = useAppStore((s) => s.localGame);
  const sendIntent = useAppStore((s) => s.sendIntent);
  const leaveRoom = useAppStore((s) => s.leaveRoom);
  const clearLocalGame = useAppStore((s) => s.clearLocalGame);

  const [confirmAction, setConfirmAction] = useState<'exit_lobby' | 'leave_room' | null>(null);

  const isMulti =
    Boolean(room?.game) &&
    (inRouter ? pathname.startsWith('/r/') : !localGame || Boolean(room?.game));
  const isHost = isMulti ? Boolean(room?.me.isHost) : Boolean(localGame);

  const handleConfirm = async () => {
    const action = confirmAction;
    setConfirmAction(null);
    setPanelOpen(false);
    if (action === 'exit_lobby') {
      if (isMulti) {
        await sendIntent({type: 'BACK_TO_LOBBY'});
      } else {
        clearLocalGame();
      }
      return;
    }
    if (action === 'leave_room') {
      await leaveRoom();
      goHomeRef.current();
    }
  };

  return (
    <>
      {inRouter && <RouterSafeHooks onRouteState={handleRouteState} />}

      <div role="toolbar" aria-label="Game controls" className="fixed end-1 top-1.5 z-70">
        <button
          type="button"
          onClick={() => setPanelOpen(!panelOpen)}
          aria-pressed={panelOpen}
          aria-label={panelOpen ? STRINGS.sidePanel.closeLabel : STRINGS.sidePanel.openLabel}
          title="Menu"
          className={`${STRIP_BTN} ${panelOpen ? STRIP_ON : STRIP_IDLE}`}
        >
          <Settings className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {panelOpen && (
        <>
          <div
            aria-hidden="true"
            onClick={() => setPanelOpen(false)}
            className="fixed inset-0 z-60 bg-slate-900/25"
          />
          <aside
            aria-label="Side panel"
            className="fixed inset-y-0 end-0 z-60 flex w-72 max-w-[85vw] flex-col gap-5 border-s-2 border-slate-700 bg-white p-4 pt-5 text-slate-900 shadow-2xl"
          >
            <div className="flex items-center justify-between pe-12">
              <span className="font-display text-base font-bold text-slate-900">
                {STRINGS.appName}
              </span>
            </div>

            <section aria-label={STRINGS.sidePanel.settingsTitle} className="flex flex-col gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-500">
                <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                <h2>{STRINGS.sidePanel.settingsTitle}</h2>
              </div>

              <div className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
                <button
                  type="button"
                  onClick={() => setSoundEnabled(!soundEnabled)}
                  aria-pressed={soundEnabled}
                  aria-label={STRINGS.sidePanel.soundCueLabel}
                  className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-start hover:bg-slate-50 cursor-pointer"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    {soundEnabled ? (
                      <Volume2 className="h-4 w-4 shrink-0 text-emerald-800" aria-hidden="true" />
                    ) : (
                      <VolumeX className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
                    )}
                    <span className="flex flex-col min-w-0">
                      <span className="text-sm font-semibold text-slate-900">
                        {STRINGS.sidePanel.soundCueLabel}
                      </span>
                      <span className="text-[11px] text-slate-500 leading-tight">
                        {STRINGS.sidePanel.soundCueHint}
                      </span>
                    </span>
                  </span>
                  <span
                    className={`shrink-0 rounded-md border px-2 py-0.5 text-xs font-bold ${
                      soundEnabled
                        ? 'border-emerald-700 bg-emerald-800 text-white'
                        : 'border-slate-300 bg-slate-100 text-slate-700'
                    }`}
                  >
                    {soundEnabled ? 'On' : 'Off'}
                  </span>
                </button>
              </div>
            </section>

            <div className="mt-auto flex flex-col gap-2 border-t border-slate-200 z-70 pt-3">
              {isHost && (
                <button
                  type="button"
                  onClick={() => setConfirmAction('exit_lobby')}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border-2 border-amber-400 bg-amber-50 px-3 py-2 text-sm font-bold text-amber-950 hover:bg-amber-100 transition-colors cursor-pointer"
                >
                  <DoorOpen className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{STRINGS.sidePanel.exitToLobby}</span>
                </button>
              )}

              {isMulti && (
                <button
                  type="button"
                  onClick={() => setConfirmAction('leave_room')}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border-2 border-red-300 bg-red-50 px-3 py-2 text-sm font-bold text-red-900 hover:bg-red-100 transition-colors cursor-pointer"
                >
                  <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{STRINGS.sidePanel.leaveRoom}</span>
                </button>
              )}
            </div>
          </aside>
        </>
      )}

      <ConfirmDialog
        open={confirmAction === 'exit_lobby'}
        title={STRINGS.sidePanel.exitLobbyConfirmTitle}
        description={
          isMulti
            ? STRINGS.sidePanel.exitLobbyConfirmMulti
            : STRINGS.sidePanel.exitLobbyConfirmSingle
        }
        confirmLabel={STRINGS.sidePanel.exitToLobby}
        onCancel={() => setConfirmAction(null)}
        onConfirm={() => {
          void handleConfirm();
        }}
      />

      <ConfirmDialog
        open={confirmAction === 'leave_room'}
        title={STRINGS.sidePanel.leaveRoomConfirmTitle}
        description={STRINGS.sidePanel.leaveRoomConfirmActive}
        confirmLabel={STRINGS.sidePanel.leaveRoom}
        destructive
        onCancel={() => setConfirmAction(null)}
        onConfirm={() => {
          void handleConfirm();
        }}
      />
    </>
  );
};
