import { z } from "zod";

export const teamIds = ["prima", "neva", "raketa", "luch", "voshod"] as const;
export const riderRoles = ["sprinter", "allRounder", "marathoner"] as const;
export const eventTypes = ["injury", "breakdown", "fatigue"] as const;
export const CURRENT_RULES_VERSION = 3;

export const teamSchema = z.enum(teamIds);
export const riderRoleSchema = z.enum(riderRoles);

export type Team = z.infer<typeof teamSchema>;
export type RiderRole = z.infer<typeof riderRoleSchema>;
export const eventTypeSchema = z.enum(eventTypes);
export type EventType = z.infer<typeof eventTypeSchema>;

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
  isHost: z.boolean(),
});

export type PlayerState = z.infer<typeof playerSchema>;

export const placementSchema = z.object({
  targetCardId: z.string().nullable(),
  side: z.enum(["before", "after"]),
});

export type Placement = z.infer<typeof placementSchema>;

export const playCardCommandSchema = z.object({
  actionId: z.string().uuid(),
  expectedRevision: z.number().int().nonnegative(),
  cardId: z.string().min(1),
  placement: placementSchema.optional(),
  targetCardId: z.string().min(1).optional(),
});

export type PlayCardCommand = z.infer<typeof playCardCommandSchema>;

export const gameResultSchema = z.object({
  podium: z.array(cardSchema).length(3),
  scores: z.record(teamSchema, z.number().int().nonnegative()),
  winner: teamSchema,
  absoluteVictory: z.boolean(),
});

export type GameResult = z.infer<typeof gameResultSchema>;

export const privatePlayerStateSchema = playerSchema.extend({
  hand: z.array(handCardSchema),
});

export type PrivatePlayerState = z.infer<typeof privatePlayerStateSchema>;

export const gameViewSchema = z.object({
  rulesVersion: z.number().int().positive(),
  status: z.enum(["lobby", "playing", "finished"]),
  revision: z.number().int().nonnegative(),
  turnPlayerId: z.string().uuid().nullable(),
  turnNumber: z.number().int().nonnegative(),
  players: z.array(playerSchema),
  you: privatePlayerStateSchema,
  peloton: z.array(cardSchema),
  result: gameResultSchema.nullable(),
  discardCount: z.number().int().nonnegative(),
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
  | { type: "sprinters.attacked"; cardIds: string[] }
  | {
      type: "pair.chased";
      cardIds: [string, string];
      reason: "teammate" | "advance" | "all-rounder-barrier";
      targetCardId: string | null;
      barrierCardIds?: [string, string];
    }
  | { type: "event.played"; playerId: string; card: EventCard; targetCardId: string }
  | { type: "rider.injured"; cardId: string }
  | { type: "rider.broken-down"; cardId: string }
  | { type: "rider.fatigued"; cardId: string; positions: number }
  | { type: "turn.changed"; playerId: string }
  | { type: "game.finished"; result: GameResult };

export interface ClientToServerEvents {
  "room:subscribe": (payload: { code: string }) => void;
  "lobby:select-team": (payload: { team: Team }) => void;
  "lobby:set-ready": (payload: { ready: boolean }) => void;
  "game:start": () => void;
  "game:play": (payload: PlayCardCommand) => void;
}

export interface ServerToClientEvents {
  "room:snapshot": (snapshot: RoomSnapshot) => void;
  "game:event": (event: DomainEvent) => void;
  "command:accepted": (payload: { actionId: string; revision: number }) => void;
  "command:rejected": (payload: { actionId?: string; message: string }) => void;
}
