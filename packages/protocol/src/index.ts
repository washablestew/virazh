import { z } from "zod";

export const teamIds = ["prima", "neva", "raketa", "luch", "voshod"] as const;
export const riderRoles = ["sprinter", "allRounder", "marathoner"] as const;
export const eventTypes = ["injury", "breakdown", "fatigue", "gel"] as const;
export const gameModes = ["circuit", "marathon"] as const;
export const gamePhases = [
  "rosterSelection",
  "placement",
  "racing",
  "roundResult",
  "finished",
] as const;
export const CURRENT_RULES_VERSION = 6;

export const teamSchema = z.enum(teamIds);
export const riderRoleSchema = z.enum(riderRoles);
export const eventTypeSchema = z.enum(eventTypes);
export const gameModeSchema = z.enum(gameModes);
export const gamePhaseSchema = z.enum(gamePhases);
export type Team = z.infer<typeof teamSchema>;
export type RiderRole = z.infer<typeof riderRoleSchema>;
export type EventType = z.infer<typeof eventTypeSchema>;
export type GameMode = z.infer<typeof gameModeSchema>;
export type GamePhase = z.infer<typeof gamePhaseSchema>;

export const TEAM_NAMES: Record<Team, string> = {
  prima: "Прима",
  neva: "Нева",
  raketa: "Ракета",
  luch: "Луч",
  voshod: "Восход",
};
export const ROLE_NAMES: Record<RiderRole, string> = {
  sprinter: "Спринтер",
  allRounder: "Универсал",
  marathoner: "Марафонец",
};
export const EVENT_NAMES: Record<EventType, string> = {
  injury: "Травма",
  breakdown: "Поломка",
  fatigue: "Усталость",
  gel: "Гель",
};
export const MODE_NAMES: Record<GameMode, string> = {
  circuit: "Круговая гонка",
  marathon: "Марафон",
};

export const cardSchema = z.object({
  id: z.string().min(1),
  team: teamSchema,
  role: riderRoleSchema,
  number: z.number().int().min(1).max(3),
});
export type Card = z.infer<typeof cardSchema>;
export const eventCardSchema = z.object({
  id: z.string().min(1),
  type: z.literal("event"),
  event: eventTypeSchema,
});
export type EventCard = z.infer<typeof eventCardSchema>;
export const handCardSchema = z.union([cardSchema, eventCardSchema]);
export type HandCard = z.infer<typeof handCardSchema>;
export function isEventCard(card: HandCard): card is EventCard {
  return "type" in card && card.type === "event";
}

export const playerSchema = z.object({
  id: z.string().uuid(),
  nickname: z.string().min(2).max(20),
  team: teamSchema.nullable(),
  ready: z.boolean(),
  connected: z.boolean(),
  handCount: z.number().int().nonnegative(),
  deckCount: z.number().int().nonnegative(),
  eventCount: z.number().int().nonnegative(),
  rosterReady: z.boolean(),
  placedCount: z.number().int().nonnegative(),
  isHost: z.boolean(),
});
export type PlayerState = z.infer<typeof playerSchema>;

export const placementSchema = z.object({
  targetCardId: z.string().nullable(),
  side: z.enum(["before", "after"]),
});
export type Placement = z.infer<typeof placementSchema>;
export const tacticSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("pass") }),
  z.object({
    type: z.literal("swap"),
    frontCardId: z.string().min(1),
    backCardId: z.string().min(1),
  }),
  z.object({
    type: z.literal("event"),
    cardId: z.string().min(1),
    targetCardId: z.string().min(1),
  }),
]);
export type Tactic = z.infer<typeof tacticSchema>;
export const gameActionCommandSchema = z.object({
  actionId: z.string().uuid(),
  expectedRevision: z.number().int().nonnegative(),
  placement: z.object({ cardId: z.string().min(1), position: placementSchema }).optional(),
  tactic: tacticSchema.optional(),
});
export type GameActionCommand = z.infer<typeof gameActionCommandSchema>;
const commandMetaSchema = z.object({
  actionId: z.string().uuid(),
  expectedRevision: z.number().int().nonnegative(),
});
export const circuitCommandSchema = z.discriminatedUnion("kind", [
  commandMetaSchema.extend({
    kind: z.literal("circuit.swap"),
    frontCardId: z.string().min(1),
    backCardId: z.string().min(1),
  }),
  commandMetaSchema.extend({
    kind: z.literal("circuit.play-rider"),
    cardId: z.string().min(1),
    position: placementSchema,
  }),
  commandMetaSchema.extend({
    kind: z.literal("circuit.play-event"),
    cardId: z.string().min(1),
    targetCardId: z.string().min(1),
  }),
]);
export type CircuitCommand = z.infer<typeof circuitCommandSchema>;
export const gameCommandSchema = z.union([circuitCommandSchema, gameActionCommandSchema]);
export type GameCommand = z.infer<typeof gameCommandSchema>;
export const selectRosterCommandSchema = z.object({
  actionId: z.string().uuid(),
  expectedRevision: z.number().int().nonnegative(),
  cardIds: z.array(z.string().min(1)).length(6),
});
export type SelectRosterCommand = z.infer<typeof selectRosterCommandSchema>;

/** Kept as an alias so older imports fail gracefully while the UI migrates. */
export const playCardCommandSchema = gameActionCommandSchema;
export type PlayCardCommand = GameActionCommand;

export const riderRuntimeSchema = z.object({
  staminaUsed: z.number().int().nonnegative(),
  gelBonus: z.number().int().nonnegative(),
  speed: z.number().int().positive(),
  sheltered: z.boolean(),
});
export type RiderRuntime = z.infer<typeof riderRuntimeSchema>;
export const movementSchema = z.object({
  cardId: z.string(),
  from: z.number().int(),
  to: z.number().int(),
  reason: z.enum([
    "overtake",
    "friendly-overtake",
    "sprint-link",
    "sprint-trio",
    "swap",
    "gap-closed",
    "breakdown",
    "fatigue",
    "injury",
  ]),
});
export type Movement = z.infer<typeof movementSchema>;
export const sprintFormationSchema = z.object({
  id: z.string().min(1),
  type: z.enum(["pair", "trio"]),
  team: teamSchema,
  cardIds: z.array(z.string().min(1)).min(2).max(3),
  status: z.enum(["ready", "spent"]),
});
export type SprintFormation = z.infer<typeof sprintFormationSchema>;
export const formationEffectSchema = z.object({
  type: z.enum(["pair", "trio"]),
  team: teamSchema,
  cardIds: z.array(z.string().min(1)).min(2).max(3),
  staminaCost: z.number().int().positive(),
  targetCardId: z.string().min(1).optional(),
});
export type FormationEffect = z.infer<typeof formationEffectSchema>;

export const gameResultSchema = z.object({
  podium: z.array(cardSchema).length(3),
  scores: z.record(teamSchema, z.number().int().nonnegative()),
  winner: teamSchema,
  absoluteVictory: z.boolean(),
  rounds: z.array(
    z.object({
      round: z.number().int().positive(),
      podium: z.array(cardSchema).length(3),
      scores: z.record(teamSchema, z.number().int().nonnegative()),
    }),
  ),
});
export type GameResult = z.infer<typeof gameResultSchema>;
export const privatePlayerStateSchema = playerSchema.extend({
  hand: z.array(handCardSchema),
  eventHand: z.array(eventCardSchema),
  rosterOptions: z.array(cardSchema),
});
export type PrivatePlayerState = z.infer<typeof privatePlayerStateSchema>;

export const gameViewSchema = z.object({
  rulesVersion: z.number().int().positive(),
  status: z.enum(["lobby", "playing", "finished"]),
  mode: gameModeSchema,
  phase: z.union([gamePhaseSchema, z.literal("lobby")]),
  revision: z.number().int().nonnegative(),
  turnPlayerId: z.string().uuid().nullable(),
  turnNumber: z.number().int().nonnegative(),
  round: z.number().int().positive(),
  tick: z.number().int().nonnegative(),
  players: z.array(playerSchema),
  you: privatePlayerStateSchema,
  peloton: z.array(cardSchema),
  riderRuntime: z.record(z.string(), riderRuntimeSchema),
  gapsAfter: z.array(z.string()),
  result: gameResultSchema.nullable(),
  discardCount: z.number().int().nonnegative(),
  eventFeed: z.array(z.string()),
  cumulativeScores: z.record(teamSchema, z.number().int().nonnegative()),
  swapUsedThisTurn: z.boolean(),
  sprintFormations: z.array(sprintFormationSchema),
});
export type GameView = z.infer<typeof gameViewSchema>;
export const roomSnapshotSchema = z.object({
  code: z.string().length(6),
  game: gameViewSchema,
  updatedAt: z.string().datetime(),
});
export type RoomSnapshot = z.infer<typeof roomSnapshotSchema>;

export type DomainEvent =
  | { type: "card.played"; playerId: string; card: Card; placement: Placement }
  | { type: "event.played"; playerId: string; card: EventCard; targetCardId: string }
  | { type: "swap.resolved"; movements: Movement[]; messages: string[] }
  | {
      type: "tick.resolved";
      tick: number;
      movements: Movement[];
      messages: string[];
      effectiveSpeeds: Record<string, number>;
      formations: FormationEffect[];
    }
  | { type: "round.finished"; round: number; result: GameResult }
  | { type: "game.finished"; result: GameResult }
  | { type: "turn.changed"; playerId: string };

export interface ClientToServerEvents {
  "room:subscribe": (payload: { code: string }) => void;
  "lobby:select-team": (payload: { team: Team }) => void;
  "lobby:set-mode": (payload: { mode: GameMode }) => void;
  "lobby:set-ready": (payload: { ready: boolean }) => void;
  "game:start": () => void;
  "game:select-roster": (payload: SelectRosterCommand) => void;
  "game:action": (payload: GameCommand) => void;
  "game:continue": (payload: { actionId: string; expectedRevision: number }) => void;
}
export interface ServerToClientEvents {
  "room:snapshot": (snapshot: RoomSnapshot) => void;
  "game:event": (event: DomainEvent) => void;
  "command:accepted": (payload: { actionId: string; revision: number }) => void;
  "command:rejected": (payload: { actionId?: string; message: string }) => void;
}
