import type {
  Card,
  CircuitCommand,
  DomainEvent,
  EventCard,
  FormationEffect,
  GameCommand,
  GameMode,
  GamePhase,
  GameResult,
  HandCard,
  Movement,
  Placement,
  PlayerState,
  RiderRole,
  RiderRuntime,
  SelectRosterCommand,
  SprintFormation,
  Tactic,
  Team,
} from "@virazh/protocol";
import {
  CURRENT_RULES_VERSION,
  EVENT_NAMES,
  eventTypes,
  isEventCard,
  ROLE_NAMES,
  riderRoles,
  TEAM_NAMES,
  teamIds,
} from "@virazh/protocol";

export interface EnginePlayer {
  id: string;
  nickname: string;
  team: Team;
  isHost: boolean;
  connected: boolean;
  ready: boolean;
  hand: HandCard[];
  deck: HandCard[];
  eventHand: EventCard[];
  rosterOptions: Card[];
  rosterReady: boolean;
  placedCount: number;
}
export interface RoundResult {
  round: number;
  podium: [Card, Card, Card];
  scores: Record<Team, number>;
}
export interface EngineGameState {
  rulesVersion: number;
  status: "playing" | "finished";
  mode: GameMode;
  phase: GamePhase;
  revision: number;
  turnPlayerId: string | null;
  turnNumber: number;
  startingPlayerIndex: number;
  actionsInCycle: number;
  round: number;
  tick: number;
  players: EnginePlayer[];
  peloton: Card[];
  riderRuntime: Record<string, RiderRuntime>;
  gapsAfter: string[];
  cumulativeScores: Record<Team, number>;
  roundResults: RoundResult[];
  result: GameResult | null;
  discard: EventCard[];
  acceptedActionIds: string[];
  pendingMovements: Movement[];
  pendingMessages: string[];
  eventFeed: string[];
  swapUsedThisTurn: boolean;
  sprintFormations: SprintFormation[];
}
export interface GameParticipant {
  id: string;
  nickname: string;
  team: Team;
  isHost: boolean;
}
export interface ApplyResult {
  state: EngineGameState;
  events: DomainEvent[];
  duplicate: boolean;
}
export class GameRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GameRuleError";
  }
}

const emptyScores = (): Record<Team, number> =>
  Object.fromEntries(teamIds.map((team) => [team, 0])) as Record<Team, number>;
export function createTeamDeck(team: Team): Card[] {
  return riderRoles.flatMap((role) =>
    [1, 2, 3].map((number) => ({ id: `${team}-${role}-${number}`, team, role, number })),
  );
}
export const EVENT_CARDS_PER_PLAYER: Record<2 | 3 | 4, number> = { 2: 3, 3: 4, 4: 5 };
export function createEventCards(playerId: string, count: number, offset = 0): EventCard[] {
  const harmfulEvents = eventTypes.filter((event) => event !== "gel");
  return Array.from({ length: count }, (_, index) => ({
    id: `event-${playerId}-${index + 1}`,
    type: "event" as const,
    event:
      index === count - 1
        ? "gel"
        : (harmfulEvents[(index + offset) % harmfulEvents.length] ?? "fatigue"),
  }));
}
export function shuffle<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index--) {
    const swapIndex = Math.floor(random() * (index + 1));
    [result[index], result[swapIndex]] = [result[swapIndex] as T, result[index] as T];
  }
  return result;
}

function setupCircuitPlayer(
  player: EnginePlayer,
  eventCount: number,
  seat: number,
  random: () => number,
): EnginePlayer {
  const riders = shuffle(createTeamDeck(player.team), random);
  const events = createEventCards(player.id, eventCount, seat);
  return {
    ...player,
    hand: riders.slice(0, 3),
    deck: shuffle([...riders.slice(3), ...events], random),
    eventHand: [],
    rosterOptions: [],
    rosterReady: true,
    placedCount: 0,
  };
}
function resetEvents(
  player: EnginePlayer,
  count: number,
  seat: number,
  random: () => number,
): EnginePlayer {
  return { ...player, eventHand: shuffle(createEventCards(player.id, count, seat), random) };
}
export function createGame(
  participants: GameParticipant[],
  mode: GameMode = "circuit",
  random: () => number = Math.random,
): EngineGameState {
  if (participants.length < 2 || participants.length > 4)
    throw new GameRuleError("Для старта нужны от 2 до 4 игроков");
  if (new Set(participants.map((p) => p.team)).size !== participants.length)
    throw new GameRuleError("Команды игроков должны быть уникальны");
  const eventCount = EVENT_CARDS_PER_PLAYER[participants.length as 2 | 3 | 4];
  let players = participants.map<EnginePlayer>((p, seat) =>
    resetEvents(
      {
        ...p,
        connected: true,
        ready: true,
        hand: [],
        deck: [],
        eventHand: [],
        rosterOptions: mode === "marathon" ? createTeamDeck(p.team) : [],
        rosterReady: mode === "circuit",
        placedCount: 0,
      },
      eventCount,
      seat,
      random,
    ),
  );
  if (mode === "circuit")
    players = players.map((p, seat) => setupCircuitPlayer(p, eventCount, seat, random));
  const startingPlayerIndex = Math.floor(random() * players.length);
  return {
    rulesVersion: CURRENT_RULES_VERSION,
    status: "playing",
    mode,
    phase: mode === "marathon" ? "rosterSelection" : "placement",
    revision: 0,
    turnPlayerId: mode === "marathon" ? null : (players[startingPlayerIndex]?.id ?? null),
    turnNumber: 1,
    startingPlayerIndex,
    actionsInCycle: 0,
    round: 1,
    tick: 0,
    players,
    peloton: [],
    riderRuntime: {},
    gapsAfter: [],
    cumulativeScores: emptyScores(),
    roundResults: [],
    result: null,
    discard: [],
    acceptedActionIds: [],
    pendingMovements: [],
    pendingMessages: [],
    eventFeed: [],
    swapUsedThisTurn: false,
    sprintFormations: [],
  };
}

function placementIndex(peloton: Card[], placement: Placement): number | null {
  if (peloton.length === 0) return placement.targetCardId === null ? 0 : null;
  if (!placement.targetCardId) return null;
  const target = peloton.findIndex((card) => card.id === placement.targetCardId);
  return target < 0 ? null : placement.side === "before" ? target : target + 1;
}
function canonicalPlacement(peloton: Card[], index: number): Placement {
  if (peloton.length === 0) return { targetCardId: null, side: "after" };
  return index === 0
    ? { targetCardId: peloton[0]?.id ?? null, side: "before" }
    : { targetCardId: peloton[index - 1]?.id ?? null, side: "after" };
}
export function getLegalPlacements(
  peloton: Card[],
  team: Team,
  role: RiderRole,
  mode: GameMode = "circuit",
): Placement[] {
  if (peloton.length === 0) return [{ targetCardId: null, side: "after" }];
  const own = peloton.flatMap((card, index) => (card.team === team ? [index] : []));
  const indices = new Set<number>();
  if (mode === "marathon" && role === "allRounder")
    for (let index = 1; index <= peloton.length; index++) indices.add(index);
  else if (own.length === 0) indices.add(peloton.length);
  else if (role === "allRounder") for (const index of own) indices.add(index + 1);
  else if (role === "sprinter")
    for (const index of own) {
      if (index > 0) indices.add(index);
      indices.add(index + 1);
    }
  else for (const index of own) indices.add(index + 1);
  return [...indices].sort((a, b) => a - b).map((index) => canonicalPlacement(peloton, index));
}
function isLegalPlacement(
  peloton: Card[],
  card: Card,
  placement: Placement,
  mode: GameMode = "circuit",
): boolean {
  const requested = placementIndex(peloton, placement);
  return (
    requested !== null &&
    getLegalPlacements(peloton, card.team, card.role, mode).some(
      (legal) => placementIndex(peloton, legal) === requested,
    )
  );
}
function baseSpeed(role: RiderRole, staminaUsed: number, mode: GameMode = "circuit"): number {
  if (role === "marathoner") return 1;
  if (role === "allRounder") return staminaUsed >= 5 ? 1 : 2;
  const step = mode === "circuit" ? 3 : 5;
  return staminaUsed >= step * 2 ? 1 : staminaUsed >= step ? 2 : 3;
}
function runtimeFor(state: EngineGameState, card: Card): RiderRuntime {
  return (
    state.riderRuntime[card.id] ?? {
      staminaUsed: 0,
      gelBonus: 0,
      speed: baseSpeed(card.role, 0, state.mode),
      sheltered: false,
    }
  );
}
function isSheltered(peloton: Card[], gaps: Set<string>, index: number): boolean {
  const card = peloton[index];
  const front = peloton[index - 1];
  return (
    card?.role === "sprinter" &&
    front?.role === "marathoner" &&
    card.team === front.team &&
    !gaps.has(front.id)
  );
}
function effectiveSpeeds(state: EngineGameState): Record<string, number> {
  const speeds: Record<string, number> = {};
  const gaps = new Set(state.gapsAfter);
  state.peloton.forEach((card) => {
    const runtime = runtimeFor(state, card);
    speeds[card.id] = baseSpeed(card.role, runtime.staminaUsed, state.mode) + runtime.gelBonus;
  });
  const leader = state.peloton[0];
  if (state.mode === "circuit" && leader)
    speeds[leader.id] = Math.max(1, (speeds[leader.id] ?? 1) - 1);
  state.peloton.forEach((card, index) => {
    if (!isSheltered(state.peloton, gaps, index)) return;
    const front = state.peloton[index - 1];
    if (front) speeds[card.id] = speeds[front.id] ?? 1;
  });
  return speeds;
}
function movementMessages(
  before: Card[],
  after: Card[],
  speeds: Record<string, number>,
  sprintLinks = new Set<string>(),
  sprintTrio = new Set<string>(),
): { movements: Movement[]; messages: string[] } {
  const movements: Movement[] = [];
  const messages: string[] = [];
  for (const card of after) {
    const from = before.findIndex((item) => item.id === card.id);
    const to = after.findIndex((item) => item.id === card.id);
    if (from >= 0 && to >= 0 && from !== to) {
      const ownPassed = before
        .slice(Math.max(0, to), from)
        .filter((passed) => passed.team === card.team).length;
      const reason: Movement["reason"] = sprintLinks.has(card.id)
        ? "sprint-link"
        : sprintTrio.has(card.id)
          ? "sprint-trio"
          : ownPassed > 0
            ? "friendly-overtake"
            : "overtake";
      movements.push({ cardId: card.id, from, to, reason });
      if (to < from && reason === "friendly-overtake")
        messages.push(
          `${ROLE_NAMES[card.role]} ${TEAM_NAMES[card.team]} прошёл ${ownPassed} своих гонщиков: ${from + 1} → ${to + 1}`,
        );
      else if (to < from && reason !== "sprint-link")
        messages.push(
          `${ROLE_NAMES[card.role]} ${TEAM_NAMES[card.team]}: ${from + 1} → ${to + 1}, скорость ${speeds[card.id] ?? 1}`,
        );
    }
  }
  return { movements, messages };
}

function splitGroups(peloton: Card[], gaps: Set<string>): Card[][] {
  const groups: Card[][] = [[]];
  for (const card of peloton) {
    (groups.at(-1) as Card[]).push(card);
    if (gaps.has(card.id)) groups.push([]);
  }
  return groups.filter((group) => group.length > 0);
}

function flattenGroups(groups: Card[][]): { peloton: Card[]; gaps: Set<string> } {
  const peloton = groups.flat();
  const gaps = new Set<string>();
  for (const group of groups.slice(0, -1)) {
    const tail = group.at(-1);
    if (tail) gaps.add(tail.id);
  }
  return { peloton, gaps };
}

function sortGroup(
  input: Card[],
  speeds: Record<string, number>,
  allowFriendly: boolean,
  protectedPairs = new Set<string>(),
): Card[] {
  const group = [...input];
  let changed = true;
  while (changed) {
    changed = false;
    for (let index = 1; index < group.length; index++) {
      const front = group[index - 1];
      const back = group[index];
      if (!front || !back) continue;
      if (!allowFriendly && front.team === back.team) continue;
      if (protectedPairs.has(`${front.id}:${back.id}`)) continue;
      if ((speeds[back.id] ?? 1) > (speeds[front.id] ?? 1)) {
        group[index - 1] = back;
        group[index] = front;
        changed = true;
      }
    }
  }
  return group;
}

function formationId(type: "pair" | "trio", cards: Card[]): string {
  return `${type}:${cards
    .map((card) => card.id)
    .sort()
    .join(":")}`;
}

function freshSprinter(state: EngineGameState, card: Card): boolean {
  return card.role === "sprinter" && runtimeFor(state, card).staminaUsed < 6;
}

function detectSprintFormations(
  state: EngineGameState,
  peloton: Card[],
  spentIds = new Set(
    state.sprintFormations
      .filter((formation) => formation.status === "spent")
      .map((formation) => formation.id),
  ),
): SprintFormation[] {
  if (state.mode !== "circuit") return [];
  const formations: SprintFormation[] = [];
  const claimed = new Set<number>();
  for (let index = 0; index <= peloton.length - 3; index++) {
    const cards = peloton.slice(index, index + 3);
    const first = cards[0];
    if (
      !first ||
      cards.some((card) => card.role !== "sprinter" || card.team !== first.team) ||
      (index > 0 &&
        peloton[index - 1]?.role === "sprinter" &&
        peloton[index - 1]?.team === first.team)
    )
      continue;
    const id = formationId("trio", cards);
    if (spentIds.has(id) || cards.every((card) => freshSprinter(state, card))) {
      formations.push({
        id,
        type: "trio",
        team: first.team,
        cardIds: cards.map((card) => card.id),
        status: spentIds.has(id) ? "spent" : "ready",
      });
      cards.forEach((_, offset) => {
        claimed.add(index + offset);
      });
    }
  }
  for (let index = 0; index < peloton.length - 1; index++) {
    if (claimed.has(index) || claimed.has(index + 1)) continue;
    const cards = peloton.slice(index, index + 2);
    const first = cards[0];
    if (
      first &&
      cards.length === 2 &&
      cards.every((card) => card.team === first.team && freshSprinter(state, card))
    )
      formations.push({
        id: formationId("pair", cards),
        type: "pair",
        team: first.team,
        cardIds: cards.map((card) => card.id),
        status: "ready",
      });
  }
  return formations;
}

function nearestOpponentAhead(peloton: Card[], frontIndex: number, team: Team): number {
  for (let index = frontIndex - 1; index >= 0; index--) {
    if (peloton[index]?.team !== team) return index;
  }
  return -1;
}

function resolveMarathonRaceTick(state: EngineGameState): {
  state: EngineGameState;
  event: DomainEvent;
} {
  const before = [...state.peloton];
  const speeds = effectiveSpeeds(state);
  const gaps = new Set(state.gapsAfter);
  const messages = [...state.pendingMessages];
  for (let index = 0; index < state.peloton.length - 1; index++) {
    const front = state.peloton[index];
    const back = state.peloton[index + 1];
    if (front && back && gaps.has(front.id) && (speeds[back.id] ?? 1) > (speeds[front.id] ?? 1)) {
      gaps.delete(front.id);
      messages.push(`${TEAM_NAMES[back.team]} закрывает разрыв`);
    }
  }
  const peloton = [...state.peloton];
  let changed = true;
  while (changed) {
    changed = false;
    for (let index = 1; index < peloton.length; index++) {
      const front = peloton[index - 1];
      const back = peloton[index];
      if (!front || !back || gaps.has(front.id) || front.team === back.team) continue;
      if ((speeds[back.id] ?? 1) > (speeds[front.id] ?? 1)) {
        peloton[index - 1] = back;
        peloton[index] = front;
        changed = true;
      }
    }
  }
  const movement = movementMessages(before, peloton, speeds);
  const riderRuntime = { ...state.riderRuntime };
  for (let index = 0; index < peloton.length; index++) {
    const card = peloton[index] as Card;
    const previous = runtimeFor(state, card);
    const sheltered = isSheltered(peloton, gaps, index);
    const staminaUsed =
      card.role === "marathoner" || (card.role === "sprinter" && sheltered)
        ? previous.staminaUsed
        : previous.staminaUsed + 1;
    riderRuntime[card.id] = {
      ...previous,
      staminaUsed,
      speed: baseSpeed(card.role, staminaUsed, state.mode) + previous.gelBonus,
      sheltered,
    };
  }
  const allMessages = [...messages, ...movement.messages].slice(-12);
  const tick = state.tick + 1;
  return {
    state: {
      ...state,
      peloton,
      gapsAfter: [...gaps],
      riderRuntime,
      sprintFormations: [],
      tick,
      pendingMovements: [],
      pendingMessages: [],
      eventFeed: [...state.eventFeed, ...allMessages].slice(-50),
    },
    event: {
      type: "tick.resolved",
      tick,
      movements: [...state.pendingMovements, ...movement.movements],
      messages: allMessages,
      effectiveSpeeds: speeds,
      formations: [],
    },
  };
}

export function resolveRaceTick(state: EngineGameState): {
  state: EngineGameState;
  event: DomainEvent;
} {
  if (state.mode === "marathon") return resolveMarathonRaceTick(state);
  const before = [...state.peloton];
  const speeds = effectiveSpeeds(state);
  const startingGaps = new Set(state.gapsAfter);
  const shelteredAtStart = new Set(
    state.peloton
      .filter((_, index) => isSheltered(state.peloton, startingGaps, index))
      .map((card) => card.id),
  );
  const messages = [...state.pendingMessages];
  let groups = splitGroups(state.peloton, startingGaps).map((group) =>
    sortGroup(group, speeds, true),
  );
  let flattened = flattenGroups(groups);
  let peloton = flattened.peloton;
  let gaps = flattened.gaps;
  const formations = detectSprintFormations(state, peloton);
  const formationEffects: FormationEffect[] = [];
  const extraStamina = new Map<string, number>();
  const sprintLinks = new Set<string>();
  const sprintTrio = new Set<string>();
  const protectedPairs = new Set<string>();
  const activatedTrioIds = new Set<string>();

  for (const formation of formations) {
    if (formation.status === "spent") continue;
    const frontIndex = peloton.findIndex((card) => card.id === formation.cardIds[0]);
    const targetIndex = nearestOpponentAhead(peloton, frontIndex, formation.team);
    if (frontIndex < 0 || targetIndex < 0) continue;
    const cards = formation.cardIds
      .map((id) => peloton.find((card) => card.id === id))
      .filter((card): card is Card => Boolean(card));
    if (
      cards.length !== formation.cardIds.length ||
      cards.some((card) => !freshSprinter(state, card))
    )
      continue;
    if (formation.type === "trio") {
      for (const card of cards) {
        speeds[card.id] = (speeds[card.id] ?? 1) + 1;
        extraStamina.set(card.id, 1);
        sprintTrio.add(card.id);
      }
      activatedTrioIds.add(formation.id);
      formationEffects.push({
        type: "trio",
        team: formation.team,
        cardIds: formation.cardIds,
        staminaCost: 1,
      });
      messages.push(
        `Спринтерский поезд ${TEAM_NAMES[formation.team]}: скорость до ${Math.max(...cards.map((card) => speeds[card.id] ?? 1))}, выносливость −1`,
      );
      continue;
    }
    const front = cards[0] as Card;
    const rear = cards[1] as Card;
    const target = peloton[targetIndex] as Card;
    for (const gapId of [...gaps]) {
      const gapIndex = peloton.findIndex((card) => card.id === gapId);
      if (gapIndex >= targetIndex && gapIndex < frontIndex) gaps.delete(gapId);
    }
    peloton.splice(frontIndex, 1);
    peloton.splice(targetIndex, 0, front);
    extraStamina.set(front.id, 1);
    extraStamina.set(rear.id, 1);
    sprintLinks.add(front.id);
    protectedPairs.add(`${front.id}:${target.id}`);
    formationEffects.push({
      type: "pair",
      team: formation.team,
      cardIds: formation.cardIds,
      staminaCost: 1,
      targetCardId: target.id,
    });
    messages.push(
      `Связка ${TEAM_NAMES[formation.team]} перепрыгнула ближайшего соперника — ${ROLE_NAMES[target.role]} ${TEAM_NAMES[target.team]}`,
    );
  }

  groups = splitGroups(peloton, gaps).map((group) =>
    sortGroup(group, speeds, true, protectedPairs),
  );
  let merged = true;
  while (merged) {
    merged = false;
    for (let index = 0; index < groups.length - 1; index++) {
      const front = groups[index]?.at(-1);
      const back = groups[index + 1]?.[0];
      if (!front || !back) continue;
      if ((speeds[back.id] ?? 1) > (speeds[front.id] ?? 1)) {
        messages.push(`${TEAM_NAMES[back.team]} закрывает разрыв`);
        groups.splice(
          index,
          2,
          sortGroup(
            [...(groups[index] as Card[]), ...(groups[index + 1] as Card[])],
            speeds,
            true,
            protectedPairs,
          ),
        );
        merged = true;
        break;
      }
    }
  }
  for (let index = 0; index < groups.length - 1; index++) {
    const front = groups[index]?.at(-1);
    const back = groups[index + 1]?.[0];
    if (!front || !back) continue;
    const backSpeed = speeds[back.id] ?? 1;
    const frontSpeed = speeds[front.id] ?? 1;
    messages.push(
      `Разрыв не закрыт: скорость ${backSpeed} ${backSpeed === frontSpeed ? "=" : "<"} ${frontSpeed}`,
    );
  }
  flattened = flattenGroups(groups);
  peloton = flattened.peloton;
  gaps = flattened.gaps;
  const movement = movementMessages(before, peloton, speeds, sprintLinks, sprintTrio);
  const riderRuntime = { ...state.riderRuntime };
  for (let index = 0; index < peloton.length; index++) {
    const card = peloton[index] as Card;
    const previous = runtimeFor(state, card);
    const sheltered = isSheltered(peloton, gaps, index);
    const normalCost =
      card.role === "marathoner" || (card.role === "sprinter" && shelteredAtStart.has(card.id))
        ? 0
        : 1;
    const rawStamina = previous.staminaUsed + normalCost + (extraStamina.get(card.id) ?? 0);
    const staminaUsed =
      card.role === "sprinter"
        ? Math.min(6, rawStamina)
        : card.role === "allRounder"
          ? Math.min(5, rawStamina)
          : 0;
    riderRuntime[card.id] = {
      ...previous,
      staminaUsed,
      speed: baseSpeed(card.role, staminaUsed, state.mode) + previous.gelBonus,
      sheltered,
    };
    if (card.role === "sprinter" && sheltered)
      messages.push(`Спринтер ${TEAM_NAMES[card.team]} остался на колесе — выносливость сохранена`);
    if ((riderRuntime[card.id]?.speed ?? previous.speed) < previous.speed)
      messages.push(
        `${ROLE_NAMES[card.role]} ${TEAM_NAMES[card.team]}: скорость снижена до ${riderRuntime[card.id]?.speed ?? 1}`,
      );
  }
  const spentIds = new Set([
    ...formations
      .filter((formation) => formation.status === "spent")
      .map((formation) => formation.id),
    ...activatedTrioIds,
  ]);
  const formationState = { ...state, peloton, gapsAfter: [...gaps], riderRuntime };
  const sprintFormations = detectSprintFormations(formationState, peloton, spentIds);
  const displayState = { ...formationState, sprintFormations };
  const displaySpeeds = effectiveSpeeds(displayState);
  for (const card of peloton) {
    const runtime = riderRuntime[card.id];
    if (runtime) riderRuntime[card.id] = { ...runtime, speed: displaySpeeds[card.id] ?? 1 };
  }
  const allMovements = [...state.pendingMovements, ...movement.movements];
  const allMessages = [...messages, ...movement.messages].slice(-12);
  const tick = state.tick + 1;
  return {
    state: {
      ...state,
      peloton,
      gapsAfter: [...gaps],
      riderRuntime,
      sprintFormations,
      tick,
      pendingMovements: [],
      pendingMessages: [],
      eventFeed: [...state.eventFeed, ...allMessages].slice(-50),
    },
    event: {
      type: "tick.resolved",
      tick,
      movements: allMovements,
      messages: allMessages,
      effectiveSpeeds: speeds,
      formations: formationEffects,
    },
  };
}

function scoreRound(state: EngineGameState): {
  result: GameResult;
  cumulativeScores: Record<Team, number>;
  roundResults: RoundResult[];
} {
  const podium = state.peloton.slice(0, 3) as [Card, Card, Card];
  if (podium.length !== 3) throw new GameRuleError("Для подиума нужны три гонщика");
  const scores = emptyScores();
  [5, 3, 1].forEach((points, index) => {
    const card = podium[index];
    if (card) scores[card.team] += points;
  });
  const cumulativeScores = { ...state.cumulativeScores };
  for (const team of teamIds) cumulativeScores[team] += scores[team];
  const roundResults = [...state.roundResults, { round: state.round, podium, scores }];
  const winner = [...teamIds].sort(
    (a, b) =>
      cumulativeScores[b] - cumulativeScores[a] ||
      podium.findIndex((c) => c.team === a) - podium.findIndex((c) => c.team === b),
  )[0] as Team;
  return {
    cumulativeScores,
    roundResults,
    result: {
      podium,
      scores: cumulativeScores,
      winner,
      absoluteVictory: podium.every((c) => c.team === winner),
      rounds: roundResults,
    },
  };
}
function assertCommand(
  state: EngineGameState,
  playerId: string,
  actionId: string,
  expectedRevision: number,
): boolean {
  if (state.acceptedActionIds.includes(actionId)) return true;
  if (state.status !== "playing") throw new GameRuleError("Партия уже завершена");
  if (state.rulesVersion !== CURRENT_RULES_VERSION)
    throw new GameRuleError("Несовместимая версия правил");
  if (state.revision !== expectedRevision)
    throw new GameRuleError("Состояние партии устарело. Повторите ход");
  if (state.turnPlayerId !== playerId) throw new GameRuleError("Сейчас ход другого игрока");
  return false;
}
function applyTactic(
  state: EngineGameState,
  player: EnginePlayer,
  tactic: Tactic,
): EngineGameState {
  if (tactic.type === "pass") return state;
  if (tactic.type === "swap") {
    const frontIndex = state.peloton.findIndex((c) => c.id === tactic.frontCardId);
    const backIndex = state.peloton.findIndex((c) => c.id === tactic.backCardId);
    const front = state.peloton[frontIndex];
    const back = state.peloton[backIndex];
    if (
      !front ||
      !back ||
      backIndex !== frontIndex + 1 ||
      front.team !== player.team ||
      back.team !== player.team
    )
      throw new GameRuleError("Можно менять только двух соседних гонщиков своей команды");
    if (state.gapsAfter.includes(front.id))
      throw new GameRuleError("Нельзя менять гонщиков через разрыв");
    const peloton = [...state.peloton];
    peloton[frontIndex] = back;
    peloton[backIndex] = front;
    const gapsAfter = new Set(state.gapsAfter);
    if (back.role === "sprinter" && front.role === "marathoner") gapsAfter.add(back.id);
    return {
      ...state,
      peloton,
      gapsAfter: [...gapsAfter],
      pendingMovements: [
        ...state.pendingMovements,
        { cardId: back.id, from: backIndex, to: frontIndex, reason: "swap" },
        { cardId: front.id, from: frontIndex, to: backIndex, reason: "swap" },
      ],
      pendingMessages: [
        ...state.pendingMessages,
        `${TEAM_NAMES[player.team]} меняет гонщиков местами${gapsAfter.has(back.id) ? " и создаёт разрыв" : ""}`,
      ],
    };
  }
  const eventIndex = player.eventHand.findIndex((c) => c.id === tactic.cardId);
  const event = player.eventHand[eventIndex];
  const targetIndex = state.peloton.findIndex((c) => c.id === tactic.targetCardId);
  const target = state.peloton[targetIndex];
  if (!event || !target) throw new GameRuleError("Карта события или гонщик не найдены");
  if (event.event === "gel" && target.team !== player.team)
    throw new GameRuleError("Гель можно применить только к своему гонщику");
  const players = state.players.map((p) =>
    p.id === player.id ? { ...p, eventHand: p.eventHand.filter((c) => c.id !== event.id) } : p,
  );
  const peloton = [...state.peloton];
  const riderRuntime = { ...state.riderRuntime };
  const pendingMovements = [...state.pendingMovements];
  if (event.event === "injury") {
    peloton.splice(targetIndex, 1);
    delete riderRuntime[target.id];
    pendingMovements.push({ cardId: target.id, from: targetIndex, to: -1, reason: "injury" });
  } else if (event.event === "breakdown") {
    peloton.splice(targetIndex, 1);
    peloton.push(target);
    pendingMovements.push({
      cardId: target.id,
      from: targetIndex,
      to: peloton.length - 1,
      reason: "breakdown",
    });
  } else if (event.event === "fatigue") {
    const to = Math.min(targetIndex + 2, peloton.length - 1);
    peloton.splice(targetIndex, 1);
    peloton.splice(to, 0, target);
    pendingMovements.push({ cardId: target.id, from: targetIndex, to, reason: "fatigue" });
  } else {
    const current = runtimeFor(state, target);
    riderRuntime[target.id] = {
      ...current,
      gelBonus: current.gelBonus + 1,
      speed: current.speed + 1,
    };
  }
  return {
    ...state,
    players,
    peloton,
    riderRuntime,
    discard: [...state.discard, event],
    gapsAfter: state.gapsAfter.filter(
      (id) => peloton.some((c) => c.id === id) && peloton.at(-1)?.id !== id,
    ),
    pendingMovements,
    pendingMessages: [
      ...state.pendingMessages,
      `${EVENT_NAMES[event.event]}: ${ROLE_NAMES[target.role]} ${TEAM_NAMES[target.team]}`,
    ],
  };
}

function applyCircuitCommand(
  state: EngineGameState,
  playerId: string,
  command: CircuitCommand,
): ApplyResult {
  if (assertCommand(state, playerId, command.actionId, command.expectedRevision))
    return { state, events: [], duplicate: true };
  if (state.mode !== "circuit" || state.phase !== "placement")
    throw new GameRuleError("Эта команда доступна только в круговой гонке");
  const playerIndex = state.players.findIndex((player) => player.id === playerId);
  const player = state.players[playerIndex];
  if (!player) throw new GameRuleError("Игрок не найден");

  if (command.kind === "circuit.swap") {
    if (state.swapUsedThisTurn) throw new GameRuleError("Обмен в этом ходу уже использован");
    const frontIndex = state.peloton.findIndex((card) => card.id === command.frontCardId);
    const backIndex = state.peloton.findIndex((card) => card.id === command.backCardId);
    const front = state.peloton[frontIndex];
    const back = state.peloton[backIndex];
    if (
      !front ||
      !back ||
      backIndex !== frontIndex + 1 ||
      front.team !== player.team ||
      back.team !== player.team
    )
      throw new GameRuleError("Можно менять только двух соседних гонщиков своей команды");
    if (state.gapsAfter.includes(front.id))
      throw new GameRuleError("Нельзя менять гонщиков через разрыв");
    const peloton = [...state.peloton];
    peloton[frontIndex] = back;
    peloton[backIndex] = front;
    const gapsAfter = new Set(state.gapsAfter);
    if (back.role === "sprinter" && front.role === "marathoner") gapsAfter.add(back.id);
    const message = `${TEAM_NAMES[player.team]} меняет соседних гонщиков${gapsAfter.has(back.id) ? " и создаёт разрыв" : ""}`;
    const movements: Movement[] = [
      { cardId: back.id, from: backIndex, to: frontIndex, reason: "swap" },
      { cardId: front.id, from: frontIndex, to: backIndex, reason: "swap" },
    ];
    const next: EngineGameState = {
      ...state,
      peloton,
      gapsAfter: [...gapsAfter],
      swapUsedThisTurn: true,
      revision: state.revision + 1,
      acceptedActionIds: [...state.acceptedActionIds.slice(-99), command.actionId],
      eventFeed: [...state.eventFeed, message].slice(-50),
    };
    next.sprintFormations = detectSprintFormations(next, peloton);
    return {
      state: next,
      events: [{ type: "swap.resolved", movements, messages: [message] }],
      duplicate: false,
    };
  }

  let next = structuredClone(state);
  const events: DomainEvent[] = [];
  const handCard = player.hand.find((card) => card.id === command.cardId);
  if (!handCard) throw new GameRuleError("Этой карты нет в вашей руке");

  if (command.kind === "circuit.play-rider") {
    if (isEventCard(handCard)) throw new GameRuleError("Выбрана не карта гонщика");
    if (!isLegalPlacement(next.peloton, handCard, command.position))
      throw new GameRuleError("Гонщика нельзя поставить в эту позицию");
    const at = placementIndex(next.peloton, command.position);
    if (at === null) throw new GameRuleError("Позиция больше не существует");
    next.peloton.splice(at, 0, handCard);
    next.riderRuntime[handCard.id] = {
      staminaUsed: 0,
      gelBonus: 0,
      speed: baseSpeed(handCard.role, 0, "circuit"),
      sheltered: false,
    };
    next.players[playerIndex] = {
      ...(next.players[playerIndex] as EnginePlayer),
      hand: player.hand.filter((card) => card.id !== handCard.id),
      placedCount: player.placedCount + 1,
    };
    events.push({ type: "card.played", playerId, card: handCard, placement: command.position });
  } else {
    if (!isEventCard(handCard)) throw new GameRuleError("Выбрана не карта события");
    const targetIndex = next.peloton.findIndex((card) => card.id === command.targetCardId);
    const target = next.peloton[targetIndex];
    if (!target) throw new GameRuleError("Гонщик для события не найден");
    if (handCard.event === "gel" ? target.team !== player.team : target.team === player.team)
      throw new GameRuleError(
        handCard.event === "gel"
          ? "Гель применяется только к своему гонщику"
          : "Это событие применяется только к сопернику",
      );
    next.players[playerIndex] = {
      ...(next.players[playerIndex] as EnginePlayer),
      hand: player.hand.filter((card) => card.id !== handCard.id),
    };
    if (handCard.event === "injury") {
      next.peloton.splice(targetIndex, 1);
      delete next.riderRuntime[target.id];
      next.pendingMovements.push({
        cardId: target.id,
        from: targetIndex,
        to: -1,
        reason: "injury",
      });
    } else if (handCard.event === "breakdown") {
      next.peloton.splice(targetIndex, 1);
      next.peloton.push(target);
      next.pendingMovements.push({
        cardId: target.id,
        from: targetIndex,
        to: next.peloton.length - 1,
        reason: "breakdown",
      });
    } else if (handCard.event === "fatigue") {
      const to = Math.min(targetIndex + 2, next.peloton.length - 1);
      next.peloton.splice(targetIndex, 1);
      next.peloton.splice(to, 0, target);
      next.pendingMovements.push({ cardId: target.id, from: targetIndex, to, reason: "fatigue" });
    } else {
      const runtime = runtimeFor(next, target);
      next.riderRuntime[target.id] = {
        ...runtime,
        gelBonus: runtime.gelBonus + 1,
        speed: runtime.speed + 1,
      };
    }
    next.discard.push(handCard);
    next.gapsAfter = next.gapsAfter.filter(
      (id) => next.peloton.some((card) => card.id === id) && next.peloton.at(-1)?.id !== id,
    );
    next.pendingMessages.push(
      `${EVENT_NAMES[handCard.event]}: ${ROLE_NAMES[target.role]} ${TEAM_NAMES[target.team]}`,
    );
    events.push({ type: "event.played", playerId, card: handCard, targetCardId: target.id });
  }

  const updatedPlayer = next.players[playerIndex] as EnginePlayer;
  const drawn = updatedPlayer.deck[0];
  if (drawn)
    next.players[playerIndex] = {
      ...updatedPlayer,
      hand: [...updatedPlayer.hand, drawn],
      deck: updatedPlayer.deck.slice(1),
    };

  const resolved = resolveRaceTick(next);
  next = resolved.state;
  events.push(resolved.event);
  next.turnNumber += 1;
  next.swapUsedThisTurn = false;
  const roundComplete = next.players.every(
    (item) => item.hand.length === 0 && item.deck.length === 0,
  );
  if (roundComplete) {
    const scored = scoreRound(next);
    next.cumulativeScores = scored.cumulativeScores;
    next.roundResults = scored.roundResults;
    next.result = scored.result;
    next.turnPlayerId = null;
    if (next.round === 1) {
      next.phase = "roundResult";
      events.push({ type: "round.finished", round: 1, result: scored.result });
    } else {
      next.phase = "finished";
      next.status = "finished";
      events.push({ type: "game.finished", result: scored.result });
    }
  } else {
    next.turnPlayerId = next.players[(playerIndex + 1) % next.players.length]?.id ?? null;
  }
  next.revision += 1;
  next.acceptedActionIds = [...next.acceptedActionIds.slice(-99), command.actionId];
  if (next.turnPlayerId) events.push({ type: "turn.changed", playerId: next.turnPlayerId });
  return { state: next, events, duplicate: false };
}

export function applyGameAction(
  state: EngineGameState,
  playerId: string,
  command: GameCommand,
): ApplyResult {
  if ("kind" in command) return applyCircuitCommand(state, playerId, command);
  if (state.mode === "circuit")
    throw new GameRuleError("Клиент использует устаревший формат хода круговой гонки");
  if (assertCommand(state, playerId, command.actionId, command.expectedRevision))
    return { state, events: [], duplicate: true };
  if (state.phase !== "placement" && state.phase !== "racing")
    throw new GameRuleError("Сейчас нельзя выполнять игровой ход");
  const playerIndex = state.players.findIndex((p) => p.id === playerId);
  const player = state.players[playerIndex];
  if (!player) throw new GameRuleError("Игрок не найден");
  let next = structuredClone(state);
  const events: DomainEvent[] = [];
  const placementRequired = state.phase === "placement";
  if (placementRequired) {
    if (!command.placement) throw new GameRuleError("Сначала выложите гонщика");
    const card = player.hand.find((c) => c.id === command.placement?.cardId);
    if (!card || isEventCard(card)) throw new GameRuleError("Этой карты гонщика нет в вашей руке");
    if (!isLegalPlacement(next.peloton, card, command.placement.position, state.mode))
      throw new GameRuleError("Гонщика нельзя поставить в эту позицию");
    const at = placementIndex(next.peloton, command.placement.position);
    if (at === null) throw new GameRuleError("Позиция больше не существует");
    next.peloton.splice(at, 0, card);
    next.riderRuntime[card.id] = {
      staminaUsed: 0,
      gelBonus: 0,
      speed: baseSpeed(card.role, 0, state.mode),
      sheltered: false,
    };
    next.players[playerIndex] = {
      ...(next.players[playerIndex] as EnginePlayer),
      hand: player.hand.filter((c) => c.id !== card.id),
      placedCount: player.placedCount + 1,
    };
    const updated = next.players[playerIndex] as EnginePlayer;
    const drawn = updated.deck[0];
    if (drawn)
      next.players[playerIndex] = {
        ...updated,
        hand: [...updated.hand, drawn],
        deck: updated.deck.slice(1),
      };
    events.push({ type: "card.played", playerId, card, placement: command.placement.position });
  } else if (command.placement) throw new GameRuleError("Все гонщики уже на трассе");
  if (state.phase === "racing")
    next = applyTactic(
      next,
      next.players[playerIndex] as EnginePlayer,
      command.tactic ?? { type: "pass" },
    );
  else if (command.tactic) throw new GameRuleError("В расстановке марафона тактика ещё недоступна");

  next.actionsInCycle += 1;
  next.turnNumber += 1;
  const cycleComplete = next.actionsInCycle >= next.players.length;
  if (!cycleComplete)
    next.turnPlayerId = next.players[(playerIndex + 1) % next.players.length]?.id ?? null;
  else {
    next.actionsInCycle = 0;
    next.turnPlayerId = next.players[next.startingPlayerIndex]?.id ?? null;
    if (state.mode === "marathon" && state.phase === "placement") {
      if (next.players.every((p) => p.placedCount >= 6)) {
        next.phase = "racing";
        next.tick = 0;
        next.pendingMessages.push("Расстановка завершена — гонка началась");
      }
    } else {
      const resolved = resolveRaceTick(next);
      next = resolved.state;
      events.push(resolved.event);
      if (next.tick >= 10) {
        const scored = scoreRound(next);
        next.cumulativeScores = scored.cumulativeScores;
        next.roundResults = scored.roundResults;
        next.result = scored.result;
        next.phase = "finished";
        next.status = "finished";
        next.turnPlayerId = null;
        events.push({ type: "game.finished", result: scored.result });
      }
    }
  }
  next.revision += 1;
  next.acceptedActionIds = [...next.acceptedActionIds.slice(-99), command.actionId];
  if (next.turnPlayerId) events.push({ type: "turn.changed", playerId: next.turnPlayerId });
  return { state: next, events, duplicate: false };
}

export function selectRoster(
  state: EngineGameState,
  playerId: string,
  command: SelectRosterCommand,
): ApplyResult {
  if (state.acceptedActionIds.includes(command.actionId))
    return { state, events: [], duplicate: true };
  if (state.mode !== "marathon" || state.phase !== "rosterSelection")
    throw new GameRuleError("Состав сейчас выбирать нельзя");
  if (state.revision !== command.expectedRevision)
    throw new GameRuleError("Состояние партии устарело");
  const index = state.players.findIndex((p) => p.id === playerId);
  const player = state.players[index];
  if (!player) throw new GameRuleError("Игрок не найден");
  if (
    new Set(command.cardIds).size !== 6 ||
    !command.cardIds.every((id) => player.rosterOptions.some((c) => c.id === id))
  )
    throw new GameRuleError("Выберите шесть разных гонщиков своей команды");
  const players = state.players.map((p) =>
    p.id === playerId
      ? {
          ...p,
          hand: command.cardIds.map((id) => p.rosterOptions.find((c) => c.id === id) as Card),
          rosterReady: true,
        }
      : p,
  );
  const ready = players.every((p) => p.rosterReady);
  const next: EngineGameState = {
    ...state,
    players,
    phase: ready ? "placement" : state.phase,
    turnPlayerId: ready ? (players[state.startingPlayerIndex]?.id ?? null) : null,
    revision: state.revision + 1,
    acceptedActionIds: [...state.acceptedActionIds.slice(-99), command.actionId],
  };
  return {
    state: next,
    events:
      ready && next.turnPlayerId ? [{ type: "turn.changed", playerId: next.turnPlayerId }] : [],
    duplicate: false,
  };
}

export function continueCircuit(
  state: EngineGameState,
  playerId: string,
  actionId: string,
  expectedRevision: number,
  random: () => number = Math.random,
): ApplyResult {
  if (state.acceptedActionIds.includes(actionId)) return { state, events: [], duplicate: true };
  if (state.mode !== "circuit" || state.phase !== "roundResult" || state.round !== 1)
    throw new GameRuleError("Следующий круг сейчас начать нельзя");
  if (state.revision !== expectedRevision) throw new GameRuleError("Состояние партии устарело");
  const host = state.players.find((p) => p.id === playerId);
  if (!host?.isHost) throw new GameRuleError("Следующий круг запускает создатель комнаты");
  const eventCount = EVENT_CARDS_PER_PLAYER[state.players.length as 2 | 3 | 4];
  const startingPlayerIndex = (state.startingPlayerIndex + 1) % state.players.length;
  const players = state.players.map((p, seat) =>
    setupCircuitPlayer({ ...p, eventHand: [] }, eventCount, seat, random),
  );
  const next: EngineGameState = {
    ...state,
    phase: "placement",
    result: null,
    revision: state.revision + 1,
    round: 2,
    tick: 0,
    turnNumber: state.turnNumber + 1,
    startingPlayerIndex,
    actionsInCycle: 0,
    turnPlayerId: players[startingPlayerIndex]?.id ?? null,
    players,
    peloton: [],
    riderRuntime: {},
    gapsAfter: [],
    discard: [],
    pendingMovements: [],
    pendingMessages: [],
    eventFeed: ["Начался второй круг"],
    swapUsedThisTurn: false,
    sprintFormations: [],
    acceptedActionIds: [...state.acceptedActionIds.slice(-99), actionId],
  };
  return {
    state: next,
    events: next.turnPlayerId ? [{ type: "turn.changed", playerId: next.turnPlayerId }] : [],
    duplicate: false,
  };
}

export function publicPlayer(player: EnginePlayer): PlayerState {
  return {
    id: player.id,
    nickname: player.nickname,
    team: player.team,
    ready: player.ready,
    connected: player.connected,
    handCount: player.hand.length,
    deckCount: player.deck.length,
    eventCount: player.eventHand.length,
    rosterReady: player.rosterReady,
    placedCount: player.placedCount,
    isHost: player.isHost,
  };
}

// Compatibility export used by a few external tests; all new clients use applyGameAction.
export const applyPlayCard = applyGameAction;
