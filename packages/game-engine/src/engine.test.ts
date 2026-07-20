import { describe, expect, it } from "vitest";
import {
  applyGameAction,
  continueCircuit,
  createGame,
  createTeamDeck,
  getLegalPlacements,
  resolveRaceTick,
  selectRoster,
} from "./index";

const participants = [
  {
    id: "00000000-0000-4000-8000-000000000001",
    nickname: "Анна",
    team: "prima" as const,
    isHost: true,
  },
  {
    id: "00000000-0000-4000-8000-000000000002",
    nickname: "Борис",
    team: "neva" as const,
    isHost: false,
  },
];
const fixed = () => 0;
function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Test fixture is missing");
  return value;
}

describe("rules v4", () => {
  it("creates circuit and marathon in their correct phases", () => {
    const circuit = createGame(participants, "circuit", fixed);
    const marathon = createGame(participants, "marathon", fixed);
    expect(circuit.phase).toBe("placement");
    expect(circuit.players[0]?.hand).toHaveLength(3);
    expect(marathon.phase).toBe("rosterSelection");
    expect(marathon.players[0]?.rosterOptions).toHaveLength(9);
  });

  it("never offers the head of a non-empty peloton as a placement", () => {
    const peloton = [
      createTeamDeck("neva")[0] as NonNullable<ReturnType<typeof createTeamDeck>[number]>,
    ];
    for (const role of ["sprinter", "allRounder", "marathoner"] as const) {
      expect(
        getLegalPlacements(peloton, "prima", role).some(
          (p) => p.targetCardId === peloton[0]?.id && p.side === "before",
        ),
      ).toBe(false);
    }
  });

  it("moves a faster enemy rider forward and lowers endurance speeds", () => {
    const state = createGame(participants, "circuit", fixed);
    const slow = must(createTeamDeck("prima").find((c) => c.role === "marathoner"));
    const fast = must(createTeamDeck("neva").find((c) => c.role === "sprinter"));
    state.peloton = [slow, fast];
    state.riderRuntime = {
      [slow.id]: { staminaUsed: 0, gelBonus: 0, speed: 1, sheltered: false },
      [fast.id]: { staminaUsed: 4, gelBonus: 0, speed: 3, sheltered: false },
    };
    const resolved = resolveRaceTick(state);
    expect(resolved.state.peloton.map((c) => c.id)).toEqual([fast.id, slow.id]);
    expect(resolved.state.riderRuntime[fast.id]?.speed).toBe(2);
    expect(resolved.event.type).toBe("tick.resolved");
  });

  it("shelters a sprinter behind its marathoner", () => {
    const state = createGame(participants, "circuit", fixed);
    const deck = createTeamDeck("prima");
    const marathoner = must(deck.find((c) => c.role === "marathoner"));
    const sprinter = must(deck.find((c) => c.role === "sprinter"));
    state.peloton = [marathoner, sprinter];
    state.riderRuntime = {
      [marathoner.id]: { staminaUsed: 0, gelBonus: 0, speed: 1, sheltered: false },
      [sprinter.id]: { staminaUsed: 4, gelBonus: 0, speed: 3, sheltered: false },
    };
    const resolved = resolveRaceTick(state).state;
    expect(resolved.riderRuntime[sprinter.id]).toMatchObject({
      staminaUsed: 4,
      speed: 1,
      sheltered: true,
    });
  });

  it("closes a gap when the trailing group is faster", () => {
    const state = createGame(participants, "circuit", fixed);
    const slow = must(createTeamDeck("prima").find((c) => c.role === "marathoner"));
    const fast = must(createTeamDeck("neva").find((c) => c.role === "sprinter"));
    state.peloton = [slow, fast];
    state.gapsAfter = [slow.id];
    state.riderRuntime = {
      [slow.id]: { staminaUsed: 0, gelBonus: 0, speed: 1, sheltered: false },
      [fast.id]: { staminaUsed: 0, gelBonus: 0, speed: 3, sheltered: false },
    };
    const resolved = resolveRaceTick(state);
    expect(resolved.state.gapsAfter).toEqual([]);
    expect(resolved.state.peloton[0]?.id).toBe(fast.id);
  });

  it("keeps a marathon roster private until six unique riders are selected", () => {
    const state = createGame(participants, "marathon", fixed);
    const first = must(state.players[0]);
    const result = selectRoster(state, first.id, {
      actionId: "10000000-0000-4000-8000-000000000001",
      expectedRevision: 0,
      cardIds: first.rosterOptions.slice(0, 6).map((c) => c.id),
    });
    expect(result.state.players[0]?.rosterReady).toBe(true);
    expect(result.state.phase).toBe("rosterSelection");
  });

  it("accepts a placement plus pass as one circuit action", () => {
    const state = createGame(participants, "circuit", fixed);
    const player = must(state.players.find((p) => p.id === state.turnPlayerId));
    const card = must(player.hand[0]);
    const result = applyGameAction(state, player.id, {
      actionId: "20000000-0000-4000-8000-000000000001",
      expectedRevision: 0,
      placement: { cardId: card.id, position: { targetCardId: null, side: "after" } },
      tactic: { type: "pass" },
    });
    expect(result.state.peloton).toHaveLength(1);
    expect(result.state.revision).toBe(1);
  });

  it("plays two complete circuit rounds and totals both podiums", () => {
    let state = createGame(participants, "circuit", fixed);
    let counter = 1;
    const playRound = () => {
      while (state.phase === "placement" || state.phase === "racing") {
        const player = must(state.players.find((item) => item.id === state.turnPlayerId));
        const card = player.hand[0];
        const placement = card
          ? must(getLegalPlacements(state.peloton, card.team, card.role)[0])
          : undefined;
        state = applyGameAction(state, player.id, {
          actionId: `30000000-0000-4000-8000-${String(counter++).padStart(12, "0")}`,
          expectedRevision: state.revision,
          ...(card && placement ? { placement: { cardId: card.id, position: placement } } : {}),
          tactic: { type: "pass" },
        }).state;
      }
    };
    playRound();
    expect(state.phase).toBe("roundResult");
    state = continueCircuit(
      state,
      participants[0]?.id ?? "",
      "40000000-0000-4000-8000-000000000001",
      state.revision,
      fixed,
    ).state;
    playRound();
    expect(state.status).toBe("finished");
    expect(state.result?.rounds).toHaveLength(2);
    expect(Object.values(state.result?.scores ?? {}).reduce((sum, points) => sum + points, 0)).toBe(
      18,
    );
  });

  it("plays a marathon from private rosters through ten racing ticks", () => {
    let state = createGame(participants, "marathon", fixed);
    let counter = 1;
    for (const participant of participants) {
      const player = must(state.players.find((item) => item.id === participant.id));
      state = selectRoster(state, player.id, {
        actionId: `50000000-0000-4000-8000-${String(counter++).padStart(12, "0")}`,
        expectedRevision: state.revision,
        cardIds: player.rosterOptions.slice(0, 6).map((card) => card.id),
      }).state;
    }
    expect(state.phase).toBe("placement");
    while (state.phase === "placement" || state.phase === "racing") {
      const player = must(state.players.find((item) => item.id === state.turnPlayerId));
      const card = state.phase === "placement" ? must(player.hand[0]) : undefined;
      const placement = card
        ? must(getLegalPlacements(state.peloton, card.team, card.role)[0])
        : undefined;
      state = applyGameAction(state, player.id, {
        actionId: `60000000-0000-4000-8000-${String(counter++).padStart(12, "0")}`,
        expectedRevision: state.revision,
        ...(card && placement ? { placement: { cardId: card.id, position: placement } } : {}),
        ...(state.mode === "circuit" || state.phase === "racing"
          ? { tactic: { type: "pass" as const } }
          : {}),
      }).state;
    }
    expect(state.status).toBe("finished");
    expect(state.tick).toBe(10);
    expect(state.result?.rounds).toHaveLength(1);
  });
});
