import { randomBytes, randomInt, randomUUID } from "node:crypto";
import {
  type ApplyResult,
  applyGameAction,
  continueCircuit,
  createGame,
  type EngineGameState,
  GameRuleError,
  selectRoster,
} from "@virazh/game-engine";
import type {
  DomainEvent,
  GameActionCommand,
  GameMode,
  SelectRosterCommand,
  Team,
} from "@virazh/protocol";
import { and, asc, eq, lt } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { anonymousSessions, gameEvents, games, roomPlayers, rooms } from "./db/schema.js";

const ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const DAY_MS = 24 * 60 * 60 * 1000;

export interface LobbyPlayer {
  id: string;
  nickname: string;
  team: Team | null;
  ready: boolean;
  connected: boolean;
  isHost: boolean;
  seat: number;
}

export interface RoomAggregate {
  id: string;
  code: string;
  status: "lobby" | "playing" | "finished";
  mode: GameMode;
  updatedAt: string;
  players: LobbyPlayer[];
  game: EngineGameState | null;
}

export interface Store {
  createRoom(
    secretHash: string,
    nickname: string,
  ): Promise<{ room: RoomAggregate; playerId: string }>;
  joinRoom(
    code: string,
    secretHash: string,
    nickname: string,
  ): Promise<{ room: RoomAggregate; playerId: string }>;
  findMembership(
    code: string,
    secretHash: string,
  ): Promise<{ room: RoomAggregate; playerId: string } | null>;
  selectTeam(code: string, playerId: string, team: Team): Promise<RoomAggregate>;
  setMode(code: string, playerId: string, mode: GameMode): Promise<RoomAggregate>;
  setReady(code: string, playerId: string, ready: boolean): Promise<RoomAggregate>;
  startGame(code: string, playerId: string): Promise<RoomAggregate>;
  gameAction(
    code: string,
    playerId: string,
    command: GameActionCommand,
  ): Promise<{ room: RoomAggregate; events: DomainEvent[]; duplicate: boolean }>;
  selectRoster(
    code: string,
    playerId: string,
    command: SelectRosterCommand,
  ): Promise<{ room: RoomAggregate; events: DomainEvent[]; duplicate: boolean }>;
  continueGame(
    code: string,
    playerId: string,
    actionId: string,
    expectedRevision: number,
  ): Promise<{ room: RoomAggregate; events: DomainEvent[]; duplicate: boolean }>;
  getRoom(code: string): Promise<RoomAggregate | null>;
  cleanup(): Promise<void>;
  close(): Promise<void>;
}

function generateCode(): string {
  return Array.from({ length: 6 }, () => ROOM_ALPHABET[randomInt(ROOM_ALPHABET.length)]).join("");
}

function expiry(): Date {
  return new Date(Date.now() + DAY_MS);
}

function assertLobby(room: RoomAggregate): void {
  if (room.status !== "lobby") throw new GameRuleError("Партия уже началась");
}

export class MemoryStore implements Store {
  private readonly rooms = new Map<string, RoomAggregate>();
  private readonly memberships = new Map<string, Map<string, string>>();

  async createRoom(secretHash: string, nickname: string) {
    let code = generateCode();
    while (this.rooms.has(code)) code = generateCode();
    const playerId = randomUUID();
    const now = new Date().toISOString();
    const room: RoomAggregate = {
      id: randomUUID(),
      code,
      status: "lobby",
      mode: "circuit",
      updatedAt: now,
      players: [
        {
          id: playerId,
          nickname,
          team: null,
          ready: false,
          connected: true,
          isHost: true,
          seat: 0,
        },
      ],
      game: null,
    };
    this.rooms.set(code, room);
    this.memberships.set(code, new Map([[secretHash, playerId]]));
    return { room: structuredClone(room), playerId };
  }

  async joinRoom(code: string, secretHash: string, nickname: string) {
    const normalized = code.toUpperCase();
    const room = this.rooms.get(normalized);
    if (!room) throw new GameRuleError("Комната не найдена");
    assertLobby(room);
    const members = this.memberships.get(normalized) ?? new Map<string, string>();
    const existing = members.get(secretHash);
    if (existing) return { room: structuredClone(room), playerId: existing };
    if (room.players.length >= 4) throw new GameRuleError("В комнате уже четыре игрока");
    const playerId = randomUUID();
    room.players.push({
      id: playerId,
      nickname,
      team: null,
      ready: false,
      connected: true,
      isHost: false,
      seat: room.players.length,
    });
    room.updatedAt = new Date().toISOString();
    members.set(secretHash, playerId);
    this.memberships.set(normalized, members);
    return { room: structuredClone(room), playerId };
  }

  async findMembership(code: string, secretHash: string) {
    const normalized = code.toUpperCase();
    const room = this.rooms.get(normalized);
    const playerId = this.memberships.get(normalized)?.get(secretHash);
    return room && playerId ? { room: structuredClone(room), playerId } : null;
  }

  async getRoom(code: string) {
    const room = this.rooms.get(code.toUpperCase());
    return room ? structuredClone(room) : null;
  }

  private mutate(code: string, callback: (room: RoomAggregate) => void): RoomAggregate {
    const room = this.rooms.get(code.toUpperCase());
    if (!room) throw new GameRuleError("Комната не найдена");
    callback(room);
    room.updatedAt = new Date().toISOString();
    return structuredClone(room);
  }

  async selectTeam(code: string, playerId: string, team: Team) {
    return this.mutate(code, (room) => {
      assertLobby(room);
      if (room.players.some((player) => player.id !== playerId && player.team === team))
        throw new GameRuleError("Эту команду уже выбрали");
      const player = room.players.find((item) => item.id === playerId);
      if (!player) throw new GameRuleError("Игрок не найден");
      player.team = team;
      player.ready = false;
    });
  }

  async setMode(code: string, playerId: string, mode: GameMode) {
    return this.mutate(code, (room) => {
      assertLobby(room);
      const host = room.players.find((item) => item.id === playerId);
      if (!host?.isHost) throw new GameRuleError("Режим выбирает создатель комнаты");
      room.mode = mode;
      for (const player of room.players) player.ready = false;
    });
  }

  async setReady(code: string, playerId: string, ready: boolean) {
    return this.mutate(code, (room) => {
      assertLobby(room);
      const player = room.players.find((item) => item.id === playerId);
      if (!player?.team) throw new GameRuleError("Сначала выберите команду");
      player.ready = ready;
    });
  }

  async startGame(code: string, playerId: string) {
    return this.mutate(code, (room) => {
      assertLobby(room);
      const host = room.players.find((player) => player.id === playerId);
      if (!host?.isHost) throw new GameRuleError("Начать гонку может только создатель комнаты");
      if (room.players.length < 2) throw new GameRuleError("Нужны как минимум два игрока");
      if (room.players.some((player) => !player.ready || !player.team))
        throw new GameRuleError("Все игроки должны выбрать команду и подтвердить готовность");
      room.game = createGame(
        room.players.map((player) => ({
          id: player.id,
          nickname: player.nickname,
          team: player.team as Team,
          isHost: player.isHost,
        })),
        room.mode,
      );
      room.status = "playing";
    });
  }

  async gameAction(code: string, playerId: string, command: GameActionCommand) {
    let events: DomainEvent[] = [];
    let duplicate = false;
    const room = this.mutate(code, (current) => {
      if (!current.game) throw new GameRuleError("Партия ещё не началась");
      const result = applyGameAction(current.game, playerId, command);
      current.game = result.state;
      current.status = result.state.status;
      events = result.events;
      duplicate = result.duplicate;
    });
    return { room, events, duplicate };
  }

  async selectRoster(code: string, playerId: string, command: SelectRosterCommand) {
    let events: DomainEvent[] = [];
    let duplicate = false;
    const room = this.mutate(code, (current) => {
      if (!current.game) throw new GameRuleError("Партия ещё не началась");
      const result = selectRoster(current.game, playerId, command);
      current.game = result.state;
      events = result.events;
      duplicate = result.duplicate;
    });
    return { room, events, duplicate };
  }

  async continueGame(code: string, playerId: string, actionId: string, expectedRevision: number) {
    let events: DomainEvent[] = [];
    let duplicate = false;
    const room = this.mutate(code, (current) => {
      if (!current.game) throw new GameRuleError("Партия ещё не началась");
      const result = continueCircuit(current.game, playerId, actionId, expectedRevision);
      current.game = result.state;
      events = result.events;
      duplicate = result.duplicate;
    });
    return { room, events, duplicate };
  }

  async cleanup() {
    const cutoff = Date.now() - DAY_MS;
    for (const [code, room] of this.rooms) {
      if (new Date(room.updatedAt).getTime() < cutoff) {
        this.rooms.delete(code);
        this.memberships.delete(code);
      }
    }
  }

  async close() {}
}

export class PostgresStore implements Store {
  private readonly client;
  private readonly db;

  constructor(databaseUrl: string) {
    this.client = postgres(databaseUrl, { max: 10 });
    this.db = drizzle(this.client);
  }

  private async ensureSession(secretHash: string): Promise<string> {
    const found = await this.db
      .select()
      .from(anonymousSessions)
      .where(eq(anonymousSessions.secretHash, secretHash))
      .limit(1);
    if (found[0]) return found[0].id;
    const inserted = await this.db
      .insert(anonymousSessions)
      .values({ secretHash })
      .returning({ id: anonymousSessions.id });
    const id = inserted[0]?.id;
    if (!id) throw new Error("Не удалось создать анонимную сессию");
    return id;
  }

  private async loadById(roomId: string): Promise<RoomAggregate | null> {
    const roomRows = await this.db.select().from(rooms).where(eq(rooms.id, roomId)).limit(1);
    const room = roomRows[0];
    if (!room) return null;
    const players = await this.db
      .select()
      .from(roomPlayers)
      .where(eq(roomPlayers.roomId, roomId))
      .orderBy(asc(roomPlayers.seat));
    const gameRows = await this.db.select().from(games).where(eq(games.roomId, roomId)).limit(1);
    return {
      id: room.id,
      code: room.code,
      status: room.status,
      mode: room.mode as GameMode,
      updatedAt: room.updatedAt.toISOString(),
      players: players.map((player) => ({
        id: player.id,
        nickname: player.nickname,
        team: player.team as Team | null,
        ready: player.ready,
        connected: true,
        isHost: player.isHost,
        seat: player.seat,
      })),
      game: (gameRows[0]?.state as EngineGameState | undefined) ?? null,
    };
  }

  async getRoom(code: string) {
    const row = await this.db
      .select({ id: rooms.id })
      .from(rooms)
      .where(eq(rooms.code, code.toUpperCase()))
      .limit(1);
    return row[0] ? this.loadById(row[0].id) : null;
  }

  async createRoom(secretHash: string, nickname: string) {
    const sessionId = await this.ensureSession(secretHash);
    for (let attempt = 0; attempt < 10; attempt += 1) {
      try {
        const created = await this.db.transaction(async (tx) => {
          const created = await tx
            .insert(rooms)
            .values({ code: generateCode(), expiresAt: expiry() })
            .returning();
          const room = created[0];
          if (!room) throw new Error("Не удалось создать комнату");
          const players = await tx
            .insert(roomPlayers)
            .values({ roomId: room.id, sessionId, nickname, seat: 0, isHost: true })
            .returning();
          const playerId = players[0]?.id;
          if (!playerId) throw new Error("Не удалось создать игрока");
          return { roomId: room.id, playerId };
        });
        const aggregate = await this.loadById(created.roomId);
        if (!aggregate) throw new Error("Не удалось загрузить комнату");
        return { room: aggregate, playerId: created.playerId };
      } catch (error) {
        if (attempt === 9) throw error;
      }
    }
    throw new Error("Не удалось подобрать код комнаты");
  }

  async joinRoom(code: string, secretHash: string, nickname: string) {
    const room = await this.getRoom(code);
    if (!room) throw new GameRuleError("Комната не найдена");
    assertLobby(room);
    const sessionId = await this.ensureSession(secretHash);
    const existing = await this.db
      .select()
      .from(roomPlayers)
      .where(and(eq(roomPlayers.roomId, room.id), eq(roomPlayers.sessionId, sessionId)))
      .limit(1);
    if (existing[0]) return { room, playerId: existing[0].id };
    if (room.players.length >= 4) throw new GameRuleError("В комнате уже четыре игрока");
    const inserted = await this.db
      .insert(roomPlayers)
      .values({ roomId: room.id, sessionId, nickname, seat: room.players.length })
      .returning();
    await this.touch(room.id);
    const aggregate = await this.loadById(room.id);
    if (!inserted[0] || !aggregate) throw new Error("Не удалось войти в комнату");
    return { room: aggregate, playerId: inserted[0].id };
  }

  async findMembership(code: string, secretHash: string) {
    const rows = await this.db
      .select({ roomId: rooms.id, playerId: roomPlayers.id })
      .from(rooms)
      .innerJoin(roomPlayers, eq(roomPlayers.roomId, rooms.id))
      .innerJoin(anonymousSessions, eq(anonymousSessions.id, roomPlayers.sessionId))
      .where(and(eq(rooms.code, code.toUpperCase()), eq(anonymousSessions.secretHash, secretHash)))
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    const room = await this.loadById(row.roomId);
    return room ? { room, playerId: row.playerId } : null;
  }

  private async touch(roomId: string, status?: "lobby" | "playing" | "finished") {
    await this.db
      .update(rooms)
      .set({ updatedAt: new Date(), expiresAt: expiry(), ...(status ? { status } : {}) })
      .where(eq(rooms.id, roomId));
  }

  async selectTeam(code: string, playerId: string, team: Team) {
    const room = await this.getRoom(code);
    if (!room) throw new GameRuleError("Комната не найдена");
    assertLobby(room);
    if (room.players.some((player) => player.id !== playerId && player.team === team))
      throw new GameRuleError("Эту команду уже выбрали");
    await this.db
      .update(roomPlayers)
      .set({ team, ready: false })
      .where(and(eq(roomPlayers.roomId, room.id), eq(roomPlayers.id, playerId)));
    await this.touch(room.id);
    return (await this.loadById(room.id)) as RoomAggregate;
  }

  async setMode(code: string, playerId: string, mode: GameMode) {
    const room = await this.getRoom(code);
    if (!room) throw new GameRuleError("Комната не найдена");
    assertLobby(room);
    const host = room.players.find((item) => item.id === playerId);
    if (!host?.isHost) throw new GameRuleError("Режим выбирает создатель комнаты");
    await this.db.transaction(async (tx) => {
      await tx
        .update(rooms)
        .set({ mode, updatedAt: new Date(), expiresAt: expiry() })
        .where(eq(rooms.id, room.id));
      await tx.update(roomPlayers).set({ ready: false }).where(eq(roomPlayers.roomId, room.id));
    });
    return (await this.loadById(room.id)) as RoomAggregate;
  }

  async setReady(code: string, playerId: string, ready: boolean) {
    const room = await this.getRoom(code);
    const player = room?.players.find((item) => item.id === playerId);
    if (!room || !player) throw new GameRuleError("Игрок не найден");
    assertLobby(room);
    if (!player.team) throw new GameRuleError("Сначала выберите команду");
    await this.db.update(roomPlayers).set({ ready }).where(eq(roomPlayers.id, playerId));
    await this.touch(room.id);
    return (await this.loadById(room.id)) as RoomAggregate;
  }

  async startGame(code: string, playerId: string) {
    const room = await this.getRoom(code);
    if (!room) throw new GameRuleError("Комната не найдена");
    assertLobby(room);
    const host = room.players.find((player) => player.id === playerId);
    if (!host?.isHost) throw new GameRuleError("Начать гонку может только создатель комнаты");
    if (room.players.length < 2) throw new GameRuleError("Нужны как минимум два игрока");
    if (room.players.some((player) => !player.ready || !player.team))
      throw new GameRuleError("Все игроки должны выбрать команду и подтвердить готовность");
    const state = createGame(
      room.players.map((player) => ({
        id: player.id,
        nickname: player.nickname,
        team: player.team as Team,
        isHost: player.isHost,
      })),
      room.mode,
    );
    await this.db.transaction(async (tx) => {
      await tx.insert(games).values({ roomId: room.id, state, revision: state.revision });
      await tx
        .update(rooms)
        .set({ status: "playing", updatedAt: new Date(), expiresAt: expiry() })
        .where(eq(rooms.id, room.id));
    });
    return (await this.loadById(room.id)) as RoomAggregate;
  }

  private async mutateGame(
    code: string,
    actionId: string,
    apply: (state: EngineGameState) => ApplyResult,
  ) {
    const room = await this.getRoom(code);
    if (!room) throw new GameRuleError("Комната не найдена");
    const result = await this.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(games)
        .where(eq(games.roomId, room.id))
        .for("update")
        .limit(1);
      const row = rows[0];
      if (!row) throw new GameRuleError("Партия ещё не началась");
      const applied = apply(row.state as EngineGameState);
      if (!applied.duplicate) {
        await tx
          .update(games)
          .set({ state: applied.state, revision: applied.state.revision, updatedAt: new Date() })
          .where(eq(games.id, row.id));
        await tx.insert(gameEvents).values({
          gameId: row.id,
          actionId,
          revision: applied.state.revision,
          payload: applied.events,
        });
        await tx
          .update(rooms)
          .set({ status: applied.state.status, updatedAt: new Date(), expiresAt: expiry() })
          .where(eq(rooms.id, room.id));
      }
      return applied;
    });
    const aggregate = await this.loadById(room.id);
    if (!aggregate) throw new Error("Комната исчезла после хода");
    return { room: aggregate, events: result.events, duplicate: result.duplicate };
  }

  async gameAction(code: string, playerId: string, command: GameActionCommand) {
    return this.mutateGame(code, command.actionId, (state) =>
      applyGameAction(state, playerId, command),
    );
  }
  async selectRoster(code: string, playerId: string, command: SelectRosterCommand) {
    return this.mutateGame(code, command.actionId, (state) =>
      selectRoster(state, playerId, command),
    );
  }
  async continueGame(code: string, playerId: string, actionId: string, expectedRevision: number) {
    return this.mutateGame(code, actionId, (state) =>
      continueCircuit(state, playerId, actionId, expectedRevision),
    );
  }

  async cleanup() {
    await this.db.delete(rooms).where(lt(rooms.expiresAt, new Date()));
  }

  async close() {
    await this.client.end();
  }
}

export function createStore(databaseUrl?: string): Store {
  return databaseUrl ? new PostgresStore(databaseUrl) : new MemoryStore();
}

export function newSessionSecret(): string {
  return randomBytes(32).toString("base64url");
}
