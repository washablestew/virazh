import { randomUUID } from "node:crypto";
import type { Card, EventCard, HandCard, PlayCardCommand } from "@virazh/protocol";
import { describe, expect, it } from "vitest";
import {
  applyPlayCard,
  calculateResult,
  createGame,
  createTeamDeck,
  type EngineGameState,
  getLegalPlacements,
} from "./index";

const ids = [randomUUID(), randomUUID()];

function gameWith(peloton: Card[], hand: HandCard[]): EngineGameState {
  return {
    rulesVersion: 3,
    status: "playing",
    revision: 2,
    turnPlayerId: ids[0] ?? null,
    turnNumber: 3,
    players: [
      {
        id: ids[0] as string,
        nickname: "Анна",
        team: "neva",
        isHost: true,
        connected: true,
        ready: true,
        hand,
        deck: [],
      },
      {
        id: ids[1] as string,
        nickname: "Борис",
        team: "luch",
        isHost: false,
        connected: true,
        ready: true,
        hand: [createTeamDeck("luch")[0] as Card],
        deck: [],
      },
    ],
    peloton,
    result: null,
    discard: [],
    acceptedActionIds: [],
  };
}

function command(
  cardId: string,
  targetCardId: string | null,
  side: "before" | "after",
): PlayCardCommand {
  return { actionId: randomUUID(), expectedRevision: 2, cardId, placement: { targetCardId, side } };
}

describe("game engine", () => {
  it("создаёт равные колоды и выбирает первого игрока", () => {
    const game = createGame(
      [
        { id: ids[0] as string, nickname: "Анна", team: "neva", isHost: true },
        { id: ids[1] as string, nickname: "Борис", team: "luch", isHost: false },
      ],
      () => 0,
    );
    expect(
      game.players.every((player) => player.hand.length === 3 && player.deck.length === 8),
    ).toBe(true);
    expect(
      new Set(
        game.players.flatMap((player) => [...player.hand, ...player.deck]).map((card) => card.id),
      ).size,
    ).toBe(22);
    expect(game.rulesVersion).toBe(3);
    expect(game.players.flatMap((player) => player.hand).every((card) => !("type" in card))).toBe(
      true,
    );
  });

  it("разрешает универсалу любой разрыв, а марафонцу только позиции за своими", () => {
    const peloton = [createTeamDeck("neva")[0] as Card, createTeamDeck("luch")[0] as Card];
    expect(getLegalPlacements(peloton, "neva", "allRounder")).toHaveLength(3);
    expect(getLegalPlacements(peloton, "neva", "marathoner")).toHaveLength(1);
  });

  it("перемещает соседних спринтеров в голову", () => {
    const neva = createTeamDeck("neva").filter((card) => card.role === "sprinter");
    const peloton = [createTeamDeck("luch")[0] as Card, neva[0] as Card];
    const state = gameWith(peloton, [neva[1] as Card]);
    const result = applyPlayCard(
      state,
      ids[0] as string,
      command((neva[1] as Card).id, (neva[0] as Card).id, "after"),
    );
    expect(result.state.peloton.slice(0, 2).map((card) => card.team)).toEqual(["neva", "neva"]);
    expect(result.events.some((event) => event.type === "sprinters.attacked")).toBe(true);
  });

  it("связка спринтер-марафонец догоняет ближайшего своего гонщика без каскада", () => {
    const deck = createTeamDeck("neva");
    const sprinters = deck.filter((card) => card.role === "sprinter");
    const marathoner = deck.find((card) => card.role === "marathoner") as Card;
    const blocker = createTeamDeck("luch")[0] as Card;
    const state = gameWith([sprinters[0] as Card, blocker, sprinters[1] as Card], [marathoner]);
    const result = applyPlayCard(
      state,
      ids[0] as string,
      command(marathoner.id, (sprinters[1] as Card).id, "after"),
    );
    expect(result.state.peloton.slice(0, 3).map((card) => card.team)).toEqual([
      "neva",
      "neva",
      "neva",
    ]);
    expect(result.events.filter((event) => event.type === "pair.chased")).toHaveLength(1);
    expect(result.events.filter((event) => event.type === "sprinters.attacked")).toHaveLength(0);
  });

  it("без своего гонщика впереди связка обгоняет одного гонщика", () => {
    const sprinter = createTeamDeck("neva")[0] as Card;
    const marathoner = createTeamDeck("neva").find((card) => card.role === "marathoner") as Card;
    const rival = createTeamDeck("luch")[0] as Card;
    const result = applyPlayCard(
      gameWith([rival, sprinter], [marathoner]),
      ids[0] as string,
      command(marathoner.id, sprinter.id, "after"),
    );
    expect(result.state.peloton.map((card) => card.id)).toEqual([
      sprinter.id,
      marathoner.id,
      rival.id,
    ]);
    expect(result.events).toContainEqual({
      type: "pair.chased",
      cardIds: [sprinter.id, marathoner.id],
      reason: "advance",
      targetCardId: null,
    });
  });

  it("не двигает связку, если спринтер уже находится в голове", () => {
    const sprinter = createTeamDeck("neva")[0] as Card;
    const marathoner = createTeamDeck("neva").find((card) => card.role === "marathoner") as Card;
    const result = applyPlayCard(
      gameWith([sprinter], [marathoner]),
      ids[0] as string,
      command(marathoner.id, sprinter.id, "after"),
    );
    expect(result.state.peloton.map((card) => card.id)).toEqual([sprinter.id, marathoner.id]);
    expect(result.events.some((event) => event.type === "pair.chased")).toBe(false);
  });

  it("обгоняет одного универсала по пути к своей группе", () => {
    const neva = createTeamDeck("neva");
    const teammate = neva[1] as Card;
    const sprinter = neva[0] as Card;
    const marathoner = neva.find((card) => card.role === "marathoner") as Card;
    const allRounder = createTeamDeck("luch").find((card) => card.role === "allRounder") as Card;
    const result = applyPlayCard(
      gameWith([teammate, allRounder, sprinter], [marathoner]),
      ids[0] as string,
      command(marathoner.id, sprinter.id, "after"),
    );
    expect(result.state.peloton.map((card) => card.id)).toEqual([
      teammate.id,
      sprinter.id,
      marathoner.id,
      allRounder.id,
    ]);
  });

  it("встраивается между двумя универсалами и не обгоняет переднего", () => {
    const neva = createTeamDeck("neva");
    const teammate = neva[1] as Card;
    const sprinter = neva[0] as Card;
    const marathoner = neva.find((card) => card.role === "marathoner") as Card;
    const allRounders = createTeamDeck("luch").filter((card) => card.role === "allRounder");
    const front = allRounders[0] as Card;
    const rear = allRounders[1] as Card;
    const result = applyPlayCard(
      gameWith([teammate, front, rear, sprinter], [marathoner]),
      ids[0] as string,
      command(marathoner.id, sprinter.id, "after"),
    );
    expect(result.state.peloton.map((card) => card.id)).toEqual([
      teammate.id,
      front.id,
      sprinter.id,
      marathoner.id,
      rear.id,
    ]);
    expect(result.events).toContainEqual({
      type: "pair.chased",
      cardIds: [sprinter.id, marathoner.id],
      reason: "all-rounder-barrier",
      targetCardId: teammate.id,
      barrierCardIds: [front.id, rear.id],
    });
  });

  it("отклоняет устаревший ход и повторно принимает уже записанный actionId без изменений", () => {
    const card = createTeamDeck("neva")[0] as Card;
    const state = gameWith([], [card]);
    expect(() =>
      applyPlayCard(state, ids[0] as string, {
        ...command(card.id, null, "after"),
        expectedRevision: 1,
      }),
    ).toThrow(/устарело/);
    const actionId = randomUUID();
    const duplicate = applyPlayCard({ ...state, acceptedActionIds: [actionId] }, ids[0] as string, {
      actionId,
      expectedRevision: 2,
      cardId: card.id,
      placement: { targetCardId: null, side: "after" },
    });
    expect(duplicate.duplicate).toBe(true);
    expect(duplicate.state).toBe(
      state.acceptedActionIds.includes(actionId) ? state : duplicate.state,
    );
  });

  it("считает подиум 5–3–1 и абсолютную победу", () => {
    const neva = createTeamDeck("neva");
    const absolute = calculateResult(neva);
    expect(absolute.scores.neva).toBe(9);
    expect(absolute.absoluteVictory).toBe(true);
    const mixed = calculateResult([
      neva[0] as Card,
      createTeamDeck("luch")[0] as Card,
      neva[1] as Card,
    ]);
    expect(mixed.scores.neva).toBe(6);
    expect(mixed.winner).toBe("neva");
  });

  it.each([
    ["injury", ["neva", "neva"]],
    ["breakdown", ["neva", "neva", "luch"]],
    ["fatigue", ["neva", "neva", "luch"]],
  ] as const)("применяет событие %s к выбранному гонщику", (event, expectedTeams) => {
    const target = createTeamDeck("luch")[0] as Card;
    const peloton = [target, createTeamDeck("neva")[0] as Card, createTeamDeck("neva")[1] as Card];
    const eventCard: EventCard = { id: `event-${event}`, type: "event", event };
    const state = gameWith(peloton, [eventCard]);
    const result = applyPlayCard(state, ids[0] as string, {
      actionId: randomUUID(),
      expectedRevision: 2,
      cardId: eventCard.id,
      targetCardId: target.id,
    });
    expect(result.state.peloton.map((card) => card.team)).toEqual(expectedTeams);
    expect(result.state.discard).toEqual([eventCard]);
    expect(result.events.some((item) => item.type === "event.played")).toBe(true);
  });

  it("не разрешает сыграть событие без существующей цели", () => {
    const eventCard: EventCard = { id: "event-injury", type: "event", event: "injury" };
    expect(() =>
      applyPlayCard(gameWith([], [eventCard]), ids[0] as string, {
        actionId: randomUUID(),
        expectedRevision: 2,
        cardId: eventCard.id,
        targetCardId: "missing",
      }),
    ).toThrow(/Выберите гонщика/);
  });
});
