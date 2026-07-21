import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import { GameRuleError, publicPlayer } from "@virazh/game-engine";
import {
  type ClientToServerEvents,
  CURRENT_RULES_VERSION,
  type GameView,
  gameCommandSchema,
  gameModeSchema,
  type RoomSnapshot,
  type ServerToClientEvents,
  selectRosterCommandSchema,
  teamSchema,
} from "@virazh/protocol";
import { parse as parseCookie } from "cookie";
import Fastify, { type FastifyReply } from "fastify";
import { Server } from "socket.io";
import { z } from "zod";
import { createStore, newSessionSecret, type RoomAggregate, type Store } from "./store.js";

const nicknameSchema = z.object({ nickname: z.string().trim().min(2).max(20) });
const joinSchema = nicknameSchema.extend({ code: z.string().trim().length(6).optional() });
const SESSION_COOKIE = "virazh_session";

export interface AppOptions {
  databaseUrl?: string;
  publicOrigin?: string;
  store?: Store;
  logger?: boolean;
}

function hashSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

function errorMessage(error: unknown): string {
  if (error instanceof z.ZodError) return error.issues[0]?.message ?? "Некорректные данные";
  if (error instanceof GameRuleError) return error.message;
  return "Внутренняя ошибка сервера";
}

function toSnapshot(room: RoomAggregate, playerId: string): RoomSnapshot {
  if (room.game) {
    if (room.game.rulesVersion !== CURRENT_RULES_VERSION) {
      throw new GameRuleError("Эта комната создана в старой версии правил. Создайте новую комнату");
    }
    const you = room.game.players.find((player) => player.id === playerId);
    if (!you) throw new GameRuleError("Игрок не участвует в этой партии");
    const game: GameView = {
      rulesVersion: room.game.rulesVersion,
      status: room.game.status,
      mode: room.game.mode,
      phase: room.game.phase,
      revision: room.game.revision,
      turnPlayerId: room.game.turnPlayerId,
      turnNumber: room.game.turnNumber,
      round: room.game.round,
      tick: room.game.tick,
      players: room.game.players.map(publicPlayer),
      you: {
        ...publicPlayer(you),
        hand: you.hand,
        eventHand: you.eventHand,
        rosterOptions: room.game.phase === "rosterSelection" ? you.rosterOptions : [],
      },
      peloton: room.game.peloton,
      riderRuntime: room.game.riderRuntime,
      gapsAfter: room.game.gapsAfter,
      result: room.game.result,
      discardCount: room.game.discard.length,
      eventFeed: room.game.eventFeed,
      cumulativeScores: room.game.cumulativeScores,
      swapUsedThisTurn: room.game.swapUsedThisTurn,
      sprintFormations: room.game.sprintFormations,
    };
    return { code: room.code, game, updatedAt: room.updatedAt };
  }

  const you = room.players.find((player) => player.id === playerId);
  if (!you) throw new GameRuleError("Игрок не найден в комнате");
  const players = room.players.map((player) => ({
    id: player.id,
    nickname: player.nickname,
    team: player.team,
    ready: player.ready,
    connected: player.connected,
    handCount: 0,
    deckCount: 0,
    eventCount: 0,
    rosterReady: false,
    placedCount: 0,
    isHost: player.isHost,
  }));
  const publicYou = players.find((player) => player.id === playerId);
  if (!publicYou) throw new GameRuleError("Игрок не найден в комнате");
  return {
    code: room.code,
    updatedAt: room.updatedAt,
    game: {
      rulesVersion: CURRENT_RULES_VERSION,
      status: "lobby",
      mode: room.mode,
      phase: "lobby",
      revision: 0,
      turnPlayerId: null,
      turnNumber: 0,
      round: 1,
      tick: 0,
      players,
      you: { ...publicYou, hand: [], eventHand: [], rosterOptions: [] },
      peloton: [],
      riderRuntime: {},
      gapsAfter: [],
      result: null,
      discardCount: 0,
      eventFeed: [],
      cumulativeScores: { prima: 0, neva: 0, raketa: 0, luch: 0, voshod: 0 },
      swapUsedThisTurn: false,
      sprintFormations: [],
    },
  };
}

export async function buildApp(options: AppOptions = {}) {
  const app = Fastify({ logger: options.logger ?? false });
  const store = options.store ?? createStore(options.databaseUrl);
  const allowedOrigin = options.publicOrigin;

  await app.register(cookie);
  await app.register(cors, {
    origin: allowedOrigin ?? /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/,
    credentials: true,
  });

  const io = new Server<ClientToServerEvents, ServerToClientEvents>(app.server, {
    cors: {
      origin: allowedOrigin ?? /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/,
      credentials: true,
    },
    connectionStateRecovery: { maxDisconnectionDuration: 2 * 60 * 1000, skipMiddlewares: false },
  });

  const setSessionCookie = (reply: FastifyReply, secret: string) => {
    reply.setCookie(SESSION_COOKIE, secret, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 30 * 24 * 60 * 60,
    });
  };

  app.get("/health", async () => ({
    status: "ok",
    storage: options.databaseUrl ? "postgres" : "memory",
  }));

  app.post("/api/rooms", async (request, reply) => {
    try {
      const { nickname } = nicknameSchema.parse(request.body);
      const secret = request.cookies[SESSION_COOKIE] ?? newSessionSecret();
      const created = await store.createRoom(hashSecret(secret), nickname);
      setSessionCookie(reply, secret);
      return reply.code(201).send({ code: created.room.code });
    } catch (error) {
      request.log.error(error);
      return reply
        .code(error instanceof GameRuleError || error instanceof z.ZodError ? 400 : 500)
        .send({ message: errorMessage(error) });
    }
  });

  app.post("/api/rooms/:code/join", async (request, reply) => {
    try {
      const params = z.object({ code: z.string().length(6) }).parse(request.params);
      const { nickname } = joinSchema.parse(request.body);
      const secret = request.cookies[SESSION_COOKIE] ?? newSessionSecret();
      const joined = await store.joinRoom(params.code, hashSecret(secret), nickname);
      setSessionCookie(reply, secret);
      return reply.send({ code: joined.room.code });
    } catch (error) {
      request.log.error(error);
      return reply
        .code(error instanceof GameRuleError || error instanceof z.ZodError ? 400 : 500)
        .send({ message: errorMessage(error) });
    }
  });

  io.use(async (socket, next) => {
    try {
      const origin = socket.handshake.headers.origin;
      if (allowedOrigin && origin && origin !== allowedOrigin)
        throw new Error("Недопустимый Origin");
      const secret = parseCookie(socket.handshake.headers.cookie ?? "")[SESSION_COOKIE];
      if (!secret) throw new Error("Сначала войдите в комнату");
      socket.data.secretHash = hashSecret(secret);
      next();
    } catch (error) {
      next(error instanceof Error ? error : new Error("Ошибка авторизации"));
    }
  });

  async function emitSnapshots(code: string, room?: RoomAggregate) {
    const aggregate = room ?? (await store.getRoom(code));
    if (!aggregate) return;
    const sockets = await io.in(`room:${code}`).fetchSockets();
    await Promise.all(
      sockets.map(async (socket) => {
        const playerId = socket.data.playerId as string | undefined;
        if (playerId) socket.emit("room:snapshot", toSnapshot(aggregate, playerId));
      }),
    );
  }

  io.on("connection", (socket) => {
    socket.on("room:subscribe", async ({ code }) => {
      try {
        const normalized = code.toUpperCase();
        const membership = await store.findMembership(normalized, socket.data.secretHash as string);
        if (!membership) throw new GameRuleError("Сессия игрока для этой комнаты не найдена");
        if (socket.data.code) await socket.leave(`room:${socket.data.code as string}`);
        socket.data.code = normalized;
        socket.data.playerId = membership.playerId;
        await socket.join(`room:${normalized}`);
        socket.emit("room:snapshot", toSnapshot(membership.room, membership.playerId));
      } catch (error) {
        socket.emit("command:rejected", { message: errorMessage(error) });
      }
    });

    socket.on("lobby:select-team", async (payload) => {
      try {
        const team = teamSchema.parse(payload.team);
        const code = socket.data.code as string;
        const room = await store.selectTeam(code, socket.data.playerId as string, team);
        await emitSnapshots(code, room);
      } catch (error) {
        socket.emit("command:rejected", { message: errorMessage(error) });
      }
    });

    socket.on("lobby:set-mode", async (payload) => {
      try {
        const mode = gameModeSchema.parse(payload.mode);
        const code = socket.data.code as string;
        const room = await store.setMode(code, socket.data.playerId as string, mode);
        await emitSnapshots(code, room);
      } catch (error) {
        socket.emit("command:rejected", { message: errorMessage(error) });
      }
    });

    socket.on("lobby:set-ready", async ({ ready }) => {
      try {
        const code = socket.data.code as string;
        const room = await store.setReady(
          code,
          socket.data.playerId as string,
          z.boolean().parse(ready),
        );
        await emitSnapshots(code, room);
      } catch (error) {
        socket.emit("command:rejected", { message: errorMessage(error) });
      }
    });

    socket.on("game:start", async () => {
      try {
        const code = socket.data.code as string;
        const room = await store.startGame(code, socket.data.playerId as string);
        await emitSnapshots(code, room);
      } catch (error) {
        socket.emit("command:rejected", { message: errorMessage(error) });
      }
    });

    const publishResult = async (
      code: string,
      actionId: string,
      result: Awaited<ReturnType<Store["gameAction"]>>,
    ) => {
      socket.emit("command:accepted", { actionId, revision: result.room.game?.revision ?? 0 });
      for (const event of result.events) io.to(`room:${code}`).emit("game:event", event);
      await emitSnapshots(code, result.room);
    };

    socket.on("game:action", async (payload) => {
      try {
        const command = gameCommandSchema.parse(payload);
        const code = socket.data.code as string;
        await publishResult(
          code,
          command.actionId,
          await store.gameAction(code, socket.data.playerId as string, command),
        );
      } catch (error) {
        socket.emit("command:rejected", {
          actionId: payload?.actionId,
          message: errorMessage(error),
        });
      }
    });

    socket.on("game:select-roster", async (payload) => {
      try {
        const command = selectRosterCommandSchema.parse(payload);
        const code = socket.data.code as string;
        await publishResult(
          code,
          command.actionId,
          await store.selectRoster(code, socket.data.playerId as string, command),
        );
      } catch (error) {
        socket.emit("command:rejected", {
          actionId: payload?.actionId,
          message: errorMessage(error),
        });
      }
    });

    socket.on("game:continue", async (payload) => {
      try {
        const parsed = z
          .object({ actionId: z.string().uuid(), expectedRevision: z.number().int().nonnegative() })
          .parse(payload);
        const code = socket.data.code as string;
        await publishResult(
          code,
          parsed.actionId,
          await store.continueGame(
            code,
            socket.data.playerId as string,
            parsed.actionId,
            parsed.expectedRevision,
          ),
        );
      } catch (error) {
        socket.emit("command:rejected", {
          actionId: payload?.actionId,
          message: errorMessage(error),
        });
      }
    });
  });

  const currentDir = dirname(fileURLToPath(import.meta.url));
  const webDist = join(currentDir, "../../web/dist");
  if (existsSync(webDist)) {
    await app.register(fastifyStatic, { root: webDist, wildcard: false });
    app.setNotFoundHandler((request, reply) => {
      if (request.raw.url?.startsWith("/api/") || request.raw.url === "/health")
        return reply.code(404).send({ message: "Не найдено" });
      return reply.sendFile("index.html");
    });
  }

  const cleanupTimer = setInterval(() => void store.cleanup(), 60 * 60 * 1000);
  cleanupTimer.unref();
  app.addHook("onClose", async () => {
    clearInterval(cleanupTimer);
    await store.close();
  });

  return { app, io, store };
}
