import {z} from 'zod';

const PlacedTileSchema = z.object({
  r: z.number().int(),
  c: z.number().int(),
  symbol: z.string().min(1).max(32),
  blank: z.boolean(),
});

const TimerSettingsSchema = z
  .object({
    mode: z.enum(['none', 'chess', 'fixed']),
    seconds: z.number().int().min(0).max(7200),
    penaltyPerMinute: z.number().int().min(0).max(100),
    maxOvertimeSeconds: z.number().int().min(0).max(7200).default(300),
  })
  .superRefine((val, ctx) => {
    if ((val.mode === 'chess' || val.mode === 'fixed') && val.seconds < 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['seconds'],
        message: 'Timer seconds must be at least 1 for timed modes.',
      });
    }
  });

const ChallengeRulesSchema = z.object({
  validChallengerPts: z.number().int().min(-99).max(99),
  validChallengerBurn: z.boolean(),
  validChallengedPts: z.number().int().min(-99).max(99),
  invalidChallengerPts: z.number().int().min(-99).max(99),
  invalidChallengedPts: z.number().int().min(-99).max(99),
  validChallengerPerWord: z.boolean().optional(),
  validChallengedPerWord: z.boolean().optional(),
  invalidChallengerPerWord: z.boolean().optional(),
  invalidChallengedPerWord: z.boolean().optional(),
});

const DictionaryMetaSchema = z.object({
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(120),
  locale: z.string().min(1).max(32),
  wordCount: z.number().int().min(0).max(1_000_000),
  builtIn: z.boolean(),
});

const ChallengeSettingsSchema = z.object({
  enabled: z.boolean(),
  challengerScope: z.enum(['next_player', 'any_opponent']),
  windowMode: z.enum(['action', 'countdown']),
  windowSeconds: z.number().int().min(15).max(120),
  judgeMode: z.enum(['dictionary', 'manual']),
  dictionaryId: z.string().min(1).max(128).optional(),
  dictionaryMeta: DictionaryMetaSchema.optional(),
  strictReject: z.boolean().optional(),
  preset: z.enum(['double', 'single', 'penalty_5', 'custom']),
  rules: ChallengeRulesSchema,
});

export const IntentSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('CREATE_ROOM'),
    clientIntentId: z.string().max(64).optional(),
    name: z.string().min(1).max(120),
    playing: z.boolean(),
  }),
  z.object({
    type: z.literal('JOIN_ROOM'),
    clientIntentId: z.string().max(64).optional(),
    code: z.string().min(1).max(16),
    name: z.string().min(1).max(120),
    role: z.enum(['player', 'spectator']),
  }),
  z.object({
    type: z.literal('RESUME_SESSION'),
    clientIntentId: z.string().max(64).optional(),
    code: z.string().min(1).max(16),
    sessionToken: z.string().min(1).max(128),
  }),
  z.object({
    type: z.literal('UPDATE_SETTINGS'),
    clientIntentId: z.string().max(64).optional(),
    tileSetId: z.string().min(1).max(128),
    timer: TimerSettingsSchema,
    scorelessTurnLimit: z.number().int().min(0).max(50),
    overtimeWarning: z.enum(['none', 'anyone', 'everyone']).optional(),
    distributionMode: z.enum(['off', 'manual', 'auto']).optional(),
    trackTiles: z.boolean().optional(),
    challenge: ChallengeSettingsSchema.optional(),
  }),
  z.object({
    type: z.literal('SET_MEMBER_ROLE'),
    clientIntentId: z.string().max(64).optional(),
    memberId: z.string().min(1).max(64),
    role: z.enum(['player', 'spectator']),
  }),
  z.object({
    type: z.literal('SET_TURN_ORDER'),
    clientIntentId: z.string().max(64).optional(),
    playerIds: z.array(z.string().min(1).max(64)).max(4),
  }),
  z.object({
    type: z.literal('ADD_LOCAL_PLAYER'),
    clientIntentId: z.string().max(64).optional(),
    name: z.string().min(1).max(120),
  }),
  z.object({
    type: z.literal('REMOVE_LOCAL_PLAYER'),
    clientIntentId: z.string().max(64).optional(),
    playerId: z.string().min(1).max(64),
  }),
  z.object({
    type: z.literal('START_GAME'),
    clientIntentId: z.string().max(64).optional(),
    firstPlayerIndex: z.number().int().min(0).max(3).optional(),
  }),
  z.object({
    type: z.literal('PLAY_MOVE'),
    clientIntentId: z.string().max(64).optional(),
    tiles: z.array(PlacedTileSchema).min(1).max(10),
  }),
  z.object({
    type: z.literal('PASS'),
    clientIntentId: z.string().max(64).optional(),
  }),
  z.object({
    type: z.literal('EXCHANGE'),
    clientIntentId: z.string().max(64).optional(),
    tileCount: z.number().int().min(1).max(10).optional(),
    symbols: z.array(z.string().min(1).max(32)).min(1).max(10).optional(),
  }),
  z.object({
    type: z.literal('SET_RACK'),
    clientIntentId: z.string().max(64).optional(),
    playerId: z.string().min(1).max(64).optional(),
    symbols: z.array(z.string().min(1).max(32)).max(10),
  }),
  z.object({
    type: z.literal('HOST_SET_RACK'),
    clientIntentId: z.string().max(64).optional(),
    playerId: z.string().min(1).max(64),
    symbols: z.array(z.string().min(1).max(32)).max(10),
  }),
  z.object({
    type: z.literal('REORDER_RACK'),
    clientIntentId: z.string().max(64).optional(),
    playerId: z.string().min(1).max(64).optional(),
    symbols: z.array(z.string().min(1).max(32)).max(10),
  }),
  z.object({
    type: z.literal('PAUSE'),
    clientIntentId: z.string().max(64).optional(),
  }),
  z.object({
    type: z.literal('RESUME'),
    clientIntentId: z.string().max(64).optional(),
  }),
  z.object({
    type: z.literal('UNDO'),
    clientIntentId: z.string().max(64).optional(),
  }),
  z.object({
    type: z.literal('SKIP_TURN'),
    clientIntentId: z.string().max(64).optional(),
  }),
  z.object({
    type: z.literal('ADJUST_SCORE'),
    clientIntentId: z.string().max(64).optional(),
    playerId: z.string().min(1).max(64),
    delta: z
      .number()
      .int()
      .min(-1000)
      .max(1000)
      .refine((n) => n !== 0, 'Adjustment delta must be non-zero.'),
    reason: z.string().min(1).max(200),
  }),
  z.object({
    type: z.literal('ADJUST_TIME'),
    clientIntentId: z.string().max(64).optional(),
    playerId: z.string().min(1).max(64),
    remainingSeconds: z.number().int().min(0).max(7200),
  }),
  z.object({
    type: z.literal('ADJUST_MOVE'),
    clientIntentId: z.string().max(64).optional(),
    targetSeq: z.number().int().min(1),
    tiles: z.array(PlacedTileSchema).min(0).max(10),
  }),
  z.object({
    type: z.literal('RAISE_CHALLENGE'),
    clientIntentId: z.string().max(64).optional(),
    targetSeq: z.number().int().min(1).optional(),
    challengerId: z.string().min(1).max(64).optional(),
    wordIndices: z.array(z.number().int().min(0)).optional(),
  }),
  z.object({
    type: z.literal('RESOLVE_MANUAL_CHALLENGE'),
    clientIntentId: z.string().max(64).optional(),
    valid: z.boolean().optional(),
    wordValids: z.array(z.boolean()).optional(),
  }),
  z.object({
    type: z.literal('BEGIN_ENDING'),
    clientIntentId: z.string().max(64).optional(),
    declaredBy: z.string().min(1).max(64).optional(),
  }),
  z.object({
    type: z.literal('PROPOSE_EARLY_ENDING'),
    clientIntentId: z.string().max(64).optional(),
  }),
  z.object({
    type: z.literal('VOTE_EARLY_ENDING'),
    clientIntentId: z.string().max(64).optional(),
    accept: z.boolean(),
  }),
  z.object({
    type: z.literal('CANCEL_ENDING'),
    clientIntentId: z.string().max(64).optional(),
  }),
  z.object({
    type: z.literal('FINALIZE'),
    clientIntentId: z.string().max(64).optional(),
  }),
  z.object({
    type: z.literal('SET_LEFTOVERS'),
    clientIntentId: z.string().max(64).optional(),
    playerId: z.string().min(1).max(64),
    symbols: z.array(z.string().min(1).max(32)).max(20),
  }),
  z.object({
    type: z.literal('KICK'),
    clientIntentId: z.string().max(64).optional(),
    memberId: z.string().min(1).max(64),
  }),
  z.object({
    type: z.literal('TRANSFER_HOST'),
    clientIntentId: z.string().max(64).optional(),
    memberId: z.string().min(1).max(64),
  }),
  z.object({
    type: z.literal('REMATCH'),
    clientIntentId: z.string().max(64).optional(),
  }),
  z.object({
    type: z.literal('BACK_TO_LOBBY'),
    clientIntentId: z.string().max(64).optional(),
  }),
  z.object({
    type: z.literal('LEAVE_ROOM'),
    clientIntentId: z.string().max(64).optional(),
  }),
]);

export type ClientIntent = z.infer<typeof IntentSchema>;
