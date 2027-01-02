// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import React from 'react';
import {MemoryRouter, Route, Routes} from 'react-router-dom';
import {act, cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {
  abandonCommand,
  adjustMoveCommand,
  adjustScoreCommand,
  adjustTimeCommand,
  beginEndingCommand,
  cancelEndingCommand,
  createStartEvent,
  exchangeCommand,
  finalizeCommand,
  foldEvents,
  hostSetRackCommand,
  passCommand,
  pauseCommand,
  playMoveCommand,
  projectGameStateForViewer,
  raiseChallengeCommand,
  resumeCommand,
  setLeftoversCommand,
  setRackCommand,
  skipTurnCommand,
  undoCommand,
} from '../../src/engine/index.ts';
import {
  BUILTIN_ENGLISH_SET,
  RTL_FIXTURE_SET,
  validateTileSetInput,
} from '../../src/engine/tileset.ts';
import type {
  GameEvent,
  GameSettings,
  GameState,
  Member,
  PlayerInfo,
  TileSet,
} from '../../src/engine/types.ts';
import type {RoomStateSnapshot} from '../../src/protocol/state.ts';
import {AppShell} from '../../src/App.tsx';
import {Board} from '../../src/web/components/Board.tsx';
import {GameSidePanel} from '../../src/web/components/GameSidePanel.tsx';
import {HostControls} from '../../src/web/components/HostControls.tsx';
import {LogDrawer} from '../../src/web/components/LogDrawer.tsx';
import {MoveHistory} from '../../src/web/components/MoveHistory.tsx';
import {MovePreview} from '../../src/web/components/MovePreview.tsx';
import {RackDock} from '../../src/web/components/RackDock.tsx';
import {Scoreboard} from '../../src/web/components/Scoreboard.tsx';
import {TimerDisplay} from '../../src/web/components/TimerDisplay.tsx';
import * as tilesetApi from '../../src/web/net/tilesetApi.ts';
import {loadLocalLobby, saveRoomSession} from '../../src/web/ownerKey.ts';
import {
  archiveFinishedGame,
  clearArchivedReplays,
  deleteArchivedReplay,
  loadArchivedReplays,
} from '../../src/web/gameHistoryCache.ts';
import {EndingView} from '../../src/web/screens/EndingView.tsx';
import {GameWorkspace} from '../../src/web/screens/GameWorkspace.tsx';
import {HomeScreen} from '../../src/web/screens/HomeScreen.tsx';
import {ReplayHistoryCard} from '../../src/web/screens/ReplayHistoryCard.tsx';
import {ReplayScreen} from '../../src/web/screens/ReplayScreen.tsx';
import {RoomScreen} from '../../src/web/screens/RoomScreen.tsx';
import {LobbyScreen} from '../../src/web/screens/LobbyScreen.tsx';
import {LocalGameScreen} from '../../src/web/screens/LocalGameScreen.tsx';
import {ResultsView} from '../../src/web/screens/ResultsView.tsx';
import {TileSetEditorScreen, TileSetsLibraryScreen} from '../../src/web/screens/TileSetsScreen.tsx';
import {createDefaultLocalLobby, useAppStore} from '../../src/web/store/appStore.ts';
import {STRINGS} from '../../src/web/strings.ts';
import {
  cacheTileSet,
  loadCachedTileSets,
  MAX_CACHED_TILE_SETS,
} from '../../src/web/tileSetCache.ts';

function makeGame(timerMode: 'none' | 'fixed' | 'chess' = 'none', startMs = Date.now()): GameState {
  const players: PlayerInfo[] = [
    {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
    {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
  ];
  const ev = createStartEvent(
    {
      tileSet: BUILTIN_ENGLISH_SET,
      timer:
        timerMode === 'none'
          ? {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300}
          : {mode: timerMode, seconds: 10, penaltyPerMinute: 10, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
    },
    players,
    0,
    startMs,
  );
  return foldEvents([ev])!;
}

describe('Web Component UX & Accessibility Regression Suite', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useAppStore.setState({
      room: null,
      actionError: null,
      entryError: null,
      draftTiles: [],
      cursor: null,
      blankPending: false,
      localEvents: [],
      localGame: null,
      localLobby: createDefaultLocalLobby(),
      viewModeOverride: null,
      sidePanelOpen: false,
      workspaceSidePanel: null,
      workspaceSidePanelActions: null,
      soundEnabled: false,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('Board & MovePreview: guards keyboard entry against IME composition fragmentation and previews move/errors', () => {
    const onTypeText = vi.fn();
    const game = makeGame();
    render(
      <>
        <Board
          game={game}
          draftTiles={[]}
          cursor={{r: 7, c: 7, dir: 'along'}}
          interactive
          onTypeText={onTypeText}
        />
        <MovePreview game={game} draftTiles={[]} entryError="Sample warning" />
      </>,
    );

    expect(screen.getByRole('status')).toHaveTextContent('Sample warning');

    const input = screen.getByLabelText('Board keyboard entry') as HTMLInputElement;
    fireEvent.compositionStart(input);
    fireEvent.change(input, {target: {value: 'e'}});
    fireEvent.change(input, {target: {value: 'é'}});
    expect(onTypeText).not.toHaveBeenCalled();

    fireEvent.compositionEnd(input, {data: 'é', currentTarget: input});
    expect(onTypeText).toHaveBeenCalledTimes(1);
    expect(onTypeText).toHaveBeenCalledWith('é');
  });

  it('GameWorkspace & Board: blocks Enter on invalid draft, submits valid draft, retains typing after palette clicks, shows overtime warning & exact waiting copy', () => {
    const game = makeGame('fixed', Date.now() - 25_000); // 25s elapsed > 10s allowed => overtime!
    const onSubmitMove = vi.fn();
    const scrollToSpy = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
      configurable: true,
      value: scrollToSpy,
    });

    // Active player view -> Play View shows overtime crimson warning
    useAppStore.setState({
      cursor: {r: 7, c: 7, dir: 'along'},
      draftTiles: [{r: 7, c: 7, symbol: 'A', blank: false}], // Invalid single-tile first move
    });

    const {rerender} = render(
      <GameWorkspace
        game={game}
        myMemberId="m1"
        myRole="player"
        isHost
        clockOffsetMs={0}
        onSubmitMove={onSubmitMove}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={vi.fn()}
      />,
    );

    // Overtime state rendered with OVERTIME badge and red banner
    expect(screen.getByText('OVERTIME')).toBeInTheDocument();
    const banner = screen.getByText('YOUR TURN').closest('[class*="border-red-600"]');
    expect(banner).not.toBeNull();

    // Pressing Enter on invalid 1-tile opening does NOT submit
    const boardInput = screen.getByLabelText('Board keyboard entry');
    fireEvent.keyDown(boardInput, {key: 'Enter'});
    expect(onSubmitMove).not.toHaveBeenCalled();

    // Clicking a palette button places tile and keeps workspace keyboard typing functional
    fireEvent.click(screen.getByRole('button', {name: /Place B/i}));
    expect(useAppStore.getState().draftTiles).toHaveLength(2);
    fireEvent.keyDown(window, {key: 'C'});
    expect(useAppStore.getState().draftTiles).toHaveLength(3);

    // Pressing Enter on legal 3-tile opening word ABC submits once
    fireEvent.keyDown(window, {key: 'Enter'});
    expect(onSubmitMove).toHaveBeenCalledTimes(1);

    // Double-clicking board scroll container enlarges grid (>= 660px) and invokes scrollTo centering
    const grid = screen.getByRole('grid', {name: '15 by 15 Scrabble board'});
    fireEvent.dblClick(grid.parentElement!);
    expect(Number.parseInt(grid.style.width, 10)).toBeGreaterThanOrEqual(660);
    expect(scrollToSpy).toHaveBeenCalled();

    // Non-active player sees exact "Not your turn: Alice is playing" phrasing
    rerender(
      <GameWorkspace
        game={game}
        myMemberId="m2"
        myRole="player"
        isHost={false}
        clockOffsetMs={0}
        onSubmitMove={onSubmitMove}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={vi.fn()}
      />,
    );
    const waitBanner = screen.getByText(/Not your turn:/i);
    expect(waitBanner.parentElement).toHaveTextContent('Not your turn: Alice is playing');
  });

  it('GameWorkspace & Scoreboard: keeps room code, role, member ID, and connection details out of active gameplay and Big Screen Scoreboard', () => {
    const game = makeGame('fixed');
    const members: Member[] = [
      {id: 'm1', name: 'Alice', role: 'player', isHost: true, connected: true},
      {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: false},
      {id: 'm3', name: 'Cara', role: 'spectator', isHost: false, connected: true},
    ];

    const {rerender} = render(
      <>
        <GameSidePanel />
        <GameWorkspace
          game={game}
          members={members}
          myMemberId="m2"
          myRole="player"
          isHost={false}
          clockOffsetMs={0}
          connectionStatus="connected"
          roomCode="ABCDE"
          onSubmitMove={vi.fn()}
          onPass={vi.fn()}
          onExchange={vi.fn()}
          onPause={vi.fn()}
          onResume={vi.fn()}
          onUndo={vi.fn()}
          onSkipTurn={vi.fn()}
          onAdjustScore={vi.fn()}
          onEndGame={vi.fn()}
        />
      </>,
    );

    const sessionBanner = screen.getByRole('region', {
      name: /Turn, timer, and signed-in player details/i,
    });
    expect(sessionBanner).toHaveTextContent('Not your turn: Alice is playing');
    expect(sessionBanner).toHaveTextContent('Bob');
    expect(within(sessionBanner).getByTestId('hud-role-badge')).toHaveTextContent('Player');
    expect(sessionBanner).not.toHaveTextContent('Signed in as');
    expect(screen.getByTestId('hud-active-timer')).toBeInTheDocument();
    expect(screen.queryByRole('button', {name: /Show details/i})).not.toBeInTheDocument();
    expect(sessionBanner).not.toHaveTextContent('ABCDE');
    expect(sessionBanner).not.toHaveTextContent('Role:');
    expect(sessionBanner).not.toHaveTextContent('ID:');
    expect(sessionBanner).not.toHaveTextContent('Offline');

    fireEvent.click(screen.getByRole('button', {name: /Open side panel/i}));
    const sidePanel = screen.getByRole('complementary', {name: /Side panel/i});
    expect(sidePanel).toHaveTextContent('Status:Waiting');
    expect(sidePanel).toHaveTextContent('Game Mode:Score Tracker');
    const lobbyDetails = screen.getByTestId('hud-lobby-settings');
    expect(lobbyDetails).toHaveTextContent('English (100)');
    expect(lobbyDetails).toHaveTextContent('Fixed 00:10/turn (+10 pts/min)');
    expect(lobbyDetails).toHaveTextContent('6 turns');
    expect(lobbyDetails).toHaveTextContent('Free');

    // Switch to Big Screen (board) mode and verify identical Scoreboard without roles, IDs, or spectators
    rerender(
      <>
        <GameSidePanel />
        <GameWorkspace
          game={game}
          members={members}
          myMemberId="m3"
          myRole="spectator"
          isHost={false}
          clockOffsetMs={0}
          connectionStatus="connected"
          roomCode="ABCDE"
          onSubmitMove={vi.fn()}
          onPass={vi.fn()}
          onExchange={vi.fn()}
          onPause={vi.fn()}
          onResume={vi.fn()}
          onUndo={vi.fn()}
          onSkipTurn={vi.fn()}
          onAdjustScore={vi.fn()}
          onEndGame={vi.fn()}
        />
      </>,
    );

    const boardBanner = screen.getByRole('region', {
      name: /Turn, timer, and signed-in player details/i,
    });
    expect(within(boardBanner).getByTestId('hud-role-badge')).toHaveTextContent('Spectator');
    expect(screen.getByTestId('hud-lobby-settings')).toHaveTextContent('English (100)');
    expect(boardBanner).not.toHaveTextContent('ABCDE');
    expect(boardBanner).not.toHaveTextContent('Role:');
    expect(boardBanner).not.toHaveTextContent('ID:');
    expect(screen.getByText('Playing')).toBeInTheDocument();
    expect(screen.getAllByText('Waiting').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText('Host · Player')).not.toBeInTheDocument();
    expect(screen.queryByText('Spectators (1)')).not.toBeInTheDocument();
    expect(screen.queryByText('m1')).not.toBeInTheDocument();
    expect(screen.queryByText('m2')).not.toBeInTheDocument();
    expect(screen.queryByText('m3')).not.toBeInTheDocument();
  });


  it('keeps the HUD clock on the signed-in player while another player is active', () => {
    const game = makeGame('chess', Date.now() - 5000);
    const members: Member[] = [
      {id: 'm1', name: 'Alice', role: 'player', isHost: true, connected: true},
      {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
    ];
    const renderAs = (memberId: string) =>
      render(
        <GameWorkspace
          game={game}
          members={members}
          myMemberId={memberId}
          myRole="player"
          isHost={memberId === 'm1'}
          clockOffsetMs={0}
          connectionStatus="connected"
          roomCode="ABCDE"
          onSubmitMove={vi.fn()}
          onPass={vi.fn()}
          onExchange={vi.fn()}
          onPause={vi.fn()}
          onResume={vi.fn()}
          onUndo={vi.fn()}
          onSkipTurn={vi.fn()}
          onAdjustScore={vi.fn()}
          onEndGame={vi.fn()}
        />,
      );

    // Alice is active and has used ~5s of her 10s bank. Bob's clock is untouched.
    renderAs('m2');
    const bobHud = screen.getByTestId('hud-active-timer');
    expect(bobHud).toHaveTextContent('00:10');
    expect(bobHud).not.toHaveTextContent(/00:0[0-9]/);
    cleanup();

    renderAs('m1');
    expect(screen.getByTestId('hud-active-timer')).toHaveTextContent(/00:0[45]/);
  });
  it('LobbyScreen: buffers numeric inputs until blur, exposes Make Host & token-loss note, and shows scoreless limit to non-hosts', () => {
    vi.spyOn(tilesetApi, 'listTileSets').mockResolvedValue([]);
    const sendIntent = vi.fn().mockResolvedValue({ok: true});
    useAppStore.setState({sendIntent} as unknown as Partial<
      ReturnType<typeof useAppStore.getState>
    >);

    const makeSnapshot = (isHost: boolean): RoomStateSnapshot => ({
      roomCode: 'ABCDE',
      version: 1,
      serverNowMs: Date.now(),
      me: {memberId: isHost ? 'm1' : 'm2', role: 'player', isHost},
      members: [
        {id: 'm1', name: 'Alice', role: 'player', isHost: true, connected: true},
        {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
      ],
      lobbySettings: {
        tileSet: BUILTIN_ENGLISH_SET,
        timer: {mode: 'fixed', seconds: 120, penaltyPerMinute: 10, maxOvertimeSeconds: 300},
        scorelessTurnLimit: 6,
        turnOrder: ['m1', 'm2'],
      },
      game: null,
    });

    const {rerender} = render(
      <MemoryRouter>
        <LobbyScreen snapshot={makeSnapshot(true)} />
      </MemoryRouter>,
    );

    // Host sees Make Host & token-loss note
    expect(screen.getByRole('button', {name: 'Make Host'})).toBeInTheDocument();
    expect(screen.getByText(/stored in this browser/i)).toBeInTheDocument();

    // Open Other Settings modal where scoreless-turn limit lives
    fireEvent.click(screen.getByRole('button', {name: 'Other settings'}));
    const limitInput = screen.getByRole('spinbutton', {name: /Scoreless/i}) as HTMLInputElement;
    fireEvent.focus(limitInput);
    fireEvent.change(limitInput, {target: {value: ''}});
    expect(limitInput.value).toBe('');
    expect(sendIntent).not.toHaveBeenCalled();

    fireEvent.change(limitInput, {target: {value: '8'}});
    fireEvent.blur(limitInput);
    expect(sendIntent).toHaveBeenCalledWith(
      expect.objectContaining({type: 'UPDATE_SETTINGS', scorelessTurnLimit: 8}),
    );

    // Non-host view displays disabled Scoreless-Turn Warning Limit inside modal
    rerender(
      <MemoryRouter>
        <LobbyScreen snapshot={makeSnapshot(false)} />
      </MemoryRouter>,
    );
    expect(screen.getByText(/Scoreless-turn warning limit/i)).toBeInTheDocument();
    expect(screen.getByDisplayValue('6')).toBeDisabled();
  });

  it('HostControls: validates Adjust Score delta !== 0 inline and enables Kick on finished games', () => {
    const game = {...makeGame(), status: 'finished' as const};
    const members: Member[] = [
      {id: 'm1', name: 'Alice', role: 'player', isHost: true, connected: true},
      {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
    ];
    const onAdjustScore = vi.fn();
    const onKick = vi.fn();

    render(
      <HostControls
        game={game}
        members={members}
        myMemberId="m1"
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={onAdjustScore}
        onEndGame={vi.fn()}
        onKick={onKick}
        onTransferHost={vi.fn()}
      />,
    );

    // Finished-game player kick button is available
    const kickBtn = screen.getByRole('button', {name: 'Kick'});
    fireEvent.click(kickBtn);
    expect(onKick).toHaveBeenCalledWith('m2');

    // Adjust score with delta = 0 shows inline error
    fireEvent.click(screen.getByRole('button', {name: /Adjust Score/i}));
    const deltaInput = screen.getByPlaceholderText(/Delta/i);
    fireEvent.change(deltaInput, {target: {value: '0'}});
    fireEvent.click(screen.getByRole('button', {name: 'Apply'}));
    expect(screen.getByRole('alert')).toHaveTextContent(/non-zero integer/i);
    expect(onAdjustScore).not.toHaveBeenCalled();
  });

  it('LocalGameScreen: surfaces local action failures visibly in alert banner', async () => {
    const game = makeGame();
    useAppStore.setState({
      localGame: game,
      localEvents: game.events,
    });

    render(<LocalGameScreen />);
    let outcome: {ok: boolean; message?: string} = {ok: true};
    outcome = useAppStore.getState().localPlayMove([]);
    expect(outcome.ok).toBe(false);
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(outcome.message!);
    });
  });

  it('TileSetEditorScreen & TileSetsLibraryScreen: truncates duplicate names by graphemes, shows duplicate errors cleanly, buffers empty numeric fields without NaN, and resets JSON file input', async () => {
    const emoji38 = '🧩'.repeat(38); // 38 graphemes, 76 UTF-16 code units
    vi.spyOn(tilesetApi, 'getTileSet').mockResolvedValue({
      id: 'ro-1',
      name: emoji38,
      version: 1,
      builtIn: true,
      locale: 'en',
      direction: 'ltr',
      tiles: [{symbol: 'A', count: 1, points: 1}],
      blanks: 0,
      rackSize: 7,
      bingoBonus: 50,
      canEdit: false,
      revision: 1,
      createdAt: 1,
      updatedAt: 1,
    });
    const createSpy = vi
      .spyOn(tilesetApi, 'createTileSet')
      .mockRejectedValueOnce(new Error('Limit reached'));

    render(
      <MemoryRouter initialEntries={['/tilesets/ro-1']}>
        <Routes>
          <Route path="/tilesets/:id" element={<TileSetEditorScreen />} />
          <Route path="/tilesets/new" element={<TileSetEditorScreen />} />
        </Routes>
      </MemoryRouter>,
    );

    const dupBtn = await screen.findByRole('button', {name: 'Duplicate & Edit'});
    fireEvent.click(dupBtn);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Limit reached');
    });
    const sentPayload = createSpy.mock.calls[0]?.[0];
    expect(sentPayload).toBeDefined();
    expect(validateTileSetInput(sentPayload).ok).toBe(true);

    cleanup();

    // New editor numeric buffering: clearing Qty stays empty "" without snapping to 0 or producing NaN
    render(
      <MemoryRouter initialEntries={['/tilesets/new']}>
        <Routes>
          <Route path="/tilesets/new" element={<TileSetEditorScreen />} />
        </Routes>
      </MemoryRouter>,
    );
    const qtyInputs = screen.getAllByLabelText(/Qty/i) as HTMLInputElement[];
    fireEvent.change(qtyInputs[0], {target: {value: ''}});
    expect(qtyInputs[0].value).toBe('');
    expect(screen.getByText(/Count must be an integer/i)).toBeInTheDocument();
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();

    cleanup();

    // Library JSON import resets file input value in finally
    vi.spyOn(tilesetApi, 'listTileSets').mockResolvedValue([]);
    render(
      <MemoryRouter>
        <TileSetsLibraryScreen />
      </MemoryRouter>,
    );
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const badFile = new File(['{bad json'], 'bad.json', {type: 'application/json'});
    Object.defineProperty(badFile, 'text', {value: async () => '{bad json'});
    fireEvent.change(fileInput, {target: {files: [badFile]}});
    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });
    expect(fileInput.value).toBe('');
  });

  it('Board toggles zoom on double-click when showZoomToggle is enabled', () => {
    const game = makeGame();
    render(
      <Board
        game={game}
        draftTiles={[]}
        cursor={{r: 7, c: 7, dir: 'along'}}
        interactive
        showZoomToggle
      />,
    );
    const grid = screen.getByRole('grid', {name: '15 by 15 Scrabble board'});
    expect(grid.style.width).toBe('');
    fireEvent.dblClick(grid.parentElement!);
    expect(Number.parseInt(grid.style.width, 10)).toBeGreaterThanOrEqual(660);
    fireEvent.dblClick(grid.parentElement!);
    expect(grid.style.width).toBe('');
  });

  it('Board Zoom (Phone): keeps zoomed grid inside fixed-height parent visible box with overflow scrolling', () => {
    const origInnerWidth = window.innerWidth;
    const origInnerHeight = window.innerHeight;
    const origRO = globalThis.ResizeObserver;
    Object.defineProperty(window, 'innerWidth', {configurable: true, value: 375});
    Object.defineProperty(window, 'innerHeight', {configurable: true, value: 667});

    const parentW = 375;
    const parentH = 440;
    const clientWidthSpy = vi
      .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
      .mockReturnValue(parentW);
    const clientHeightSpy = vi
      .spyOn(HTMLElement.prototype, 'clientHeight', 'get')
      .mockReturnValue(parentH);

    globalThis.ResizeObserver = class MockResizeObserver {
      private cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
      }
      observe(target: Element) {
        this.cb(
          [
            {
              target,
              contentRect: {width: parentW, height: parentH} as DOMRectReadOnly,
            } as ResizeObserverEntry,
          ],
          this as unknown as ResizeObserver,
        );
      }
      unobserve() {}
      disconnect() {}
    };

    try {
      const game = makeGame();
      render(
        <div
          data-testid="phone-fixed-parent"
          style={{width: `${parentW}px`, height: `${parentH}px`, overflow: 'hidden'}}
        >
          <Board game={game} draftTiles={[]} cursor={null} interactive fitStage showZoomToggle />
        </div>,
      );

      const grid = screen.getByRole('grid', {name: '15 by 15 Scrabble board'});
      const scrollContainer = grid.parentElement!;
      const boardWrapper = scrollContainer.parentElement!;
      fireEvent.dblClick(scrollContainer);

      expect(screen.queryByTestId('board-bottom-bar')).toBeNull();
      expect(scrollContainer.className).toContain('overflow-auto');
      expect(boardWrapper.className).toContain('min-h-0');
      expect(boardWrapper.className).toContain('overflow-hidden');

      const gridZoomH = grid.style.height.endsWith('px') ? parseFloat(grid.style.height) : parentW;
      const wrapperExplicitH = boardWrapper.style.height.endsWith('px')
        ? parseFloat(boardWrapper.style.height)
        : parentW;
      expect(gridZoomH).toBeGreaterThanOrEqual(660);
      expect(wrapperExplicitH).toBeLessThanOrEqual(parentH);
    } finally {
      clientWidthSpy.mockRestore();
      clientHeightSpy.mockRestore();
      globalThis.ResizeObserver = origRO;
      Object.defineProperty(window, 'innerWidth', {configurable: true, value: origInnerWidth});
      Object.defineProperty(window, 'innerHeight', {configurable: true, value: origInnerHeight});
    }
  });

  it('Board Zoom (Desktop): enlarges zoomed grid dimensions beyond unzoomed rendered size without h-full clamping', () => {
    const origInnerWidth = window.innerWidth;
    const origInnerHeight = window.innerHeight;
    const origRO = globalThis.ResizeObserver;
    Object.defineProperty(window, 'innerWidth', {configurable: true, value: 1280});
    Object.defineProperty(window, 'innerHeight', {configurable: true, value: 900});

    const stageW = 760;
    const stageH = 760;
    const clientWidthSpy = vi
      .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
      .mockReturnValue(stageW);
    const clientHeightSpy = vi
      .spyOn(HTMLElement.prototype, 'clientHeight', 'get')
      .mockReturnValue(stageH);

    globalThis.ResizeObserver = class MockResizeObserver {
      private cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
      }
      observe(target: Element) {
        this.cb(
          [
            {
              target,
              contentRect: {width: stageW, height: stageH} as DOMRectReadOnly,
            } as ResizeObserverEntry,
          ],
          this as unknown as ResizeObserver,
        );
      }
      unobserve() {}
      disconnect() {}
    };

    try {
      const game = makeGame();
      render(
        <div style={{width: `${stageW}px`, height: `${stageH}px`, overflow: 'hidden'}}>
          <Board game={game} draftTiles={[]} cursor={null} interactive fitStage showZoomToggle />
        </div>,
      );

      const grid = screen.getByRole('grid', {name: '15 by 15 Scrabble board'});
      const scrollContainer = grid.parentElement!;
      const boardWrapper = scrollContainer.parentElement!;
      const unzoomedW = parseFloat(boardWrapper.style.width);
      const unzoomedH = parseFloat(boardWrapper.style.height);
      expect(unzoomedW).toBe(740);
      expect(unzoomedH).toBe(740);

      fireEvent.dblClick(scrollContainer);

      // Grid must not keep h-full (which clamps zoomed grid height to the scroll container)
      expect(grid.className.split(/\s+/)).not.toContain('h-full');

      const zoomedW = grid.style.width.endsWith('px')
        ? parseFloat(grid.style.width)
        : grid.className.includes('w-[660px]')
          ? 660
          : unzoomedW;
      const zoomedH = grid.style.height.endsWith('px') ? parseFloat(grid.style.height) : unzoomedH;

      expect(zoomedW).toBeGreaterThan(unzoomedW);
      expect(zoomedH).toBeGreaterThan(unzoomedH);
    } finally {
      clientWidthSpy.mockRestore();
      clientHeightSpy.mockRestore();
      globalThis.ResizeObserver = origRO;
      Object.defineProperty(window, 'innerWidth', {configurable: true, value: origInnerWidth});
      Object.defineProperty(window, 'innerHeight', {configurable: true, value: origInnerHeight});
    }
  });

  it('MoveHistory, GameWorkspace & ResultsView: logs host overrides on other players turns and all host actions for fair play', () => {
    const startMs = 1_700_000_000_000;
    const players: PlayerInfo[] = [
      {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
      {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
    ];
    const members: Member[] = [
      {id: 'm1', name: 'Alice', role: 'player', isHost: true, connected: true},
      {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
      {id: 'm3', name: 'Cara', role: 'spectator', isHost: false, connected: true},
    ];

    const events: GameEvent[] = [
      createStartEvent(
        {
          tileSet: BUILTIN_ENGLISH_SET,
          timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
          scorelessTurnLimit: 6,
        },
        players,
        0,
        startMs,
      ),
    ];
    const pushOutcome = (
      fn: (
        s: GameState,
      ) =>
        | {ok: true; event: GameEvent}
        | {ok: true; events: readonly GameEvent[]}
        | {ok: false; message: string},
    ) => {
      const state = foldEvents(events)!;
      const out = fn(state);
      if (!out.ok) throw new Error(out.message);
      if ('events' in out) {
        events.push(...out.events);
      } else {
        events.push(out.event);
      }
    };

    // seq 2: Alice (host) plays on her own turn -> NOT an override
    pushOutcome((s) =>
      playMoveCommand(
        s,
        'p1',
        [
          {r: 7, c: 7, symbol: 'C', blank: false},
          {r: 7, c: 8, symbol: 'A', blank: false},
          {r: 7, c: 9, symbol: 'T', blank: false},
        ],
        'm1',
        startMs + 1000,
      ),
    );
    // seq 3: Alice (host) overrides Bob's turn by passing
    pushOutcome((s) => passCommand(s, 'p2', 'm1', startMs + 2000));
    // seq 4: Alice (host) undoes #3
    pushOutcome((s) => undoCommand(s, 'm1', startMs + 3000));
    // seq 5: Alice (host) overrides Bob's turn with an exchange
    pushOutcome((s) => exchangeCommand(s, 'p2', 2, 'm1', startMs + 4000));
    // seq 6: Alice (host) pauses the game
    pushOutcome((s) => pauseCommand(s, 'm1', startMs + 5000));
    // seq 7: Alice (host) adjusts Bob's score
    pushOutcome((s) => adjustScoreCommand(s, 'p2', -5, 'Table penalty', 'm1', startMs + 6000));
    // seq 8: Alice (host) resumes the game
    pushOutcome((s) => resumeCommand(s, 'm1', startMs + 7000));
    // seq 9: Alice (host) skips Alice's turn
    pushOutcome((s) => skipTurnCommand(s, 'm1', startMs + 8000));
    // seq 10: Alice (host) overrides Bob's turn with a move AT
    pushOutcome((s) =>
      playMoveCommand(s, 'p2', [{r: 8, c: 8, symbol: 'T', blank: false}], 'm1', startMs + 9000),
    );

    const midGame = foldEvents(events)!;
    const {unmount} = render(<MoveHistory game={midGame} members={members} />);

    // Host playing own turn (#2) should NOT show Host override
    const item2 = screen.getByText('#2').closest('li')!;
    expect(item2).toHaveTextContent(/Alice played CAT/i);
    expect(item2).not.toHaveTextContent(/Host override/i);
    expect(item2).not.toHaveTextContent(/Host action/i);

    // Host overriding Bob's PASS (#3, undone by #4) shows override + undone by Alice
    const item3 = screen.getByText('#3').closest('li')!;
    expect(item3).toHaveTextContent(/Bob passed/i);
    expect(item3).toHaveTextContent(/Host override/i);
    expect(item3).toHaveTextContent(/Entered by Alice/i);
    expect(item3).toHaveTextContent(/Undone by Alice/i);

    // UNDO (#4) is logged at top level with target summary & actor
    const item4 = screen.getByText('#4').closest('li')!;
    expect(item4).toHaveTextContent(/Undid #3 \(Bob passed\)/i);
    expect(item4).toHaveTextContent(/Host action/i);
    expect(item4).toHaveTextContent(/By Alice/i);

    // Host overriding Bob's EXCHANGE (#5)
    const item5 = screen.getByText('#5').closest('li')!;
    expect(item5).toHaveTextContent(/Bob exchanged 2 tiles/i);
    expect(item5).toHaveTextContent(/Host override/i);
    expect(item5).toHaveTextContent(/Entered by Alice/i);

    // PAUSE (#6), ADJUST (#7), RESUME (#8), SKIP_TURN (#9)
    expect(screen.getByText('#6').closest('li')!).toHaveTextContent(/Game paused/i);
    expect(screen.getByText('#7').closest('li')!).toHaveTextContent(
      /Bob score adjusted · Table penalty/i,
    );
    expect(screen.getByText('#8').closest('li')!).toHaveTextContent(/Game resumed/i);
    expect(screen.getByText('#9').closest('li')!).toHaveTextContent(/Alice turn skipped/i);

    // Host overriding Bob's MOVE (#10)
    const item10 = screen.getByText('#10').closest('li')!;
    expect(item10).toHaveTextContent(/Bob played AT/i);
    expect(item10).toHaveTextContent(/Host override/i);
    expect(item10).toHaveTextContent(/Entered by Alice/i);

    unmount();

    // Big Screen view Last Move card also displays Host override attribution
    render(
      <GameWorkspace
        game={midGame}
        members={members}
        myMemberId="m3"
        myRole="spectator"
        isHost={false}
        clockOffsetMs={0}
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={vi.fn()}
      />,
    );
    const lastMoveBox = screen.getByText('Last Move').parentElement!;
    expect(lastMoveBox).toHaveTextContent(/Bob played AT/i);
    expect(lastMoveBox).toHaveTextContent(/Host override/i);
    expect(lastMoveBox).toHaveTextContent(/Entered by Alice/i);

    cleanup();

    // Ending + Cancel Ending + Leftovers + Finalize logged in MoveHistory & CSV export
    pushOutcome((s) => beginEndingCommand(s, undefined, 'm1', startMs + 10_000));
    pushOutcome((s) => cancelEndingCommand(s, 'm1', startMs + 11_000));
    pushOutcome((s) => beginEndingCommand(s, 'p2', 'm1', startMs + 12_000));
    pushOutcome((s) => setLeftoversCommand(s, 'p1', ['Q'], 'm1', startMs + 13_000));
    pushOutcome((s) => finalizeCommand(s, 'm1', startMs + 14_000));

    const finishedGame = foldEvents(events)!;
    let capturedJson = '';
    const origBlob = globalThis.Blob;
    vi.stubGlobal(
      'Blob',
      class MockBlob {
        constructor(parts: BlobPart[], opts?: BlobPropertyBag) {
          if (opts?.type?.includes('json')) {
            capturedJson = parts.map((p) => String(p)).join('');
          }
          return new origBlob(parts, opts);
        }
      },
    );
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    render(<ResultsView game={finishedGame} members={members} isHost={false} />);
    expect(screen.getByText('#11').closest('li')!).toHaveTextContent(/Early Ending started/i);
    expect(screen.getByText('#12').closest('li')!).toHaveTextContent(/Ending phase cancelled/i);
    expect(screen.getByText('#13').closest('li')!).toHaveTextContent(/Bob declared out of tiles/i);
    expect(screen.getByText('#14').closest('li')!).toHaveTextContent(/Alice leftovers set: Q/i);
    expect(screen.getByText('#16').closest('li')!).toHaveTextContent(/Scores finalized/i);

    expect(screen.queryByRole('button', {name: /Export CSV/i})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: /Export JSON/i}));
    expect(capturedJson).toContain('"type": "MOVE"');
    expect(capturedJson).toContain('"type": "UNDO"');
    expect(capturedJson).toContain('"type": "PAUSE"');
    expect(capturedJson).toContain('"type": "ENDGAME_ADJUSTMENTS"');
    expect(capturedJson).toContain('"type": "FINALIZE"');

    vi.unstubAllGlobals();
  });

  it('tileSetCache & tilesetApi: excludes built-ins, enforces 50-set LRU cap, auto-restores in Library/Editor/Lobby, and clears cache on delete', async () => {
    // Built-in presets are never cached
    expect(cacheTileSet(BUILTIN_ENGLISH_SET)).toBeNull();
    expect(cacheTileSet(RTL_FIXTURE_SET)).toBeNull();
    expect(loadCachedTileSets()).toHaveLength(0);

    // LRU cap of 50 entries keeps newest sets
    for (let i = 1; i <= MAX_CACHED_TILE_SETS + 5; i++) {
      const hex = i.toString(16).padStart(12, '0');
      cacheTileSet(
        {
          id: `00000000-0000-4000-8000-${hex}`,
          name: `Deck ${i}`,
          version: 1,
          locale: 'en',
          direction: 'ltr',
          tiles: [{symbol: 'A', count: 5, points: 1}],
          blanks: 1,
          rackSize: 7,
          bingoBonus: 50,
        },
        1000 + i,
      );
    }
    const afterCap = loadCachedTileSets();
    expect(afterCap).toHaveLength(MAX_CACHED_TILE_SETS);
    expect(afterCap[0].name).toBe(`Deck ${MAX_CACHED_TILE_SETS + 5}`);
    expect(afterCap.some((s) => s.name === 'Deck 1')).toBe(false);

    // Reset cache to one known custom set simulating prior session before server wipe
    window.localStorage.clear();
    const customId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const customTileSet: TileSet = {
      id: customId,
      name: 'Français Custom',
      version: 1,
      locale: 'fr',
      direction: 'ltr',
      tiles: [
        {symbol: 'E', count: 15, points: 1},
        {symbol: 'É', count: 2, points: 3},
      ],
      blanks: 2,
      rackSize: 7,
      bingoBonus: 50,
    };
    cacheTileSet(customTileSet, 5000);

    const serverDb = new Map<string, TileSet>([[BUILTIN_ENGLISH_SET.id, BUILTIN_ENGLISH_SET]]);
    let postCalls = 0;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.startsWith('/api/tilesets') && method === 'GET' && !url.includes('/api/tilesets/')) {
        const list = Array.from(serverDb.values()).map((ts) => ({
          id: ts.id,
          name: ts.name,
          locale: ts.locale,
          direction: ts.direction,
          tileCount: ts.tiles.reduce((acc, t) => acc + t.count, ts.blanks),
          totalPoints: ts.tiles.reduce((acc, t) => acc + t.count * t.points, 0),
          blanks: ts.blanks,
          rackSize: ts.rackSize,
          bingoBonus: ts.bingoBonus,
          builtIn: ts.id === BUILTIN_ENGLISH_SET.id,
          revision: 1,
          createdAt: 1,
          updatedAt: 1,
          canEdit: ts.id !== BUILTIN_ENGLISH_SET.id,
        }));
        return new Response(JSON.stringify(list), {status: 200});
      }

      if (url === '/api/tilesets' && method === 'POST') {
        postCalls++;
        const payload = JSON.parse(String(init?.body ?? '{}')) as TileSet;
        const id = payload.id ?? 'generated-id';
        if (serverDb.has(id)) {
          return new Response(JSON.stringify({error: 'Tile set already exists.'}), {status: 409});
        }
        const saved = {...payload, id, builtIn: false};
        serverDb.set(id, saved);
        return new Response(
          JSON.stringify({
            ...saved,
            revision: 1,
            createdAt: 2,
            updatedAt: 2,
            canEdit: true,
          }),
          {status: 201},
        );
      }

      if (url === `/api/tilesets/${customId}` && method === 'GET') {
        const found = serverDb.get(customId);
        if (!found) {
          return new Response(JSON.stringify({error: 'Tile set not found.'}), {status: 404});
        }
        return new Response(
          JSON.stringify({
            ...found,
            builtIn: false,
            revision: 1,
            createdAt: 2,
            updatedAt: 2,
            canEdit: true,
          }),
          {status: 200},
        );
      }

      if (url === `/api/tilesets/${customId}` && method === 'DELETE') {
        serverDb.delete(customId);
        return new Response(JSON.stringify({ok: true}), {status: 200});
      }

      return new Response(JSON.stringify({error: 'Not found'}), {status: 404});
    });

    vi.stubGlobal('fetch', fetchMock);

    // Library load auto-restores missing cached set cleanly
    render(
      <MemoryRouter>
        <TileSetsLibraryScreen />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Français Custom')).toBeInTheDocument();
    });
    expect(
      screen.getByText('Restored 1 custom tile set from browser storage.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Cached locally')).toBeInTheDocument();
    expect(postCalls).toBe(1);

    // Explicit delete removes set from both server and browser cache
    fireEvent.click(screen.getByRole('button', {name: /Delete Français Custom/i}));
    fireEvent.click(await screen.findByRole('button', {name: 'Delete Tile Set'}));
    await waitFor(() => {
      expect(loadCachedTileSets()).toHaveLength(0);
    });
    cleanup();

    // Direct editor URL hits 404 after another server reset and auto-restores from local cache
    serverDb.delete(customId);
    cacheTileSet(customTileSet, 6000);
    render(
      <MemoryRouter initialEntries={[`/tilesets/${customId}`]}>
        <Routes>
          <Route path="/tilesets/:id" element={<TileSetEditorScreen />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByDisplayValue('Français Custom')).toBeInTheDocument();
    });
    expect(serverDb.has(customId)).toBe(true);
    cleanup();

    // LobbyScreen also auto-restores missing cached sets into the tile set dropdown
    serverDb.delete(customId);
    const lobbySnapshot: RoomStateSnapshot = {
      roomCode: 'VWXYZ',
      version: 1,
      serverNowMs: Date.now(),
      me: {memberId: 'm1', role: 'player', isHost: true},
      members: [
        {id: 'm1', name: 'Alice', role: 'player', isHost: true, connected: true},
        {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
      ],
      lobbySettings: {
        tileSet: BUILTIN_ENGLISH_SET,
        timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
        scorelessTurnLimit: 6,
        turnOrder: ['m1', 'm2'],
      },
      game: null,
    };

    render(
      <MemoryRouter>
        <LobbyScreen snapshot={lobbySnapshot} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', {name: /tiles ·/i}));
    await waitFor(() => {
      expect(screen.getByRole('option', {name: /Français Custom/i})).toBeInTheDocument();
    });

    vi.unstubAllGlobals();
  });

  it('LocalGameScreen: displays cached custom tile sets in Single-Device Lobby and starts game with selected set', async () => {
    const cachedSet: TileSet = {
      id: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
      name: 'Nordic Pack',
      version: 1,
      locale: 'sv',
      direction: 'ltr',
      tiles: [
        {symbol: 'Å', count: 4, points: 4},
        {symbol: 'A', count: 8, points: 1},
      ],
      blanks: 2,
      rackSize: 7,
      bingoBonus: 50,
    };
    cacheTileSet(cachedSet, 1000);

    render(
      <MemoryRouter>
        <LocalGameScreen />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', {name: /tiles ·/i}));
    const tileSetDialog = screen.getByRole('dialog', {name: STRINGS.lobby.modalTileSetTitle});
    const tileSetSelect = within(tileSetDialog).getByRole('combobox', {name: /Tile Set/i});
    await waitFor(() => {
      expect(within(tileSetSelect).getByRole('option', {name: /Nordic Pack/i})).toBeInTheDocument();
    });

    fireEvent.change(tileSetSelect, {target: {value: cachedSet.id}});
    fireEvent.click(within(tileSetDialog).getByRole('button', {name: 'Close'}));
    fireEvent.click(screen.getAllByRole('button', {name: 'Start Game'})[0]);

    await waitFor(() => {
      expect(useAppStore.getState().localGame?.settings.tileSet.id).toBe(cachedSet.id);
    });

    useAppStore.getState().clearLocalGame();
  });

  it('restoreMissingTileSets: treats 409 conflicts as benign and stops cleanly with a warning on 429 rate limits', async () => {
    const idA = 'cccccccc-1111-4222-8333-444444444444';
    const idB = 'dddddddd-1111-4222-8333-444444444444';
    const makeSet = (id: string, name: string): TileSet => ({
      id,
      name,
      version: 1,
      locale: 'en',
      direction: 'ltr',
      tiles: [{symbol: 'A', count: 5, points: 1}],
      blanks: 1,
      rackSize: 7,
      bingoBonus: 50,
    });
    cacheTileSet(makeSet(idA, 'Set Alpha'), 1000);
    cacheTileSet(makeSet(idB, 'Set Beta'), 2000);

    const postIds: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url === '/api/tilesets' && method === 'POST') {
          const payload = JSON.parse(String(init?.body ?? '{}')) as TileSet;
          postIds.push(payload.id);
          if (payload.id === idB) {
            return new Response(JSON.stringify({error: 'Tile set already exists.'}), {
              status: 409,
            });
          }
          return new Response(
            JSON.stringify({error: 'Too many tile set updates. Please wait a minute.'}),
            {status: 429},
          );
        }
        return new Response(JSON.stringify([]), {status: 200});
      }),
    );

    const result = await tilesetApi.restoreMissingTileSets([]);
    expect(postIds).toEqual([idB, idA]);
    expect(result.restoredCount).toBe(0);
    expect(result.syncWarning).toMatch(/could not be restored right now/i);

    vi.unstubAllGlobals();
  });

  it('Milestone 2 UI: renders personal rack shelf, manual draw typing, spectator big screen rack panel, host rack edit, and Surrender button', () => {
    const players: PlayerInfo[] = [
      {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
      {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
    ];
    const members: Member[] = [
      {id: 'm1', name: 'Alice', role: 'player', isHost: false, connected: true},
      {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
      {id: 'm3', name: 'Charlie', role: 'spectator', isHost: true, connected: true},
    ];
    const manualSettings: GameSettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'manual',
    };
    const startEv = createStartEvent(manualSettings, players, 0, 1000);
    const state = foldEvents([startEv])!;
    state.racks = {p1: ['H', 'E', 'L', 'L', 'O'], p2: ['Q', 'Z']};

    // 1. Personal rack shelf & manual draw typing input for player p1
    render(
      <GameWorkspace
        game={state}
        members={members}
        myMemberId="m1"
        myRole="player"
        isHost={false}
        clockOffsetMs={0}
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', {name: /Place tile H/i})).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: /Add Drawn Tiles/i}));
    expect(screen.getByPlaceholderText(/Type drawn tiles/i)).toBeInTheDocument();
    expect(screen.getByRole('button', {name: /Update Rack/i})).toBeInTheDocument();

    cleanup();

    // 2. Spectator Big Screen panel showing all racks and bag counts
    const specSnap: RoomStateSnapshot = {
      roomCode: 'ABCD1',
      version: 2,
      serverNowMs: Date.now(),
      me: {memberId: 'm3', role: 'spectator', isHost: true},
      members: [
        {id: 'm1', name: 'Alice', role: 'player', isHost: false, connected: true},
        {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
        {id: 'm3', name: 'Charlie', role: 'spectator', isHost: true, connected: true},
      ],
      lobbySettings: {
        tileSet: BUILTIN_ENGLISH_SET,
        timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
        scorelessTurnLimit: 6,
        turnOrder: ['m1', 'm2'],
        distributionMode: 'manual',
      },
      game: projectGameStateForViewer(state, 'spectator'),
    };

    render(
      <GameWorkspace
        game={specSnap.game!}
        members={specSnap.members}
        myMemberId="m3"
        myRole="spectator"
        isHost={true}
        clockOffsetMs={0}
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={vi.fn()}
      />,
    );

    expect(screen.getByText(/All Player Racks/i)).toBeInTheDocument();
    expect(screen.getByText(/Tile Bag & Pool/i)).toBeInTheDocument();
    expect(screen.getByText(/Bag Total/i)).toBeInTheDocument();

    cleanup();

    // 3. Early Ending button in HUD Details when player has tiles remaining during in_progress game
    const earlyEndState = foldEvents([startEv])!;
    earlyEndState.racks = {p1: ['A', 'B'], p2: []};
    render(
      <>
        <GameSidePanel />
        <GameWorkspace
          game={earlyEndState}
          members={members}
          myMemberId="m1"
          myRole="player"
          isHost={false}
          clockOffsetMs={0}
          onSubmitMove={vi.fn()}
          onPass={vi.fn()}
          onExchange={vi.fn()}
          onPause={vi.fn()}
          onResume={vi.fn()}
          onUndo={vi.fn()}
          onSkipTurn={vi.fn()}
          onAdjustScore={vi.fn()}
          onEndGame={vi.fn()}
        />
      </>,
    );
    fireEvent.click(screen.getByRole('button', {name: /Open side panel/i}));
    const earlyEndingBtn = screen.getByRole('button', {name: /^Early Ending$/i});
    expect(earlyEndingBtn).toBeInTheDocument();
    fireEvent.click(earlyEndingBtn);
    expect(screen.getByText(/No finisher bonus is awarded/i)).toBeInTheDocument();
  });

  it('Milestone 2 UI - Lobby: host selects distributionMode and emits UPDATE_SETTINGS, non-host sees read-only mode', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([]), {status: 200})),
    );
    const sendIntentSpy = vi.fn();
    useAppStore.setState({sendIntent: sendIntentSpy} as Partial<
      ReturnType<typeof useAppStore.getState>
    >);

    const makeSnapshot = (
      isHost: boolean,
      distributionMode?: 'off' | 'manual',
    ): RoomStateSnapshot => ({
      roomCode: 'LOBBY',
      version: 1,
      serverNowMs: Date.now(),
      me: {memberId: isHost ? 'm1' : 'm2', role: 'player', isHost},
      members: [
        {id: 'm1', name: 'Alice', role: 'player', isHost: true, connected: true},
        {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
      ],
      lobbySettings: {
        tileSet: BUILTIN_ENGLISH_SET,
        timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
        scorelessTurnLimit: 6,
        turnOrder: ['m1', 'm2'],
        distributionMode,
      },
      game: null,
    });

    const {rerender} = render(
      <MemoryRouter>
        <LobbyScreen snapshot={makeSnapshot(true, 'off')} />
      </MemoryRouter>,
    );

    const mainEl = document.querySelector('[data-lobby-theme]') as HTMLElement;
    expect(mainEl).toHaveAttribute('data-lobby-theme', 'score-tracker');
    expect(screen.getByText(STRINGS.lobby.modeScoreTracker)).toBeInTheDocument();

    const withRackCheckbox = screen.getByRole('checkbox', {name: STRINGS.lobby.withRackLabel});
    expect(withRackCheckbox).not.toBeChecked();
    fireEvent.click(withRackCheckbox);

    expect(sendIntentSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'UPDATE_SETTINGS',
        distributionMode: 'manual',
      }),
    );

    rerender(
      <MemoryRouter>
        <LobbyScreen snapshot={makeSnapshot(false, 'manual')} />
      </MemoryRouter>,
    );
    expect(screen.getByText(STRINGS.lobby.modeScoreTracker)).toBeInTheDocument();
    expect(screen.getByRole('button', {name: /Toggle mode:/i})).toBeDisabled();
    const roWithRack = screen.getByRole('checkbox', {name: STRINGS.lobby.withRackLabel});
    expect(roWithRack).toBeChecked();
    expect(roWithRack).toBeDisabled();
    vi.unstubAllGlobals();
  });

  it('Milestone 2 UI - RackShelf & Play Entry: contiguous typing ("CD?"), off-turn/paused edits, tap-to-place + blank prompt, replaces full palette in manual mode', () => {
    const players: PlayerInfo[] = [
      {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
      {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
    ];
    const members: Member[] = [
      {id: 'm1', name: 'Alice', role: 'player', isHost: false, connected: true},
      {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
    ];
    const manualSettings: GameSettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'manual',
    };
    const ev1 = createStartEvent(manualSettings, players, 0, 1000);
    let state = foldEvents([ev1])!;
    const sr = setRackCommand(state, 'p1', ['A', 'B', '?'], 'm1', 1100);
    if (!sr.ok) throw new Error(sr.message);
    state = foldEvents([ev1, sr.event])!;
    // Pass so it is Bob's turn (p2), leaving Alice (m1) off-turn
    const ps = passCommand(state, 'p1', 'm1', 1200);
    if (!ps.ok) throw new Error(ps.message);
    const pausedEv = pauseCommand(foldEvents([ev1, sr.event, ps.event])!, 'host', 1300);
    if (!pausedEv.ok) throw new Error(pausedEv.message);

    const pausedOffTurnPlayerGame = projectGameStateForViewer(
      foldEvents([ev1, sr.event, ps.event, pausedEv.event])!,
      'player',
      'p1',
    );
    const onSetRack = vi.fn();

    const {rerender} = render(
      <GameWorkspace
        game={pausedOffTurnPlayerGame}
        members={members}
        myMemberId="m1"
        myRole="player"
        isHost={false}
        clockOffsetMs={0}
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={vi.fn()}
        onSetRack={onSetRack}
      />,
    );

    // RackDock draw modal input and Update Rack button must be enabled even when off-turn & paused (SPEC §14.2)
    fireEvent.click(screen.getByRole('button', {name: /Add Drawn Tiles/i}));
    const rackInput = screen.getByPlaceholderText(/Type drawn tiles/i) as HTMLInputElement;
    const updateBtn = screen.getByRole('button', {name: /Update Rack/i});
    expect(rackInput).not.toBeDisabled();
    fireEvent.change(rackInput, {target: {value: 'CD?'}});
    fireEvent.click(screen.getByRole('button', {name: /Stage typed tiles/i}));
    expect(updateBtn).not.toBeDisabled();
    fireEvent.click(updateBtn);
    expect(onSetRack).toHaveBeenCalledWith(['C', 'D', '?']);

    // Now render on Alice's active turn using projected player state (only myRack present, no racks field)
    const activePlayerGame = projectGameStateForViewer(state, 'player', 'p1');
    useAppStore.setState({
      draftTiles: [],
      cursor: {r: 7, c: 7, dir: 'along'},
      blankPending: false,
    });

    rerender(
      <GameWorkspace
        game={activePlayerGame}
        members={members}
        myMemberId="m1"
        myRole="player"
        isHost={false}
        clockOffsetMs={0}
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={vi.fn()}
        onSetRack={onSetRack}
      />,
    );

    // Full 27-letter alphabet palette (e.g., Z not on rack) must NOT render while blankPending is false
    expect(screen.queryByRole('button', {name: /Place Z/i})).not.toBeInTheDocument();

    // Tap regular rack tile 'A' -> places at cursor (7,7)
    fireEvent.click(screen.getByRole('button', {name: /^Place tile A/i}));
    expect(useAppStore.getState().draftTiles).toEqual([{r: 7, c: 7, symbol: 'A', blank: false}]);

    // Tap blank rack tile '?' -> opens blank selection modal dialog without inline TilePalette
    fireEvent.click(screen.getByRole('button', {name: /Place blank tile/i}));
    const blankDialog = screen.getByRole('dialog', {
      name: /Choose the letter this blank tile represents/i,
    });
    expect(blankDialog).toBeInTheDocument();
    expect(
      within(blankDialog).queryByRole('button', {name: /Backspace last placed tile/i}),
    ).not.toBeInTheDocument();
    fireEvent.click(within(blankDialog).getByRole('button', {name: /Place E/i}));
    expect(useAppStore.getState().draftTiles).toEqual([
      {r: 7, c: 7, symbol: 'A', blank: false},
      {r: 7, c: 8, symbol: 'E', blank: true},
    ]);
    expect(
      screen.queryByRole('dialog', {name: /Choose the letter this blank tile represents/i}),
    ).not.toBeInTheDocument();
  });

  it('Milestone 2 UI - Big Screen Privacy: player switching to Big Screen sees tile-back counts & Unseen Tiles without opponent letters', () => {
    const players: PlayerInfo[] = [
      {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
      {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
    ];
    const members: Member[] = [
      {id: 'm1', name: 'Alice', role: 'player', isHost: false, connected: true},
      {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
    ];
    const manualSettings: GameSettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'manual',
    };
    const ev1 = createStartEvent(manualSettings, players, 0, 1000);
    let state = foldEvents([ev1])!;
    const r1 = setRackCommand(state, 'p1', ['A', 'E'], 'm1', 1100);
    if (!r1.ok) throw new Error(r1.message);
    state = foldEvents([ev1, r1.event])!;
    const r2 = setRackCommand(state, 'p2', ['Q', 'Z'], 'm2', 1200);
    if (!r2.ok) throw new Error(r2.message);
    state = foldEvents([ev1, r1.event, r2.event])!;

    const playerViewGame = projectGameStateForViewer(state, 'player', 'p1');
    useAppStore.setState({viewModeOverride: 'board'});

    render(
      <GameWorkspace
        game={playerViewGame}
        members={members}
        myMemberId="m1"
        myRole="player"
        isHost={false}
        clockOffsetMs={0}
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={vi.fn()}
      />,
    );

    expect(screen.getByText(/Unseen Tiles/i)).toBeInTheDocument();
    expect(screen.queryByText(/All Player Racks/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Empty rack/i)).not.toBeInTheDocument();
    expect(screen.getAllByText(/2 tiles/i).length).toBeGreaterThanOrEqual(2);
  });

  it('Milestone 2 UI - HostControls & HostRackEditModal: opens Host Rack Override, calls onHostSetRack, and enables Undo when only SET_RACK exists', () => {
    const players: PlayerInfo[] = [
      {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
      {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
    ];
    const members: Member[] = [
      {id: 'm1', name: 'Alice', role: 'player', isHost: false, connected: true},
      {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
      {id: 'm3', name: 'Charlie', role: 'spectator', isHost: true, connected: true},
    ];
    const manualSettings: GameSettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'manual',
    };
    const ev1 = createStartEvent(manualSettings, players, 0, 1000);
    const s0 = foldEvents([ev1])!;
    const sr = setRackCommand(s0, 'p1', ['A', 'B'], 'm1', 1100);
    if (!sr.ok) throw new Error(sr.message);
    const afterRackState = foldEvents([ev1, sr.event])!;
    const hostGame = projectGameStateForViewer(afterRackState, 'spectator');
    const onHostSetRack = vi.fn();

    render(
      <GameWorkspace
        game={hostGame}
        members={members}
        myMemberId="m3"
        myRole="spectator"
        isHost={true}
        clockOffsetMs={0}
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={vi.fn()}
        onHostSetRack={onHostSetRack}
      />,
    );

    fireEvent.click(screen.getByRole('button', {name: /Show Host Controls/i}));
    // Undo button must be enabled when only SET_RACK exists (SPEC §14.6)
    expect(screen.getByRole('button', {name: /Undo Last/i})).not.toBeDisabled();

    fireEvent.click(screen.getByRole('button', {name: /Edit Player Rack/i}));
    const playerSelect = screen.getByLabelText(/Select Player/i) as HTMLSelectElement;
    fireEvent.change(playerSelect, {target: {value: 'p2'}});
    const overrideInput = screen.getByPlaceholderText(/e\.g\./i) as HTMLInputElement;
    fireEvent.change(overrideInput, {target: {value: 'Q?'}});
    fireEvent.click(screen.getByRole('button', {name: /Apply Override/i}));

    expect(onHostSetRack).toHaveBeenCalledWith('p2', ['Q', '?']);
  });

  it('Milestone 2 UI - Manual Exchange: selecting rack tiles in Exchange dialog passes symbols and enforces bagTotal, while empty bag blocks exchange', () => {
    const players: PlayerInfo[] = [
      {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
      {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
    ];
    const manualSettings: GameSettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'manual',
    };
    const ev1 = createStartEvent(manualSettings, players, 0, 1000);
    const baseState = foldEvents([ev1])!;
    const projected: GameState = {
      ...projectGameStateForViewer(baseState, 'player', 'p1'),
      myRack: ['H', 'E', 'L', 'O'],
      bagTotal: 2,
    };
    const onExchange = vi.fn();

    const {rerender} = render(
      <RackDock
        settings={projected.settings}
        board={projected.board}
        myRack={projected.myRack ?? []}
        bagTotal={2}
        draftTiles={[]}
        canAct
        canEditRack
        onPlaceTile={vi.fn()}
        onSetRack={vi.fn()}
        onExchange={onExchange}
      />,
    );

    fireEvent.click(screen.getByRole('button', {name: 'Exchange'}));
    const dialog = screen.getByRole('dialog', {name: 'Exchange'});
    const confirmBtn = within(dialog).getByRole('button', {name: /Exchange \(0\)/i});
    expect(confirmBtn).toBeDisabled();

    const btnH = within(dialog).getByRole('button', {name: 'H'});
    const btnE = within(dialog).getByRole('button', {name: 'E'});
    const btnL = within(dialog).getByRole('button', {name: 'L'});
    fireEvent.click(btnH);
    fireEvent.click(btnE);
    // bagTotal is 2, so clicking a 3rd tile does not exceed maxSelectable=2
    fireEvent.click(btnL);
    expect(btnL).toHaveAttribute('aria-pressed', 'false');

    const readyBtn = within(dialog).getByRole('button', {name: /Exchange \(2\)/i});
    expect(readyBtn).not.toBeDisabled();
    fireEvent.click(readyBtn);
    expect(onExchange).toHaveBeenCalledWith(2, ['H', 'E']);

    // Empty bag blocks exchange with explicit message
    rerender(
      <RackDock
        settings={projected.settings}
        board={projected.board}
        myRack={projected.myRack ?? []}
        bagTotal={0}
        draftTiles={[]}
        canAct
        canEditRack
        onPlaceTile={vi.fn()}
        onSetRack={vi.fn()}
        onExchange={onExchange}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Exchange'}));
    expect(screen.getByText(/Bag is empty/i)).toBeInTheDocument();
  });

  it('Milestone 2 UI - Audit Log & EndingView: MoveHistory and ResultsView CSV export include SET_RACK & HOST_SET_RACK, and EndingView displays surrender banner for projected player view', () => {
    const players: PlayerInfo[] = [
      {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
      {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
    ];
    const members: Member[] = [
      {id: 'm1', name: 'Alice', role: 'player', isHost: false, connected: true},
      {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
      {id: 'm3', name: 'Charlie', role: 'spectator', isHost: true, connected: true},
    ];
    const manualSettings: GameSettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'manual',
    };
    const evStart = createStartEvent(manualSettings, players, 0, 1000);
    const events: GameEvent[] = [evStart];
    const push = (
      fn: (
        s: GameState,
      ) =>
        | {ok: true; event: GameEvent}
        | {ok: true; events: readonly GameEvent[]}
        | {ok: false; message: string},
    ) => {
      const res = fn(foldEvents(events)!);
      if (!res.ok) throw new Error(res.message);
      if ('events' in res) {
        events.push(...res.events);
      } else {
        events.push(res.event);
      }
    };
    push((s) => setRackCommand(s, 'p1', ['A', 'B'], 'm1', 1100));
    push((s) => hostSetRackCommand(s, 'p2', ['Q'], 'm3', 1200));
    push((s) => beginEndingCommand(s, 'p1', 'm1', 1300));

    const endingPlayerProjected = projectGameStateForViewer(foldEvents(events)!, 'player', 'p1');

    const {unmount} = render(
      <EndingView
        game={endingPlayerProjected}
        isHost={false}
        myMemberId="m1"
        onSetLeftovers={vi.fn()}
        onCancelEnding={vi.fn()}
        onFinalize={vi.fn()}
      />,
    );
    expect(screen.getByText(/Ending declared by/i)).toHaveTextContent(
      'Ending declared by Alice (with remaining tiles) — verify each player’s leftover tiles to finalize scores',
    );
    unmount();

    push((s) => finalizeCommand(s, 'm3', 1400));
    const finishedSpecView = projectGameStateForViewer(foldEvents(events)!, 'spectator');

    let capturedJson = '';
    const origBlob = globalThis.Blob;
    vi.stubGlobal(
      'Blob',
      class MockBlob {
        constructor(parts: BlobPart[], opts?: BlobPropertyBag) {
          if (opts?.type?.includes('json')) {
            capturedJson = parts.map((p) => String(p)).join('');
          }
          return new origBlob(parts, opts);
        }
      },
    );
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    render(<ResultsView game={finishedSpecView} members={members} isHost={true} />);
    const historyCard = screen.getByText(/Move & Action Log/i).closest('div')!.parentElement!;
    const item2 = within(historyCard).getByText('#2').closest('li')!;
    expect(item2).toHaveTextContent(/Alice updated rack: A B/i);
    const item3 = within(historyCard).getByText('#3').closest('li')!;
    expect(item3).toHaveTextContent(/Bob rack set to: Q/i);
    expect(item3).toHaveTextContent(/Host override/i);
    expect(item3).toHaveTextContent(/Charlie/i);

    expect(screen.queryByRole('button', {name: /Export CSV/i})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: /Export JSON/i}));
    expect(capturedJson).toContain('SET_RACK');
    expect(capturedJson).toContain('HOST_SET_RACK');
    expect(capturedJson).toContain('"byMemberId": "m3"');
    vi.unstubAllGlobals();
  });

  it('Milestone 2 UI - Letter Distribution Grid: renders Spectator Big Screen grid in tileSet order with E × N, Bag Total, and text-marked exhausted (0) letters', () => {
    const players: PlayerInfo[] = [
      {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
      {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
    ];
    const members: Member[] = [
      {id: 'm1', name: 'Alice', role: 'player', isHost: false, connected: true},
      {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
      {id: 'm3', name: 'Charlie', role: 'spectator', isHost: true, connected: true},
    ];
    const manualSettings: GameSettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'manual',
    };
    const evStart = createStartEvent(manualSettings, players, 0, 1000);
    // Exhaust Q (total 1 in English) and take 5 E's (leaving 7 of 12 E's)
    const r1 = setRackCommand(
      foldEvents([evStart])!,
      'p1',
      ['Q', 'E', 'E', 'E', 'E', 'E'],
      'm1',
      1100,
    );
    if (!r1.ok) throw new Error(r1.message);
    const specGame = projectGameStateForViewer(foldEvents([evStart, r1.event])!, 'spectator');

    render(
      <GameWorkspace
        game={specGame}
        members={members}
        myMemberId="m3"
        myRole="spectator"
        isHost={true}
        clockOffsetMs={0}
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={vi.fn()}
      />,
    );

    const grid = screen.getByRole('region', {name: /Tile Bag & Pool Breakdown/i});
    // E has 12 - 5 = 7 remaining -> shows E ×7
    expect(within(grid).getByLabelText(/^E: 7 of 12 remaining$/i)).toHaveTextContent(/E\s*×7/i);
    // Exhausted Q (0 of 1 remaining) MUST still appear in grid with explicit text marker (not hidden / not color-only)
    const qCell = within(grid).getByLabelText(/^Q: 0 of 1 remaining \(exhausted\)$/i);
    expect(qCell).toBeInTheDocument();
    expect(qCell).toHaveTextContent(/×0.*Out/i);

    // Verify grid items follow exact BUILTIN_ENGLISH_SET order (A..Z, then ?)
    const symbolsInOrder = Array.from(grid.querySelectorAll('[data-dist-symbol]')).map((el) =>
      el.getAttribute('data-dist-symbol'),
    );
    expect(symbolsInOrder).toEqual([...BUILTIN_ENGLISH_SET.tiles.map((t) => t.symbol), '?']);
    expect(screen.getByText(/Bag Total:\s*94/i)).toBeInTheDocument();
  });

  it('Milestone 2 UI - Add Drawn Tiles Bar: quick-tap symbol grid shows remaining-count hints and inline warning on exhausted letter (e.g. second Q)', () => {
    const players: PlayerInfo[] = [
      {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
      {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
    ];
    const members: Member[] = [
      {id: 'm1', name: 'Alice', role: 'player', isHost: false, connected: true},
      {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
    ];
    const manualSettings: GameSettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'manual',
    };
    const evStart = createStartEvent(manualSettings, players, 0, 1000);
    const r1 = setRackCommand(foldEvents([evStart])!, 'p1', ['Q'], 'm1', 1100);
    if (!r1.ok) throw new Error(r1.message);
    const playerGame = projectGameStateForViewer(foldEvents([evStart, r1.event])!, 'player', 'p1');
    const onSetRack = vi.fn();

    render(
      <GameWorkspace
        game={playerGame}
        members={members}
        myMemberId="m1"
        myRole="player"
        isHost={false}
        clockOffsetMs={0}
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={vi.fn()}
        onSetRack={onSetRack}
      />,
    );

    fireEvent.click(screen.getByRole('button', {name: /Add Drawn Tiles/i}));
    expect(screen.getByRole('heading', {name: /Add Drawn Tiles/i})).toBeInTheDocument();
    // Exhausted Q (0 left since Q is on p1's rack) is omitted from quick-tap grid; A has 9 left
    const quickA = screen.getByRole('button', {name: /^Add A \(9 left\)$/i});
    expect(quickA).toBeInTheDocument();
    expect(screen.queryByRole('button', {name: /^Add Q \(/i})).not.toBeInTheDocument();

    // Typing 'QQ' directly and staging triggers inline exhausted warning without calling onSetRack
    const rackInput = screen.getByPlaceholderText(/Type drawn tiles/i);
    fireEvent.change(rackInput, {target: {value: 'QQ'}});
    fireEvent.click(screen.getByRole('button', {name: /Stage typed tiles/i}));
    expect(onSetRack).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(/only 1 left in the pool/i);

    // Tapping available letter A stages it and clicking Update Rack commits ['Q', 'A']
    fireEvent.click(quickA);
    fireEvent.click(screen.getByRole('button', {name: /Update Rack/i}));
    expect(onSetRack).toHaveBeenCalledWith(['Q', 'A']);
  });

  it('Milestone 2 UI - LocalGameScreen: uses turnIndex for active player SET_RACK and preserves off-mode UI unchanged', () => {
    // 1. Manual local game: SET_RACK updates players[localGame.turnIndex]
    const players: PlayerInfo[] = [
      {id: 'local-1', memberId: 'local-1', name: 'Alice', color: '#0F5132'},
      {id: 'local-2', memberId: 'local-2', name: 'Bob', color: '#1D4ED8'},
    ];
    const manualSettings: GameSettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'manual',
    };
    const evStart = createStartEvent(manualSettings, players, 0, 1000);
    const localGame = foldEvents([evStart])!;
    useAppStore.setState({localEvents: [evStart], localGame});

    const {unmount} = render(<LocalGameScreen />);
    fireEvent.click(screen.getByRole('button', {name: /Reveal/i}));
    fireEvent.click(screen.getByRole('button', {name: /Add Drawn Tiles/i}));
    const rackInput = screen.getByPlaceholderText(/Type drawn tiles/i);
    fireEvent.change(rackInput, {target: {value: 'AB'}});
    fireEvent.click(screen.getByRole('button', {name: /Stage typed tiles/i}));
    fireEvent.click(screen.getByRole('button', {name: /Update Rack/i}));

    expect(useAppStore.getState().localGame?.racks?.['local-1']).toEqual(['A', 'B']);
    unmount();

    // 2. Default off-mode Single-Device game behaves identically to v1.0
    useAppStore.getState().clearLocalGame();
    useAppStore.getState().resetLocalLobby();
    render(
      <>
        <GameSidePanel />
        <LocalGameScreen />
      </>,
    );
    fireEvent.click(screen.getAllByRole('button', {name: 'Start Game'})[0]);

    expect(screen.getByRole('button', {name: /Place Z/i})).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: /Open side panel/i}));
    expect(screen.getByRole('button', {name: 'Out of tiles'})).toBeInTheDocument();
    expect(screen.getByRole('button', {name: 'Early Ending'})).toBeInTheDocument();
    expect(screen.queryByText(/Your Rack/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Add Drawn Tiles/i)).not.toBeInTheDocument();
  });

  it('Milestone 3 UI - Lobby & LocalGameScreen: exposes auto mode in online LobbyScreen and excludes auto from LocalGameScreen', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([]), {status: 200})),
    );
    const sendIntentSpy = vi.fn();
    useAppStore.setState({sendIntent: sendIntentSpy} as Partial<
      ReturnType<typeof useAppStore.getState>
    >);

    const snap: RoomStateSnapshot = {
      roomCode: 'AUTO1',
      version: 1,
      serverNowMs: Date.now(),
      me: {memberId: 'm1', role: 'player', isHost: true},
      members: [
        {id: 'm1', name: 'Alice', role: 'player', isHost: true, connected: true},
        {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
      ],
      lobbySettings: {
        tileSet: BUILTIN_ENGLISH_SET,
        timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
        scorelessTurnLimit: 6,
        turnOrder: ['m1', 'm2'],
        distributionMode: 'off',
      },
      game: null,
    };

    const {rerender, unmount} = render(
      <MemoryRouter>
        <LobbyScreen snapshot={snap} />
      </MemoryRouter>,
    );

    expect(document.querySelector('[data-lobby-theme]')).toHaveAttribute(
      'data-lobby-theme',
      'score-tracker',
    );
    expect(screen.getByRole('checkbox', {name: STRINGS.lobby.withRackLabel})).toBeInTheDocument();

    const toggleModeBtn = screen.getByRole('button', {name: /Toggle mode: currently Score Tracker/i});
    fireEvent.click(toggleModeBtn);
    expect(sendIntentSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'UPDATE_SETTINGS',
        distributionMode: 'auto',
      }),
    );

    rerender(
      <MemoryRouter>
        <LobbyScreen
          snapshot={{
            ...snap,
            me: {memberId: 'm2', role: 'player', isHost: false},
            lobbySettings: {...snap.lobbySettings, distributionMode: 'auto'},
          }}
        />
      </MemoryRouter>,
    );
    expect(document.querySelector('[data-lobby-theme]')).toHaveAttribute(
      'data-lobby-theme',
      'full-game',
    );
    expect(screen.getByText(STRINGS.lobby.modeFullGame)).toBeInTheDocument();
    expect(
      screen.queryByRole('checkbox', {name: STRINGS.lobby.withRackLabel}),
    ).not.toBeInTheDocument();
    unmount();

    // Single-Device uses identical unified LobbyScreen standalone Distribution tile
    useAppStore.getState().clearLocalGame();
    useAppStore.getState().resetLocalLobby();
    render(<LocalGameScreen />);
    expect(screen.getByText(STRINGS.lobby.modeScoreTracker)).toBeInTheDocument();
    expect(screen.getByRole('checkbox', {name: STRINGS.lobby.withRackLabel})).not.toBeChecked();
    expect(
      screen.getByRole('button', {name: /Toggle mode: currently Score Tracker/i}),
    ).toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it('Milestone 3 UI - Auto Mode Play, Exchange Guard, Endgame Prompt, Read-Only Leftovers, and JSON Privacy', async () => {
    const players: PlayerInfo[] = [
      {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
      {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
    ];
    const members: Member[] = [
      {id: 'm1', name: 'Alice', role: 'player', isHost: true, connected: true},
      {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
    ];
    const smallSet: TileSet = {
      ...BUILTIN_ENGLISH_SET,
      id: 'small-ui-auto',
      rackSize: 5,
      blanks: 0,
      tiles: [
        {symbol: 'H', count: 1, points: 4},
        {symbol: 'E', count: 2, points: 1},
        {symbol: 'L', count: 2, points: 1},
        {symbol: 'O', count: 1, points: 1},
        {symbol: 'A', count: 2, points: 1},
        {symbol: 'B', count: 1, points: 3},
        {symbol: 'C', count: 1, points: 3},
      ],
    };
    const autoSettings: GameSettings = {
      tileSet: smallSet,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'auto',
    };
    const evStart = {
      ...createStartEvent(autoSettings, players, 0, 1000),
      bagOrder: ['H', 'E', 'L', 'L', 'O', 'A', 'A', 'B', 'C', 'E'],
    } as GameEvent;

    // 1. Auto-mode game with bagTotal = 3 < rackSize (5): RackShelf hides manual typing, MovePreview blocks exchange, HostControls hides Edit Player Rack
    const lowBagSet: TileSet = {
      ...smallSet,
      tiles: [...smallSet.tiles, {symbol: 'D', count: 3, points: 2}],
    };
    const lowBagStart = {
      ...createStartEvent({...autoSettings, tileSet: lowBagSet}, players, 0, 1000),
      bagOrder: ['H', 'E', 'L', 'L', 'O', 'A', 'A', 'B', 'C', 'E', 'D', 'D', 'D'],
    } as GameEvent;
    const lowBagState = foldEvents([lowBagStart])!;
    const p1LowBagView = projectGameStateForViewer(lowBagState, 'player', 'p1');
    const onEndGameSpy = vi.fn();

    const {rerender} = render(
      <>
        <GameSidePanel />
        <GameWorkspace
          game={p1LowBagView}
          members={members}
          myMemberId="m1"
          myRole="player"
          isHost={true}
          clockOffsetMs={0}
          onSubmitMove={vi.fn()}
          onPass={vi.fn()}
          onExchange={vi.fn()}
          onPause={vi.fn()}
          onResume={vi.fn()}
          onUndo={vi.fn()}
          onSkipTurn={vi.fn()}
          onAdjustScore={vi.fn()}
          onEndGame={onEndGameSpy}
          onSetRack={vi.fn()}
          onHostSetRack={vi.fn()}
        />
      </>,
    );

    fireEvent.click(screen.getByRole('button', {name: /Open side panel/i}));
    expect(screen.getAllByText(/Full Automated Game/i).length).toBeGreaterThanOrEqual(1);
    fireEvent.click(screen.getByRole('button', {name: /Close side panel/i}));
    expect(screen.getAllByRole('button', {name: /^Place tile /i})).toHaveLength(5);
    expect(screen.queryByRole('button', {name: /Add Drawn Tiles/i})).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/Type drawn tiles/i)).not.toBeInTheDocument();

    // Open Host Controls -> Edit Player Rack must NOT be rendered in 'auto' mode
    fireEvent.click(screen.getByRole('button', {name: /Show host controls/i}));
    expect(screen.queryByRole('button', {name: /Edit Player Rack/i})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: /Open Host Controls/i}));
    expect(screen.queryByRole('button', {name: /Apply Override/i})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: /Close Host Controls/i}));

    // Open Exchange dialog when bagTotal = 3 < rackSize = 5 -> Exchange (0) must stay disabled and explain minimum
    fireEvent.click(screen.getByRole('button', {name: /^Exchange$/i}));
    expect(screen.getByText(/at least 5 tiles in the bag/i)).toBeInTheDocument();
    expect(screen.getByRole('button', {name: /^Exchange \(0\)$/i})).toBeDisabled();
    fireEvent.click(screen.getByRole('button', {name: /^Close$/i}));

    // 2. Move empties p1's rack when bag is empty -> GameWorkspace stays in_progress and shows endgame prompt
    const emptyBagState0 = foldEvents([evStart])!;
    const m1 = playMoveCommand(
      emptyBagState0,
      'p1',
      [
        {r: 7, c: 3, symbol: 'H', blank: false},
        {r: 7, c: 4, symbol: 'E', blank: false},
        {r: 7, c: 5, symbol: 'L', blank: false},
        {r: 7, c: 6, symbol: 'L', blank: false},
        {r: 7, c: 7, symbol: 'O', blank: false},
      ],
      'm1',
      2000,
    );
    if (!m1.ok) throw new Error(m1.message);
    const afterEmptyState = foldEvents([evStart, m1.event])!;
    const p1AfterEmpty = projectGameStateForViewer(afterEmptyState, 'player', 'p1');

    rerender(
      <GameWorkspace
        game={p1AfterEmpty}
        members={members}
        myMemberId="m1"
        myRole="player"
        isHost={true}
        clockOffsetMs={0}
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={onEndGameSpy}
        onSetRack={vi.fn()}
        onHostSetRack={vi.fn()}
      />,
    );

    const dialog = screen.getByRole('dialog', {name: 'Out of tiles'});
    expect(within(dialog).getByText(/Alice/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/is out of tiles/i)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', {name: 'Out of tiles'}));
    expect(onEndGameSpy).toHaveBeenCalledWith('p1');

    // 3. EndingView in auto mode: auto-filled leftovers are read-only (no tile palette or remove buttons)
    const endRes = beginEndingCommand(afterEmptyState, 'p1', 'm1', 3000);
    if (!endRes.ok) throw new Error(endRes.message);
    const endingState = foldEvents([evStart, m1.event, endRes.event])!;
    const endingView = projectGameStateForViewer(endingState, 'player', 'p1');
    const onSetLeftoversSpy = vi.fn();

    rerender(
      <EndingView
        game={endingView}
        isHost={true}
        myMemberId="m1"
        onSetLeftovers={onSetLeftoversSpy}
        onCancelEnding={vi.fn()}
        onFinalize={vi.fn()}
      />,
    );
    expect(screen.queryByLabelText(/Remove last leftover/i)).not.toBeInTheDocument();
    expect(screen.getByText(/auto-filled from racks/i)).toBeInTheDocument();

    // 4. Active projections strip bagOrder/nextBagOrder/.bag, while finished ResultsView JSON export preserves unredacted replay history (SPEC 3 / Patch v1.8)
    expect(JSON.stringify(endingView)).not.toContain('"bagOrder"');
    expect(JSON.stringify(endingView)).not.toContain('"nextBagOrder"');

    const finRes = finalizeCommand(endingState, 'm1', 4000);
    if (!finRes.ok) throw new Error(finRes.message);
    const finishedRaw = foldEvents([evStart, m1.event, endRes.event, ...finRes.events])!;
    const finishedSpec = projectGameStateForViewer(finishedRaw, 'spectator');

    let capturedBlobText = '';
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn((blob: Blob) => {
      void blob.text().then((t) => {
        capturedBlobText = t;
      });
      return 'blob:mock-url';
    });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    try {
      rerender(<ResultsView game={finishedSpec} members={members} isHost={true} />);
      fireEvent.click(screen.getByRole('button', {name: /Export JSON/i}));
      await waitFor(() => expect(capturedBlobText.length).toBeGreaterThan(0));
      const parsed = JSON.parse(capturedBlobText) as {
        bag?: unknown;
        events: Array<{bagOrder?: string[]}>;
      };
      expect(parsed.bag).toBeUndefined();
      expect(parsed.events[0]?.bagOrder).toEqual(['H', 'E', 'L', 'L', 'O', 'A', 'A', 'B', 'C', 'E']);
    } finally {
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
    }
  });

  it('Milestone 4 UI (SPEC 17) - LocalGameScreen Setup, Crypto RNG Auto Start/Exchange/Rematch, and Local Pool Metrics', () => {
    useAppStore.getState().clearLocalGame();
    const getRandomValuesSpy = vi.spyOn(window.crypto, 'getRandomValues');

    const {unmount} = render(<LocalGameScreen />);
    expect(screen.getByText(STRINGS.lobby.modeScoreTracker)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: /Toggle mode: currently Score Tracker/i}));
    fireEvent.click(screen.getAllByRole('button', {name: 'Start Game'})[0]);

    const startState = useAppStore.getState().localGame!;
    expect(startState).not.toBeNull();
    expect(startState.settings.distributionMode).toBe('auto');
    expect(getRandomValuesSpy).toHaveBeenCalled();
    expect(startState.racks?.['local-1'].length).toBe(7);
    expect(startState.racks?.['local-2'].length).toBe(7);
    expect(startState.bagTotal).toBe(86);
    expect(startState.rackCounts).toEqual({'local-1': 7, 'local-2': 7});
    expect(startState.unseenCounts).toBeDefined();

    // Reveal rack and exchange 2 tiles via crypto RNG
    const rngCallsBeforeExchange = getRandomValuesSpy.mock.calls.length;
    fireEvent.click(screen.getByRole('button', {name: /Reveal/i}));
    fireEvent.click(screen.getByRole('button', {name: 'Exchange'}));
    const exchangePopup = screen.getByRole('dialog', {name: 'Exchange'});
    const firstTile = startState.racks!['local-1'][0];
    const secondTile = startState.racks!['local-1'][1];
    const rackButtons = within(exchangePopup)
      .getAllByRole('button')
      .filter((b) => b.getAttribute('aria-pressed') !== null);
    expect(rackButtons.length).toBe(7);
    fireEvent.click(rackButtons[0]);
    fireEvent.click(rackButtons[1]);
    fireEvent.click(within(exchangePopup).getByRole('button', {name: /Exchange \(2\)/i}));

    const afterExchange = useAppStore.getState().localGame!;
    expect(getRandomValuesSpy.mock.calls.length).toBeGreaterThan(rngCallsBeforeExchange);
    expect(afterExchange.turnIndex).toBe(1);
    expect(afterExchange.bagTotal).toBe(86);
    expect(afterExchange.rackCounts).toEqual({'local-1': 7, 'local-2': 7});
    expect(firstTile).toBeTruthy();
    expect(secondTile).toBeTruthy();

    // Rematch deals a fresh bag using crypto RNG and resets bagTotal
    const rngCallsBeforeRematch = getRandomValuesSpy.mock.calls.length;
    useAppStore.getState().localRematch();
    const afterRematch = useAppStore.getState().localGame!;
    expect(getRandomValuesSpy.mock.calls.length).toBeGreaterThan(rngCallsBeforeRematch);
    expect(afterRematch.bagTotal).toBe(86);
    expect(afterRematch.turnNumber).toBe(1);
    unmount();

    // Small auto bag: exchange blocked when bagTotal < rackSize, and empty-bag prompt triggers when last tile played
    const smallSet: TileSet = {
      ...BUILTIN_ENGLISH_SET,
      id: 'small-offline-auto',
      rackSize: 5,
      blanks: 0,
      tiles: [
        {symbol: 'H', count: 1, points: 4},
        {symbol: 'E', count: 2, points: 1},
        {symbol: 'L', count: 2, points: 1},
        {symbol: 'O', count: 1, points: 1},
        {symbol: 'A', count: 2, points: 1},
        {symbol: 'B', count: 1, points: 3},
        {symbol: 'C', count: 1, points: 3},
      ],
    };
    const players: PlayerInfo[] = [
      {id: 'local-1', memberId: 'local-1', name: 'Alice', color: '#0F5132'},
      {id: 'local-2', memberId: 'local-2', name: 'Bob', color: '#1D4ED8'},
    ];
    const autoSmallSettings: GameSettings = {
      tileSet: smallSet,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'auto',
    };
    const smallStartEv: GameEvent = {
      ...createStartEvent(autoSmallSettings, players, 0, 1000),
      bagOrder: ['H', 'E', 'L', 'L', 'O', 'A', 'A', 'B', 'C', 'E'],
    } as GameEvent;
    useAppStore.setState({localEvents: [smallStartEv], localGame: foldEvents([smallStartEv])});
    // Also verify startGameCommand / localExchange enforces empty-bag rule when bagTotal === 0
    const blockedEx = useAppStore.getState().localExchange(1, ['H']);
    expect(blockedEx.ok).toBe(false);

    // Play HELLO to empty Alice's rack with bag === 0 -> empty-bag endgame prompt must render
    const playRes = useAppStore.getState().localPlayMove([
      {r: 7, c: 3, symbol: 'H', blank: false},
      {r: 7, c: 4, symbol: 'E', blank: false},
      {r: 7, c: 5, symbol: 'L', blank: false},
      {r: 7, c: 6, symbol: 'L', blank: false},
      {r: 7, c: 7, symbol: 'O', blank: false},
    ]);
    expect(playRes.ok).toBe(true);
    expect(useAppStore.getState().localGame?.bagTotal).toBe(0);

    render(<LocalGameScreen />);
    const dialog = screen.getByRole('dialog', {name: 'Out of tiles'});
    expect(within(dialog).getByText(/Alice/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/is out of tiles/i)).toBeInTheDocument();
    getRandomValuesSpy.mockRestore();
  });

  it('Milestone 4 UI (SPEC 17) - Privacy Curtain Covers RackDock, Re-Locks on Turn Advance/Undo/Rematch/Reload, and Leaves Off-Mode Uncurtained', () => {
    const players: PlayerInfo[] = [
      {id: 'local-1', memberId: 'local-1', name: 'Alice', color: '#0F5132'},
      {id: 'local-2', memberId: 'local-2', name: 'Bob', color: '#1D4ED8'},
    ];
    const manualSettings: GameSettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'manual',
    };
    const evStart = createStartEvent(manualSettings, players, 0, 1000);
    const evRack = setRackCommand(foldEvents([evStart])!, 'local-1', ['Q'], 'local-1', 1050);
    if (!evRack.ok) throw new Error(evRack.message);
    useAppStore.setState({
      localEvents: [evStart, evRack.event],
      localGame: foldEvents([evStart, evRack.event]),
    });

    const {unmount} = render(<LocalGameScreen />);

    // 1. Curtain starts locked naming active player (Alice); RackDock and all its buttons are hidden behind the curtain
    const curtain = screen.getByRole('region', {name: /privacy curtain/i});
    expect(within(curtain).getByText(/Alice/)).toBeInTheDocument();
    expect(screen.queryByTestId('rack-dock')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', {name: /Add Drawn Tiles/i})).not.toBeInTheDocument();
    expect(screen.queryByRole('button', {name: 'Exchange'})).not.toBeInTheDocument();
    expect(screen.queryByRole('button', {name: 'Pass turn'})).not.toBeInTheDocument();
    expect(screen.queryByRole('button', {name: /Place tile Q/i})).not.toBeInTheDocument();

    // 2. Clicking reveal removes curtain and exposes RackDock with its rack tile and action buttons
    fireEvent.click(within(curtain).getByRole('button', {name: /Reveal/i}));
    expect(screen.queryByRole('region', {name: /privacy curtain/i})).not.toBeInTheDocument();
    const dock = screen.getByTestId('rack-dock');
    expect(within(dock).getByRole('button', {name: /Add Drawn Tiles/i})).toBeInTheDocument();
    expect(within(dock).getByRole('button', {name: 'Exchange'})).toBeInTheDocument();
    expect(screen.getByRole('button', {name: 'Pass turn'})).toBeInTheDocument();
    expect(within(dock).getByRole('button', {name: /Place tile Q/i})).toBeInTheDocument();
    expect(within(dock).getByRole('button', {name: 'Hide Rack'})).toBeInTheDocument();

    // 3. Clicking Hide Rack re-locks curtain mid-turn and hides RackDock again
    fireEvent.click(within(dock).getByRole('button', {name: 'Hide Rack'}));
    const relocked = screen.getByRole('region', {name: /privacy curtain/i});
    expect(within(relocked).getByText(/Alice/)).toBeInTheDocument();
    expect(screen.queryByTestId('rack-dock')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', {name: /Add Drawn Tiles/i})).not.toBeInTheDocument();
    expect(screen.queryByRole('button', {name: /Place tile Q/i})).not.toBeInTheDocument();

    // 4. Reveal and Pass turn -> curtain automatically re-locks naming Bob
    fireEvent.click(within(relocked).getByRole('button', {name: /Reveal/i}));
    fireEvent.click(screen.getByRole('button', {name: 'Pass turn'}));
    fireEvent.click(screen.getByRole('button', {name: 'Confirm Pass'}));
    const bobCurtain = screen.getByRole('region', {name: /privacy curtain/i});
    expect(within(bobCurtain).getByText(/Bob/)).toBeInTheDocument();
    expect(screen.queryByTestId('rack-dock')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', {name: /Add Drawn Tiles/i})).not.toBeInTheDocument();

    // 5. Reveal Bob's rack, then host Undo Last returns turn to Alice -> curtain re-locks naming Alice
    fireEvent.click(within(bobCurtain).getByRole('button', {name: /Reveal/i}));
    fireEvent.click(screen.getByRole('button', {name: /Show Host Controls/i}));
    fireEvent.click(screen.getByRole('button', {name: /Undo Last/i}));
    const undoCurtain = screen.getByRole('region', {name: /privacy curtain/i});
    expect(within(undoCurtain).getByText(/Alice/)).toBeInTheDocument();
    expect(screen.queryByTestId('rack-dock')).not.toBeInTheDocument();

    // 6. Reveal Alice's rack, then simulate page reload (unmount + remount LocalGameScreen) -> resumes locked
    fireEvent.click(within(undoCurtain).getByRole('button', {name: /Reveal/i}));
    expect(screen.getByTestId('rack-dock')).toBeInTheDocument();
    unmount();

    const reloaded = render(<LocalGameScreen />);
    const resumedCurtain = screen.getByRole('region', {name: /privacy curtain/i});
    expect(within(resumedCurtain).getByText(/Alice/)).toBeInTheDocument();
    expect(screen.queryByTestId('rack-dock')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', {name: /Add Drawn Tiles/i})).not.toBeInTheDocument();
    reloaded.unmount();

    // 7. Auto mode also locks behind curtain covering RackDock (hiding dealt tiles until revealed)
    useAppStore.getState().clearLocalGame();
    useAppStore.getState().resetLocalLobby();
    const autoRender = render(<LocalGameScreen />);
    fireEvent.click(
      screen.getByRole('button', {name: /Toggle mode: currently Score Tracker/i}),
    );
    fireEvent.click(screen.getAllByRole('button', {name: 'Start Game'})[0]);
    const autoCurtain = screen.getByRole('region', {name: /privacy curtain/i});
    expect(within(autoCurtain).getByText(/Player 1/)).toBeInTheDocument();
    expect(screen.queryByTestId('rack-dock')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', {name: /Place tile/i})).not.toBeInTheDocument();
    fireEvent.click(within(autoCurtain).getByRole('button', {name: /Reveal/i}));
    const autoDock = screen.getByTestId('rack-dock');
    expect(
      within(autoDock).getAllByRole('button', {name: /Place (?:tile |blank tile)/i}).length,
    ).toBe(7);
    autoRender.unmount();

    // 8. Off mode never renders a privacy curtain
    useAppStore.getState().clearLocalGame();
    useAppStore.getState().resetLocalLobby();
    const offRender = render(<LocalGameScreen />);
    fireEvent.click(offRender.getAllByRole('button', {name: 'Start Game'})[0]);
    expect(screen.queryByRole('region', {name: /privacy curtain/i})).not.toBeInTheDocument();
  });

  it('Milestone 4 UI (SPEC 17) - Offline Big Screen Masks Opponent Racks and Offline Host Rack Edit Requires Confirmation', () => {
    const players: PlayerInfo[] = [
      {id: 'local-1', memberId: 'local-1', name: 'Alice', color: '#0F5132'},
      {id: 'local-2', memberId: 'local-2', name: 'Bob', color: '#1D4ED8'},
    ];
    const manualSettings: GameSettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'manual',
    };
    useAppStore.getState().startLocalGame(manualSettings, players);
    expect(useAppStore.getState().localSetRack('local-1', ['Q', 'Z']).ok).toBe(true);
    expect(useAppStore.getState().localSetRack('local-2', ['X', 'J']).ok).toBe(true);

    render(
      <>
        <GameSidePanel />
        <LocalGameScreen />
      </>,
    );

    // 1. Offline Big Screen masks all racks as face-down counts and hides open letters & bag breakdown
    fireEvent.click(screen.getByRole('button', {name: /Open side panel/i}));
    fireEvent.click(screen.getByRole('button', {name: /Big Screen/i}));
    fireEvent.click(screen.getByRole('button', {name: /Close side panel/i}));
    expect(screen.getByText('Player Racks (Hidden)')).toBeInTheDocument();
    expect(screen.queryByText('All Player Racks (Big Screen View)')).not.toBeInTheDocument();
    expect(screen.queryByText('Tile Bag & Pool Breakdown')).not.toBeInTheDocument();
    expect(screen.getByText(/Bag Total: 96/i)).toBeInTheDocument();
    expect(screen.getAllByText('2 tiles').length).toBe(2);

    // 2. Opening Host Rack Edit in offline manual mode requires host confirmation BEFORE displaying players' racks
    fireEvent.click(screen.getByRole('button', {name: /Show Host Controls/i}));
    fireEvent.click(screen.getByRole('button', {name: 'Edit Player Rack'}));
    const hostDialog = screen.getByRole('dialog', {name: 'Host Controls'});
    expect(
      within(hostDialog).getByRole('button', {name: /Confirm Host Rack Edit/i}),
    ).toBeInTheDocument();
    expect(within(hostDialog).queryByLabelText(/Select Player/i)).not.toBeInTheDocument();
    expect(within(hostDialog).queryByText(/Current Rack:/i)).not.toBeInTheDocument();

    // Confirm host rack edit -> reveals player selector and racks
    fireEvent.click(within(hostDialog).getByRole('button', {name: /Confirm Host Rack Edit/i}));
    expect(within(hostDialog).getByLabelText(/Select Player/i)).toBeInTheDocument();
    expect(within(hostDialog).getByText(/Current Rack:/i)).toBeInTheDocument();
    expect(within(hostDialog).getByText('Q')).toBeInTheDocument();
    expect(within(hostDialog).getByText('Z')).toBeInTheDocument();

    // Close and reopen -> confirmation is required again on next open
    fireEvent.click(within(hostDialog).getByRole('button', {name: 'Close Host Controls'}));
    fireEvent.click(screen.getByRole('button', {name: /Show Host Controls/i}));
    fireEvent.click(screen.getByRole('button', {name: 'Edit Player Rack'}));
    const reopenedDialog = screen.getByRole('dialog', {name: 'Host Controls'});
    expect(
      within(reopenedDialog).getByRole('button', {name: /Confirm Host Rack Edit/i}),
    ).toBeInTheDocument();
    expect(within(reopenedDialog).queryByLabelText(/Select Player/i)).not.toBeInTheDocument();
  });

  it('Milestone 5 UI (SPEC 18) - Rule 1: No cursor active -> tap tile bounces and second tap swaps', () => {
    const players: PlayerInfo[] = [
      {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
      {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
    ];
    const members: Member[] = [
      {id: 'm1', name: 'Alice', role: 'player', isHost: false, connected: true},
      {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
    ];
    const manualSettings: GameSettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'manual',
    };
    const ev1 = createStartEvent(manualSettings, players, 0, 1000);
    const sr = setRackCommand(foldEvents([ev1])!, 'p1', ['Q', 'A', 'Z', 'E'], 'm1', 1100);
    if (!sr.ok) throw new Error(sr.message);
    const game = projectGameStateForViewer(foldEvents([ev1, sr.event])!, 'player', 'p1');
    const onReorderRack = vi.fn();

    useAppStore.setState({cursor: null, draftTiles: []});

    render(
      <GameWorkspace
        game={game}
        members={members}
        myMemberId="m1"
        myRole="player"
        isHost={false}
        clockOffsetMs={0}
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={vi.fn()}
        onSetRack={vi.fn()}
        onReorderRack={onReorderRack}
      />,
    );

    const rackSlots = screen.getByTestId('rack-slots');
    const tileQ = within(rackSlots).getByRole('button', {name: /Place tile Q/i});
    const tileZ = within(rackSlots).getByRole('button', {name: /Place tile Z/i});

    fireEvent.click(tileQ);
    expect(tileQ.className).toContain('animate-bounce');
    fireEvent.click(tileZ);
    expect(onReorderRack).toHaveBeenCalledWith(['Z', 'A', 'Q', 'E']);
  });

  it('Milestone 5 UI (SPEC 18) - Rule 2: Cursor active -> tap tile places tile on board', () => {
    const players: PlayerInfo[] = [
      {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
      {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
    ];
    const members: Member[] = [
      {id: 'm1', name: 'Alice', role: 'player', isHost: false, connected: true},
      {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
    ];
    const manualSettings: GameSettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'manual',
    };
    const ev1 = createStartEvent(manualSettings, players, 0, 1000);
    const sr = setRackCommand(foldEvents([ev1])!, 'p1', ['Q', 'A', 'Z', 'E'], 'm1', 1100);
    if (!sr.ok) throw new Error(sr.message);
    const game = projectGameStateForViewer(foldEvents([ev1, sr.event])!, 'player', 'p1');

    useAppStore.setState({cursor: {r: 7, c: 7, dir: 'along'}, draftTiles: []});

    render(
      <GameWorkspace
        game={game}
        members={members}
        myMemberId="m1"
        myRole="player"
        isHost={false}
        clockOffsetMs={0}
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={vi.fn()}
        onSetRack={vi.fn()}
      />,
    );

    const rackSlots = screen.getByTestId('rack-slots');
    const tileQ = within(rackSlots).getByRole('button', {name: /Place tile Q/i});
    fireEvent.click(tileQ);
    expect(useAppStore.getState().draftTiles).toEqual([{r: 7, c: 7, symbol: 'Q', blank: false}]);
  });

  it('Milestone 5 UI (SPEC 18) - Rule 3: Bouncing tile + board cell tap -> places bouncing tile on that cell', () => {
    const players: PlayerInfo[] = [
      {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
      {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
    ];
    const members: Member[] = [
      {id: 'm1', name: 'Alice', role: 'player', isHost: false, connected: true},
      {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
    ];
    const manualSettings: GameSettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'manual',
    };
    const ev1 = createStartEvent(manualSettings, players, 0, 1000);
    const sr = setRackCommand(foldEvents([ev1])!, 'p1', ['Q', 'A', 'Z', 'E'], 'm1', 1100);
    if (!sr.ok) throw new Error(sr.message);
    const game = projectGameStateForViewer(foldEvents([ev1, sr.event])!, 'player', 'p1');

    useAppStore.setState({cursor: null, draftTiles: []});

    const {container} = render(
      <GameWorkspace
        game={game}
        members={members}
        myMemberId="m1"
        myRole="player"
        isHost={false}
        clockOffsetMs={0}
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={vi.fn()}
        onSetRack={vi.fn()}
      />,
    );

    const rackSlots = screen.getByTestId('rack-slots');
    const tileQ = within(rackSlots).getByRole('button', {name: /Place tile Q/i});
    fireEvent.click(tileQ);
    expect(tileQ.className).toContain('animate-bounce');

    // Tap board cell (7,7)
    const boardCell = container.querySelector('[data-cell="7-7"]') as HTMLElement;
    fireEvent.click(boardCell);

    expect(useAppStore.getState().draftTiles).toEqual([{r: 7, c: 7, symbol: 'Q', blank: false}]);
    expect(useAppStore.getState().bouncingRackIndex).toBeNull();
  });

  it('Milestone 5 UI (SPEC 18) - Off-turn: Tap tile bounces and second tap swaps', () => {
    const players: PlayerInfo[] = [
      {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
      {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
    ];
    const members: Member[] = [
      {id: 'm1', name: 'Alice', role: 'player', isHost: false, connected: true},
      {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
    ];
    const manualSettings: GameSettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'manual',
    };
    const ev1 = createStartEvent(manualSettings, players, 0, 1000);
    const sr = setRackCommand(foldEvents([ev1])!, 'p2', ['Q', 'A', 'Z', 'E'], 'm2', 1100);
    if (!sr.ok) throw new Error(sr.message);
    const offTurnGame = projectGameStateForViewer(foldEvents([ev1, sr.event])!, 'player', 'p2');
    const onReorderRack = vi.fn();

    render(
      <GameWorkspace
        game={offTurnGame}
        members={members}
        myMemberId="m2"
        myRole="player"
        isHost={false}
        clockOffsetMs={0}
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={vi.fn()}
        onReorderRack={onReorderRack}
      />,
    );

    const rackSlots = screen.getByTestId('rack-slots');
    const tileQ = within(rackSlots).getByRole('button', {name: /Place tile Q/i});
    const tileZ = within(rackSlots).getByRole('button', {name: /Place tile Z/i});

    fireEvent.click(tileQ);
    expect(tileQ.className).toContain('animate-bounce');
    fireEvent.click(tileZ);
    expect(onReorderRack).toHaveBeenCalledWith(['Z', 'A', 'Q', 'E']);
  });

  it('Collapsible banner renders identical gameplay details in online rooms and localMode without Leave Room or Reset Single-Device Game', () => {
    const game = makeGame('none');
    const members: Member[] = [
      {id: 'm1', name: 'Alice', role: 'player', isHost: true, connected: true},
      {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
    ];

    const {rerender} = render(
      <>
        <GameSidePanel />
        <GameWorkspace
          game={game}
          members={members}
          myMemberId="m1"
          myRole="player"
          isHost={true}
          clockOffsetMs={0}
          roomCode="ROOM1"
          onSubmitMove={vi.fn()}
          onPass={vi.fn()}
          onExchange={vi.fn()}
          onPause={vi.fn()}
          onResume={vi.fn()}
          onUndo={vi.fn()}
          onSkipTurn={vi.fn()}
          onAdjustScore={vi.fn()}
          onEndGame={vi.fn()}
        />
      </>,
    );

    fireEvent.click(screen.getByRole('button', {name: /Open side panel/i}));
    expect(screen.queryByRole('button', {name: 'Leave Room'})).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', {name: 'Reset Single-Device Game'}),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', {name: 'Early Ending'})).toBeInTheDocument();

    rerender(
      <>
        <GameSidePanel />
        <GameWorkspace
          game={game}
          members={members}
          myMemberId="m1"
          myRole="player"
          isHost={true}
          clockOffsetMs={0}
          localMode
          onSubmitMove={vi.fn()}
          onPass={vi.fn()}
          onExchange={vi.fn()}
          onPause={vi.fn()}
          onResume={vi.fn()}
          onUndo={vi.fn()}
          onSkipTurn={vi.fn()}
          onAdjustScore={vi.fn()}
          onEndGame={vi.fn()}
        />
      </>,
    );
    expect(screen.queryByRole('button', {name: 'Leave Room'})).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', {name: 'Reset Single-Device Game'}),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', {name: 'Early Ending'})).toBeInTheDocument();
  });

  it('TimerDisplay renders cumulative overtime clock and penalty across turns in fixed and chess modes', () => {
    const players: PlayerInfo[] = [
      {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
      {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
    ];
    const settings: GameSettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'fixed', seconds: 60, penaltyPerMinute: 10, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
    };
    const now = Date.now();
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const t0 = now - 200_000;
    const evStart = createStartEvent(settings, players, 0, t0);
    // Turn 1 (p1): 100s elapsed -> 40s overtime -> -10 pts penalty, cumulativeOvertime['p1'] = 40
    const r1 = passCommand(foldEvents([evStart])!, 'p1', 'm1', t0 + 100_000);
    if (!r1.ok) throw new Error(r1.message);
    // Turn 2 (p2): 10s elapsed -> 0 overtime, back to p1 at t0 + 110_000
    const r2 = passCommand(foldEvents([evStart, r1.event])!, 'p2', 'm2', t0 + 110_000);
    if (!r2.ok) throw new Error(r2.message);

    // Now at `now = t0 + 200_000`, p1 has 90s elapsed on Turn 3 -> 30s current turn overtime
    // Cumulative overtime for p1 = 40 + 30 = 70s (-01:10) -> ceil(70/60) * 10 = 20 pts total!
    const state = foldEvents([evStart, r1.event, r2.event])!;
    const {rerender} = render(<TimerDisplay game={state} playerId="p1" clockOffsetMs={0} />);
    expect(screen.getByText(/-01:10/)).toBeInTheDocument();
    expect(screen.getByText('(-20 pts)')).toBeInTheDocument();

    // Also verify cumulative overtime clock and penalty stay displayed when paused
    const pausedRes = pauseCommand(state, 'm1', now);
    if (!pausedRes.ok) throw new Error(pausedRes.message);
    const pausedState = foldEvents([evStart, r1.event, r2.event, pausedRes.event])!;
    rerender(<TimerDisplay game={pausedState} playerId="p1" clockOffsetMs={0} />);
    expect(screen.getByText(/-01:10/)).toBeInTheDocument();
    expect(screen.getByText('(-20 pts)')).toBeInTheDocument();

    // Chess mode: exhausted bank displays cumulative overtime even while inactive, then keeps counting down
    const chessSettings: GameSettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'chess', seconds: 60, penaltyPerMinute: 10, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
    };
    const evChessStart = createStartEvent(chessSettings, players, 0, t0);
    // Turn 1 (p1): 100s elapsed -> bank drops to 0, cumulativeOvertime['p1'] = 40s (-00:40, -10 pts)
    const c1 = passCommand(foldEvents([evChessStart])!, 'p1', 'm1', t0 + 100_000);
    if (!c1.ok) throw new Error(c1.message);
    const chessInactiveP1 = foldEvents([evChessStart, c1.event])!;
    rerender(<TimerDisplay game={chessInactiveP1} playerId="p1" clockOffsetMs={0} />);
    expect(screen.getByText(/-00:40/)).toBeInTheDocument();
    expect(screen.getByText('(-10 pts)')).toBeInTheDocument();

    // Turn 2 (p2): 70s elapsed, back to p1 at t0 + 170_000; by `now = t0 + 200_000`, p1 spent 30s -> -01:10 (-20 pts)
    const c2 = passCommand(chessInactiveP1, 'p2', 'm2', t0 + 170_000);
    if (!c2.ok) throw new Error(c2.message);
    const chessActiveP1 = foldEvents([evChessStart, c1.event, c2.event])!;
    rerender(<TimerDisplay game={chessActiveP1} playerId="p1" clockOffsetMs={0} />);
    expect(screen.getByText(/-01:10/)).toBeInTheDocument();
    expect(screen.getByText('(-20 pts)')).toBeInTheDocument();
  });

  it('Blank letter chooser renders as a modal in both strict-rack and off modes and closes on cancel', () => {
    const players: PlayerInfo[] = [
      {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
      {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
    ];
    const members: Member[] = [
      {id: 'm1', name: 'Alice', role: 'player', isHost: false, connected: true},
      {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
    ];
    const manualSettings: GameSettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'manual',
    };
    const evStart = createStartEvent(manualSettings, players, 0, 1000);
    const r1 = setRackCommand(foldEvents([evStart])!, 'p1', ['?'], 'm1', 1100);
    if (!r1.ok) throw new Error(r1.message);
    const manualGame = projectGameStateForViewer(foldEvents([evStart, r1.event])!, 'player', 'p1');

    useAppStore.setState({
      draftTiles: [],
      draftSlotIndices: [],
      cursor: {r: 7, c: 7, dir: 'along'},
      blankPending: false,
      pendingBlankSlotIndex: null,
      viewModeOverride: null,
    });

    const {rerender} = render(
      <GameWorkspace
        game={manualGame}
        members={members}
        myMemberId="m1"
        myRole="player"
        isHost={false}
        clockOffsetMs={0}
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={vi.fn()}
        onSetRack={vi.fn()}
      />,
    );

    // Open blank modal via rack '?' tile, then cancel via dialog Close button
    fireEvent.click(screen.getByRole('button', {name: /Place blank tile/i}));
    const manualDialog = screen.getByRole('dialog', {
      name: /Choose the letter this blank tile represents/i,
    });
    expect(manualDialog).toBeInTheDocument();
    fireEvent.click(within(manualDialog).getByRole('button', {name: 'Close'}));
    expect(useAppStore.getState().blankPending).toBe(false);
    expect(
      screen.queryByRole('dialog', {name: /Choose the letter this blank tile represents/i}),
    ).not.toBeInTheDocument();

    // Switch to 'off' mode: tapping palette '?' opens the same modal rather than an inline banner
    const offGame = foldEvents([
      createStartEvent(
        {
          tileSet: BUILTIN_ENGLISH_SET,
          timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
          scorelessTurnLimit: 6,
          distributionMode: 'off',
        },
        players,
        0,
        2000,
      ),
    ])!;
    useAppStore.setState({
      draftTiles: [],
      draftSlotIndices: [],
      cursor: {r: 7, c: 7, dir: 'along'},
      blankPending: false,
      pendingBlankSlotIndex: null,
    });

    rerender(
      <GameWorkspace
        game={offGame}
        members={members}
        myMemberId="m1"
        myRole="player"
        isHost={false}
        clockOffsetMs={0}
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTitle('Place a blank tile (0 pts)'));
    const offDialog = screen.getByRole('dialog', {
      name: /Choose the letter this blank tile represents/i,
    });
    expect(offDialog).toBeInTheDocument();
    expect(screen.queryByRole('button', {name: /Cancel Blank/i})).not.toBeInTheDocument();
    fireEvent.click(within(offDialog).getByRole('button', {name: /Place Q/i}));
    expect(useAppStore.getState().draftTiles).toEqual([{r: 7, c: 7, symbol: 'Q', blank: true}]);
    expect(
      screen.queryByRole('dialog', {name: /Choose the letter this blank tile represents/i}),
    ).not.toBeInTheDocument();
  });

  it('SPEC 19: host RackDock (tile placement, Submit, Pass, Exchange) is strictly for host own turn; overrides use HostBubbles', () => {
    const players: PlayerInfo[] = [
      {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
      {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
    ];
    const members: Member[] = [
      {id: 'm1', name: 'Alice', role: 'player', isHost: true, connected: true},
      {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
    ];
    const manualSettings: GameSettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'manual',
    };
    const evStart = createStartEvent(manualSettings, players, 0, 1000);
    const r1 = setRackCommand(foldEvents([evStart])!, 'p1', ['A', 'B'], 'm1', 1100);
    if (!r1.ok) throw new Error(r1.message);
    const r2 = setRackCommand(foldEvents([evStart, r1.event])!, 'p2', ['C', 'D'], 'm2', 1200);
    if (!r2.ok) throw new Error(r2.message);
    const turn0State = foldEvents([evStart, r1.event, r2.event])!;
    const p1TurnView = projectGameStateForViewer(turn0State, 'player', 'p1');

    // Host's own turn (turnIndex 0): RackDock Pass calls onPass (not onSkipTurn)
    const onPass = vi.fn();
    const onSkipTurn = vi.fn();
    const onSubmitMove = vi.fn();
    useAppStore.setState({
      draftTiles: [],
      draftSlotIndices: [],
      cursor: {r: 7, c: 7, dir: 'along'},
      blankPending: false,
      pendingBlankSlotIndex: null,
      bouncingRackIndex: null,
      viewModeOverride: null,
    });

    const {rerender} = render(
      <GameWorkspace
        game={p1TurnView}
        members={members}
        myMemberId="m1"
        myRole="player"
        isHost={true}
        clockOffsetMs={0}
        onSubmitMove={onSubmitMove}
        onPass={onPass}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={onSkipTurn}
        onAdjustScore={vi.fn()}
        onEndGame={vi.fn()}
        onSetRack={vi.fn()}
      />,
    );

    const passBtnTurn0 = screen.getByRole('button', {name: 'Pass turn'});
    expect(passBtnTurn0).not.toBeDisabled();
    fireEvent.click(passBtnTurn0);
    fireEvent.click(screen.getByRole('button', {name: /Confirm Pass/i}));
    expect(onPass).toHaveBeenCalledTimes(1);
    expect(onSkipTurn).not.toHaveBeenCalled();

    // Advance to Bob's turn (turnIndex 1): host's RackDock turn actions must be disabled,
    // while HostBubbles Skip Turn remains enabled for overriding Bob's turn.
    const passRes = passCommand(turn0State, 'p1', 'm1', 1300);
    if (!passRes.ok) throw new Error(passRes.message);
    const turn1State = foldEvents([evStart, r1.event, r2.event, passRes.event])!;
    const bobTurnHostView = projectGameStateForViewer(turn1State, 'player', 'p1');

    useAppStore.setState({
      draftTiles: [],
      draftSlotIndices: [],
      cursor: null,
      blankPending: false,
      pendingBlankSlotIndex: null,
      bouncingRackIndex: null,
    });

    rerender(
      <GameWorkspace
        game={bobTurnHostView}
        members={members}
        myMemberId="m1"
        myRole="player"
        isHost={true}
        clockOffsetMs={0}
        onSubmitMove={onSubmitMove}
        onPass={onPass}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={onSkipTurn}
        onAdjustScore={vi.fn()}
        onEndGame={vi.fn()}
        onSetRack={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', {name: 'Pass turn'})).not.toBeInTheDocument();
    expect(screen.getByRole('button', {name: /^Exchange$/i})).toBeDisabled();
    expect(screen.getByRole('gridcell', {name: /Row 8 Column 8/i})).toBeDisabled();

    fireEvent.click(screen.getByRole('button', {name: /Show host controls/i}));
    const skipBubble = screen.getByRole('button', {name: /Skip Turn/i});
    expect(skipBubble).not.toBeDisabled();
    fireEvent.click(skipBubble);
    expect(onSkipTurn).toHaveBeenCalledTimes(1);
  });

  it('Milestone 1 (Unified Lobby): renders identical LobbyScreen for Single-Device & Multi-Device, persists Single-Device players/settings, and emits Multi-Device local player intents', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([]), {status: 200})),
    );

    // 1. Navigation & HomeScreen use Single-Device (/single) and Multi-Device labels
    const homeRender = render(
      <MemoryRouter initialEntries={['/']}>
        <HomeScreen />
      </MemoryRouter>,
    );
    const homeNav = screen.getByRole('navigation', {name: /Home navigation/i});
    expect(within(homeNav).getByRole('button', {name: 'Create'})).toBeInTheDocument();
    expect(within(homeNav).getByRole('button', {name: 'Join'})).toBeInTheDocument();
    expect(within(homeNav).getByRole('button', {name: STRINGS.home.navGridTileSets})).toBeInTheDocument();
    expect(within(homeNav).getByRole('button', {name: STRINGS.home.navGridDictionaries})).toBeInTheDocument();
    expect(screen.getByRole('link', {name: STRINGS.home.offlineAction})).toHaveAttribute(
      'href',
      '/single',
    );
    expect(screen.getAllByText('Multi-Device')[0]).toBeInTheDocument();
    homeRender.unmount();

    // 2. Single-Device Lobby persists added/renamed players and settings to localStorage
    const singleRender = render(
      <MemoryRouter initialEntries={['/single']}>
        <LocalGameScreen />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', {name: 'Game Lobby'})).toBeInTheDocument();
    expect(screen.getByText(STRINGS.lobby.singleDeviceBadge)).toBeInTheDocument();
    expect(screen.queryByText(/Room Code/i)).not.toBeInTheDocument();

    const p1Input = screen.getByLabelText('Player 1 name') as HTMLInputElement;
    fireEvent.focus(p1Input);
    fireEvent.change(p1Input, {target: {value: 'Alice'}});
    fireEvent.blur(p1Input);

    const addInput = screen.getByPlaceholderText(/Player name/i);
    fireEvent.change(addInput, {target: {value: 'Charlie'}});
    fireEvent.click(screen.getByRole('button', {name: /Add Player/i}));

    await waitFor(() => {
      expect(screen.getByLabelText('Move Charlie up')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByLabelText('Move Charlie up'));
    expect(loadLocalLobby()?.lobbySettings.localPlayers?.map((p) => p.name)).toEqual([
      'Alice',
      'Player 2',
      'Charlie',
    ]);
    expect(loadLocalLobby()?.lobbySettings.turnOrder).toEqual(['local-1', 'local-3', 'local-2']);
    fireEvent.click(screen.getAllByRole('button', {name: 'Start Game'})[0]);
    expect(useAppStore.getState().localGame?.players.map((p) => p.name)).toEqual([
      'Alice',
      'Charlie',
      'Player 2',
    ]);
    singleRender.unmount();

    // 2b. HomeScreen displays Rejoin active game (X players • Turn N) on Single-Device tile when active
    const rejoinHome = render(
      <MemoryRouter initialEntries={['/']}>
        <HomeScreen />
      </MemoryRouter>,
    );
    expect(
      screen.getByRole('link', {name: 'Rejoin active game (3 players • Turn 1)'}),
    ).toBeInTheDocument();
    rejoinHome.unmount();

    // 3. Multi-Device Lobby uses same LobbyScreen UI with ADD_LOCAL_PLAYER, REMOVE_LOCAL_PLAYER, and combined Turn Order
    const sendIntentSpy = vi.fn().mockResolvedValue({ok: true});
    useAppStore.setState({sendIntent: sendIntentSpy} as Partial<
      ReturnType<typeof useAppStore.getState>
    >);
    const multiSnap: RoomStateSnapshot = {
      roomCode: 'MULTI',
      version: 1,
      serverNowMs: Date.now(),
      me: {memberId: 'm1', role: 'player', isHost: true},
      members: [{id: 'm1', name: 'Alice', role: 'player', isHost: true, connected: true}],
      lobbySettings: {
        tileSet: BUILTIN_ENGLISH_SET,
        timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
        scorelessTurnLimit: 6,
        turnOrder: ['m1', 'local-1'],
        distributionMode: 'off',
        localPlayers: [{id: 'local-1', name: 'Guest 1', controllerMemberId: 'm1'}],
      },
      game: null,
    };

    render(
      <MemoryRouter>
        <LobbyScreen snapshot={multiSnap} />
      </MemoryRouter>,
    );

    expect(screen.getByText('Multi-Device')).toBeInTheDocument();
    expect(screen.getAllByText('MULTI').length).toBeGreaterThan(0);
    expect(screen.getByText('1')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('New player name'), {target: {value: 'Guest 2'}});
    fireEvent.click(screen.getByRole('button', {name: /Add Player/i}));
    expect(sendIntentSpy).toHaveBeenCalledWith({type: 'ADD_LOCAL_PLAYER', name: 'Guest 2'});

    fireEvent.click(screen.getByRole('button', {name: 'Remove Guest 1'}));
    expect(sendIntentSpy).toHaveBeenCalledWith({
      type: 'REMOVE_LOCAL_PLAYER',
      playerId: 'local-1',
    });

    fireEvent.click(screen.getByLabelText('Move Guest 1 up'));
    expect(sendIntentSpy).toHaveBeenCalledWith({
      type: 'SET_TURN_ORDER',
      playerIds: ['local-1', 'm1'],
    });
    vi.unstubAllGlobals();
  });

  it('Milestone 2 (Hybrid Multi-Device UI): shows pass-and-play curtain on local turns and Blank Waiting Screen with Scoreboard & active Timer on remote turns', () => {
    const hybridPlayers: PlayerInfo[] = [
      {id: 'local-1', memberId: 'host', name: 'Guest 1', color: '#0F5132', isLocal: true},
      {id: 'm-bob', memberId: 'm-bob', name: 'Bob', color: '#1D4ED8'},
      {id: 'local-2', memberId: 'host', name: 'Guest 2', color: '#B45309', isLocal: true},
    ];
    const members: Member[] = [
      {id: 'host', name: 'Creator', role: 'spectator', isHost: true, connected: true},
      {id: 'm-bob', name: 'Bob', role: 'player', isHost: false, connected: true},
    ];
    const hybridSettings: GameSettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'fixed', seconds: 120, penaltyPerMinute: 10, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'manual',
    };
    const startEv = createStartEvent(hybridSettings, hybridPlayers, 0, 1000);
    let state = foldEvents([startEv])!;
    const r1 = setRackCommand(state, 'local-1', ['A', 'B'], 'host', 1100);
    const r2 = setRackCommand(state, 'local-2', ['X', 'Y'], 'host', 1200);
    if (!r1.ok || !r2.ok) throw new Error('rack setup failed');
    state = foldEvents([startEv, r1.event, r2.event])!;

    const creatorTurn0View = projectGameStateForViewer(state, 'spectator', ['local-1', 'local-2']);
    const sendIntentSpy = vi.fn().mockResolvedValue({ok: true});
    const makeSnap = (game: GameState): RoomStateSnapshot => ({
      roomCode: 'HYBRD',
      version: 1,
      serverNowMs: Date.now(),
      me: {memberId: 'host', role: 'spectator', isHost: true},
      members,
      lobbySettings: {
        tileSet: BUILTIN_ENGLISH_SET,
        timer: hybridSettings.timer,
        scorelessTurnLimit: 6,
        turnOrder: ['local-1', 'm-bob', 'local-2'],
        distributionMode: 'manual',
        localPlayers: [
          {id: 'local-1', name: 'Guest 1', controllerMemberId: 'host'},
          {id: 'local-2', name: 'Guest 2', controllerMemberId: 'host'},
        ],
      },
      game,
    });

    useAppStore.setState({
      room: makeSnap(creatorTurn0View),
      clockOffsetMs: 0,
      connectionStatus: 'connected',
      kickedReason: null,
      actionError: null,
      viewModeOverride: null,
      draftTiles: [],
      draftSlotIndices: [],
      cursor: null,
      blankPending: false,
      pendingBlankSlotIndex: null,
      bouncingRackIndex: null,
      sendIntent: sendIntentSpy,
    } as Partial<ReturnType<typeof useAppStore.getState>>);

    const {rerender} = render(
      <MemoryRouter initialEntries={['/r/HYBRD']}>
        <Routes>
          <Route path="/r/:code" element={<RoomScreen />} />
        </Routes>
      </MemoryRouter>,
    );

    // Spectator-Creator with local players defaults to Play View with Guest 1's privacy curtain
    expect(screen.getByText('TURN: Guest 1')).toBeInTheDocument();
    expect(screen.getByRole('region', {name: /Rack privacy curtain/i})).toBeInTheDocument();
    expect(screen.queryByRole('button', {name: /^Place tile A/i})).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', {name: /Reveal Guest 1's Rack/i}));
    expect(screen.getByRole('button', {name: /^Place tile A/i})).toBeInTheDocument();

    // Advance to remote player Bob's turn -> Blank Waiting Screen replaces board & rack
    const p1Pass = passCommand(state, 'local-1', 'host', 1300);
    if (!p1Pass.ok) throw new Error(p1Pass.message);
    state = foldEvents([startEv, r1.event, r2.event, p1Pass.event])!;
    const creatorBobTurnView = projectGameStateForViewer(state, 'spectator', [
      'local-1',
      'local-2',
    ]);

    useAppStore.setState({room: makeSnap(creatorBobTurnView)} as Partial<
      ReturnType<typeof useAppStore.getState>
    >);
    rerender(
      <MemoryRouter initialEntries={['/r/HYBRD']}>
        <Routes>
          <Route path="/r/:code" element={<RoomScreen />} />
        </Routes>
      </MemoryRouter>,
    );

    const waitingBanner = screen.getByRole('status', {name: /Waiting for remote player/i});
    expect(waitingBanner).toHaveTextContent(/Waiting for Bob on their device/i);
    // Board cells and RackDock action buttons are hidden on the Blank Waiting Screen
    expect(screen.queryByRole('gridcell', {name: /Row 8 Column 8/i})).not.toBeInTheDocument();
    expect(screen.queryByRole('button', {name: /^Submit Move$/i})).not.toBeInTheDocument();
    // Scoreboard and active Timer remain visible on the Blank Waiting Screen
    expect(screen.getByText('Scoreboard')).toBeInTheDocument();
    expect(screen.queryByText('(Local)')).not.toBeInTheDocument();
    expect(screen.queryByText('Local')).not.toBeInTheDocument();
    expect(waitingBanner.textContent).toMatch(/\d+:\d{2}/);

    // Advance to Guest 2's turn -> Blank Waiting Screen clears automatically and shows Guest 2's privacy curtain + rack
    const bobPass = passCommand(state, 'm-bob', 'm-bob', 1400);
    if (!bobPass.ok) throw new Error(bobPass.message);
    state = foldEvents([startEv, r1.event, r2.event, p1Pass.event, bobPass.event])!;
    const creatorGuest2TurnView = projectGameStateForViewer(state, 'spectator', [
      'local-1',
      'local-2',
    ]);

    useAppStore.setState({room: makeSnap(creatorGuest2TurnView)} as Partial<
      ReturnType<typeof useAppStore.getState>
    >);
    rerender(
      <MemoryRouter initialEntries={['/r/HYBRD']}>
        <Routes>
          <Route path="/r/:code" element={<RoomScreen />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(
      screen.queryByRole('status', {name: /Waiting for remote player/i}),
    ).not.toBeInTheDocument();
    expect(screen.getByText('TURN: Guest 2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: /Reveal Guest 2's Rack/i}));
    expect(screen.getByRole('button', {name: /^Place tile X/i})).toBeInTheDocument();
    expect(screen.getByRole('button', {name: /^Place tile Y/i})).toBeInTheDocument();
  });

  it('M3: positions Deselect button in bottom bar outside board grid, deselects when tapping non-button areas, and locks workspace viewport', () => {
    const game = makeGame('fixed');
    useAppStore.setState({
      cursor: null,
      draftTiles: [],
    });

    render(
      <GameWorkspace
        game={game}
        myMemberId="m1"
        myRole="player"
        isHost
        clockOffsetMs={0}
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={vi.fn()}
      />,
    );

    // Workspace locks into unscrollable viewport shell
    const main = screen.getByRole('main');
    expect(main.className).toContain('h-full');
    expect(main.className).toContain('overflow-hidden');

    // Tap center square -> cursor becomes active
    const centerCell = screen.getByRole('gridcell', {name: /Row 8 Column 8/i});
    fireEvent.click(centerCell);
    expect(useAppStore.getState().cursor).not.toBeNull();

    const grid = screen.getByRole('grid', {name: '15 by 15 Scrabble board'});

    // Tapping a palette button places a tile and keeps cursor active
    fireEvent.click(screen.getByRole('button', {name: /Place A/i}));
    expect(useAppStore.getState().draftTiles).toHaveLength(1);
    expect(useAppStore.getState().cursor).not.toBeNull();

    // Tapping non-button area (e.g., signed-in name text / workspace background) triggers deselection
    fireEvent.click(screen.getAllByText('Alice', {selector: 'bdi'})[0]!);
    expect(useAppStore.getState().cursor).toBeNull();

    // Re-select cell and click empty board scroll container directly to clear cursor
    fireEvent.click(centerCell);
    expect(useAppStore.getState().cursor).not.toBeNull();
    fireEvent.click(grid.parentElement!);
    expect(useAppStore.getState().cursor).toBeNull();
  });

  it('Rack Mode Fix 1 & 2: keeps Multi-Device curtain unlocked on SET_RACK snapshots, supports live 7-slot editor & rapid quick-taps without losing tiles, and clears draft gaps on rack edit', () => {
    const players: PlayerInfo[] = [
      {id: 'local-1', memberId: 'host', name: 'Guest 1', color: '#0F5132', isLocal: true},
      {id: 'local-2', memberId: 'host', name: 'Guest 2', color: '#1D4ED8', isLocal: true},
    ];
    const members: Member[] = [
      {id: 'host', name: 'Creator', role: 'spectator', isHost: true, connected: true},
    ];
    const manualSettings: GameSettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'manual',
    };
    const startEv = createStartEvent(manualSettings, players, 0, 1000);
    const state0 = foldEvents([startEv])!;
    const projected0 = projectGameStateForViewer(state0, 'spectator', ['local-1', 'local-2']);
    const makeSnap = (game: GameState): RoomStateSnapshot => ({
      roomCode: 'RACK1',
      version: 1,
      serverNowMs: Date.now(),
      me: {memberId: 'host', role: 'spectator', isHost: true},
      members,
      lobbySettings: {
        tileSet: BUILTIN_ENGLISH_SET,
        timer: manualSettings.timer,
        scorelessTurnLimit: 6,
        turnOrder: ['local-1', 'local-2'],
        distributionMode: 'manual',
        localPlayers: [
          {id: 'local-1', name: 'Guest 1', controllerMemberId: 'host'},
          {id: 'local-2', name: 'Guest 2', controllerMemberId: 'host'},
        ],
      },
      game,
    });

    const realSendIntent = useAppStore.getState().sendIntent;
    const emitted: unknown[] = [];
    const sendSpy = vi.fn().mockImplementation(async (intent) => {
      emitted.push(intent);
      return {ok: true};
    });

    // Render Multi-Device RoomScreen starting locked
    useAppStore.setState({
      room: makeSnap(projected0),
      sendIntent: sendSpy,
    } as Partial<ReturnType<typeof useAppStore.getState>>);

    const {rerender, unmount} = render(
      <MemoryRouter initialEntries={['/r/RACK1']}>
        <Routes>
          <Route path="/r/:code" element={<RoomScreen />} />
        </Routes>
      </MemoryRouter>,
    );

    // Unlock Guest 1's rack
    fireEvent.click(screen.getByRole('button', {name: /Reveal Guest 1's Rack/i}));
    expect(screen.queryByRole('region', {name: /Rack privacy curtain/i})).not.toBeInTheDocument();
    expect(screen.getByTestId('rack-owner-header')).toBeInTheDocument();
    expect(screen.getByTestId('rack-slots').className).toContain('grid-cols-7');

    // Open Add Drawn Tiles and stage letters C, A, T quickly in one render batch
    fireEvent.click(screen.getByRole('button', {name: /Add Drawn Tiles/i}));
    expect(
      screen.getByText((_, el) => el?.tagName === 'SPAN' && /Guest 1's Rack/i.test(el.textContent ?? '')),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: /^Add C \(/i}));
    fireEvent.click(screen.getByRole('button', {name: /^Add A \(/i}));
    fireEvent.click(screen.getByRole('button', {name: /^Add T \(/i}));

    // Live 7-slot editor preview inside the popup renders C, A, T and lets user tap-to-remove before committing
    const editorSlots = screen.getByTestId('rack-editor-slots');
    expect(
      within(editorSlots).getByRole('button', {name: 'Remove C from rack'}),
    ).toBeInTheDocument();
    expect(
      within(editorSlots).getByRole('button', {name: 'Remove A from rack'}),
    ).toBeInTheDocument();
    expect(
      within(editorSlots).getByRole('button', {name: 'Remove T from rack'}),
    ).toBeInTheDocument();
    expect(emitted).toEqual([]);

    // Update Rack commits ['C', 'A', 'T'] in one SET_RACK intent
    fireEvent.click(screen.getByRole('button', {name: /Update Rack/i}));
    expect(emitted).toEqual([{type: 'SET_RACK', symbols: ['C', 'A', 'T'], playerId: 'local-1'}]);

    // Reopen editor and simulate JSON-parsed server broadcast snapshot (brand-new events[0] object reference!)
    fireEvent.click(screen.getByRole('button', {name: /Add Drawn Tiles/i}));
    const sr = setRackCommand(state0, 'local-1', ['C', 'A', 'T'], 'host', 1100);
    if (!sr.ok) throw new Error(sr.message);
    const stateAfterRack = foldEvents([startEv, sr.event])!;
    const jsonClonedProjected = JSON.parse(
      JSON.stringify(
        projectGameStateForViewer(stateAfterRack, 'spectator', ['local-1', 'local-2']),
      ),
    ) as GameState;

    useAppStore.setState({room: makeSnap(jsonClonedProjected)});
    rerender(
      <MemoryRouter initialEntries={['/r/RACK1']}>
        <Routes>
          <Route path="/r/:code" element={<RoomScreen />} />
        </Routes>
      </MemoryRouter>,
    );

    // CRITICAL: Curtain must remain UNLOCKED and Add Drawn Tiles popup must still be open!
    expect(screen.queryByRole('region', {name: /Rack privacy curtain/i})).not.toBeInTheDocument();
    expect(screen.getByRole('heading', {name: /Add Drawn Tiles/i})).toBeInTheDocument();

    // Tapping "Remove A from rack" + Update Rack emits ['C', 'T']
    fireEvent.click(screen.getByRole('button', {name: 'Remove A from rack'}));
    fireEvent.click(screen.getByRole('button', {name: /Update Rack/i}));
    expect(emitted[emitted.length - 1]).toEqual({
      type: 'SET_RACK',
      symbols: ['C', 'T'],
      playerId: 'local-1',
    });

    // Tapping Clear Rack + Update Rack empties rack cleanly
    fireEvent.click(screen.getByRole('button', {name: /Add Drawn Tiles/i}));
    fireEvent.click(screen.getByRole('button', {name: /Clear Rack/i}));
    fireEvent.click(screen.getByRole('button', {name: /Update Rack/i}));
    expect(emitted[emitted.length - 1]).toEqual({
      type: 'SET_RACK',
      symbols: [],
      playerId: 'local-1',
    });

    const srEmpty = setRackCommand(stateAfterRack, 'local-1', [], 'host', 1150);
    if (!srEmpty.ok) throw new Error(srEmpty.message);
    const stateEmpty = foldEvents([startEv, sr.event, srEmpty.event])!;
    useAppStore.setState({
      room: makeSnap(projectGameStateForViewer(stateEmpty, 'spectator', ['local-1', 'local-2'])),
    });

    // Rapidly add 7 A's then attempt an 8th -> stops at rackSize 7 with clear error, then Update Rack commits 7 A's
    fireEvent.click(screen.getByRole('button', {name: /Add Drawn Tiles/i}));
    for (let i = 0; i < 8; i++) {
      fireEvent.click(screen.getByRole('button', {name: /^Add A \(/i}));
    }
    expect(screen.getByRole('alert')).toHaveTextContent(/Rack cannot hold more than 7 tiles/i);
    fireEvent.click(screen.getByRole('button', {name: /Update Rack/i}));
    expect(emitted[emitted.length - 1]).toEqual({
      type: 'SET_RACK',
      symbols: ['A', 'A', 'A', 'A', 'A', 'A', 'A'],
      playerId: 'local-1',
    });
    unmount();

    // Single-Device localSetRack clears stale board draft tiles so hidden gap slots do not persist
    useAppStore.setState({sendIntent: realSendIntent});
    const localStart = createStartEvent(manualSettings, players, 0, 2000);
    const localRackEv = setRackCommand(
      foldEvents([localStart])!,
      'local-1',
      ['A', 'B', 'C'],
      'local-1',
      2050,
    );
    if (!localRackEv.ok) throw new Error(localRackEv.message);
    useAppStore.setState({
      localEvents: [localStart, localRackEv.event],
      localGame: foldEvents([localStart, localRackEv.event]),
      draftTiles: [{r: 7, c: 7, symbol: 'A', blank: false}],
      draftSlotIndices: [0],
    });
    render(<LocalGameScreen />);
    fireEvent.click(screen.getByRole('button', {name: /Reveal Guest 1's Rack/i}));
    expect(
      screen.getByTestId('rack-slots').querySelector('[data-slot-state="gap"]'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', {name: /Add Drawn Tiles/i}));
    fireEvent.click(screen.getByRole('button', {name: 'Remove A from rack'}));
    fireEvent.click(screen.getByRole('button', {name: /Update Rack/i}));
    expect(useAppStore.getState().draftTiles).toEqual([]);
    expect(useAppStore.getState().draftSlotIndices).toEqual([]);
    expect(screen.getByTestId('rack-slots').querySelector('[data-slot-state="gap"]')).toBeNull();
  });

  it('Rack Mode Fix 3 & 4: shows Host myRacks in HostCtlModal, disables Play View for non-host spectators, and renders SpectatorRackPanel above Move Log with prominent names', () => {
    const players: PlayerInfo[] = [
      {id: 'local-1', memberId: 'host', name: 'Guest 1', color: '#0F5132', isLocal: true},
      {id: 'm2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
    ];
    const members: Member[] = [
      {id: 'host', name: 'Creator', role: 'spectator', isHost: true, connected: true},
      {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
      {id: 'm3', name: 'TV Screen', role: 'spectator', isHost: false, connected: true},
    ];
    const manualSettings: GameSettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'manual',
    };
    const startEv = createStartEvent(manualSettings, players, 0, 1000);
    let state = foldEvents([startEv])!;
    const r1 = setRackCommand(state, 'local-1', ['H', 'I'], 'host', 1100);
    const r2 = setRackCommand(state, 'm2', ['Z', 'O'], 'm2', 1200);
    if (!r1.ok || !r2.ok) throw new Error('rack setup failed');
    state = foldEvents([startEv, r1.event, r2.event])!;

    // 1. Host with myRacks opening Host Controls sees Guest 1's actual rack tiles instead of "hidden tiles"
    const hybridHostView = projectGameStateForViewer(state, 'spectator', ['local-1']);
    const {unmount} = render(
      <GameWorkspace
        game={hybridHostView}
        members={members}
        myMemberId="host"
        myRole="spectator"
        isHost={true}
        clockOffsetMs={0}
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={vi.fn()}
        onHostSetRack={vi.fn()}
      />,
    );
    // Spectator host retains view toggle button in side panel
    expect(useAppStore.getState().workspaceSidePanel?.canUsePlayView).toBe(true);
    fireEvent.click(screen.getByRole('button', {name: /Show Host Controls/i}));
    fireEvent.click(screen.getByRole('button', {name: /Edit Player Rack/i}));
    const hostDialog = screen.getByRole('dialog', {name: /Host Controls/i});
    expect(within(hostDialog).queryByText(/hidden tiles/i)).not.toBeInTheDocument();
    expect(within(hostDialog).getByText('H')).toBeInTheDocument();
    expect(within(hostDialog).getByText('I')).toBeInTheDocument();
    unmount();

    // 2. Non-host pure Spectator: Play View toggle deleted & Big Screen enforced even if store override was 'play'
    const pureSpecView = projectGameStateForViewer(state, 'spectator');
    useAppStore.setState({viewModeOverride: 'play'});
    render(
      <GameWorkspace
        game={pureSpecView}
        members={members}
        myMemberId="m3"
        myRole="spectator"
        isHost={false}
        clockOffsetMs={0}
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', {name: /Play Entry/i})).not.toBeInTheDocument();
    expect(screen.queryByRole('button', {name: /Big Screen/i})).not.toBeInTheDocument();
    expect(screen.queryByTestId('rack-dock')).not.toBeInTheDocument();

    // SpectatorRackPanel renders ABOVE Move & Action Log in Big Screen
    const racksHeading = screen.getByRole('heading', {
      name: /All Player Racks \(Big Screen View\)/i,
    });
    const logHeading = screen.getByRole('heading', {name: /Move & Action Log/i});
    expect(
      Boolean(racksHeading.compareDocumentPosition(logHeading) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);

    // Prominent player name with super-tiny secondary count/turn metadata
    const guestCard = racksHeading.parentElement!.parentElement!.querySelector(
      '[data-spectator-player="local-1"]',
    )!;
    const prominentName = within(guestCard as HTMLElement).getByText('Guest 1');
    expect(prominentName.closest('strong')?.className).toContain('text-sm');
    expect(guestCard).toHaveTextContent(/Turn · 2 tiles/i);
  });

  it('GameWorkspace renders edge LogDrawer toggle and closes drawer via inline X or backdrop tap', () => {
    const game = makeGame();
    useAppStore.setState({cursor: {r: 7, c: 7, dir: 'along'}});

    render(
      <GameWorkspace
        game={game}
        myMemberId="m1"
        myRole="player"
        isHost={false}
        clockOffsetMs={0}
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={vi.fn()}
      />,
    );

    const drawer = screen.getByLabelText('Scores and action log') as HTMLElement;
    expect(drawer).toHaveAttribute('aria-hidden', 'true');

    // 1. Open via edge tab trigger and close via inline X button in drawer header
    const openEdgeBtn = screen.getByRole('button', {name: 'Open scores and action log'});
    fireEvent.click(openEdgeBtn);
    expect(screen.getByRole('region', {name: 'Scores and action log'})).toBe(drawer);
    expect(drawer).toHaveAttribute('aria-hidden', 'false');
    expect(drawer.style.transform).toMatch(/translateX\(0(px)?\)/);
    expect(screen.getByTestId('log-drawer-backdrop')).toBeInTheDocument();

    fireEvent.click(within(drawer).getByRole('button', {name: 'Close scores and log'}));
    expect(drawer).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByTestId('log-drawer-backdrop')).toBeNull();

    // 2. Re-open and close via tapping outside (backdrop)
    fireEvent.click(screen.getByRole('button', {name: 'Open scores and action log'}));
    expect(drawer).toHaveAttribute('aria-hidden', 'false');
    fireEvent.click(screen.getByTestId('log-drawer-backdrop'));
    expect(drawer).toHaveAttribute('aria-hidden', 'true');
  });

  it('END-1 UI: Board primary slot cycles Pass / Submit / Flag / Crown, manual & auto Out of tiles auto-opens with Cancel over curtain, off-mode defaults recent mover, and Early Ending stays in HUD with device voting', () => {
    const members: Member[] = [
      {id: 'm1', name: 'Alice', role: 'player', isHost: true, connected: true},
      {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
    ];
    const players: PlayerInfo[] = [
      {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
      {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
    ];

    // 1. Tracked manual mode with bagTotal === 0:
    //    - empty rack & no draft -> Flag replaces Pass
    //    - draft empties remaining rack -> Crown replaces Submit
    const manualSettings: GameSettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'manual',
    };
    const evStart = createStartEvent(manualSettings, players, 0, 1000);
    const baseManual = foldEvents([evStart])!;

    const onEndGameSpy = vi.fn();
    const onSubmitMoveSpy = vi.fn();

    // Case A: bagTotal === 0 and p1 rack is empty -> Board Flag ("Out of tiles") replaces Pass
    const emptyFlagState: GameState = {
      ...baseManual,
      bagTotal: 0,
      racks: {p1: [], p2: ['Q']},
      rackCounts: {p1: 0, p2: 1},
    };
    useAppStore.setState({draftTiles: [], draftSlotIndices: []});

    const {rerender, unmount} = render(
      <GameWorkspace
        game={emptyFlagState}
        members={members}
        myMemberId="m1"
        myRole="player"
        isHost={true}
        clockOffsetMs={0}
        onSubmitMove={onSubmitMoveSpy}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={onEndGameSpy}
      />,
    );

    const dockA = screen.getByTestId('floating-entry-dock');
    expect(within(dockA).queryByRole('button', {name: /Pass turn/i})).toBeNull();
    const flagBtn = within(dockA).getByRole('button', {name: 'Declare out of tiles'});
    fireEvent.click(flagBtn);
    const manualDialog = screen.getByRole('dialog', {name: 'Out of tiles'});
    expect(within(manualDialog).getByText(/Alice/i)).toBeInTheDocument();
    fireEvent.click(within(manualDialog).getByRole('button', {name: 'Out of tiles'}));
    expect(onEndGameSpy).toHaveBeenCalledWith('p1');

    // Case B: bagTotal === 0, rack has 2 tiles, valid draft places all 2 -> Crown replaces Submit
    const twoTileState: GameState = {
      ...baseManual,
      bagTotal: 0,
      racks: {p1: ['A', 'T'], p2: ['Q']},
      rackCounts: {p1: 2, p2: 1},
    };
    useAppStore.setState({
      draftTiles: [
        {r: 7, c: 6, symbol: 'A', blank: false},
        {r: 7, c: 7, symbol: 'T', blank: false},
      ],
      draftSlotIndices: [0, 1],
    });
    rerender(
      <GameWorkspace
        game={twoTileState}
        members={members}
        myMemberId="m1"
        myRole="player"
        isHost={true}
        clockOffsetMs={0}
        onSubmitMove={onSubmitMoveSpy}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={onEndGameSpy}
      />,
    );
    const dockB = screen.getByTestId('floating-entry-dock');
    expect(within(dockB).queryByRole('button', {name: 'Submit move'})).toBeNull();
    const crownBtn = within(dockB).getByRole('button', {name: 'Crown game'});
    fireEvent.click(crownBtn);
    expect(onSubmitMoveSpy).toHaveBeenCalledWith([
      {r: 7, c: 6, symbol: 'A', blank: false},
      {r: 7, c: 7, symbol: 'T', blank: false},
    ]);

    // Case C: Shared device manual move that empties rack with bagTotal === 0 auto-opens modal over curtain and supports Cancel
    useAppStore.setState({draftTiles: [], draftSlotIndices: []});
    const mRes = playMoveCommand(
      twoTileState,
      'p1',
      [
        {r: 7, c: 6, symbol: 'A', blank: false},
        {r: 7, c: 7, symbol: 'T', blank: false},
      ],
      'host',
      2000,
    );
    if (!mRes.ok) throw new Error(mRes.message);
    const sharedAfterEmpty: GameState = {
      ...foldEvents([evStart, mRes.event])!,
      bagTotal: 0,
      racks: {p1: [], p2: ['Q']},
      rackCounts: {p1: 0, p2: 1},
    };
    onEndGameSpy.mockClear();
    rerender(
      <GameWorkspace
        game={sharedAfterEmpty}
        localMode
        rackLocked
        myRole="player"
        isHost={true}
        clockOffsetMs={0}
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={onEndGameSpy}
      />,
    );
    expect(screen.getByRole('region', {name: /privacy curtain/i})).toBeInTheDocument();
    const autoOutDialog = screen.getByRole('dialog', {name: 'Out of tiles'});
    expect(within(autoOutDialog).getByText(/Alice/i)).toBeInTheDocument();
    expect(within(autoOutDialog).getByText(/is out of tiles/i)).toBeInTheDocument();
    fireEvent.click(within(autoOutDialog).getByRole('button', {name: 'Cancel'}));
    expect(screen.queryByRole('dialog', {name: 'Out of tiles'})).toBeNull();

    // Case D: Early Ending stays in HUD Details even when bagTotal === 0, triggers voting when another player device is connected, and renders vote modal
    const onProposeVoteSpy = vi.fn();
    const onVoteSpy = vi.fn();
    rerender(
      <>
        <GameSidePanel />
        <GameWorkspace
          game={emptyFlagState}
          members={members}
          myMemberId="m2"
          myRole="player"
          isHost={false}
          clockOffsetMs={0}
          onSubmitMove={vi.fn()}
          onPass={vi.fn()}
          onExchange={vi.fn()}
          onPause={vi.fn()}
          onResume={vi.fn()}
          onUndo={vi.fn()}
          onSkipTurn={vi.fn()}
          onAdjustScore={vi.fn()}
          onEndGame={vi.fn()}
          onProposeEarlyEnding={onProposeVoteSpy}
          onVoteEarlyEnding={onVoteSpy}
        />
      </>,
    );
    fireEvent.click(screen.getByRole('button', {name: /Open side panel/i}));
    fireEvent.click(screen.getByRole('button', {name: 'Early Ending'}));
    expect(onProposeVoteSpy).toHaveBeenCalledTimes(1);

    rerender(
      <>
        <GameSidePanel />
        <GameWorkspace
          game={emptyFlagState}
          members={members}
          myMemberId="m2"
          myRole="player"
          isHost={false}
          clockOffsetMs={0}
          earlyEndingVote={{
            proposedByMemberId: 'm1',
            proposedByName: 'Alice',
            eligibleMemberIds: ['m1', 'm2'],
            confirmedMemberIds: ['m1'],
          }}
          onSubmitMove={vi.fn()}
          onPass={vi.fn()}
          onExchange={vi.fn()}
          onPause={vi.fn()}
          onResume={vi.fn()}
          onUndo={vi.fn()}
          onSkipTurn={vi.fn()}
          onAdjustScore={vi.fn()}
          onEndGame={vi.fn()}
          onProposeEarlyEnding={onProposeVoteSpy}
          onVoteEarlyEnding={onVoteSpy}
        />
      </>,
    );
    const voteDialog = screen.getByRole('dialog', {name: 'Early Ending Vote'});
    expect(within(voteDialog).getByText(/Alice/i)).toBeInTheDocument();
    expect(within(voteDialog).getByText(/1 of 2 devices confirmed/i)).toBeInTheDocument();
    fireEvent.click(within(voteDialog).getByRole('button', {name: 'Confirm Early Ending'}));
    expect(onVoteSpy).toHaveBeenCalledWith(true);
    fireEvent.click(within(voteDialog).getByRole('button', {name: 'Decline'}));
    expect(onVoteSpy).toHaveBeenCalledWith(false);

    // Case E: Off-mode shared device defaults Out of tiles attribution to last mover even after turn rotates
    unmount();
    const offSettings: GameSettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'off',
    };
    const offStart = createStartEvent(offSettings, players, 0, 1000);
    const offMoveRes = playMoveCommand(
      foldEvents([offStart])!,
      'p1',
      [
        {r: 7, c: 6, symbol: 'A', blank: false},
        {r: 7, c: 7, symbol: 'T', blank: false},
      ],
      'host',
      2000,
    );
    if (!offMoveRes.ok) throw new Error(offMoveRes.message);
    const offAfterMove = foldEvents([offStart, offMoveRes.event])!;
    onEndGameSpy.mockClear();

    render(
      <>
        <GameSidePanel />
        <GameWorkspace
          game={offAfterMove}
          localMode
          myRole="player"
          isHost={true}
          clockOffsetMs={0}
          onSubmitMove={vi.fn()}
          onPass={vi.fn()}
          onExchange={vi.fn()}
          onPause={vi.fn()}
          onResume={vi.fn()}
          onUndo={vi.fn()}
          onSkipTurn={vi.fn()}
          onAdjustScore={vi.fn()}
          onEndGame={onEndGameSpy}
        />
      </>,
    );
    fireEvent.click(screen.getByRole('button', {name: /Open side panel/i}));
    fireEvent.click(screen.getByRole('button', {name: 'Out of tiles'}));
    const offOutDialog = screen.getByRole('dialog', {name: 'Out of tiles'});
    const whoSelect = within(offOutDialog).getByLabelText(
      /Player out of tiles/i,
    ) as HTMLSelectElement;
    expect(whoSelect.value).toBe('p1');
    fireEvent.click(within(offOutDialog).getByRole('button', {name: 'Out of tiles'}));
    expect(onEndGameSpy).toHaveBeenCalledWith('p1');
  });

  it('PARITY-1: ResultsView exposes host-only Rematch & Back to Lobby in both RoomScreen and LocalGameScreen, and keeps non-lobby UI identical', () => {
    const players: PlayerInfo[] = [
      {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
      {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
    ];
    const members: Member[] = [
      {id: 'm1', name: 'Alice', role: 'player', isHost: true, connected: true},
      {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
    ];
    const settings: GameSettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'off',
    };
    const evStart = createStartEvent(settings, players, 0, 1000);
    const evEnd = beginEndingCommand(foldEvents([evStart])!, undefined, 'm1', 2000);
    if (!evEnd.ok) throw new Error(evEnd.message);
    const evFin = finalizeCommand(foldEvents([evStart, evEnd.event])!, 'm1', 3000);
    if (!evFin.ok) throw new Error(evFin.message);
    const finishedGame = foldEvents([evStart, evEnd.event, ...evFin.events])!;

    // 1. ResultsView renders Rematch + Back to Lobby only for host
    const onRematch = vi.fn();
    const onBackToLobby = vi.fn();
    const {rerender, unmount} = render(
      <ResultsView
        game={finishedGame}
        members={members}
        isHost={false}
        onRematch={onRematch}
        onBackToLobby={onBackToLobby}
      />,
    );
    expect(screen.queryByRole('button', {name: /Rematch/i})).not.toBeInTheDocument();
    expect(screen.queryByRole('button', {name: /Back to Lobby/i})).not.toBeInTheDocument();
    expect(screen.queryByRole('button', {name: /New Setup/i})).not.toBeInTheDocument();

    rerender(
      <ResultsView
        game={finishedGame}
        members={members}
        isHost={true}
        onRematch={onRematch}
        onBackToLobby={onBackToLobby}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: /Rematch/i}));
    expect(onRematch).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', {name: /Back to Lobby/i}));
    expect(onBackToLobby).toHaveBeenCalledTimes(1);
    unmount();

    // 2. RoomScreen wires both REMATCH and BACK_TO_LOBBY for host and hides both for non-host
    const sendIntentSpy = vi.fn().mockResolvedValue({ok: true});
    const makeRoomSnap = (isHost: boolean): RoomStateSnapshot => ({
      roomCode: 'FIN01',
      version: 5,
      serverNowMs: 3000,
      me: {memberId: isHost ? 'm1' : 'm2', role: 'player', isHost},
      members,
      lobbySettings: {
        tileSet: BUILTIN_ENGLISH_SET,
        timer: settings.timer,
        scorelessTurnLimit: 6,
        turnOrder: ['m1', 'm2'],
      },
      game: finishedGame,
    });
    useAppStore.setState({room: makeRoomSnap(true), sendIntent: sendIntentSpy} as Partial<
      ReturnType<typeof useAppStore.getState>
    >);

    const roomRender = render(
      <MemoryRouter initialEntries={['/r/FIN01']}>
        <Routes>
          <Route path="/r/:code" element={<RoomScreen />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', {name: /Back to Lobby/i}));
    expect(sendIntentSpy).toHaveBeenCalledWith({type: 'BACK_TO_LOBBY'});
    fireEvent.click(screen.getByRole('button', {name: /Rematch/i}));
    expect(sendIntentSpy).toHaveBeenCalledWith({type: 'REMATCH'});

    useAppStore.setState({room: makeRoomSnap(false)} as Partial<
      ReturnType<typeof useAppStore.getState>
    >);
    roomRender.rerender(
      <MemoryRouter initialEntries={['/r/FIN01']}>
        <Routes>
          <Route path="/r/:code" element={<RoomScreen />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.queryByRole('button', {name: /Rematch/i})).not.toBeInTheDocument();
    expect(screen.queryByRole('button', {name: /Back to Lobby/i})).not.toBeInTheDocument();
    roomRender.unmount();

    // 3. LocalGameScreen renders Back to Lobby alongside Rematch (no "New Setup") and returns to Single-Device Lobby
    useAppStore.setState({
      localEvents: finishedGame.events,
      localGame: finishedGame,
    });
    const localRender = render(<LocalGameScreen />);
    expect(screen.queryByRole('button', {name: /New Setup/i})).not.toBeInTheDocument();
    expect(screen.getByRole('button', {name: /Rematch/i})).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: /Back to Lobby/i}));
    expect(useAppStore.getState().localGame).toBeNull();
    expect(screen.getByText('Game Lobby')).toBeInTheDocument();
    localRender.unmount();

    // 4. HostCtlModal does not show Room Members / Make Host / Kick outside LobbyScreen
    const activeGame = makeGame('none');
    render(
      <GameWorkspace
        game={activeGame}
        members={members}
        myMemberId="m1"
        myRole="player"
        isHost={true}
        clockOffsetMs={0}
        roomCode="FIN01"
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={vi.fn()}
        onKick={vi.fn()}
        onTransferHost={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: /Show Host Controls/i}));
    fireEvent.click(screen.getByRole('button', {name: /Open Host Controls/i}));
    const hostDialog = screen.getByRole('dialog', {name: 'Host Controls'});
    expect(within(hostDialog).queryByText('Room Members')).not.toBeInTheDocument();
    expect(
      within(hostDialog).queryByRole('button', {name: /Make .* Host/i}),
    ).not.toBeInTheDocument();
  });

  it('ADJ-1 UI: collapses HostCtlModal sections by default, supports Adjust Time (+/-1m, +/-10s) and Adjust Move replica Board+TilePalette modal, and renders history/CSV', async () => {
    const players: PlayerInfo[] = [
      {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
      {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
    ];
    const members: Member[] = [
      {id: 'm1', name: 'Alice', role: 'player', isHost: true, connected: true},
      {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
    ];
    const fixedSettings: GameSettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'fixed', seconds: 60, penaltyPerMinute: 10, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'off',
    };
    const startMs = 1_700_000_000_000;
    const evStart = createStartEvent(fixedSettings, players, 0, startMs);
    const m2Res = playMoveCommand(
      foldEvents([evStart])!,
      'p1',
      [
        {r: 7, c: 6, symbol: 'A', blank: false},
        {r: 7, c: 7, symbol: 'T', blank: false},
      ],
      'm1',
      startMs + 1000,
    );
    if (!m2Res.ok) throw new Error(m2Res.message);
    const game = foldEvents([evStart, m2Res.event])!;

    const onAdjustTime = vi.fn().mockResolvedValue({ok: true});
    const onAdjustMove = vi.fn().mockResolvedValue({ok: true});

    render(
      <GameWorkspace
        game={game}
        members={members}
        myMemberId="m1"
        myRole="player"
        isHost={true}
        clockOffsetMs={0}
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onAdjustTime={onAdjustTime}
        onAdjustMove={onAdjustMove}
        onEndGame={vi.fn()}
      />,
    );

    // 1. Open Host Controls -> ALL sections are collapsed by default!
    fireEvent.click(screen.getByRole('button', {name: /Show Host Controls/i}));
    fireEvent.click(screen.getByRole('button', {name: /Open Host Controls/i}));
    const hostDialog = screen.getByRole('dialog', {name: 'Host Controls'});
    expect(within(hostDialog).queryByPlaceholderText(/Delta/i)).not.toBeInTheDocument();
    expect(within(hostDialog).queryByRole('button', {name: '+1m'})).not.toBeInTheDocument();
    expect(
      within(hostDialog).queryByRole('button', {name: /Apply Score Adjustment/i}),
    ).not.toBeInTheDocument();

    // 2. Expand Adjust Time -> use +1m and -10s buttons, then Apply (60 -> 120 -> 110s)
    fireEvent.click(within(hostDialog).getByRole('button', {name: /Adjust Time/i}));
    fireEvent.click(within(hostDialog).getByRole('button', {name: '+1m'}));
    fireEvent.click(within(hostDialog).getByRole('button', {name: '-10s'}));
    expect(within(hostDialog).getByText('01:50')).toBeInTheDocument();
    fireEvent.click(within(hostDialog).getByRole('button', {name: /Apply Time Adjustment/i}));
    expect(onAdjustTime).toHaveBeenCalledWith('p1', 110);

    // 3. Expand Adjust Move -> open AdjustMoveModal on Move #2 (Alice)
    fireEvent.click(within(hostDialog).getByRole('button', {name: /Adjust Move/i}));
    fireEvent.click(within(hostDialog).getByRole('button', {name: /Edit #2/i}));

    const moveModal = screen.getByRole('dialog', {name: /Adjust Move #2/i});
    // Replica Board + unified TilePalette (includes letters and '?' blank button)
    expect(
      within(moveModal).getByRole('grid', {name: '15 by 15 Scrabble board'}),
    ).toBeInTheDocument();
    expect(within(moveModal).getByRole('group', {name: 'Tile palette'})).toBeInTheDocument();

    // Select cell (7,6) ("A") -> click '?' blank toggle -> click 'B' to turn A into blank B
    fireEvent.click(within(moveModal).getByRole('gridcell', {name: /Row 8 Column 7/i}));
    fireEvent.click(within(moveModal).getByRole('button', {name: '?'}));
    fireEvent.click(within(moveModal).getByRole('button', {name: /Place B/i}));
    fireEvent.click(within(moveModal).getByRole('button', {name: /Apply Move Edit/i}));
    await waitFor(() => {
      expect(onAdjustMove).toHaveBeenCalledWith(2, [
        {r: 7, c: 6, symbol: 'B', blank: true},
        {r: 7, c: 7, symbol: 'T', blank: false},
      ]);
    });

    // Open Move #2 Edit directly from MoveHistory row, tap Clear Move (0 tiles), and Apply -> []
    onAdjustMove.mockClear();
    fireEvent.click(screen.getByRole('button', {name: /Edit move #2/i}));
    const moveModal2 = screen.getByRole('dialog', {name: /Adjust Move #2/i});
    fireEvent.click(within(moveModal2).getByRole('button', {name: /Clear Move/i}));
    fireEvent.click(within(moveModal2).getByRole('button', {name: /Apply Move Edit/i}));
    await waitFor(() => {
      expect(onAdjustMove).toHaveBeenCalledWith(2, []);
    });

    // 4. MoveHistory renders ADJUST_TIME and ADJUST_MOVE entries cleanly
    const timeEv = adjustTimeCommand(game, 'p1', 110, 'm1', startMs + 2000);
    if (!timeEv.ok) throw new Error(timeEv.message);
    const moveAdjRes = adjustMoveCommand(
      [evStart, m2Res.event, timeEv.event],
      2,
      [
        {r: 7, c: 6, symbol: 'B', blank: true},
        {r: 7, c: 7, symbol: 'T', blank: false},
      ],
      'm1',
      startMs + 3000,
    );
    if (!moveAdjRes.ok) throw new Error(moveAdjRes.message);
    const adjustedGame = foldEvents([...moveAdjRes.updatedEvents, moveAdjRes.auditEvent])!;

    const {unmount: unmountHist} = render(<MoveHistory game={adjustedGame} members={members} />);
    expect(screen.getByText(/01:00 → 01:50/i)).toBeInTheDocument();
    expect(screen.getByText(/adjusted move #2/i)).toBeInTheDocument();
    unmountHist();

    // 5. ResultsView CSV export includes ADJUST_TIME and ADJUST_MOVE rows
    const origCreateObjectUrl = URL.createObjectURL;
    const origRevokeObjectUrl = URL.revokeObjectURL;
    const origBlob = globalThis.Blob;
    const capturedContents: string[] = [];
    globalThis.Blob = class MockBlob extends origBlob {
      constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
        super(parts, options);
        if (parts) capturedContents.push(parts.map((p) => String(p)).join(''));
      }
    } as typeof Blob;
    URL.createObjectURL = vi.fn(() => 'blob:mock-adj');
    URL.revokeObjectURL = vi.fn();
    try {
      const endRes = beginEndingCommand(adjustedGame, undefined, 'm1', startMs + 4000);
      if (!endRes.ok) throw new Error(endRes.message);
      const afterEnd = foldEvents([
        ...moveAdjRes.updatedEvents,
        moveAdjRes.auditEvent,
        endRes.event,
      ])!;
      const finRes = finalizeCommand(afterEnd, 'm1', startMs + 5000);
      if (!finRes.ok) throw new Error(finRes.message);
      const finishedAdj = foldEvents([
        ...moveAdjRes.updatedEvents,
        moveAdjRes.auditEvent,
        endRes.event,
        ...finRes.events,
      ])!;
      render(<ResultsView game={finishedAdj} members={members} isHost={true} />);
      expect(screen.getByText(/01:00 → 01:50/i)).toBeInTheDocument();
      expect(screen.getByText(/adjusted move #2/i)).toBeInTheDocument();
      expect(screen.queryByRole('button', {name: /Export CSV/i})).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', {name: /Export JSON/i}));
      expect(capturedContents[0]).toContain('ADJUST_TIME');
      expect(capturedContents[0]).toContain('ADJUST_MOVE');
    } finally {
      globalThis.Blob = origBlob;
      URL.createObjectURL = origCreateObjectUrl;
      URL.revokeObjectURL = origRevokeObjectUrl;
    }
  });

  it('GameWorkspace renders floating entry dock and tile palette visible on Play View without collapse toggle', () => {
    const players: PlayerInfo[] = [
      {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
      {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
    ];
    const members: Member[] = [
      {id: 'm1', name: 'Alice', role: 'player', isHost: true, connected: true},
      {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
    ];
    const settings: GameSettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'off',
    };
    const game = foldEvents([createStartEvent(settings, players, 0, 1000)])!;
    useAppStore.setState({
      draftTiles: [],
      draftSlotIndices: [],
      cursor: {r: 7, c: 7, dir: 'along'},
      blankPending: false,
      pendingBlankSlotIndex: null,
      viewModeOverride: null,
    });

    render(
      <GameWorkspace
        game={game}
        members={members}
        myMemberId="m1"
        myRole="player"
        isHost={true}
        clockOffsetMs={0}
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={vi.fn()}
      />,
    );

    const dock = screen.getByTestId('floating-entry-dock');
    expect(dock).toBeInTheDocument();

    const palette = screen.getByRole('group', {name: 'Tile palette'});
    expect(palette.parentElement).not.toHaveClass('hidden');
    expect(screen.queryByRole('button', {name: STRINGS.play.hideEntryDock})).toBeNull();
    expect(screen.queryByRole('button', {name: STRINGS.play.showEntryDock})).toBeNull();
  });

  it('Board scales tile letters, points, cursor arrow, center star, and premium labels via container query units in normal and zoomed modes', () => {
    const players: PlayerInfo[] = [
      {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
      {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
    ];
    const settings: GameSettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'off',
    };
    const evStart = createStartEvent(settings, players, 0, 1000);
    const moveRes = playMoveCommand(
      foldEvents([evStart])!,
      'p1',
      [
        {r: 7, c: 7, symbol: 'Q', blank: false},
        {r: 7, c: 8, symbol: 'I', blank: false},
      ],
      'm1',
      2000,
    );
    if (!moveRes.ok) throw new Error(moveRes.message);
    const game = foldEvents([evStart, moveRes.event])!;

    render(
      <Board
        game={game}
        draftTiles={[]}
        cursor={{r: 7, c: 9, dir: 'along'}}
        interactive={true}
        showZoomToggle={true}
      />,
    );

    const grid = screen.getByRole('grid', {name: '15 by 15 Scrabble board'});
    expect(grid).toHaveClass('@container');

    const tileLetter = screen.getByText('Q');
    expect(tileLetter).toHaveClass('text-[clamp(11px,4cqw,40px)]');
    const tilePoints = screen.getByText('10');
    expect(tilePoints).toHaveClass('text-[clamp(5px,1.55cqw,14px)]');

    const cursorCell = screen.getByRole('gridcell', {name: 'Row 8 Column 10'});
    expect(cursorCell.querySelector('svg.lucide-arrow-right')).toBeInTheDocument();

    const twCell = screen.getByRole('gridcell', {name: 'Row 1 Column 1, TW'});
    expect(within(twCell).getByText('TW')).toHaveClass('text-[clamp(6px,1.85cqw,18px)]');

    // Toggle zoom on via double-click and confirm container-relative font classes stay intact while grid expands
    fireEvent.dblClick(grid.parentElement!);
    expect(screen.getByRole('grid', {name: '15 by 15 Scrabble board'})).toHaveClass('@container');
    expect(screen.getByText('Q')).toHaveClass('text-[clamp(11px,4cqw,40px)]');
    expect(screen.getByText('10')).toHaveClass('text-[clamp(5px,1.55cqw,14px)]');
  });

  it('GameSidePanel removes Home/library links, exposes Settings (10s Cue), Leave Room, and Host-only Exit to Lobby with confirmation', async () => {
    const players: PlayerInfo[] = [
      {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
      {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
    ];
    const startEv = createStartEvent(
      {
        tileSet: BUILTIN_ENGLISH_SET,
        timer: {mode: 'chess', seconds: 900, penaltyPerMinute: 10, maxOvertimeSeconds: 300},
        scorelessTurnLimit: 6,
        distributionMode: 'off',
      },
      players,
      0,
      1000,
    );
    const activeGame = foldEvents([startEv])!;
    const sendIntentSpy = vi.fn().mockResolvedValue({ok: true});
    const leaveRoomSpy = vi.fn().mockResolvedValue(undefined);
    const snap: RoomStateSnapshot = {
      roomCode: 'LOCK1',
      version: 1,
      serverNowMs: Date.now(),
      me: {memberId: 'm1', role: 'player', isHost: true},
      members: [
        {id: 'm1', name: 'Alice', role: 'player', isHost: true, connected: true},
        {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
      ],
      lobbySettings: {
        tileSet: BUILTIN_ENGLISH_SET,
        timer: {mode: 'chess', seconds: 900, penaltyPerMinute: 10, maxOvertimeSeconds: 300},
        scorelessTurnLimit: 6,
        turnOrder: ['m1', 'm2'],
        distributionMode: 'off',
      },
      game: activeGame,
    };

    useAppStore.setState({
      room: snap,
      localGame: null,
      sidePanelOpen: false,
      soundEnabled: false,
      sendIntent: sendIntentSpy,
      leaveRoom: leaveRoomSpy,
    } as Partial<ReturnType<typeof useAppStore.getState>>);

    const {rerender} = render(
      <MemoryRouter initialEntries={['/r/LOCK1']}>
        <Routes>
          <Route path="/r/:code" element={<GameSidePanel />} />
          <Route path="/" element={<div data-testid="home-landed">Home</div>} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', {name: STRINGS.sidePanel.openLabel}));
    const panel = screen.getByRole('complementary', {name: 'Side panel'});
    expect(within(panel).queryByRole('link', {name: STRINGS.nav.home})).not.toBeInTheDocument();
    expect(
      within(panel).queryByRole('link', {name: STRINGS.nav.localPlay}),
    ).not.toBeInTheDocument();
    expect(
      within(panel).queryByRole('link', {name: STRINGS.nav.tileSets}),
    ).not.toBeInTheDocument();

    // Settings houses 10s Audio Cue toggle
    const cueBtn = within(panel).getByRole('button', {name: STRINGS.sidePanel.soundCueLabel});
    expect(cueBtn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(cueBtn);
    expect(useAppStore.getState().soundEnabled).toBe(true);

    // Host Exit to Lobby asks for confirmation before dispatching BACK_TO_LOBBY
    fireEvent.click(within(panel).getByRole('button', {name: STRINGS.sidePanel.exitToLobby}));
    const exitDialog = screen.getByRole('dialog', {name: STRINGS.sidePanel.exitLobbyConfirmTitle});
    fireEvent.click(within(exitDialog).getByRole('button', {name: STRINGS.sidePanel.exitToLobby}));
    await waitFor(() => {
      expect(sendIntentSpy).toHaveBeenCalledWith({type: 'BACK_TO_LOBBY'});
    });

    // Non-host hides Exit to Lobby but retains Leave Room with confirmation
    useAppStore.setState({
      room: {...snap, me: {memberId: 'm2', role: 'player', isHost: false}},
      sidePanelOpen: true,
    } as Partial<ReturnType<typeof useAppStore.getState>>);
    rerender(
      <MemoryRouter initialEntries={['/r/LOCK1']}>
        <Routes>
          <Route path="/r/:code" element={<GameSidePanel />} />
          <Route path="/" element={<div data-testid="home-landed">Home</div>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.queryByRole('button', {name: STRINGS.sidePanel.exitToLobby})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: STRINGS.sidePanel.leaveRoom}));
    const leaveDialog = screen.getByRole('dialog', {name: STRINGS.sidePanel.leaveRoomConfirmTitle});
    fireEvent.click(within(leaveDialog).getByRole('button', {name: STRINGS.sidePanel.leaveRoom}));
    await waitFor(() => {
      expect(leaveRoomSpy).toHaveBeenCalled();
      expect(screen.getByTestId('home-landed')).toBeInTheDocument();
    });
  });

  it('Scoreboard displays non-hue Abandoned badge for departed players', () => {
    const game: GameState = {
      ...foldEvents([
        createStartEvent(
          {
            tileSet: BUILTIN_ENGLISH_SET,
            timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
            scorelessTurnLimit: 6,
            distributionMode: 'off',
          },
          [
            {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
            {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
          ],
          0,
          1000,
        ),
      ])!,
      abandonedPlayerIds: ['p2'],
    };

    const {rerender} = render(<Scoreboard game={game} clockOffsetMs={0} compact />);
    expect(screen.getByText(STRINGS.play.abandonedBadge)).toBeInTheDocument();
    rerender(<Scoreboard game={game} clockOffsetMs={0} />);
    expect(screen.getByText(STRINGS.play.abandonedBadge)).toBeInTheDocument();
  });

  it('SessionTrapGuard redirects /, /tilesets, and /dictionaries back into active Multi-Device or Single-Device sessions and auto-rejoins', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([]), {status: 200})),
    );
    const resumeSpy = vi.fn().mockResolvedValue(true);

    // 1. Multi-Device stored session traps /, /tilesets, /dictionaries -> auto-rejoins /r/ABC12
    saveRoomSession({roomCode: 'ABC12', sessionToken: 'tok123', memberId: 'm1'});
    useAppStore.setState({
      room: null,
      localGame: null,
      resumeStoredSession: resumeSpy,
    } as Partial<ReturnType<typeof useAppStore.getState>>);

    for (const path of ['/', '/tilesets', '/dictionaries']) {
      resumeSpy.mockClear();
      const {unmount} = render(
        <MemoryRouter initialEntries={[path]}>
          <AppShell />
        </MemoryRouter>,
      );
      await waitFor(() => {
        expect(resumeSpy).toHaveBeenCalledWith('ABC12');
      });
      unmount();
    }

    // 2. Active unfinished Single-Device game traps /dictionaries -> redirects to /single
    saveRoomSession(null);
    const localStart = createStartEvent(
      {
        tileSet: BUILTIN_ENGLISH_SET,
        timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
        scorelessTurnLimit: 6,
        distributionMode: 'off',
      },
      [
        {id: 'l1', memberId: 'local', name: 'Solo 1', color: '#0F5132', isLocal: true},
        {id: 'l2', memberId: 'local', name: 'Solo 2', color: '#1D4ED8', isLocal: true},
      ],
      0,
      1000,
    );
    useAppStore.setState({
      room: null,
      localGame: foldEvents([localStart]),
      localEvents: [localStart],
    } as Partial<ReturnType<typeof useAppStore.getState>>);

    const localTrap = render(
      <MemoryRouter initialEntries={['/dictionaries']}>
        <AppShell />
      </MemoryRouter>,
    );
    // Lands on Single-Device GameWorkspace (shows side panel trigger & scoreboard)
    expect(screen.getByRole('button', {name: STRINGS.sidePanel.openLabel})).toBeInTheDocument();
    localTrap.unmount();

    // 3. Clearing localGame restores direct access to /dictionaries without redirect
    useAppStore.setState({
      localGame: null,
      localEvents: [],
    } as Partial<ReturnType<typeof useAppStore.getState>>);
    render(
      <MemoryRouter initialEntries={['/dictionaries']}>
        <AppShell />
      </MemoryRouter>,
    );
    expect(screen.getByText(STRINGS.dictionaries.title)).toBeInTheDocument();
  });

  it('REPLAY-1 gameHistoryCache: deduplicates identical finished games, enforces 15-game LRU cap, and supports delete/clear', () => {
    const makeFinished = (startMs: number): GameState => {
      let g = makeGame('none', startMs);
      const beg = beginEndingCommand(g, undefined, 'm1', startMs + 1000);
      expect(beg.ok).toBe(true);
      if (!beg.ok) throw new Error(beg.message);
      g = foldEvents([...g.events, beg.event])!;
      const fin = finalizeCommand(g, 'm1', startMs + 2000);
      expect(fin.ok).toBe(true);
      if (!fin.ok) throw new Error(fin.message);
      return foldEvents([...g.events, ...fin.events])!;
    };

    const g1 = makeFinished(10_000);
    archiveFinishedGame(g1);
    archiveFinishedGame(g1);
    expect(loadArchivedReplays()).toHaveLength(1);

    for (let i = 1; i <= 16; i++) {
      archiveFinishedGame(makeFinished(10_000 + i * 5000));
    }
    const capped = loadArchivedReplays();
    expect(capped).toHaveLength(15);
    expect(capped[0].id.startsWith('90000:')).toBe(true);

    const firstId = capped[0].id;
    const afterDelete = deleteArchivedReplay(firstId);
    expect(afterDelete).toHaveLength(14);
    expect(afterDelete.some((e) => e.id === firstId)).toBe(false);

    clearArchivedReplays();
    expect(loadArchivedReplays()).toHaveLength(0);
  });

  it('REPLAY-1 Launchers: HomeScreen ReplayHistoryCard and ResultsView Replay Game open /replay with return paths', () => {
    let finished = makeGame('none', 20_000);
    const beg = beginEndingCommand(finished, undefined, 'm1', 21_000);
    expect(beg.ok).toBe(true);
    if (!beg.ok) throw new Error(beg.message);
    finished = foldEvents([...finished.events, beg.event])!;
    const fin = finalizeCommand(finished, 'm1', 22_000);
    expect(fin.ok).toBe(true);
    if (!fin.ok) throw new Error(fin.message);
    finished = foldEvents([...finished.events, ...fin.events])!;
    archiveFinishedGame(finished);

    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<HomeScreen />} />
          <Route path="/replay" element={<ReplayScreen />} />
        </Routes>
      </MemoryRouter>,
    );

    const replayCard = screen.getByRole('article', {name: STRINGS.home.replayTitle});
    expect(replayCard).toBeInTheDocument();
    const replayBtn = within(replayCard).getByRole('button', {name: STRINGS.replay.replaySavedAction});
    fireEvent.click(replayBtn);
    expect(screen.getByRole('heading', {name: STRINGS.replay.title})).toBeInTheDocument();
    expect(screen.getByRole('link', {name: STRINGS.replay.backToReplays})).toBeInTheDocument();
    expect(screen.getByRole('link', {name: STRINGS.replay.backHome})).toBeInTheDocument();
    cleanup();

    const members: Member[] = [
      {id: 'm1', name: 'Alice', role: 'player', isHost: true, connected: true},
      {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
    ];

    render(
      <MemoryRouter initialEntries={['/r/ABC12']}>
        <Routes>
          <Route
            path="/r/:code"
            element={<ResultsView game={finished} members={members} isHost={true} />}
          />
          <Route path="/replay" element={<ReplayScreen />} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', {name: STRINGS.results.replayGame}));
    expect(screen.getByRole('link', {name: STRINGS.replay.backToResults})).toBeInTheDocument();
    expect(screen.getByRole('link', {name: STRINGS.replay.backToLobby})).toBeInTheDocument();
    expect(screen.getByRole('link', {name: STRINGS.replay.backHome})).toBeInTheDocument();
    expect(screen.getByTestId('replay-event-banner')).toBeInTheDocument();
  });

  it('REPLAY-1 ReplayScreen: loads browser archive & JSON files, handles invalid JSON cleanly, and drives transport + banner', async () => {
    let g = makeGame('none', 30_000);
    const m1 = playMoveCommand(
      g,
      'p1',
      [
        {r: 7, c: 7, symbol: 'C', blank: false},
        {r: 7, c: 8, symbol: 'A', blank: false},
        {r: 7, c: 9, symbol: 'T', blank: false},
      ],
      'm1',
      31_000,
    );
    expect(m1.ok).toBe(true);
    if (!m1.ok) throw new Error(m1.message);
    g = foldEvents([...g.events, m1.event])!;

    const p2Pass = passCommand(g, 'p2', 'm2', 32_000);
    expect(p2Pass.ok).toBe(true);
    if (!p2Pass.ok) throw new Error(p2Pass.message);
    g = foldEvents([...g.events, p2Pass.event])!;

    const u1 = undoCommand(g, 'm1', 33_000);
    expect(u1.ok).toBe(true);
    if (!u1.ok) throw new Error(u1.message);
    g = foldEvents([...g.events, u1.event])!;

    const beg = beginEndingCommand(g, undefined, 'm1', 34_000);
    expect(beg.ok).toBe(true);
    if (!beg.ok) throw new Error(beg.message);
    g = foldEvents([...g.events, beg.event])!;

    const fin = finalizeCommand(g, 'm1', 35_000);
    expect(fin.ok).toBe(true);
    if (!fin.ok) throw new Error(fin.message);
    const finishedGame = foldEvents([...g.events, ...fin.events])!;

    archiveFinishedGame(finishedGame);

    render(
      <MemoryRouter initialEntries={['/?card=replay']}>
        <Routes>
          <Route path="/" element={<ReplayHistoryCard />} />
          <Route path="/replay" element={<ReplayScreen />} />
        </Routes>
      </MemoryRouter>,
    );

    // Picker card lists saved game and launches /replay
    expect(screen.getByText('Alice, Bob')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: STRINGS.replay.replaySavedAction}));

    const banner = () => screen.getByTestId('replay-event-banner');
    expect(banner()).toHaveTextContent('Start');
    expect(screen.getByText(STRINGS.replay.stepCounter(1, 7))).toBeInTheDocument();

    // Next moves to Alice's move (CAT) with delta
    fireEvent.click(screen.getByRole('button', {name: STRINGS.replay.nextStep}));
    expect(banner()).toHaveTextContent('Move');
    expect(banner()).toHaveTextContent('CAT');
    expect(screen.getByText(STRINGS.replay.stepCounter(2, 7))).toBeInTheDocument();

    // Step 3 was undone later -> banner shows Undone later indicator
    fireEvent.click(screen.getByRole('button', {name: STRINGS.replay.nextStep}));
    expect(banner()).toHaveTextContent('Pass');
    expect(banner()).toHaveTextContent(STRINGS.replay.undoneLaterTag);

    // Step 4 is the Undo event
    fireEvent.click(screen.getByRole('button', {name: STRINGS.replay.nextStep}));
    expect(banner()).toHaveTextContent('Undo');

    // Last & First transport buttons + scrubber
    fireEvent.click(screen.getByRole('button', {name: STRINGS.replay.lastStep}));
    expect(screen.getByTestId('replay-finalization-card')).toHaveAttribute('data-view', 'results');
    expect(screen.queryByTestId('replay-event-banner')).not.toBeInTheDocument();
    expect(screen.getByText(STRINGS.replay.stepCounter(7, 7))).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', {name: STRINGS.replay.prevStep}));
    expect(screen.getByText(STRINGS.replay.stepCounter(6, 7))).toBeInTheDocument();

    const scrubber = screen.getByRole('slider', {name: STRINGS.replay.scrubberLabel});
    fireEvent.change(scrubber, {target: {value: '1'}});
    expect(screen.getByText(STRINGS.replay.stepCounter(2, 7))).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', {name: STRINGS.replay.firstStep}));
    expect(screen.getByText(STRINGS.replay.stepCounter(1, 7))).toBeInTheDocument();

    // Autoplay + 2x speed advance steps cleanly
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole('button', {name: 'Toggle playback speed'}));
    expect(screen.getByRole('button', {name: 'Toggle playback speed'})).toHaveTextContent(
      STRINGS.replay.speed2x,
    );
    fireEvent.click(screen.getByRole('button', {name: STRINGS.replay.play}));
    act(() => {
      vi.advanceTimersByTime(650);
    });
    expect(screen.getByText(STRINGS.replay.stepCounter(2, 7))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: STRINGS.replay.pause}));
    vi.useRealTimers();

    // Return to Replay picker card and verify JSON upload & delete entry
    fireEvent.click(screen.getByRole('link', {name: STRINGS.replay.backToReplays}));
    const fileInput = screen.getByLabelText(STRINGS.replay.openJson) as HTMLInputElement;
    const badFile = new File(['{not valid'], 'bad.json', {type: 'application/json'});
    fireEvent.change(fileInput, {target: {files: [badFile]}});
    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });

    const goodFile = new File([JSON.stringify(finishedGame)], 'good-replay.json', {
      type: 'application/json',
    });
    fireEvent.change(fileInput, {target: {files: [goodFile]}});
    await waitFor(() => {
      expect(screen.getByTestId('replay-event-banner')).toBeInTheDocument();
    });
    expect(screen.getByText(STRINGS.replay.stepCounter(1, 7))).toBeInTheDocument();

    fireEvent.click(screen.getByRole('link', {name: STRINGS.replay.backToReplays}));
    fireEvent.click(
      screen.getByRole('button', {
        name: `${STRINGS.replay.deleteSavedAction} Alice, Bob`,
      }),
    );
    expect(screen.getByText(STRINGS.replay.savedGamesEmpty)).toBeInTheDocument();
  });

  it('REPLAY-2 Mobile Scroll-Free Layout: renders compact icon header, prominent standings, fitStage board, banner above bottom dock, and opens/closes mobile LogDrawer', () => {
    let g = makeGame('none', 10_000);
    const m1 = playMoveCommand(
      g,
      'p1',
      [
        {r: 7, c: 7, symbol: 'O', blank: false},
        {r: 7, c: 8, symbol: 'X', blank: false},
      ],
      'm1',
      11_000,
    );
    expect(m1.ok).toBe(true);
    if (!m1.ok) throw new Error(m1.message);
    g = foldEvents([...g.events, m1.event])!;

    render(
      <MemoryRouter initialEntries={['/replay']}>
        <Routes>
          <Route path="/replay" element={<ReplayScreen initialGame={g} />} />
        </Routes>
      </MemoryRouter>,
    );

    // Header has compact icon navigation links and title
    expect(screen.getByRole('link', {name: STRINGS.replay.backToReplays})).toBeInTheDocument();
    expect(screen.getByRole('link', {name: STRINGS.replay.backHome})).toBeInTheDocument();
    expect(screen.getByRole('heading', {name: STRINGS.replay.title})).toBeInTheDocument();

    // Prominent standings strip above board is visible
    expect(screen.getAllByText('Alice').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Bob').length).toBeGreaterThan(0);

    // Event notification banner is rendered
    expect(screen.getByTestId('replay-event-banner')).toBeInTheDocument();

    // Bottom transport dock is rendered with scrubber, step counter, and tiny drawer button
    const dock = screen.getByTestId('replay-transport');
    expect(dock).toBeInTheDocument();

    // LogDrawer button opens the slide-out event drawer
    const openDrawerBtn = screen.getByRole('button', {name: STRINGS.replay.timelineTitle});
    fireEvent.click(openDrawerBtn);

    const dialog = screen.getByRole('dialog', {name: STRINGS.replay.timelineTitle});
    expect(dialog).toBeInTheDocument();

    // Close button closes the drawer
    const closeBtn = screen.getByRole('button', {name: 'Close event timeline'});
    fireEvent.click(closeBtn);
    expect(screen.queryByRole('dialog', {name: STRINGS.replay.timelineTitle})).not.toBeInTheDocument();

    // Re-open drawer and select a step
    fireEvent.click(openDrawerBtn);
    expect(screen.getByRole('dialog', {name: STRINGS.replay.timelineTitle})).toBeInTheDocument();
    const stepButtons = within(screen.getByRole('dialog', {name: STRINGS.replay.timelineTitle})).getAllByRole('button');
    // First button is Close, subsequent are step events
    fireEvent.click(stepButtons[1]);
    expect(screen.queryByRole('dialog', {name: STRINGS.replay.timelineTitle})).not.toBeInTheDocument();
  });

  it('REPLAY-1 ReplayHistoryCard: handles dropzone, file upload, error alerts, JSON export, and delete', async () => {
    let finished = makeGame('none', 40_000);
    const beg = beginEndingCommand(finished, undefined, 'm1', 41_000);
    expect(beg.ok).toBe(true);
    if (!beg.ok) throw new Error(beg.message);
    finished = foldEvents([...finished.events, beg.event])!;
    const fin = finalizeCommand(finished, 'm1', 42_000);
    expect(fin.ok).toBe(true);
    if (!fin.ok) throw new Error(fin.message);
    finished = foldEvents([...finished.events, ...fin.events])!;
    archiveFinishedGame(finished);

    const createObjectURLSpy = vi.fn().mockReturnValue('blob:mock-url');
    const revokeObjectURLSpy = vi.fn();
    vi.stubGlobal('URL', {
      createObjectURL: createObjectURLSpy,
      revokeObjectURL: revokeObjectURLSpy,
    });

    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<ReplayHistoryCard />} />
          <Route path="/replay" element={<ReplayScreen />} />
        </Routes>
      </MemoryRouter>,
    );

    // Card lists saved game
    expect(screen.getByText('Alice, Bob')).toBeInTheDocument();

    // Export button triggers blob download
    const exportBtn = screen.getByRole('button', {name: 'Export Alice, Bob'});
    fireEvent.click(exportBtn);
    expect(createObjectURLSpy).toHaveBeenCalled();
    expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:mock-url');

    // Invalid file upload shows inline error
    const fileInput = screen.getByLabelText(STRINGS.replay.openJson) as HTMLInputElement;
    const badFile = new File(['invalid json text'], 'invalid.json', {type: 'application/json'});
    fireEvent.change(fileInput, {target: {files: [badFile]}});
    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });

    // Dismiss error
    fireEvent.click(screen.getByRole('button', {name: 'Dismiss'}));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    // Delete saved game
    const deleteBtn = screen.getByRole('button', {
      name: `${STRINGS.replay.deleteSavedAction} Alice, Bob`,
    });
    fireEvent.click(deleteBtn);
    expect(screen.getByText(STRINGS.replay.savedGamesEmpty)).toBeInTheDocument();
  });

  it('Forfeited vs Abandoned cues and ResultsView time/overtime display across Scoreboard, LogDrawer, MoveHistory, EndingView, and ResultsView', () => {
    const startMs = 1_700_000_000_000;
    const players: PlayerInfo[] = [
      {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
      {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
      {id: 'p3', memberId: 'm3', name: 'Cara', color: '#B45309'},
    ];
    const members: Member[] = [
      {id: 'm1', name: 'Alice', role: 'player', isHost: true, connected: true},
      {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
      {id: 'm3', name: 'Cara', role: 'player', isHost: false, connected: true},
    ];
    const evStart = createStartEvent(
      {
        tileSet: BUILTIN_ENGLISH_SET,
        timer: {mode: 'chess', seconds: 120, penaltyPerMinute: 10, maxOvertimeSeconds: 30},
        scorelessTurnLimit: 6,
        distributionMode: 'off',
      },
      players,
      0,
      startMs,
    );
    let g = foldEvents([evStart])!;

    // p1 plays CAT in 10s (1:50 remaining)
    const m1 = playMoveCommand(
      g,
      'p1',
      [
        {r: 7, c: 7, symbol: 'C', blank: false},
        {r: 7, c: 8, symbol: 'A', blank: false},
        {r: 7, c: 9, symbol: 'T', blank: false},
      ],
      'm1',
      startMs + 10_000,
    );
    if (!m1.ok) throw new Error(m1.message);
    g = foldEvents([...g.events, m1.event])!;

    // p2 runs 155s (120s bank + 35s overtime -> forfeited due to overtime)
    const f2 = abandonCommand(g, ['p2'], 'host', startMs + 165_000, true);
    if (!f2.ok) throw new Error(f2.message);
    g = foldEvents([...g.events, f2.event])!;

    // p3 voluntarily leaves / abandons
    const a3 = abandonCommand(g, ['p3'], 'm3', startMs + 170_000, false);
    if (!a3.ok) throw new Error(a3.message);
    g = foldEvents([...g.events, a3.event])!;

    // 1. Scoreboard (compact & full) + LogDrawer + MoveHistory distinguish Forfeited from Abandoned
    const {unmount: unmountCompact} = render(<Scoreboard game={g} clockOffsetMs={0} compact />);
    expect(screen.getByText(STRINGS.play.forfeitedBadge)).toBeInTheDocument();
    expect(screen.getByText(STRINGS.play.abandonedBadge)).toBeInTheDocument();
    unmountCompact();

    const {unmount: unmountFull} = render(<Scoreboard game={g} clockOffsetMs={0} />);
    expect(screen.getByText(STRINGS.play.forfeitedBadge)).toBeInTheDocument();
    expect(screen.getByText(STRINGS.play.abandonedBadge)).toBeInTheDocument();
    unmountFull();

    const {unmount: unmountDrawer} = render(
      <LogDrawer
        game={g}
        members={members}
        myMemberId="m1"
        clockOffsetMs={0}
        open
        onClose={vi.fn()}
        onOpen={vi.fn()}
      />,
    );
    expect(screen.getAllByText(STRINGS.play.forfeitedBadge).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(STRINGS.play.abandonedBadge).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(new RegExp(STRINGS.history.forfeitedGame, 'i'))).toBeInTheDocument();
    expect(screen.getByText(new RegExp(STRINGS.history.abandonedGame, 'i'))).toBeInTheDocument();
    unmountDrawer();

    // 2. EndingView & ResultsView show Forfeited badge and per-player time/overtime text
    const beg = beginEndingCommand(g, undefined, 'm1', startMs + 170_000);
    if (!beg.ok) throw new Error(beg.message);
    g = foldEvents([...g.events, beg.event])!;

    const {unmount: unmountEnding} = render(
      <EndingView
        game={g}
        isHost
        myMemberId="m1"
        onSetLeftovers={vi.fn()}
        onCancelEnding={vi.fn()}
        onFinalize={vi.fn()}
      />,
    );
    expect(screen.getByText(STRINGS.play.forfeitedBadge)).toBeInTheDocument();
    expect(screen.getByText(STRINGS.play.abandonedBadge)).toBeInTheDocument();
    unmountEnding();

    const fin = finalizeCommand(g, 'm1', startMs + 172_000);
    if (!fin.ok) throw new Error(fin.message);
    const finished = foldEvents([...g.events, ...fin.events])!;

    render(<ResultsView game={finished} members={members} isHost />);
    expect(screen.getByText(STRINGS.play.forfeitedBadge)).toBeInTheDocument();
    expect(screen.getByText(/01:50 time left/i)).toBeInTheDocument();
    expect(screen.getByText(/\(-00:35\) overtime/i)).toBeInTheDocument();
  });

  it('REPLAY-3 Patch v1.8: renders scoreboard micro-racks, static non-live timer logs, 4p Finalization Breakdown Card with Peek Board toggle, and Challenge/Endgame Who/What/How clarity', () => {
    const startMs = 1_700_000_000_000;
    const players4: PlayerInfo[] = [
      {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
      {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
      {id: 'p3', memberId: 'm3', name: 'Cara', color: '#B45309'},
      {id: 'p4', memberId: 'm4', name: 'Dan', color: '#6D28D9'},
    ];
    const autoSettings: GameSettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'chess', seconds: 300, penaltyPerMinute: 10, maxOvertimeSeconds: 60},
      scorelessTurnLimit: 6,
      distributionMode: 'auto',
      challenge: {
        enabled: true,
        challengerScope: 'any_opponent',
        windowMode: 'action',
        windowSeconds: 30,
        judgeMode: 'dictionary',
        preset: 'double',
        rules: {
          validChallengerPts: 0,
          validChallengerBurn: true,
          validChallengedPts: 0,
          invalidChallengerPts: 0,
          invalidChallengedPts: 0,
        },
      },
    };
    const deck = [
      'H', 'E', 'L', 'L', 'O', 'A', 'A',
      'Q', 'Z', 'A', 'B', 'C', 'D', 'E',
      'I', 'O', 'U', 'R', 'S', 'T', 'N',
      'K', 'J', 'X', 'M', 'P', 'F', 'G',
      'V', 'W', 'Y',
    ];
    let g = foldEvents([createStartEvent(autoSettings, players4, 0, startMs, deck)])!;

    const m1 = playMoveCommand(
      g,
      'p1',
      [
        {r: 7, c: 3, symbol: 'H', blank: false},
        {r: 7, c: 4, symbol: 'E', blank: false},
        {r: 7, c: 5, symbol: 'L', blank: false},
        {r: 7, c: 6, symbol: 'L', blank: false},
        {r: 7, c: 7, symbol: 'O', blank: false},
      ],
      'm1',
      startMs + 12_000,
    );
    if (!m1.ok) throw new Error(m1.message);
    g = foldEvents([...g.events, m1.event])!;

    const m2 = playMoveCommand(
      g,
      'p2',
      [{r: 8, c: 7, symbol: 'Q', blank: false}],
      'm2',
      startMs + 17_000,
    );
    if (!m2.ok) throw new Error(m2.message);
    g = foldEvents([...g.events, m2.event])!;

    const ch = raiseChallengeCommand(g, 'p3', 'm3', startMs + 20_000, {
      dictionaryWords: new Set(['HELLO']),
      rng: () => 0,
    });
    if (!ch.ok) throw new Error(ch.message);
    g = foldEvents([...g.events, ch.event])!;

    const beg = beginEndingCommand(g, 'p1', 'm1', startMs + 30_000);
    if (!beg.ok) throw new Error(beg.message);
    g = foldEvents([...g.events, beg.event])!;

    const fin = finalizeCommand(g, 'm1', startMs + 35_000);
    if (!fin.ok) throw new Error(fin.message);
    const finishedAuto = foldEvents([...g.events, ...fin.events])!;

    vi.useFakeTimers();
    const {unmount} = render(
      <MemoryRouter initialEntries={['/replay']}>
        <Routes>
          <Route path="/replay" element={<ReplayScreen initialGame={finishedAuto} />} />
        </Routes>
      </MemoryRouter>,
    );

    // Step 0 (START): Scoreboard renders gapless grid micro-racks for all 4 players in auto mode
    const p1Rack = screen.getByTestId('replay-rack-p1');
    expect(p1Rack).toHaveTextContent('HELLOAA');
    expect(p1Rack.className).toContain('gap-0');
    expect(screen.getByTestId('replay-rack-p2')).toHaveTextContent('QZABCDE');

    // Step 0 (START): No actor yet, so starting player p1 gets the amber next-turn dot
    expect(screen.getByTestId('replay-next-dot-p1')).toHaveClass('bg-amber-500');

    // Static time log in banner does not tick forward over time
    const timeLogEl = () => screen.getByTestId('replay-banner-timelog');
    expect(timeLogEl()).toHaveTextContent('@0:00');
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(timeLogEl()).toHaveTextContent('@0:00');
    vi.useRealTimers();

    // Step 1 (MOVE HELLO by p1): p1 is highlighted as current turn; p2 has the amber next-turn dot
    fireEvent.click(screen.getByRole('button', {name: STRINGS.replay.nextStep}));
    expect(timeLogEl()).toHaveTextContent('@0:12');
    expect(timeLogEl()).toHaveTextContent('Turn 0:12');
    expect(timeLogEl()).toHaveTextContent('4:48');
    expect(screen.getByTestId('replay-rack-p1')).toHaveTextContent('AAVWY');
    const standingsStep1 = screen.getByTestId('replay-standings');
    expect(standingsStep1.querySelector('[data-player-id="p1"]')).toHaveAttribute(
      'data-current-turn',
      'true',
    );
    expect(standingsStep1.querySelector('[data-player-id="p2"]')).not.toHaveAttribute(
      'data-current-turn',
    );
    expect(screen.getByTestId('replay-next-dot-p2')).toHaveClass('bg-amber-500');
    expect(screen.queryByTestId('replay-next-dot-p1')).not.toBeInTheDocument();

    // Step 3 (CHALLENGE_RESOLVED: p3 vs p2): Who/What/How clarity in banner + floating challenge overlay + no card rings
    fireEvent.click(screen.getByRole('button', {name: STRINGS.replay.nextStep}));
    fireEvent.click(screen.getByRole('button', {name: STRINGS.replay.nextStep}));
    expect(screen.getByTestId('replay-event-banner')).toHaveTextContent('Auto-judged by dictionary');
    const chalOverlay = screen.getByTestId('replay-challenge-overlay');
    expect(chalOverlay).toHaveAttribute('data-challenger-id', 'p3');
    expect(chalOverlay).toHaveAttribute('data-defender-id', 'p2');
    const standingsChal = screen.getByTestId('replay-standings');
    expect(standingsChal.querySelector('[data-player-id="p2"]')).toHaveAttribute(
      'data-current-turn',
      'true',
    );
    expect(standingsChal.querySelector('[data-player-id="p3"]')).not.toHaveAttribute(
      'data-current-turn',
    );
    expect(standingsChal.querySelector('[data-player-id="p3"]')?.className).not.toMatch(/ring-/);

    // Jump to Last step (FINALIZE): Final Results report renders (distinct from adjustments) and hides scoreboard + event banner
    fireEvent.click(screen.getByRole('button', {name: STRINGS.replay.lastStep}));
    const resultsCard = screen.getByTestId('replay-finalization-card');
    expect(resultsCard).toHaveAttribute('data-view', 'results');
    expect(screen.queryByTestId('replay-standings')).not.toBeInTheDocument();
    expect(screen.queryByTestId('replay-event-banner')).not.toBeInTheDocument();
    expect(within(resultsCard).getByTestId('finalization-row-p1')).toBeInTheDocument();
    expect(within(resultsCard).getByTestId('finalization-row-p4')).toBeInTheDocument();
    expect(within(resultsCard).getByText(STRINGS.replay.bestMoveLabel)).toBeInTheDocument();
    expect(within(resultsCard).getByTestId('replay-bingos-card')).toBeInTheDocument();
    expect(within(resultsCard).getByTestId('replay-match-activity')).toBeInTheDocument();
    expect(within(resultsCard).getByTestId('replay-player-words-p1')).toHaveTextContent('HELLO');
    expect(within(resultsCard).queryByTestId('replay-all-words')).not.toBeInTheDocument();
    expect(screen.queryByRole('grid')).not.toBeInTheDocument();

    // Peek Board toggle restores board + scoreboard + event banner, and View Breakdown hides them again
    fireEvent.click(screen.getByTestId('replay-peek-board-btn'));
    expect(screen.queryByTestId('replay-finalization-card')).not.toBeInTheDocument();
    expect(screen.getByTestId('replay-standings')).toBeInTheDocument();
    expect(screen.getByTestId('replay-event-banner')).toBeInTheDocument();
    expect(screen.getByRole('grid')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('replay-view-breakdown-btn'));
    expect(screen.getByTestId('replay-finalization-card')).toHaveAttribute('data-view', 'results');
    expect(screen.queryByTestId('replay-standings')).not.toBeInTheDocument();
    expect(screen.queryByTestId('replay-event-banner')).not.toBeInTheDocument();

    // Step back to ENDGAME_ADJUSTMENTS: renders the distinct Adjustment Ledger view and hides scoreboard + banner
    fireEvent.click(screen.getByTestId('replay-peek-board-btn'));
    fireEvent.click(screen.getByRole('button', {name: STRINGS.replay.prevStep})); // ENDGAME_ADJUSTMENTS
    const adjCard = screen.getByTestId('replay-finalization-card');
    expect(adjCard).toHaveAttribute('data-view', 'adjustments');
    expect(within(adjCard).getByText(STRINGS.replay.summaryLeftovers)).toBeInTheDocument();
    expect(within(adjCard).getByTestId('adj-leftovers-p4')).toBeInTheDocument();
    expect(within(adjCard).getByTestId('adj-bar-p1')).toBeInTheDocument();
    expect(screen.queryByTestId('replay-standings')).not.toBeInTheDocument();
    expect(screen.queryByTestId('replay-event-banner')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: STRINGS.replay.firstStep}));
    expect(screen.getByTestId('replay-standings')).toBeInTheDocument();
    expect(screen.getByTestId('replay-event-banner')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: STRINGS.replay.lastStep}));
    expect(screen.getByTestId('replay-finalization-card')).toHaveAttribute('data-view', 'results');
    expect(screen.queryByTestId('replay-standings')).not.toBeInTheDocument();
    expect(screen.queryByTestId('replay-event-banner')).not.toBeInTheDocument();
    unmount();

    // Off mode: mid-game omits scoreboard micro-racks
    const offGame = makeGame('none', 50_000);
    render(
      <MemoryRouter initialEntries={['/replay']}>
        <Routes>
          <Route path="/replay" element={<ReplayScreen initialGame={offGame} />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('replay-rack-p1')).not.toBeInTheDocument();
  });

  it('RoomScreen pre-join lookup handles missing rooms, lobby, in-progress spectator fallback, full rooms, and retry', async () => {
    const resumeSpy = vi.fn().mockResolvedValue(undefined);
    const joinSpy = vi.fn().mockResolvedValue({ok: true});
    const clearErrSpy = vi.fn();
    useAppStore.setState({
      room: null,
      kickedReason: null,
      actionError: null,
      resumeStoredSession: resumeSpy,
      joinRoom: joinSpy,
      clearActionError: clearErrSpy,
    } as Partial<ReturnType<typeof useAppStore.getState>>);

    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const renderRoom = (code: string) =>
      render(
        <MemoryRouter initialEntries={[`/r/${code}`]}>
          <Routes>
            <Route path="/r/:code" element={<RoomScreen />} />
            <Route path="/" element={<div data-testid="home-landed">Home</div>} />
          </Routes>
        </MemoryRouter>,
      );

    try {
      // 1. 404 -> shows Room Not Found card and hides pre-join modal
      fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({error: 'Room not found.'}), {status: 404}));
      const r1 = renderRoom('NOPE9');
      expect(await screen.findByTestId('room-not-found')).toBeInTheDocument();
      expect(screen.queryByTestId('pre-join-modal')).not.toBeInTheDocument();
      expect(clearErrSpy).toHaveBeenCalled();
      r1.unmount();

      // 2. Lobby 200 -> Player enabled and selected
      fetchSpy.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: 'LOBBY1',
            phase: 'lobby',
            playerCount: 1,
            maxPlayers: 4,
            spectatorCount: 0,
            maxSpectators: 20,
            canJoinAsPlayer: true,
            canJoinAsSpectator: true,
          }),
          {status: 200, headers: {'Content-Type': 'application/json'}},
        ),
      );
      const r2 = renderRoom('LOBBY1');
      const lobbyModal = await screen.findByTestId('pre-join-modal');
      expect(lobbyModal).toHaveTextContent('Lobby (1/4 players)');
      expect(within(lobbyModal).getByRole('button', {name: /Player \(Seated\)/i})).not.toBeDisabled();
      expect(within(lobbyModal).getByRole('button', {name: /Spectator/i})).not.toBeDisabled();
      r2.unmount();

      // 3. In-progress 200 -> Player disabled, Spectator auto-selected on submit
      fetchSpy.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: 'LIVE1',
            phase: 'in_progress',
            playerCount: 2,
            maxPlayers: 4,
            spectatorCount: 0,
            maxSpectators: 20,
            canJoinAsPlayer: false,
            canJoinAsSpectator: true,
          }),
          {status: 200, headers: {'Content-Type': 'application/json'}},
        ),
      );
      const r3 = renderRoom('LIVE1');
      const liveModal = await screen.findByTestId('pre-join-modal');
      expect(liveModal).toHaveTextContent('Game in progress (2/4 players)');
      expect(within(liveModal).getByRole('button', {name: /Player \(Seated\)/i})).toBeDisabled();
      fireEvent.change(within(liveModal).getByLabelText(/Your Display Name/i), {
        target: {value: 'Watcher'},
      });
      fireEvent.click(within(liveModal).getByRole('button', {name: /Join Room/i}));
      expect(joinSpy).toHaveBeenCalledWith('LIVE1', 'Watcher', 'spectator');
      r3.unmount();

      // 4. Completely full 200 -> Join Room disabled and both roles disabled
      fetchSpy.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: 'FULL1',
            phase: 'lobby',
            playerCount: 4,
            maxPlayers: 4,
            spectatorCount: 20,
            maxSpectators: 20,
            canJoinAsPlayer: false,
            canJoinAsSpectator: false,
          }),
          {status: 200, headers: {'Content-Type': 'application/json'}},
        ),
      );
      const r4 = renderRoom('FULL1');
      const fullModal = await screen.findByTestId('pre-join-modal');
      expect(within(fullModal).getByRole('button', {name: /Player \(Seated\)/i})).toBeDisabled();
      expect(within(fullModal).getByRole('button', {name: /Spectator/i})).toBeDisabled();
      expect(within(fullModal).getByRole('button', {name: /Join Room/i})).toBeDisabled();
      expect(fullModal).toHaveTextContent(/completely full/i);
      r4.unmount();

      // 5. Network error -> Retry re-checks and opens pre-join modal
      fetchSpy.mockRejectedValueOnce(new Error('offline'));
      const r5 = renderRoom('RETRY1');
      const errCard = await screen.findByTestId('room-lookup-error');
      fetchSpy.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: 'RETRY1',
            phase: 'lobby',
            playerCount: 1,
            maxPlayers: 4,
            spectatorCount: 0,
            maxSpectators: 20,
            canJoinAsPlayer: true,
            canJoinAsSpectator: true,
          }),
          {status: 200, headers: {'Content-Type': 'application/json'}},
        ),
      );
      fireEvent.click(within(errCard).getByRole('button', {name: /Retry/i}));
      expect(await screen.findByTestId('pre-join-modal')).toBeInTheDocument();
      r5.unmount();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
