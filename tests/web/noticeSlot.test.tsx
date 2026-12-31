// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import React from 'react';
import {cleanup, fireEvent, render, screen, within} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {
  BUILTIN_ENGLISH_SET,
  CHALLENGE_PRESET_RULES,
  DEFAULT_CHALLENGE_SETTINGS,
  createStartEvent,
  foldEvents,
  passCommand,
  pauseCommand,
  playMoveCommand,
  raiseChallengeCommand,
  type CommandOutcome,
} from '../../src/engine/index.ts';
import type {GameState, LobbySettings, PlayerInfo} from '../../src/engine/types.ts';

function applyOutcome(state: GameState, outcome: CommandOutcome): GameState {
  if (!outcome.ok) {
    throw new Error(outcome.message);
  }
  const next = foldEvents([...state.events, outcome.event]);
  if (!next) throw new Error('Failed to fold events');
  return next;
}
import {GameWorkspace} from '../../src/web/screens/GameWorkspace.tsx';
import {createDefaultLocalLobby, useAppStore} from '../../src/web/store/appStore.ts';
import {STRINGS} from '../../src/web/strings.ts';

function mockDesktopMatchMedia(isDesktop: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('1024px') ? isDesktop : false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

function makeGame(options?: {
  players?: PlayerInfo[];
  scorelessTurnLimit?: number;
  challenge?: LobbySettings['challenge'];
  startMs?: number;
}): GameState {
  const startMs = options?.startMs ?? 1_700_000_000_000;
  const players = options?.players ?? [
    {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
    {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
  ];
  const startEv = createStartEvent(
    {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: options?.scorelessTurnLimit ?? 6,
      distributionMode: 'off',
      challenge: options?.challenge,
    },
    players,
    0,
    startMs,
  );
  return foldEvents([startEv])!;
}

function renderWorkspace(overrides: Partial<React.ComponentProps<typeof GameWorkspace>> & {game: GameState}) {
  return render(
    <GameWorkspace
      myMemberId="m1"
      myRole="player"
      isHost
      clockOffsetMs={0}
      localMode={false}
      onSubmitMove={vi.fn()}
      onPass={vi.fn()}
      onExchange={vi.fn()}
      onPause={vi.fn()}
      onResume={vi.fn()}
      onUndo={vi.fn()}
      onSkipTurn={vi.fn()}
      onAdjustScore={vi.fn()}
      onEndGame={vi.fn()}
      {...overrides}
    />,
  );
}

describe('NoticeSlot & GameWorkspace integration (SPEC §10.2a)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockDesktopMatchMedia(false);
    useAppStore.setState({
      room: null,
      actionError: null,
      entryError: null,
      draftTiles: [],
      draftSlotIndices: [],
      cursor: null,
      blankPending: false,
      localEvents: [],
      localGame: null,
      localLobby: createDefaultLocalLobby(),
      viewModeOverride: null,
      sidePanelOpen: false,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('places fixed 44px NoticeSlot directly beneath HUD across mobile Play, desktop Play, desktop Board, and Remote Waiting views', () => {
    const startMs = 1_700_000_000_000;
    const game = makeGame({startMs});

    // 1. Mobile Play View — active viewer sees "Tap a cell to start" directly under HUD
    const {unmount} = renderWorkspace({game, localMode: true});
    const hudMobile = screen.getByLabelText('Turn, timer, and signed-in player details');
    const slotMobile = screen.getByTestId('notice-slot');
    expect(slotMobile.className).toContain('h-[44px]');
    expect(hudMobile.nextElementSibling).toBe(slotMobile);
    expect(slotMobile.textContent).toContain(STRINGS.play.notice.idleTapToStart);
    // MovePreview remains in the entry dock
    expect(screen.getByText(STRINGS.play.tapToStart)).toBeInTheDocument();
    unmount();

    // 2. Desktop Play View — NoticeSlot sits directly under HUD in right column
    mockDesktopMatchMedia(true);
    const desktopPlay = renderWorkspace({game, localMode: true});
    const hudDesktop = screen.getByLabelText('Turn, timer, and signed-in player details');
    const slotDesktop = screen.getByTestId('notice-slot');
    expect(hudDesktop.nextElementSibling).toBe(slotDesktop);
    expect(slotDesktop.textContent).toContain(STRINGS.play.notice.idleTapToStart);
    desktopPlay.unmount();

    // 3. Desktop Board View — passive waiting message instead of "Tap a cell to start"
    useAppStore.setState({viewModeOverride: 'board'});
    const desktopBoard = renderWorkspace({game, localMode: true});
    const hudBoard = screen.getByLabelText('Turn, timer, and signed-in player details');
    const slotBoard = screen.getByTestId('notice-slot');
    expect(hudBoard.nextElementSibling).toBe(slotBoard);
    expect(slotBoard.textContent).toContain(`${STRINGS.play.notice.idleWaitingFor} Alice`);
    expect(slotBoard.textContent).not.toContain(STRINGS.play.notice.idleTapToStart);
    desktopBoard.unmount();

    // 4. Remote Waiting Screen (hybrid creator with local seat waiting on remote player Bob)
    useAppStore.setState({viewModeOverride: null});
    const hybridPlayers: PlayerInfo[] = [
      {id: 'p1', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
      {id: 'p2', memberId: 'm1', name: 'LocalSeat', color: '#0F5132', isLocal: true},
    ];
    const hybridGame = makeGame({players: hybridPlayers, startMs});
    const remoteWaiting = renderWorkspace({
      game: hybridGame,
      myMemberId: 'm1',
      localMode: false,
    });
    const hudWaiting = screen.getByLabelText('Turn, timer, and signed-in player details');
    const slotWaiting = screen.getByTestId('notice-slot');
    expect(hudWaiting.nextElementSibling).toBe(slotWaiting);
    expect(slotWaiting.textContent).toContain(`${STRINGS.play.notice.idleWaitingFor} Bob`);
    expect(slotWaiting.textContent).not.toContain(STRINGS.play.notice.idleTapToStart);
    remoteWaiting.unmount();
  });

  it('shows passive waiting text when privacy curtain is locked and keeps MovePreview in dock during active challenge windows', () => {
    const startMs = 1_700_000_000_000;
    const base = makeGame({
      startMs,
      challenge: {
        ...DEFAULT_CHALLENGE_SETTINGS,
        enabled: true,
        judgeMode: 'dictionary',
        windowMode: 'action',
        challengerScope: 'any_opponent',
        rules: {...CHALLENGE_PRESET_RULES.double},
      },
    });

    // Privacy curtain locked on Turn 1 -> passive waiting message in NoticeSlot
    const curtained = renderWorkspace({game: base, localMode: true, rackLocked: true});
    expect(screen.getByTestId('notice-slot').textContent).toContain(
      `${STRINGS.play.notice.idleWaitingFor} Alice`,
    );
    expect(screen.getByTestId('notice-slot').textContent).not.toContain(
      STRINGS.play.notice.idleTapToStart,
    );
    curtained.unmount();

    // After Alice moves, MovePreview stays in dock while NoticeSlot shows open Challenge window
    const afterMove = applyOutcome(
      base,
      playMoveCommand(
        base,
        'p1',
        [
          {r: 7, c: 7, symbol: 'Q', blank: false},
          {r: 7, c: 8, symbol: 'I', blank: false},
        ],
        'm1',
        startMs + 1000,
      ),
    );
    renderWorkspace({
      game: afterMove,
      myMemberId: 'm2',
      isHost: false,
      localMode: false,
      onRaiseChallenge: vi.fn(),
    });
    const slot = screen.getByTestId('notice-slot');
    expect(slot.textContent).toContain('Alice played QI +22');
    expect(within(slot).getByRole('button', {name: STRINGS.play.challengeButton})).toBeInTheDocument();
    expect(screen.getByText(STRINGS.play.tapToStart)).toBeInTheDocument();
  });

  it('wires Dismiss, Resume, End game actions and Multi-Device "You" formatting cleanly', () => {
    const startMs = 1_700_000_000_000;
    const base = makeGame({
      startMs,
      scorelessTurnLimit: 2,
      challenge: {
        ...DEFAULT_CHALLENGE_SETTINGS,
        enabled: true,
        judgeMode: 'manual',
      },
    });
    let state = applyOutcome(base, passCommand(base, 'p1', 'm1', startMs + 500));
    state = applyOutcome(state, passCommand(state, 'p2', 'm2', startMs + 1000));

    // Tier 6: Scoreless limit reached + Host End game
    const onEndGame = vi.fn();
    useAppStore.setState({actionError: 'Submission failed'});
    const {rerender} = renderWorkspace({game: state, onEndGame});

    // Tier 3: actionError outranks Tier 6 Scoreless, Dismiss clears actionError
    const errSlot = screen.getByTestId('notice-slot');
    expect(errSlot).toHaveAttribute('role', 'alert');
    expect(errSlot.textContent).toContain('Submission failed');
    fireEvent.click(within(errSlot).getByRole('button', {name: STRINGS.play.dismiss}));
    expect(useAppStore.getState().actionError).toBeNull();

    rerender(
      <GameWorkspace
        game={state}
        myMemberId="m1"
        myRole="player"
        isHost
        clockOffsetMs={0}
        localMode={false}
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={onEndGame}
      />,
    );

    const scorelessSlot = screen.getByTestId('notice-slot');
    expect(scorelessSlot.textContent).toContain('Scoreless turns 2/2');
    fireEvent.click(within(scorelessSlot).getByRole('button', {name: STRINGS.host.endGame}));
    expect(onEndGame).toHaveBeenCalledWith(undefined);

    // Tier 4: Paused + Host Resume
    const paused = applyOutcome(state, pauseCommand(state, 'm1', startMs + 1500));
    const onResume = vi.fn();
    rerender(
      <GameWorkspace
        game={paused}
        myMemberId="m1"
        myRole="player"
        isHost
        clockOffsetMs={0}
        localMode={false}
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={onResume}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={onEndGame}
      />,
    );
    const pausedSlot = screen.getByTestId('notice-slot');
    expect(pausedSlot.textContent).toContain(STRINGS.play.notice.paused);
    fireEvent.click(within(pausedSlot).getByRole('button', {name: STRINGS.host.resume}));
    expect(onResume).toHaveBeenCalledTimes(1);

    // Tier 2: Pending challenge with "You" (m1 controls only p1)
    const fresh = makeGame({
      startMs,
      challenge: {
        ...DEFAULT_CHALLENGE_SETTINGS,
        enabled: true,
        judgeMode: 'manual',
      },
    });
    const moved = applyOutcome(
      fresh,
      playMoveCommand(
        fresh,
        'p1',
        [
          {r: 7, c: 7, symbol: 'Q', blank: false},
          {r: 7, c: 8, symbol: 'I', blank: false},
        ],
        'm1',
        startMs + 500,
      ),
    );
    const pending = applyOutcome(moved, raiseChallengeCommand(moved, 'p2', 'm2', startMs + 800));
    rerender(
      <GameWorkspace
        game={pending}
        myMemberId="m1"
        myRole="player"
        isHost
        clockOffsetMs={0}
        localMode={false}
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={onResume}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={onEndGame}
      />,
    );
    expect(screen.getByTestId('notice-slot').textContent).toBe('Bob is challenging you');

    // Tier 1: Reconnecting outranks Pending challenge in Multi-Device
    rerender(
      <GameWorkspace
        game={pending}
        myMemberId="m1"
        myRole="player"
        isHost
        clockOffsetMs={0}
        connectionStatus="reconnecting"
        localMode={false}
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={onResume}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={onEndGame}
      />,
    );
    expect(screen.getByTestId('notice-slot').textContent).toBe(STRINGS.play.notice.reconnecting);
  });
});
