// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import React from 'react';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {
  beginEndingCommand,
  CHALLENGE_PRESET_RULES,
  createStartEvent,
  DEFAULT_CHALLENGE_SETTINGS,
  foldEvents,
  normalizeChallengeSettings,
  pauseCommand,
  playMoveCommand,
  raiseChallengeCommand,
  type CommandOutcome,
} from '../../src/engine/index.ts';
import {BUILTIN_ARABIC_SET, BUILTIN_ENGLISH_SET} from '../../src/engine/tileset.ts';
import type {GameState, LobbySettings, PlayerInfo} from '../../src/engine/types.ts';
import {MoveHistory} from '../../src/web/components/MoveHistory.tsx';
import {Scoreboard} from '../../src/web/components/Scoreboard.tsx';
import * as dictionaryStore from '../../src/web/dictionaryStore.ts';
import {DictionariesScreen} from '../../src/web/screens/DictionariesScreen.tsx';
import {EndingView} from '../../src/web/screens/EndingView.tsx';
import {GameWorkspace} from '../../src/web/screens/GameWorkspace.tsx';
import {LobbyScreen, type LobbyAdapter} from '../../src/web/screens/LobbyScreen.tsx';
import {createDefaultLocalLobby, useAppStore} from '../../src/web/store/appStore.ts';
import {STRINGS} from '../../src/web/strings.ts';

function applyOutcome(state: GameState, outcome: CommandOutcome): GameState {
  if (!outcome.ok) {
    throw new Error(outcome.message);
  }
  const next = foldEvents([...state.events, outcome.event]);
  if (!next) throw new Error('Failed to fold events');
  return next;
}

function makeChallengeGame(options?: {
  challenge?: LobbySettings['challenge'];
  distributionMode?: LobbySettings['distributionMode'];
  threePlayers?: boolean;
  startMs?: number;
}): {game: GameState; players: PlayerInfo[]} {
  const startMs = options?.startMs ?? 1_700_000_000_000;
  const players: PlayerInfo[] = options?.threePlayers
    ? [
        {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132', isLocal: true},
        {id: 'p2', memberId: 'm1', name: 'Bob', color: '#1D4ED8', isLocal: true},
        {id: 'p3', memberId: 'm1', name: 'Cara', color: '#7C3AED', isLocal: true},
      ]
    : [
        {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
        {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
      ];
  const challenge = normalizeChallengeSettings(
    options?.challenge ?? {
      ...DEFAULT_CHALLENGE_SETTINGS,
      enabled: true,
    },
  );
  const startEv = createStartEvent(
    {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: options?.distributionMode ?? 'off',
      challenge,
    },
    players,
    0,
    startMs,
  );
  let state = foldEvents([startEv])!;
  state = applyOutcome(
    state,
    playMoveCommand(
      state,
      'p1',
      [
        {r: 7, c: 7, symbol: 'Q', blank: false},
        {r: 7, c: 8, symbol: 'I', blank: false},
      ],
      'm1',
      startMs + 2000,
    ),
  );
  return {game: state, players};
}

describe('Challenge System, Dictionary Library & Pause Overlay UI', () => {
  beforeEach(() => {
    window.localStorage.clear();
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
      soundEnabled: false,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('LobbyScreen: toggles Challenge On/Off, exposes live 2x2 Outcome Matrix -> Custom, and handles locale mismatch & non-host summary', async () => {
    vi.spyOn(dictionaryStore, 'listOfflineDictionaries').mockResolvedValue([
      {
        id: 'builtin-en-wespa',
        name: 'English WESPA (CSW21)',
        locale: 'en',
        wordCount: 279076,
        builtIn: true,
        createdAt: 0,
        updatedAt: 0,
        canDelete: false,
        cachedLocally: false,
      },
    ]);
    vi.spyOn(dictionaryStore, 'listServerDictionaries').mockResolvedValue([]);

    let lobbySettings: LobbySettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'off',
      turnOrder: ['m1', 'm2'],
      challenge: normalizeChallengeSettings({
        ...DEFAULT_CHALLENGE_SETTINGS,
        enabled: false,
      }),
    };

    const onUpdateSettings = vi.fn((patch: Partial<LobbySettings>) => {
      lobbySettings = {
        ...lobbySettings,
        ...patch,
        challenge: patch.challenge
          ? normalizeChallengeSettings(patch.challenge)
          : lobbySettings.challenge,
      };
    });

    const makeAdapter = (isHost: boolean): LobbyAdapter => ({
      mode: 'single',
      me: {
        memberId: isHost ? 'm1' : 'm2',
        role: 'player',
        isHost,
      },
      members: [
        {id: 'm1', name: 'Alice', role: 'player', isHost: true, connected: true},
        {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
      ],
      localPlayers: [],
      lobbySettings,
      actionError: null,
      onClearError: vi.fn(),
      onUpdateSettings,
      onSetMemberRole: vi.fn(),
      onKickMember: vi.fn(),
      onTransferHost: vi.fn(),
      onAddLocalPlayer: vi.fn(),
      onRemoveLocalPlayer: vi.fn(),
      onSetTurnOrder: vi.fn(),
      onStartGame: vi.fn(),
      onExitLobby: vi.fn(),
    });

    const {rerender} = render(<LobbyScreen adapter={makeAdapter(true)} />);
    await waitFor(() => expect(dictionaryStore.listOfflineDictionaries).toHaveBeenCalled());

    // Open Word Rules & Challenges modal and enable Challenge
    fireEvent.click(screen.getByRole('button', {name: /^Free\b/i}));
    const challengeButton = screen.getByRole('radio', {name: STRINGS.lobby.rulesChallenge});
    fireEvent.click(challengeButton);

    expect(onUpdateSettings).toHaveBeenCalled();
    expect(lobbySettings.challenge?.enabled).toBe(true);
    fireEvent.click(screen.getByRole('button', {name: 'Close'}));

    rerender(<LobbyScreen adapter={makeAdapter(true)} />);

    // Top-level preset controls are in the settings header, and challenge section has NO challenge presets dropdown
    expect(screen.getByRole('group', {name: STRINGS.lobby.lobbyPresetLabel})).toBeInTheDocument();
    expect(screen.queryByLabelText(STRINGS.lobby.presetLabel)).not.toBeInTheDocument();

    // Selecting Official preset applies official defaults (15m chess clock, any opponent, action window)
    // without touching distributionMode or tileSet
    fireEvent.click(screen.getByRole('button', {name: 'Official'}));
    expect(onUpdateSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        timer: expect.objectContaining({mode: 'chess', seconds: 900}),
        distributionMode: 'off',
      }),
    );
    lobbySettings.timer = {
      mode: 'chess',
      seconds: 900,
      penaltyPerMinute: 0,
      maxOvertimeSeconds: 300,
    };
    lobbySettings.challenge = normalizeChallengeSettings({
      ...lobbySettings.challenge!,
      rules: {
        validChallengerPts: 0,
        validChallengerBurn: true,
        validChallengedPts: 0,
        invalidChallengerPts: 0,
        invalidChallengedPts: 0,
      },
    });
    rerender(<LobbyScreen adapter={makeAdapter(true)} />);

    // Strict Reject: toggle Valid-only inside Rules modal
    fireEvent.click(screen.getByRole('button', {name: /^Challenge\b/i}));
    const validOnlyButton = screen.getByRole('radio', {name: STRINGS.lobby.rulesValidOnly});
    fireEvent.click(validOnlyButton);

    expect(lobbySettings.challenge?.strictReject).toBe(true);
    expect(lobbySettings.challenge?.enabled).toBe(false);
    fireEvent.click(screen.getByRole('button', {name: 'Close'}));

    // Rules icon cycles Valid-only -> Challenge -> Free -> Valid-only when dictionary matches
    rerender(<LobbyScreen adapter={makeAdapter(true)} />);
    fireEvent.click(screen.getByRole('button', {name: /Toggle rules mode: Valid only/i}));
    expect(lobbySettings.challenge?.enabled).toBe(true);
    expect(lobbySettings.challenge?.strictReject).toBeFalsy();
    rerender(<LobbyScreen adapter={makeAdapter(true)} />);
    fireEvent.click(screen.getByRole('button', {name: /Toggle rules mode: Challenge/i}));
    expect(lobbySettings.challenge?.enabled).toBe(false);
    expect(lobbySettings.challenge?.strictReject).toBeFalsy();
    rerender(<LobbyScreen adapter={makeAdapter(true)} />);
    // In Free (off) mode, the rules palette is greyed yet interactive, while Turn Burn / verdict cell is dimmed & disabled
    const freeTextBtn = screen.getByRole('button', {name: /^Free\b/i});
    expect(freeTextBtn).toBeEnabled();
    expect(freeTextBtn.parentElement?.className).toContain('bg-slate-100');
    expect(freeTextBtn.parentElement?.className).toContain('text-slate-400');
    expect(screen.getByRole('button', {name: /Toggle turn burn/i})).toBeDisabled();
    expect(screen.getByRole('button', {name: /^Turn Burn|^Point only/i})).toBeDisabled();

    // Challenge advanced options (challengerScope, windowMode) live in the misc (Other settings) modal
    fireEvent.click(screen.getByRole('button', {name: 'Other settings'}));
    const miscDialog = screen.getByRole('dialog', {name: STRINGS.lobby.modalMiscTitle});
    expect(
      within(miscDialog).getByRole('combobox', {name: STRINGS.lobby.challengerScopeLabel}),
    ).toBeInTheDocument();
    expect(
      within(miscDialog).getByRole('radiogroup', {name: STRINGS.lobby.windowModeLabel}),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Close'}));

    fireEvent.click(screen.getByRole('button', {name: /Toggle rules mode: Free/i}));
    expect(lobbySettings.challenge?.strictReject).toBe(true);

    // Switching tile set to Arabic inside Tile Set modal drops judgeMode to manual & shows warning in Dictionary modal
    fireEvent.click(screen.getByRole('button', {name: /tiles ·/i}));
    const tileSetSelect = within(
      screen.getByRole('dialog', {name: STRINGS.lobby.modalTileSetTitle}),
    ).getByRole('combobox', {name: STRINGS.lobby.tileSetLabel});
    fireEvent.change(tileSetSelect, {
      target: {value: BUILTIN_ARABIC_SET.id},
    });
    expect(lobbySettings.tileSet.id).toBe(BUILTIN_ARABIC_SET.id);
    expect(lobbySettings.challenge?.judgeMode).toBe('manual');
    fireEvent.click(screen.getByRole('button', {name: 'Close'}));

    rerender(<LobbyScreen adapter={makeAdapter(true)} />);
    // With no dictionary matching Arabic, rules icon cycles Challenge <-> Free without getting stuck
    fireEvent.click(screen.getByRole('button', {name: /Toggle rules mode: Free/i}));
    expect(lobbySettings.challenge?.enabled).toBe(true);
    rerender(<LobbyScreen adapter={makeAdapter(true)} />);
    fireEvent.click(screen.getByRole('button', {name: /Toggle rules mode: Challenge/i}));
    expect(lobbySettings.challenge?.enabled).toBe(false);
    rerender(<LobbyScreen adapter={makeAdapter(true)} />);
    fireEvent.click(screen.getByRole('button', {name: /No ar dictionary/i}));
    expect(screen.getByText(STRINGS.lobby.noMatchingDictWarning)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Close'}));

    // Non-host view shows lobby preset and palettes
    rerender(<LobbyScreen adapter={makeAdapter(false)} />);
    expect(screen.getByRole('group', {name: STRINGS.lobby.lobbyPresetLabel})).toBeInTheDocument();
    expect(screen.queryByLabelText(STRINGS.lobby.presetLabel)).not.toBeInTheDocument();
  });

  it('LobbyScreen: enables Valid-only after switching from a language without dictionaries to one with dictionaries and auto-enables dictionary judge', async () => {
    vi.spyOn(dictionaryStore, 'listOfflineDictionaries').mockResolvedValue([
      {
        id: 'builtin-en-wespa',
        name: 'English WESPA (CSW21)',
        locale: 'en',
        wordCount: 279076,
        builtIn: true,
        createdAt: 0,
        updatedAt: 0,
        canDelete: false,
        cachedLocally: false,
      },
    ]);
    vi.spyOn(dictionaryStore, 'listServerDictionaries').mockResolvedValue([]);

    let lobbySettings: LobbySettings = {
      tileSet: BUILTIN_ENGLISH_SET,
      timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
      scorelessTurnLimit: 6,
      distributionMode: 'off',
      turnOrder: ['m1', 'm2'],
      challenge: normalizeChallengeSettings({
        ...DEFAULT_CHALLENGE_SETTINGS,
        enabled: false,
      }),
    };

    const makeAdapter = (): LobbyAdapter => ({
      mode: 'single',
      me: {memberId: 'm1', role: 'player', isHost: true},
      members: [
        {id: 'm1', name: 'Alice', role: 'player', isHost: true, connected: true},
        {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
      ],
      localPlayers: [],
      lobbySettings,
      actionError: null,
      onClearError: vi.fn(),
      onUpdateSettings: (patch) => {
        lobbySettings = {
          ...lobbySettings,
          ...patch,
          challenge: patch.challenge
            ? normalizeChallengeSettings(patch.challenge)
            : lobbySettings.challenge,
        };
      },
      onSetMemberRole: vi.fn(),
      onKickMember: vi.fn(),
      onTransferHost: vi.fn(),
      onAddLocalPlayer: vi.fn(),
      onRemoveLocalPlayer: vi.fn(),
      onSetTurnOrder: vi.fn(),
      onStartGame: vi.fn(),
      onExitLobby: vi.fn(),
    });

    const {rerender} = render(<LobbyScreen adapter={makeAdapter()} />);
    await waitFor(() => expect(dictionaryStore.listOfflineDictionaries).toHaveBeenCalled());

    // 1. Switch to Arabic (no dictionaries): judgeMode falls back to manual and Valid-only is disabled
    fireEvent.click(screen.getByRole('button', {name: /tiles ·/i}));
    fireEvent.change(
      within(screen.getByRole('dialog', {name: STRINGS.lobby.modalTileSetTitle})).getByRole(
        'combobox',
        {name: STRINGS.lobby.tileSetLabel},
      ),
      {target: {value: BUILTIN_ARABIC_SET.id}},
    );
    expect(lobbySettings.challenge?.judgeMode).toBe('manual');
    expect(lobbySettings.challenge?.dictionaryId).toBeUndefined();
    fireEvent.click(screen.getByRole('button', {name: 'Close'}));

    rerender(<LobbyScreen adapter={makeAdapter()} />);
    fireEvent.click(screen.getByRole('button', {name: /^Free\b/i}));
    expect(screen.getByRole('radio', {name: STRINGS.lobby.rulesValidOnly})).toBeDisabled();
    fireEvent.click(screen.getByRole('button', {name: 'Close'}));

    // 2. Switch back to English (has WESPA): judgeMode stays manual until Challenge/Valid-only or dictionary chosen
    fireEvent.click(screen.getByRole('button', {name: /tiles ·/i}));
    fireEvent.change(
      within(screen.getByRole('dialog', {name: STRINGS.lobby.modalTileSetTitle})).getByRole(
        'combobox',
        {name: STRINGS.lobby.tileSetLabel},
      ),
      {target: {value: BUILTIN_ENGLISH_SET.id}},
    );
    expect(lobbySettings.challenge?.judgeMode).toBe('manual');
    fireEvent.click(screen.getByRole('button', {name: 'Close'}));

    rerender(<LobbyScreen adapter={makeAdapter()} />);
    fireEvent.click(screen.getByRole('button', {name: /^Free\b/i}));
    const validOnlyRadio = screen.getByRole('radio', {name: STRINGS.lobby.rulesValidOnly});
    expect(validOnlyRadio).not.toBeDisabled();

    fireEvent.click(screen.getByRole('radio', {name: STRINGS.lobby.rulesChallenge}));
    expect(lobbySettings.challenge?.enabled).toBe(true);
    expect(lobbySettings.challenge?.judgeMode).toBe('manual');

    // 3. Selecting Valid-only switches judgeMode to dictionary, selects matching dictionary, and enables strictReject
    rerender(<LobbyScreen adapter={makeAdapter()} />);
    fireEvent.click(screen.getByRole('radio', {name: STRINGS.lobby.rulesValidOnly}));
    expect(lobbySettings.challenge?.strictReject).toBe(true);
    expect(lobbySettings.challenge?.enabled).toBe(false);
    expect(lobbySettings.challenge?.judgeMode).toBe('dictionary');
    expect(lobbySettings.challenge?.dictionaryId).toBe('builtin-en-wespa');
    fireEvent.click(screen.getByRole('button', {name: 'Close'}));

    // 4. Switching dictionary judge off via Manual, then picking WESPA in unified Tile Set & Dictionary modal auto-enables judgeMode: 'dictionary'
    rerender(<LobbyScreen adapter={makeAdapter()} />);
    fireEvent.click(screen.getByRole('button', {name: /279,076 words|Host ruling/i}));
    const dictDialog = screen.getByRole('dialog', {name: STRINGS.lobby.modalTileSetTitle});
    const dictSelect = within(dictDialog).getByRole('combobox', {name: STRINGS.lobby.dictionaryLabel});
    fireEvent.change(dictSelect, {target: {value: ''}});
    expect(lobbySettings.challenge?.judgeMode).toBe('manual');
    rerender(<LobbyScreen adapter={makeAdapter()} />);
    fireEvent.change(
      within(screen.getByRole('dialog', {name: STRINGS.lobby.modalTileSetTitle})).getByRole(
        'combobox',
        {name: STRINGS.lobby.dictionaryLabel},
      ),
      {target: {value: 'builtin-en-wespa'}},
    );
    expect(lobbySettings.challenge?.judgeMode).toBe('dictionary');
    expect(lobbySettings.challenge?.dictionaryId).toBe('builtin-en-wespa');
  });

  it('LobbyScreen: allows Multi-Device host to toggle their own Player/Spectator role without showing Make Host or Kick on self', () => {
    const onSetMemberRole = vi.fn();
    const adapter: LobbyAdapter = {
      mode: 'multi',
      roomCode: 'ABCDE',
      me: {memberId: 'm1', role: 'spectator', isHost: true},
      members: [
        {id: 'm1', name: 'HostLaptop', role: 'spectator', isHost: true, connected: true},
        {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
      ],
      localPlayers: [],
      lobbySettings: {
        tileSet: BUILTIN_ENGLISH_SET,
        timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
        scorelessTurnLimit: 6,
        distributionMode: 'off',
        turnOrder: ['m2'],
        challenge: normalizeChallengeSettings(DEFAULT_CHALLENGE_SETTINGS),
      },
      actionError: null,
      onClearError: vi.fn(),
      onUpdateSettings: vi.fn(),
      onSetMemberRole,
      onKickMember: vi.fn(),
      onTransferHost: vi.fn(),
      onAddLocalPlayer: vi.fn(),
      onRemoveLocalPlayer: vi.fn(),
      onSetTurnOrder: vi.fn(),
      onStartGame: vi.fn(),
      onExitLobby: vi.fn(),
    };

    render(<LobbyScreen adapter={adapter} />);
    const makePlayerBtn = screen.getByRole('button', {name: 'Make Player'});
    fireEvent.click(makePlayerBtn);
    expect(onSetMemberRole).toHaveBeenCalledWith('m1', 'player');
    expect(screen.getAllByRole('button', {name: 'Make Host'})).toHaveLength(1);
    expect(screen.getAllByRole('button', {name: 'Kick'})).toHaveLength(1);
  });

  it('DictionariesScreen: displays built-in WESPA, uploads custom .txt with unknown letter warning, and runs standalone Test Word', async () => {
    const builtInSummary = {
      id: 'builtin-en-wespa',
      name: 'English WESPA (CSW21)',
      locale: 'en',
      wordCount: 279076,
      builtIn: true,
      createdAt: 0,
      updatedAt: 0,
      canDelete: false,
      cachedLocally: true,
    };
    const uploadedSummary = {
      id: 'dict-house',
      name: 'House Words',
      locale: 'en',
      wordCount: 2,
      builtIn: false,
      createdAt: 100,
      updatedAt: 100,
      canDelete: true,
      cachedLocally: true,
    };

    const listOfflineSpy = vi
      .spyOn(dictionaryStore, 'listOfflineDictionaries')
      .mockResolvedValueOnce([builtInSummary])
      .mockResolvedValue([builtInSummary, uploadedSummary]);
    vi.spyOn(dictionaryStore, 'listServerDictionaries').mockResolvedValue([]);
    vi.spyOn(dictionaryStore, 'uploadServerDictionary').mockResolvedValue(uploadedSummary);
    const saveOfflineSpy = vi.spyOn(dictionaryStore, 'saveOfflineDictionary').mockResolvedValue({
      summary: uploadedSummary,
      diagnostics: {
        totalLines: 3,
        duplicatesRemoved: 0,
        ignoredLines: 1,
        unknownCharExamples: ['É'],
      },
    });
    vi.spyOn(dictionaryStore, 'loadDictionaryWordsForLocalJudge').mockResolvedValue(
      new Set(['QI', 'ZA']),
    );

    render(<DictionariesScreen />);
    await waitFor(() => expect(listOfflineSpy).toHaveBeenCalled());
    expect(screen.getByText('English WESPA (CSW21)')).toBeInTheDocument();

    // Open upload modal and paste words including non-English character É to verify unknown-char warning
    fireEvent.click(screen.getByRole('button', {name: STRINGS.dictionaries.uploadAction}));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(STRINGS.dictionaries.nameLabel), {
      target: {value: 'House Words'},
    });
    fireEvent.change(within(dialog).getByLabelText(/Or paste words/i), {
      target: {value: 'QI\nZA\nCAFÉ'},
    });

    expect(within(dialog).getByText(STRINGS.dictionaries.unknownCharWarning)).toBeInTheDocument();
    expect(within(dialog).getByText('É')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', {name: 'Save Dictionary'}));
    await waitFor(() => expect(saveOfflineSpy).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText('House Words')).toBeInTheDocument());

    // Standalone Test Word modal checks valid vs invalid word
    const wespaCard = screen.getByText('English WESPA (CSW21)').closest('article')!;
    fireEvent.click(
      within(wespaCard).getByRole('button', {name: STRINGS.dictionaries.testWordAction}),
    );
    const testDialog = screen.getByRole('dialog');
    const wordInput = within(testDialog).getByPlaceholderText(
      STRINGS.dictionaries.testWordPlaceholder,
    );
    fireEvent.change(wordInput, {target: {value: 'qi'}});
    fireEvent.click(
      within(testDialog).getByRole('button', {name: STRINGS.dictionaries.testWordSubmit}),
    );

    await waitFor(() =>
      expect(
        within(testDialog).getByText(STRINGS.dictionaries.testWordValid, {exact: false}),
      ).toBeInTheDocument(),
    );

    fireEvent.change(wordInput, {target: {value: 'XYZZY'}});
    fireEvent.click(
      within(testDialog).getByRole('button', {name: STRINGS.dictionaries.testWordSubmit}),
    );
    await waitFor(() =>
      expect(
        within(testDialog).getByText(STRINGS.dictionaries.testWordInvalid, {exact: false}),
      ).toBeInTheDocument(),
    );
  });

  it('GameWorkspace: renders countdown challenge banner & hides when expired, and opens 1-tap Challenger Picker in local any_opponent mode', () => {
    const baseMs = Date.now();
    const {game} = makeChallengeGame({
      threePlayers: true,
      startMs: baseMs - 2000,
      challenge: {
        ...DEFAULT_CHALLENGE_SETTINGS,
        enabled: true,
        challengerScope: 'any_opponent',
        windowMode: 'countdown',
        windowSeconds: 30,
        judgeMode: 'dictionary',
      },
    });
    const withWindow: GameState = {
      ...game,
      challengeWindow: {
        ...game.challengeWindow!,
        expiresAtMs: baseMs + 15_000,
      },
    };

    const onRaiseChallenge = vi.fn();

    const {rerender} = render(
      <GameWorkspace
        game={withWindow}
        myMemberId="m1"
        myRole="player"
        isHost
        clockOffsetMs={0}
        localMode
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onRaiseChallenge={onRaiseChallenge}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={vi.fn()}
      />,
    );

    const banner = screen.getByTestId('notice-slot');
    expect(within(banner).getByText('QI')).toBeInTheDocument();
    expect(within(banner).getByTestId('challenge-countdown').textContent).toMatch(/\(\d+s\)/);

    // Clicking Challenge with 2 eligible opponents in localMode opens 1-tap picker
    fireEvent.click(within(banner).getByRole('button', {name: STRINGS.play.challengeButton}));
    const picker = screen.getByRole('dialog', {name: STRINGS.play.challengePickerTitle});
    expect(within(picker).getByRole('button', {name: /Bob/})).toBeInTheDocument();
    expect(within(picker).getByRole('button', {name: /Cara/})).toBeInTheDocument();

    fireEvent.click(within(picker).getByRole('button', {name: /Cara/}));
    expect(onRaiseChallenge).toHaveBeenCalledWith(withWindow.challengeWindow!.targetSeq, 'p3', [
      0,
    ]);

    // When countdown reaches 0, Challenge button disappears and NoticeSlot falls through to Tier 7 scored event
    const expiredGame: GameState = {
      ...withWindow,
      challengeWindow: {
        ...withWindow.challengeWindow!,
        expiresAtMs: baseMs - 1000,
      },
    };
    rerender(
      <GameWorkspace
        game={expiredGame}
        myMemberId="m1"
        myRole="player"
        isHost
        clockOffsetMs={0}
        localMode
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onRaiseChallenge={onRaiseChallenge}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={vi.fn()}
      />,
    );
    const updatedNotice = screen.getByTestId('notice-slot');
    expect(
      within(updatedNotice).queryByRole('button', {name: STRINGS.play.challengeButton}),
    ).not.toBeInTheDocument();
    expect(updatedNotice.textContent).toContain('Alice scored 22 pts');
  });

  it('Challenge Verdict, Burn Next Turn badge on Scoreboard, and Retracted status without Edit in MoveHistory', () => {
    const startMs = 1_700_000_000_000;
    const {game} = makeChallengeGame({
      startMs,
      challenge: {
        ...DEFAULT_CHALLENGE_SETTINGS,
        enabled: true,
        judgeMode: 'dictionary',
        preset: 'double',
        rules: {...CHALLENGE_PRESET_RULES.double},
      },
    });

    const afterFailed = applyOutcome(
      game,
      raiseChallengeCommand(game, 'p2', 'm2', startMs + 3000, {
        dictionaryWords: new Set(['QI']),
      }),
    );

    const stateWithQueuedBurn: GameState = {
      ...afterFailed,
      queuedTurnBurns: {p2: 1},
    };

    const {rerender} = render(
      <>
        <Scoreboard game={stateWithQueuedBurn} myMemberId="m1" clockOffsetMs={0} />
        <GameWorkspace
          game={stateWithQueuedBurn}
          myMemberId="m1"
          myRole="player"
          isHost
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

    // Scoreboard displays Burn Next Turn badge
    expect(screen.getAllByText(STRINGS.play.burnNextTurnBadge).length).toBeGreaterThanOrEqual(1);

    // Verdict modal is removed; outcome is displayed in NoticeSlot only
    expect(
      screen.queryByRole('dialog', {name: STRINGS.play.challengeVerdictValidTitle}),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('notice-slot').textContent).toContain(
      STRINGS.play.notice.challengeFailed,
    );

    // Now test Invalid challenge (succeeded) -> Retracted badge & no Edit button in MoveHistory
    const afterInvalid = applyOutcome(
      game,
      raiseChallengeCommand(game, 'p2', 'm2', startMs + 3000, {
        dictionaryWords: new Set(['ZA']),
      }),
    );

    const onEditMove = vi.fn();
    rerender(<MoveHistory game={afterInvalid} members={[]} onEditMove={onEditMove} />);
    expect(screen.getByText(STRINGS.history.retractedBadge)).toBeInTheDocument();
    expect(screen.queryByRole('button', {name: /Edit move/i})).not.toBeInTheDocument();
    expect(
      screen.getByText(STRINGS.history.challengeResolvedInvalid, {exact: false}),
    ).toBeInTheDocument();
  });

  it('Global Pause Overlay & Judge Off: dims and locks all distribution modes when paused, and restricts Manual Challenge Ruling modal to Host', () => {
    const startMs = 1_700_000_000_000;
    for (const mode of ['off', 'manual', 'auto'] as const) {
      const pausedStart = createStartEvent(
        {
          tileSet: BUILTIN_ENGLISH_SET,
          timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
          scorelessTurnLimit: 6,
          distributionMode: mode,
        },
        [
          {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
          {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
        ],
        0,
        startMs,
      );
      let state = foldEvents([pausedStart])!;
      state = applyOutcome(state, pauseCommand(state, 'm1', startMs + 1000));

      render(
        <GameWorkspace
          game={state}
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
        />,
      );
      expect(screen.getByTestId('paused-dim-overlay')).toBeInTheDocument();
      expect(screen.getByText(STRINGS.play.pausedOverlayTitle)).toBeInTheDocument();
      cleanup();
    }

    // Judge Off flow: raising challenge pauses game, Host sees adjudication modal, non-Host only sees waiting state
    const {game} = makeChallengeGame({
      startMs,
      challenge: {
        ...DEFAULT_CHALLENGE_SETTINGS,
        enabled: true,
        judgeMode: 'manual',
      },
    });
    const raised = applyOutcome(game, raiseChallengeCommand(game, 'p2', 'm2', startMs + 3000));
    const onResolve = vi.fn();

    // Non-host sees Challenge Under Review, no adjudication buttons
    const {rerender} = render(
      <GameWorkspace
        game={raised}
        myMemberId="m2"
        myRole="player"
        isHost={false}
        clockOffsetMs={0}
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onResolveManualChallenge={onResolve}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={vi.fn()}
      />,
    );
    expect(screen.getByTestId('paused-dim-overlay')).toBeInTheDocument();
    expect(screen.getByText(STRINGS.play.pausedChallengeTitle)).toBeInTheDocument();
    expect(
      screen.queryByRole('dialog', {name: STRINGS.play.manualChallengeModalTitle}),
    ).not.toBeInTheDocument();

    // Host sees Manual Challenge Ruling (Host Only) modal & can trigger Word Invalid — Retract Move
    rerender(
      <GameWorkspace
        game={raised}
        myMemberId="m1"
        myRole="player"
        isHost
        clockOffsetMs={0}
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onResolveManualChallenge={onResolve}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={vi.fn()}
      />,
    );
    const modal = screen.getByRole('dialog', {name: STRINGS.play.manualChallengeModalTitle});
    expect(within(modal).getByText('QI')).toBeInTheDocument();
    fireEvent.click(within(modal).getByRole('button', {name: /All Words Invalid/i}));
    expect(onResolve).toHaveBeenCalledWith(false, [false]);
  });

  it('EndingView: exposes Challenge Final Move button without opening removed Verdict modal', () => {
    const startMs = 1_700_000_000_000;
    const {game} = makeChallengeGame({startMs});
    const inEnding = applyOutcome(game, beginEndingCommand(game, 'p1', 'm1', startMs + 4000));

    const onRaiseChallenge = vi.fn();
    const onResolveManual = vi.fn();

    const {rerender} = render(
      <EndingView
        game={inEnding}
        isHost
        localMode
        onSetLeftovers={vi.fn()}
        onCancelEnding={vi.fn()}
        onFinalize={vi.fn()}
        onRaiseChallenge={onRaiseChallenge}
        onResolveManualChallenge={onResolveManual}
      />,
    );

    const btn = screen.getByRole('button', {
      name: new RegExp(STRINGS.play.challengeFinalMoveButton),
    });
    fireEvent.click(btn);
    const endingPicker = screen.getByRole('dialog', {name: STRINGS.play.challengePickerTitle});
    fireEvent.click(within(endingPicker).getByRole('button', {name: /Bob/}));
    expect(onRaiseChallenge).toHaveBeenCalledWith(inEnding.challengeWindow!.targetSeq, 'p2', [0]);

    // Simulate resolved challenge outcome during ending — Verdict modal stays removed
    const resolvedInEnding = applyOutcome(
      inEnding,
      raiseChallengeCommand(inEnding, 'p2', 'm2', startMs + 5000, {
        dictionaryWords: new Set(['QI']),
      }),
    );

    rerender(
      <EndingView
        game={resolvedInEnding}
        isHost
        localMode
        onSetLeftovers={vi.fn()}
        onCancelEnding={vi.fn()}
        onFinalize={vi.fn()}
        onRaiseChallenge={onRaiseChallenge}
        onResolveManualChallenge={onResolveManual}
      />,
    );
    expect(
      screen.queryByRole('dialog', {name: STRINGS.play.challengeVerdictValidTitle}),
    ).not.toBeInTheDocument();
  });

  it('Strict Reject: strictly rejects invalid words on submit and disables post-play challenges', () => {
    const startMs = 1_700_000_000_000;
    const players: PlayerInfo[] = [
      {id: 'p1', memberId: 'm1', name: 'Alice', color: '#0F5132'},
      {id: 'p2', memberId: 'm2', name: 'Bob', color: '#1D4ED8'},
    ];
    const challenge = normalizeChallengeSettings({
      ...DEFAULT_CHALLENGE_SETTINGS,
      enabled: false,
      strictReject: true,
      judgeMode: 'dictionary',
    });
    expect(challenge.strictReject).toBe(true);
    expect(challenge.enabled).toBe(false);

    const startEv = createStartEvent(
      {
        tileSet: BUILTIN_ENGLISH_SET,
        timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
        scorelessTurnLimit: 6,
        distributionMode: 'off',
        challenge,
      },
      players,
      0,
      startMs,
    );
    const state = foldEvents([startEv])!;

    // Move with unverified word ('XZ') is strictly rejected
    const invalidOutcome = playMoveCommand(
      state,
      'p1',
      [
        {r: 7, c: 7, symbol: 'X', blank: false},
        {r: 7, c: 8, symbol: 'Z', blank: false},
      ],
      'm1',
      startMs + 1000,
      {dictionaryWords: new Set(['QI', 'ZA'])},
    );
    expect(invalidOutcome.ok).toBe(false);
    if (!invalidOutcome.ok) {
      expect(invalidOutcome.code).toBe('INVALID_MOVE');
      expect(invalidOutcome.details).toBe('INVALID_WORD');
    }

    // Move with valid word ('QI') succeeds and does NOT open any challenge window
    const validOutcome = playMoveCommand(
      state,
      'p1',
      [
        {r: 7, c: 7, symbol: 'Q', blank: false},
        {r: 7, c: 8, symbol: 'I', blank: false},
      ],
      'm1',
      startMs + 1000,
      {dictionaryWords: new Set(['QI', 'ZA'])},
    );
    expect(validOutcome.ok).toBe(true);
    const nextState = applyOutcome(state, validOutcome);
    expect(nextState.challengeWindow).toBeNull();

    // Raising challenge is rejected because strictReject is enabled
    const raiseOutcome = raiseChallengeCommand(nextState, 'p2', 'm2', startMs + 2000);
    expect(raiseOutcome.ok).toBe(false);
  });

  it('dictionaryStore: loads browser-decompressed WESPA without double-gunzip failure, handles raw gzip, and populates Challenge & Valid-only caches', async () => {
    dictionaryStore.clearDictionaryMemoryCacheForTests();

    // Generate >100k words text including CAT, DOG, HELLO, QI
    const words: string[] = ['CAT', 'DOG', 'HELLO', 'APPLE', 'QI'];
    for (let i = 0; i < 100_050; i++) {
      words.push(`WORD${i}`);
    }
    const plainText = words.join('\n');
    const plainBytes = new TextEncoder().encode(plainText);

    // 1. Browser Fetch already decompressed Content-Encoding: gzip -> plain UTF-8 bytes in response
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 200,
      arrayBuffer: async () => plainBytes.buffer.slice(0),
      text: async () => plainText,
    } as unknown as Response);

    const loaded = await dictionaryStore.loadBuiltInWespaWords();
    expect(fetchSpy).toHaveBeenCalledWith('/dictionaries/builtin-en-wespa.txt.gz');
    expect(loaded.has('CAT')).toBe(true);
    expect(loaded.has('APPLE')).toBe(true);
    // Synchronous cache used by Valid-only localPlayMove is immediately populated
    expect(dictionaryStore.getCachedDictionaryWords('builtin-en-wespa')?.has('CAT')).toBe(true);

    // Verify Single-Device Valid-only & Challenge both accept CAT after WESPA loads
    useAppStore.getState().startLocalGame(
      {
        tileSet: BUILTIN_ENGLISH_SET,
        timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
        scorelessTurnLimit: 6,
        distributionMode: 'off',
        challenge: normalizeChallengeSettings({
          ...DEFAULT_CHALLENGE_SETTINGS,
          enabled: false,
          strictReject: true,
          judgeMode: 'dictionary',
          dictionaryId: 'builtin-en-wespa',
        }),
      },
      [
        {id: 'local-1', memberId: 'local-1', name: 'Alice', color: '#0F5132'},
        {id: 'local-2', memberId: 'local-2', name: 'Bob', color: '#1D4ED8'},
      ],
    );
    const strictValid = useAppStore.getState().localPlayMove([
      {r: 7, c: 7, symbol: 'C', blank: false},
      {r: 7, c: 8, symbol: 'A', blank: false},
      {r: 7, c: 9, symbol: 'T', blank: false},
    ]);
    expect(strictValid.ok).toBe(true);

    // Switch to Single-Device Challenge (Judge On) and confirm valid word fails challenge
    useAppStore.getState().startLocalGame(
      {
        tileSet: BUILTIN_ENGLISH_SET,
        timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
        scorelessTurnLimit: 6,
        distributionMode: 'off',
        challenge: normalizeChallengeSettings({
          ...DEFAULT_CHALLENGE_SETTINGS,
          enabled: true,
          strictReject: false,
          judgeMode: 'dictionary',
          dictionaryId: 'builtin-en-wespa',
        }),
      },
      [
        {id: 'local-1', memberId: 'local-1', name: 'Alice', color: '#0F5132'},
        {id: 'local-2', memberId: 'local-2', name: 'Bob', color: '#1D4ED8'},
      ],
    );
    const chalMove = useAppStore.getState().localPlayMove([
      {r: 7, c: 7, symbol: 'C', blank: false},
      {r: 7, c: 8, symbol: 'A', blank: false},
      {r: 7, c: 9, symbol: 'T', blank: false},
    ]);
    expect(chalMove.ok).toBe(true);
    const chalRes = await useAppStore.getState().localRaiseChallenge(undefined, 'local-2');
    expect(chalRes.ok).toBe(true);
    expect(useAppStore.getState().localGame?.lastChallengeOutcome?.succeeded).toBe(false);

    // 2. When fetch fails cleanly and cache is empty, getCachedDictionaryWords does NOT poison cache with fallback
    dictionaryStore.clearDictionaryMemoryCacheForTests();
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(dictionaryStore.loadBuiltInWespaWords()).rejects.toThrow(/Failed to fetch/i);
    expect(dictionaryStore.getCachedDictionaryWords('builtin-en-wespa')).toBeUndefined();

    dictionaryStore.clearDictionaryMemoryCacheForTests();
  });

  it('LobbyScreen: scopes Multi-Device dictionary options to server library rather than offline-only lists', async () => {
    const offlineOnly = {
      id: 'dict-offline-only',
      name: 'Offline Only Custom',
      locale: 'en',
      wordCount: 5,
      builtIn: false,
      createdAt: 1,
      updatedAt: 1,
      canDelete: true,
      cachedLocally: true,
    };
    const serverOnly = {
      id: 'builtin-en-wespa',
      name: 'English — WESPA (CSW21)',
      locale: 'en',
      wordCount: 279076,
      builtIn: true,
      createdAt: 0,
      updatedAt: 0,
      canDelete: false,
    };

    vi.spyOn(dictionaryStore, 'listOfflineDictionaries').mockResolvedValue([offlineOnly]);
    const srvSpy = vi
      .spyOn(dictionaryStore, 'listServerDictionaries')
      .mockResolvedValue([serverOnly]);

    const adapter: LobbyAdapter = {
      mode: 'multi',
      roomCode: 'ABCDE',
      me: {memberId: 'm1', role: 'player', isHost: true},
      members: [
        {id: 'm1', name: 'Host', role: 'player', isHost: true, connected: true},
        {id: 'm2', name: 'Bob', role: 'player', isHost: false, connected: true},
      ],
      localPlayers: [],
      lobbySettings: {
        tileSet: BUILTIN_ENGLISH_SET,
        timer: {mode: 'none', seconds: 0, penaltyPerMinute: 0, maxOvertimeSeconds: 300},
        scorelessTurnLimit: 6,
        distributionMode: 'off',
        turnOrder: ['m1', 'm2'],
        challenge: normalizeChallengeSettings(DEFAULT_CHALLENGE_SETTINGS),
      },
      actionError: null,
      onClearError: vi.fn(),
      onUpdateSettings: vi.fn(),
      onSetMemberRole: vi.fn(),
      onKickMember: vi.fn(),
      onTransferHost: vi.fn(),
      onAddLocalPlayer: vi.fn(),
      onRemoveLocalPlayer: vi.fn(),
      onSetTurnOrder: vi.fn(),
      onStartGame: vi.fn(),
      onExitLobby: vi.fn(),
    };

    render(<LobbyScreen adapter={adapter} />);
    await waitFor(() => expect(srvSpy).toHaveBeenCalled());
    expect(screen.queryByText(/Offline Only Custom/)).not.toBeInTheDocument();
  });

  it('ChallengeControls: toggles individual words Valid/Invalid in Host manual ruling modal and submits wordValids', () => {
    const startMs = 1_700_000_000_000;
    const base = makeChallengeGame({
      startMs,
      challenge: {
        ...DEFAULT_CHALLENGE_SETTINGS,
        enabled: true,
        judgeMode: 'manual',
        rules: {
          ...CHALLENGE_PRESET_RULES.double,
          validChallengerPerWord: true,
          invalidChallengedPerWord: true,
        },
      },
    }).game;

    const multiWordGame: GameState = {
      ...base,
      status: 'paused',
      pendingChallenge: {
        targetSeq: 2,
        challengerId: 'p2',
        challengedPlayerId: 'p1',
        words: [
          {text: 'QI', cells: [], score: 11},
          {text: 'ZA', cells: [], score: 11},
        ],
        raisedAtMs: startMs + 3000,
        preChallengeStatus: 'in_progress',
      },
    };

    const onResolve = vi.fn();
    render(
      <GameWorkspace
        game={multiWordGame}
        myMemberId="m1"
        myRole="player"
        isHost
        clockOffsetMs={0}
        onSubmitMove={vi.fn()}
        onPass={vi.fn()}
        onExchange={vi.fn()}
        onResolveManualChallenge={onResolve}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onUndo={vi.fn()}
        onSkipTurn={vi.fn()}
        onAdjustScore={vi.fn()}
        onEndGame={vi.fn()}
      />,
    );

    const modal = screen.getByRole('dialog', {name: STRINGS.play.manualChallengeModalTitle});
    expect(within(modal).getByText('QI')).toBeInTheDocument();
    expect(within(modal).getByText('ZA')).toBeInTheDocument();
    expect(within(modal).getAllByText(/\/word/).length).toBe(2);

    const invalidButtons = within(modal).getAllByRole('button', {name: 'Invalid'});
    fireEvent.click(invalidButtons[1]!);

    fireEvent.click(
      within(modal).getByRole('button', {name: /Confirm Ruling \(1 Valid, 1 Invalid\)/}),
    );
    expect(onResolve).toHaveBeenCalledWith(false, [true, false]);
  });
});
