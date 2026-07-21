import { isEventCard } from "@virazh/protocol";
import { describe, expect, it } from "vitest";
import {
  applyGameAction,
  continueCircuit,
  createEventCards,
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

describe("rules v7", () => {
  it("creates circuit and marathon in their correct phases", () => {
    const circuit = createGame(participants, "circuit", fixed);
    const marathon = createGame(participants, "marathon", fixed);
    expect(circuit.phase).toBe("placement");
    expect(circuit.players[0]?.hand).toHaveLength(3);
    expect(circuit.players[0]?.deck).toHaveLength(9);
    expect(circuit.players[0]?.eventHand).toHaveLength(0);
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

  it("places a circuit all-rounder only behind its own rider while marathon stays unchanged", () => {
    const prima = must(createTeamDeck("prima").find((card) => card.role === "sprinter"));
    const neva = must(createTeamDeck("neva").find((card) => card.role === "marathoner"));
    const peloton = [prima, neva];
    const circuit = getLegalPlacements(peloton, "prima", "allRounder");
    const marathon = getLegalPlacements(peloton, "prima", "allRounder", "marathon");
    expect(circuit).toEqual([{ targetCardId: prima.id, side: "after" }]);
    expect(marathon).toHaveLength(2);
  });

  it("keeps equal-speed challenger behind the headwind-penalized leader", () => {
    const state = createGame(participants, "circuit", fixed);
    const leader = must(createTeamDeck("prima").find((card) => card.role === "sprinter"));
    const challenger = must(createTeamDeck("neva").find((card) => card.role === "allRounder"));
    state.peloton = [leader, challenger];
    const resolved = resolveRaceTick(state).state;
    expect(resolved.peloton.map((card) => card.id)).toEqual([leader.id, challenger.id]);
    expect(resolved.riderRuntime[leader.id]?.speed).toBe(2);
  });

  it("resolves the screenshot lock by moving both teams' faster riders while preserving equal order", () => {
    const state = createGame(participants, "circuit", fixed);
    const prima = createTeamDeck("prima");
    const neva = createTeamDeck("neva");
    const redUniversal = must(
      prima.find((card) => card.role === "allRounder" && card.number === 1),
    );
    const secondRedUniversal = must(
      prima.find((card) => card.role === "allRounder" && card.number === 2),
    );
    const redMarathoner = must(prima.find((card) => card.role === "marathoner"));
    const shelteredRedSprinter = must(
      prima.find((card) => card.role === "sprinter" && card.number === 1),
    );
    const redSprinter = must(prima.find((card) => card.role === "sprinter" && card.number === 2));
    const blueSprinter = must(neva.find((card) => card.role === "sprinter"));
    const blueMarathoner = must(neva.find((card) => card.role === "marathoner"));
    const blueUniversal = must(neva.find((card) => card.role === "allRounder"));
    state.peloton = [
      redUniversal,
      redMarathoner,
      shelteredRedSprinter,
      secondRedUniversal,
      redSprinter,
      blueSprinter,
      blueMarathoner,
      blueUniversal,
    ];
    state.riderRuntime = {
      [redUniversal.id]: { staminaUsed: 5, gelBonus: 0, speed: 1, sheltered: false },
      [redMarathoner.id]: { staminaUsed: 0, gelBonus: 0, speed: 1, sheltered: false },
      [shelteredRedSprinter.id]: {
        staminaUsed: 4,
        gelBonus: 0,
        speed: 1,
        sheltered: true,
      },
      [secondRedUniversal.id]: { staminaUsed: 5, gelBonus: 0, speed: 1, sheltered: false },
      [redSprinter.id]: { staminaUsed: 6, gelBonus: 1, speed: 2, sheltered: false },
      [blueSprinter.id]: { staminaUsed: 6, gelBonus: 0, speed: 1, sheltered: false },
      [blueMarathoner.id]: { staminaUsed: 0, gelBonus: 0, speed: 1, sheltered: false },
      [blueUniversal.id]: { staminaUsed: 3, gelBonus: 0, speed: 2, sheltered: false },
    };
    const resolved = resolveRaceTick(state);
    expect(resolved.state.peloton.slice(0, 2).map((card) => card.id)).toEqual([
      redSprinter.id,
      blueUniversal.id,
    ]);
    expect(resolved.event.type === "tick.resolved" && resolved.event.effectiveSpeeds).toMatchObject(
      {
        [redSprinter.id]: 2,
        [blueUniversal.id]: 2,
      },
    );
  });

  it("moves both riders of a fresh sprint pair to the head", () => {
    const state = createGame(participants, "circuit", fixed);
    const opponent = must(createTeamDeck("prima").find((card) => card.role === "sprinter"));
    const ownDeck = createTeamDeck("neva");
    const first = must(ownDeck.find((card) => card.role === "sprinter" && card.number === 1));
    const second = must(ownDeck.find((card) => card.role === "sprinter" && card.number === 2));
    const ownUniversal = must(ownDeck.find((card) => card.role === "allRounder"));
    state.peloton = [opponent, ownUniversal, first, second];
    state.riderRuntime[opponent.id] = {
      staminaUsed: 0,
      gelBonus: 1,
      speed: 4,
      sheltered: false,
    };
    const resolved = resolveRaceTick(state);
    expect(resolved.state.peloton.slice(0, 2).map((card) => card.id)).toEqual([
      first.id,
      second.id,
    ]);
    expect(resolved.state.sprintFormations[0]).toMatchObject({ type: "pair", status: "spent" });
    expect(resolved.state.riderRuntime[first.id]?.staminaUsed).toBe(2);
    expect(resolved.state.riderRuntime[second.id]?.staminaUsed).toBe(2);
    expect(
      resolved.event.type === "tick.resolved" &&
        resolved.event.formations.some((formation) => formation.type === "pair"),
    ).toBe(true);
  });

  it("launches a sprint pair when exactly one rider is exhausted", () => {
    const state = createGame(participants, "circuit", fixed);
    const opponent = must(createTeamDeck("prima").find((card) => card.role === "sprinter"));
    const own = createTeamDeck("neva")
      .filter((card) => card.role === "sprinter")
      .slice(0, 2);
    const first = must(own[0]);
    const second = must(own[1]);
    state.peloton = [opponent, first, second];
    state.riderRuntime = {
      [opponent.id]: { staminaUsed: 0, gelBonus: 1, speed: 4, sheltered: false },
      [first.id]: { staminaUsed: 6, gelBonus: 0, speed: 1, sheltered: false },
      [second.id]: { staminaUsed: 0, gelBonus: 0, speed: 3, sheltered: false },
    };
    const resolved = resolveRaceTick(state);
    expect(resolved.state.peloton.slice(0, 2).map((card) => card.id)).toEqual([
      first.id,
      second.id,
    ]);
    expect(resolved.state.riderRuntime[first.id]?.staminaUsed).toBe(6);
    expect(resolved.state.riderRuntime[second.id]?.staminaUsed).toBe(2);
    expect(
      resolved.event.type === "tick.resolved" &&
        resolved.event.formations.some((formation) => formation.type === "pair"),
    ).toBe(true);
  });

  it("does not launch a pair when both sprinters are exhausted", () => {
    const state = createGame(participants, "circuit", fixed);
    const opponent = must(createTeamDeck("prima").find((card) => card.role === "sprinter"));
    const pair = createTeamDeck("neva")
      .filter((card) => card.role === "sprinter")
      .slice(0, 2);
    state.peloton = [opponent, ...pair];
    state.riderRuntime = {
      [opponent.id]: { staminaUsed: 0, gelBonus: 1, speed: 4, sheltered: false },
      [must(pair[0]).id]: { staminaUsed: 6, gelBonus: 0, speed: 1, sheltered: false },
      [must(pair[1]).id]: { staminaUsed: 6, gelBonus: 0, speed: 1, sheltered: false },
    };
    const resolved = resolveRaceTick(state);
    expect(resolved.state.peloton[0]?.id).toBe(opponent.id);
    expect(resolved.state.sprintFormations).toEqual([]);
    expect(resolved.event.type === "tick.resolved" && resolved.event.formations).toEqual([]);
  });

  it.each(["breakdown", "fatigue"] as const)(
    "delays a pair created by %s until the following tick",
    (reason) => {
      let state = createGame(participants, "circuit", fixed);
      const opponent = must(createTeamDeck("prima").find((card) => card.role === "sprinter"));
      const pair = createTeamDeck("neva")
        .filter((card) => card.role === "sprinter")
        .slice(0, 2);
      const moved = must(pair[1]);
      state.peloton = [opponent, must(pair[0]), moved];
      state.riderRuntime[opponent.id] = {
        staminaUsed: 0,
        gelBonus: 1,
        speed: 4,
        sheltered: false,
      };
      state.pendingMovements = [{ cardId: moved.id, from: 0, to: 2, reason }];

      let resolved = resolveRaceTick(state);
      expect(resolved.event.type === "tick.resolved" && resolved.event.formations).toEqual([]);
      expect(resolved.state.peloton[0]?.id).toBe(opponent.id);
      expect(resolved.state.sprintFormations[0]).toMatchObject({ type: "pair", status: "ready" });

      state = resolved.state;
      resolved = resolveRaceTick(state);
      expect(resolved.state.peloton.slice(0, 2).map((card) => card.id)).toEqual(
        pair.map((card) => card.id),
      );
      expect(resolved.state.sprintFormations[0]).toMatchObject({ type: "pair", status: "spent" });
    },
  );

  it("keeps an attacked pair spent until it is split and assembled again", () => {
    let state = createGame(participants, "circuit", fixed);
    const opponent = must(createTeamDeck("prima").find((card) => card.role === "sprinter"));
    const neva = createTeamDeck("neva");
    const pair = neva.filter((card) => card.role === "sprinter").slice(0, 2);
    const universal = must(neva.find((card) => card.role === "allRounder"));
    state.peloton = [opponent, ...pair];
    state.riderRuntime[opponent.id] = {
      staminaUsed: 0,
      gelBonus: 1,
      speed: 4,
      sheltered: false,
    };
    state = resolveRaceTick(state).state;
    expect(state.sprintFormations[0]).toMatchObject({ type: "pair", status: "spent" });

    state.peloton = [...pair, universal, opponent];
    state.turnPlayerId = participants[1]?.id ?? "";
    state = applyGameAction(state, state.turnPlayerId, {
      kind: "circuit.swap",
      actionId: "09000000-0000-4000-8000-000000000001",
      expectedRevision: state.revision,
      frontCardId: must(pair[1]).id,
      backCardId: universal.id,
    }).state;
    expect(state.sprintFormations.some((formation) => formation.type === "pair")).toBe(false);

    state.peloton = [opponent, ...pair, universal];
    const reactivated = resolveRaceTick(state);
    expect(
      reactivated.event.type === "tick.resolved" &&
        reactivated.event.formations.some((formation) => formation.type === "pair"),
    ).toBe(true);
  });

  it("keeps a fresh sprint pair ready without extra cost when no opponent is ahead", () => {
    const state = createGame(participants, "circuit", fixed);
    const pair = createTeamDeck("neva")
      .filter((card) => card.role === "sprinter")
      .slice(0, 2);
    state.peloton = [...pair];
    const resolved = resolveRaceTick(state);
    expect(resolved.state.sprintFormations[0]).toMatchObject({ type: "pair", status: "ready" });
    expect(pair.every((card) => resolved.state.riderRuntime[card.id]?.staminaUsed === 1)).toBe(
      true,
    );
    expect(resolved.event.type === "tick.resolved" && resolved.event.formations).toEqual([]);
  });

  it("gives a fresh sprint trio speed four once until it breaks", () => {
    let state = createGame(participants, "circuit", fixed);
    const opponent = must(createTeamDeck("prima").find((card) => card.role === "sprinter"));
    const trio = createTeamDeck("neva").filter((card) => card.role === "sprinter");
    state.peloton = [opponent, ...trio];
    state.riderRuntime[opponent.id] = {
      staminaUsed: 0,
      gelBonus: 1,
      speed: 4,
      sheltered: false,
    };
    let resolved = resolveRaceTick(state);
    state = resolved.state;
    expect(state.peloton.slice(0, 3).map((card) => card.id)).toEqual(trio.map((card) => card.id));
    expect(state.sprintFormations[0]).toMatchObject({ type: "trio", status: "spent" });
    expect(trio.every((card) => state.riderRuntime[card.id]?.staminaUsed === 2)).toBe(true);
    expect(resolved.event.type).toBe("tick.resolved");
    if (resolved.event.type !== "tick.resolved") throw new Error("Expected resolved tick");
    const tickSpeeds = resolved.event.effectiveSpeeds;
    expect(trio.every((card) => tickSpeeds[card.id] === 4)).toBe(true);
    resolved = resolveRaceTick(state);
    expect(resolved.event.type === "tick.resolved" && resolved.event.formations).toEqual([]);
  });

  it("keeps a trio ready without extra cost when no opponent is ahead", () => {
    const state = createGame(participants, "circuit", fixed);
    const trio = createTeamDeck("neva").filter((card) => card.role === "sprinter");
    state.peloton = [...trio];
    const resolved = resolveRaceTick(state);
    expect(resolved.state.sprintFormations[0]).toMatchObject({ type: "trio", status: "ready" });
    expect(trio.every((card) => resolved.state.riderRuntime[card.id]?.staminaUsed === 1)).toBe(
      true,
    );
    expect(resolved.event.type === "tick.resolved" && resolved.event.formations).toEqual([]);
  });

  it("unlocks a spent trio after it breaks and forms again", () => {
    let state = createGame(participants, "circuit", fixed);
    const opponent = must(createTeamDeck("prima").find((card) => card.role === "sprinter"));
    const trio = createTeamDeck("neva").filter((card) => card.role === "sprinter");
    state.peloton = [opponent, ...trio];
    state.riderRuntime[opponent.id] = {
      staminaUsed: 0,
      gelBonus: 1,
      speed: 4,
      sheltered: false,
    };
    state = resolveRaceTick(state).state;
    expect(state.sprintFormations[0]?.status).toBe("spent");

    const universal = must(createTeamDeck("neva").find((card) => card.role === "allRounder"));
    state.peloton = [...trio, universal, opponent];
    state.turnPlayerId = participants[1]?.id ?? "";
    state = applyGameAction(state, state.turnPlayerId, {
      kind: "circuit.swap",
      actionId: "00000000-0000-4000-8000-000000000099",
      expectedRevision: state.revision,
      frontCardId: trio[2]?.id ?? "",
      backCardId: universal.id,
    }).state;
    expect(state.sprintFormations.some((formation) => formation.type === "trio")).toBe(false);

    state.peloton = [opponent, ...trio, universal];
    const reactivated = resolveRaceTick(state);
    expect(
      reactivated.event.type === "tick.resolved" &&
        reactivated.event.formations.some((formation) => formation.type === "trio"),
    ).toBe(true);
  });

  it("moves a faster enemy rider immediately and applies headwind to the new leader", () => {
    const state = createGame(participants, "circuit", fixed);
    const slow = must(createTeamDeck("prima").find((c) => c.role === "marathoner"));
    const fast = must(createTeamDeck("neva").find((c) => c.role === "sprinter"));
    state.peloton = [slow, fast];
    state.riderRuntime = {
      [slow.id]: { staminaUsed: 0, gelBonus: 0, speed: 1, sheltered: false },
      [fast.id]: { staminaUsed: 0, gelBonus: 0, speed: 3, sheltered: false },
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
      [sprinter.id]: { staminaUsed: 2, gelBonus: 0, speed: 3, sheltered: false },
    };
    const resolved = resolveRaceTick(state).state;
    expect(resolved.riderRuntime[sprinter.id]).toMatchObject({
      staminaUsed: 2,
      speed: 1,
      sheltered: true,
    });
  });

  it("keeps the peloton as one line where a faster rider passes immediately", () => {
    const state = createGame(participants, "circuit", fixed);
    const slow = must(createTeamDeck("prima").find((c) => c.role === "marathoner"));
    const fast = must(createTeamDeck("neva").find((c) => c.role === "sprinter"));
    state.peloton = [slow, fast];
    state.riderRuntime = {
      [slow.id]: { staminaUsed: 0, gelBonus: 0, speed: 1, sheltered: false },
      [fast.id]: { staminaUsed: 0, gelBonus: 0, speed: 3, sheltered: false },
    };
    const resolved = resolveRaceTick(state);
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

  it("plays one rider and resolves one tick immediately", () => {
    const state = createGame(participants, "circuit", fixed);
    const player = must(state.players.find((p) => p.id === state.turnPlayerId));
    const card = must(player.hand.find((item) => !isEventCard(item)));
    const result = applyGameAction(state, player.id, {
      kind: "circuit.play-rider",
      actionId: "20000000-0000-4000-8000-000000000001",
      expectedRevision: 0,
      cardId: card.id,
      position: { targetCardId: null, side: "after" },
    });
    expect(result.state.peloton).toHaveLength(1);
    expect(result.state.tick).toBe(1);
    expect(result.state.turnPlayerId).not.toBe(player.id);
    expect(result.state.revision).toBe(1);
  });

  it("swaps once without advancing the tick or turn", () => {
    const state = createGame(participants, "circuit", fixed);
    const player = must(state.players.find((item) => item.id === state.turnPlayerId));
    const own = createTeamDeck(player.team).slice(0, 2);
    state.peloton = own;
    const result = applyGameAction(state, player.id, {
      kind: "circuit.swap",
      actionId: "21000000-0000-4000-8000-000000000001",
      expectedRevision: 0,
      frontCardId: must(own[0]).id,
      backCardId: must(own[1]).id,
    });
    expect(result.state.tick).toBe(0);
    expect(result.state.turnPlayerId).toBe(player.id);
    expect(result.state.swapUsedThisTurn).toBe(true);
    expect(() =>
      applyGameAction(result.state, player.id, {
        kind: "circuit.swap",
        actionId: "21000000-0000-4000-8000-000000000002",
        expectedRevision: 1,
        frontCardId: must(own[1]).id,
        backCardId: must(own[0]).id,
      }),
    ).toThrow("уже использован");
  });

  it("rejects harmful events on own riders and gel on opponents", () => {
    const state = createGame(participants, "circuit", fixed);
    const player = must(state.players.find((item) => item.id === state.turnPlayerId));
    const own = must(createTeamDeck(player.team)[0]);
    const opponentTeam = player.team === "prima" ? "neva" : "prima";
    const opponent = must(createTeamDeck(opponentTeam)[0]);
    state.peloton = [own, opponent];
    const injury = createEventCards(player.id, 2).find((card) => card.event !== "gel");
    const gel = createEventCards(player.id, 2).find((card) => card.event === "gel");
    if (!injury || !gel) throw new Error("Нет событий для теста");
    player.hand = [injury, gel];
    expect(() =>
      applyGameAction(state, player.id, {
        kind: "circuit.play-event",
        actionId: "22000000-0000-4000-8000-000000000001",
        expectedRevision: 0,
        cardId: injury.id,
        targetCardId: own.id,
      }),
    ).toThrow("только к сопернику");
    expect(() =>
      applyGameAction(state, player.id, {
        kind: "circuit.play-event",
        actionId: "22000000-0000-4000-8000-000000000002",
        expectedRevision: 0,
        cardId: gel.id,
        targetCardId: opponent.id,
      }),
    ).toThrow("только к своему");
  });

  it("plays two complete circuit rounds and totals both podiums", () => {
    let state = createGame(participants, "circuit", fixed);
    let counter = 1;
    const playRound = () => {
      while (state.phase === "placement" || state.phase === "racing") {
        const player = must(state.players.find((item) => item.id === state.turnPlayerId));
        const card = must(player.hand[0]);
        const meta = {
          actionId: `30000000-0000-4000-8000-${String(counter++).padStart(12, "0")}`,
          expectedRevision: state.revision,
        };
        if (isEventCard(card)) {
          const target = must(
            state.peloton.find((item) =>
              card.event === "gel" ? item.team === player.team : item.team !== player.team,
            ),
          );
          state = applyGameAction(state, player.id, {
            kind: "circuit.play-event",
            ...meta,
            cardId: card.id,
            targetCardId: target.id,
          }).state;
        } else {
          const placement = must(getLegalPlacements(state.peloton, card.team, card.role)[0]);
          state = applyGameAction(state, player.id, {
            kind: "circuit.play-rider",
            ...meta,
            cardId: card.id,
            position: placement,
          }).state;
        }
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
      const candidate = state.phase === "placement" ? must(player.hand[0]) : undefined;
      const card = candidate && !isEventCard(candidate) ? candidate : undefined;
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
