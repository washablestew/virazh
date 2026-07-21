import { randomUUID } from "node:crypto";
import { getLegalPlacements } from "@virazh/game-engine";
import { isEventCard } from "@virazh/protocol";
import { describe, expect, it } from "vitest";
import { PostgresStore } from "./store";

const databaseUrl = process.env.TEST_DATABASE_URL;
const postgresSuite = databaseUrl ? describe : describe.skip;

postgresSuite("PostgreSQL store", () => {
  it("восстанавливает партию и идемпотентно принимает повтор хода", async () => {
    if (!databaseUrl) return;
    const firstSecret = randomUUID().replaceAll("-", "").padEnd(64, "a");
    const secondSecret = randomUUID().replaceAll("-", "").padEnd(64, "b");
    const initialStore = new PostgresStore(databaseUrl);

    const created = await initialStore.createRoom(firstSecret, "Анна");
    const joined = await initialStore.joinRoom(created.room.code, secondSecret, "Борис");
    await initialStore.selectTeam(created.room.code, created.playerId, "neva");
    await initialStore.selectTeam(created.room.code, joined.playerId, "luch");
    await initialStore.setReady(created.room.code, created.playerId, true);
    await initialStore.setReady(created.room.code, joined.playerId, true);
    const started = await initialStore.startGame(created.room.code, created.playerId);
    expect(started.game?.players).toHaveLength(2);
    await initialStore.close();

    const restoredStore = new PostgresStore(databaseUrl);
    const restored = await restoredStore.findMembership(created.room.code, firstSecret);
    expect(restored?.room.game?.revision).toBe(0);
    const game = restored?.room.game;
    if (!game?.turnPlayerId) throw new Error("Партия не восстановлена");
    const current = game.players.find((player) => player.id === game.turnPlayerId);
    const card = current?.hand[0];
    if (!current || !card || isEventCard(card))
      throw new Error("Нет карты гонщика для тестового хода");
    const placement = getLegalPlacements(game.peloton, card.team, card.role)[0];
    if (!placement) throw new Error("Нет допустимой позиции");
    const command = {
      kind: "circuit.play-rider" as const,
      actionId: randomUUID(),
      expectedRevision: 0,
      cardId: card.id,
      position: placement,
    };

    const accepted = await restoredStore.gameAction(created.room.code, current.id, command);
    expect(accepted.room.game?.revision).toBe(1);
    const duplicate = await restoredStore.gameAction(created.room.code, current.id, command);
    expect(duplicate.duplicate).toBe(true);
    expect(duplicate.room.game?.revision).toBe(1);
    await restoredStore.close();
  });
});
