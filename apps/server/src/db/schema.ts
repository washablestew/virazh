import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

export const roomStatus = pgEnum("room_status", ["lobby", "playing", "finished"]);

export const anonymousSessions = pgTable(
  "anonymous_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    secretHash: varchar("secret_hash", { length: 64 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("anonymous_sessions_secret_hash_idx").on(table.secretHash)],
);

export const rooms = pgTable(
  "rooms",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: varchar("code", { length: 6 }).notNull(),
    status: roomStatus("status").notNull().default("lobby"),
    mode: varchar("mode", { length: 16 }).notNull().default("circuit"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex("rooms_code_idx").on(table.code),
    index("rooms_expires_at_idx").on(table.expiresAt),
  ],
);

export const roomPlayers = pgTable(
  "room_players",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    roomId: uuid("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => anonymousSessions.id, { onDelete: "cascade" }),
    nickname: varchar("nickname", { length: 20 }).notNull(),
    team: varchar("team", { length: 16 }),
    ready: boolean("ready").notNull().default(false),
    seat: integer("seat").notNull(),
    isHost: boolean("is_host").notNull().default(false),
  },
  (table) => [
    uniqueIndex("room_players_room_session_idx").on(table.roomId, table.sessionId),
    uniqueIndex("room_players_room_seat_idx").on(table.roomId, table.seat),
  ],
);

export const games = pgTable(
  "games",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    roomId: uuid("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    revision: integer("revision").notNull().default(0),
    state: jsonb("state").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("games_room_idx").on(table.roomId)],
);

export const gameEvents = pgTable(
  "game_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    actionId: uuid("action_id").notNull(),
    revision: integer("revision").notNull(),
    payload: jsonb("payload").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("game_events_action_idx").on(table.gameId, table.actionId)],
);
