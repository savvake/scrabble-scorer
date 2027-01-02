import React, {useEffect, useState} from 'react';
import {useInRouterContext, useLocation, useNavigate} from 'react-router-dom';
import {
  Crown,
  DoorOpen,
  Flag,
  Info,
  LogOut,
  Monitor,
  Settings,
  Smartphone,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {STRINGS} from '../strings.ts';
import {useAppStore} from '../store/appStore.ts';
import {ConfirmDialog} from './ConfirmDialog.tsx';

const STRIP_BTN =
  'flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-xl transition-colors cursor-pointer';
const STRIP_IDLE = 'text-slate-700 hover:bg-slate-900/10';
const STRIP_ON = 'bg-emerald-800 text-white hover:bg-emerald-700 shadow-xs';

const ROLE_BADGE_CLASS = {
  Host: 'border-amber-500/50 bg-amber-100 text-amber-950',
  Player: 'border-emerald-600/40 bg-emerald-100 text-emerald-950',
  Spectator: 'border-sky-600/40 bg-sky-100 text-sky-950',
} as const;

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
  const setViewModeOverride = useAppStore((s) => s.setViewModeOverride);
  const ws = useAppStore((s) => s.workspaceSidePanel);
  const wsActions = useAppStore((s) => s.workspaceSidePanelActions);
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

  const sSum = STRINGS.play.settingsSummary;

  return (
    <>
      {inRouter && <RouterSafeHooks onRouteState={handleRouteState} />}

      <div
        role="toolbar"
        aria-label="Game controls"
        className={`fixed z-70 ${
          panelOpen ? 'end-3 top-2.5' : 'end-1.5 top-1.5 lg:end-9 lg:top-5'
        }`}
      >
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
            className="fixed inset-0 z-60 bg-slate-900/30 backdrop-blur-[1px]"
          />
          <aside
            aria-label="Side panel"
            className="fixed inset-y-0 end-0 z-60 flex w-80 max-w-[88vw] flex-col border-s border-slate-300 bg-slate-50 text-slate-900 shadow-2xl"
          >
            {/* Header */}
            <header className="shrink-0 border-b border-slate-200 bg-white px-4 pt-3.5 pb-3">
              <div className="flex items-center justify-between pe-10">
                <span className="font-display text-base font-bold tracking-tight text-slate-900">
                  {STRINGS.appName}
                </span>
              </div>

              {ws && (
                <div className="mt-2.5 flex flex-col gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="truncate text-sm font-bold text-slate-950">
                      <bdi>{ws.viewerName}</bdi>
                    </span>
                    <span
                      className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider leading-none ${ROLE_BADGE_CLASS[ws.roleLabel]}`}
                    >
                      {ws.roleLabel}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="inline-flex items-center gap-1">
                      <span className="font-medium text-slate-500">{STRINGS.play.statusLabel}:</span>
                      <span
                        className={`rounded border px-1.5 py-0.5 font-semibold leading-none ${
                          ws.gameStatus === 'paused'
                            ? 'border-amber-300 bg-amber-50 text-amber-950'
                            : ws.isMyTurn
                              ? 'border-emerald-300 bg-emerald-100 text-emerald-950'
                              : 'border-slate-300 bg-slate-100 text-slate-800'
                        }`}
                      >
                        {ws.turnPhaseLabel}
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="font-medium text-slate-500">
                        {STRINGS.sidePanel.gameModeLabel}:
                      </span>
                      <span className="rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 font-semibold leading-none text-slate-800">
                        {ws.gameModeLabel}
                      </span>
                    </span>
                  </div>
                </div>
              )}
            </header>

            {/* Scrollable Body */}
            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3.5 flex flex-col gap-4">
              {/* Display & Audio */}
              <section aria-label={STRINGS.sidePanel.viewModeTitle} className="flex flex-col gap-2">
                <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                  <h2>{STRINGS.sidePanel.viewModeTitle}</h2>
                </div>

                <div className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-2.5 shadow-2xs">
                  {ws?.canUsePlayView && (
                    <div
                      role="group"
                      aria-label="Screen view mode"
                      className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1"
                    >
                      <button
                        type="button"
                        onClick={() => setViewModeOverride('play')}
                        aria-pressed={ws.activeView === 'play'}
                        className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
                          ws.activeView === 'play'
                            ? 'bg-white text-slate-950 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Smartphone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{STRINGS.play.playView}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewModeOverride('board')}
                        aria-pressed={ws.activeView === 'board'}
                        className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
                          ws.activeView === 'board'
                            ? 'bg-white text-slate-950 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Monitor className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{STRINGS.play.boardView}</span>
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => setSoundEnabled(!soundEnabled)}
                    aria-pressed={soundEnabled}
                    aria-label={STRINGS.sidePanel.soundCueLabel}
                    className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-start hover:bg-slate-100/80 transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      {soundEnabled ? (
                        <Volume2 className="h-4 w-4 shrink-0 text-emerald-800" aria-hidden="true" />
                      ) : (
                        <VolumeX className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
                      )}
                      <span className="flex flex-col min-w-0">
                        <span className="text-xs font-bold text-slate-900">
                          {STRINGS.sidePanel.soundCueLabel}
                        </span>
                        <span className="text-[11px] text-slate-500 leading-tight">
                          {STRINGS.sidePanel.soundCueHint}
                        </span>
                      </span>
                    </span>
                    <span
                      className={`shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-bold leading-none ${
                        soundEnabled
                          ? 'border-emerald-700 bg-emerald-800 text-white'
                          : 'border-slate-300 bg-white text-slate-600'
                      }`}
                    >
                      {soundEnabled ? 'On' : 'Off'}
                    </span>
                  </button>
                </div>
              </section>

              {/* Match Actions */}
              {ws && (ws.showEarlyEndingButton || ws.showOutOfTilesButton) && (
                <section
                  aria-label={STRINGS.sidePanel.matchActionsTitle}
                  className="flex flex-col gap-2"
                >
                  <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                    <h2>{STRINGS.sidePanel.matchActionsTitle}</h2>
                  </div>

                  <div className="flex flex-col gap-2">
                    {ws.showOutOfTilesButton && (
                      <button
                        type="button"
                        onClick={() => {
                          setPanelOpen(false);
                          wsActions?.onTriggerOutOfTiles?.();
                        }}
                        className="flex w-full items-center justify-center gap-2 rounded-xl border-2 border-emerald-700 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-950 hover:bg-emerald-100 transition-colors cursor-pointer"
                      >
                        <Crown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{STRINGS.play.outOfTiles}</span>
                      </button>
                    )}

                    {ws.showEarlyEndingButton && (
                      <button
                        type="button"
                        onClick={() => {
                          setPanelOpen(false);
                          wsActions?.onTriggerEarlyEnding?.();
                        }}
                        className="flex w-full items-center justify-center gap-2 rounded-xl border-2 border-amber-700 bg-amber-300 px-3 py-2 text-xs font-bold text-amber-950 hover:bg-amber-200 transition-colors cursor-pointer"
                      >
                        <Flag className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{STRINGS.play.earlyEnding}</span>
                      </button>
                    )}
                  </div>
                </section>
              )}

              {/* Game Settings / Lobby Details */}
              {ws && (
                <section
                  aria-label={STRINGS.sidePanel.lobbySettingsTitle}
                  className="flex flex-col gap-2"
                >
                  <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    <Info className="h-3.5 w-3.5" aria-hidden="true" />
                    <h2>{STRINGS.sidePanel.lobbySettingsTitle}</h2>
                  </div>

                  <dl
                    data-testid="hud-lobby-settings"
                    className="flex flex-col gap-2.5 rounded-xl border border-slate-200 bg-white p-3 text-xs shadow-2xs"
                  >
                    <div className="flex flex-col gap-0.5">
                      <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        {STRINGS.sidePanel.gameModeLabel}
                      </dt>
                      <dd className="font-semibold text-slate-900">{ws.gameModeLabel}</dd>
                    </div>

                    <div className="border-t border-slate-100 pt-2 flex flex-col gap-0.5">
                      <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        {sSum.tileSetLabel}
                      </dt>
                      <dd className="font-semibold text-slate-900">
                        <bdi>{ws.tileSetName}</bdi>{' '}
                        <span className="font-normal text-slate-600 tabular-nums">
                          {ws.tileSetDetails}
                        </span>
                      </dd>
                    </div>

                    <div className="border-t border-slate-100 pt-2 grid grid-cols-1 gap-2">
                      <div className="flex flex-col gap-0.5">
                        <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          {sSum.timerLabel}
                        </dt>
                        <dd className="font-semibold text-slate-900 tabular-nums">
                          {ws.timerSummaryText}
                        </dd>
                      </div>

                      <div className="flex flex-col gap-0.5">
                        <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          {STRINGS.lobby.overtimeWarningLabel}
                        </dt>
                        <dd className="font-semibold text-slate-900">
                          {ws.overtimeWarningSummaryText}
                        </dd>
                      </div>

                      <div className="flex flex-col gap-0.5">
                        <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          {sSum.scorelessLimitLabel}
                        </dt>
                        <dd className="font-semibold text-slate-900 tabular-nums">
                          {ws.scorelessSummaryText}
                        </dd>
                      </div>
                    </div>

                    <div className="border-t border-slate-100 pt-2 flex flex-col gap-0.5">
                      <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        {sSum.rulesLabel}
                      </dt>
                      <dd className="font-semibold text-slate-900 leading-snug">
                        <bdi>{ws.rulesSummaryText}</bdi>
                      </dd>
                    </div>
                  </dl>
                </section>
              )}
            </div>

            {/* Footer */}
            <div className="shrink-0 flex flex-col gap-2 border-t border-slate-200 bg-white px-4 py-3 z-70">
              {isHost && (
                <button
                  type="button"
                  onClick={() => setConfirmAction('exit_lobby')}
                  className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border-2 border-amber-400 bg-amber-50 px-3 py-2 text-sm font-bold text-amber-950 hover:bg-amber-100 transition-colors cursor-pointer"
                >
                  <DoorOpen className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{STRINGS.sidePanel.exitToLobby}</span>
                </button>
              )}

              {isMulti && (
                <button
                  type="button"
                  onClick={() => setConfirmAction('leave_room')}
                  className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border-2 border-red-300 bg-red-50 px-3 py-2 text-sm font-bold text-red-900 hover:bg-red-100 transition-colors cursor-pointer"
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
