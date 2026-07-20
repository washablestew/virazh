import type {
  Card,
  DomainEvent,
  EventCard,
  GameResult,
  HandCard,
  Placement,
  PlayCardCommand,
  PlayerState,
  RiderRole,
  Team,
} from "@virazh/protocol";
import {
  CURRENT_RULES_VERSION,
  eventTypes,
  isEventCard,
  riderRoles,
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
}

export interface EngineGameState {
  rulesVersion: number;
  status: "playing" | "finished";
  revision: number;
  turnPlayerId: string | null;
  turnNumber: number;
  players: EnginePlayer[];
  peloton: Card[];
  result: GameResult | null;
  discard: EventCard[];
  acceptedActionIds: string[];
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

export function createTeamDeck(team: Team): Card[] {
  return riderRoles.flatMap((role) =>
    [1, 2, 3].map((number) => ({ id: `${team}-${role}-${number}`, team, role, number })),
  );
}

export const EVENT_CARDS_PER_PLAYER: Record<2 | 3 | 4, number> = { 2: 2, 3: 3, 4: 4 };

export function createEventCards(playerId: string, count: number): EventCard[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `event-${playerId}-${index + 1}`,
    type: "event" as const,
    event: eventTypes[index % eventTypes.length] ?? "fatigue",
  }));
}

export function shuffle<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    const current = result[index];
    const swap = result[swapIndex];
    if (current === undefined || swap === undefined) continue;
    result[index] = swap;
    result[swapIndex] = current;
  }
  return result;
}

export function createGame(
  participants: GameParticipant[],
  random: () => number = Math.random,
): EngineGameState {
  if (participants.length < 2 || participants.length > 4) {
    throw new GameRuleError("Для старта нужны от 2 до 4 игроков");
  }
  if (new Set(participants.map((player) => player.team)).size !== participants.length) {
    throw new GameRuleError("Команды игроков должны быть уникальны");
  }

  const eventCount = EVENT_CARDS_PER_PLAYER[participants.length as 2 | 3 | 4];
  const players = participants.map<EnginePlayer>((participant, seat) => {
    const riders = shuffle(createTeamDeck(participant.team), random);
    const events = createEventCards(participant.id, eventCount).map((card, index) => ({
      ...card,
      event: eventTypes[(index + seat) % eventTypes.length] ?? "fatigue",
    }));
    return {
      ...participant,
      connected: true,
      ready: true,
      hand: riders.slice(0, 3),
      deck: shuffle([...riders.slice(3), ...events], random),
    };
  });
  const startingIndex = Math.floor(random() * players.length);

  return {
    rulesVersion: CURRENT_RULES_VERSION,
    status: "playing",
    revision: 0,
    turnPlayerId: players[startingIndex]?.id ?? null,
    turnNumber: 1,
    players,
    peloton: [],
    result: null,
    discard: [],
    acceptedActionIds: [],
  };
}

function placementIndex(peloton: Card[], placement: Placement): number | null {
  if (peloton.length === 0) return placement.targetCardId === null ? 0 : null;
  if (placement.targetCardId === null) return null;
  const targetIndex = peloton.findIndex((card) => card.id === placement.targetCardId);
  if (targetIndex < 0) return null;
  return placement.side === "before" ? targetIndex : targetIndex + 1;
}

function canonicalPlacement(peloton: Card[], index: number): Placement {
  if (peloton.length === 0) return { targetCardId: null, side: "after" };
  if (index === 0) return { targetCardId: peloton[0]?.id ?? null, side: "before" };
  return { targetCardId: peloton[index - 1]?.id ?? null, side: "after" };
}

export function getLegalPlacements(peloton: Card[], team: Team, role: RiderRole): Placement[] {
  if (peloton.length === 0) return [{ targetCardId: null, side: "after" }];

  const ownIndices = peloton.flatMap((card, index) => (card.team === team ? [index] : []));
  const indices = new Set<number>();

  if (role === "allRounder") {
    for (let index = 0; index <= peloton.length; index += 1) indices.add(index);
  } else if (ownIndices.length === 0) {
    if (role === "sprinter") indices.add(0);
    indices.add(peloton.length);
  } else if (role === "sprinter") {
    for (const index of ownIndices) {
      indices.add(index);
      indices.add(index + 1);
    }
  } else {
    for (const index of ownIndices) indices.add(index + 1);
  }

  return [...indices]
    .sort((left, right) => left - right)
    .map((index) => canonicalPlacement(peloton, index));
}

function isLegalPlacement(peloton: Card[], card: Card, placement: Placement): boolean {
  const requestedIndex = placementIndex(peloton, placement);
  if (requestedIndex === null) return false;
  return getLegalPlacements(peloton, card.team, card.role).some(
    (legal) => placementIndex(peloton, legal) === requestedIndex,
  );
}

function resolveSprinterAttack(
  peloton: Card[],
  cardId: string,
): { cards: Card[]; moved: string[] } {
  const playedIndex = peloton.findIndex((card) => card.id === cardId);
  const played = peloton[playedIndex];
  if (played?.role !== "sprinter") return { cards: peloton, moved: [] };

  let start = playedIndex;
  let end = playedIndex;
  while (
    start > 0 &&
    peloton[start - 1]?.team === played.team &&
    peloton[start - 1]?.role === "sprinter"
  ) {
    start -= 1;
  }
  while (
    end < peloton.length - 1 &&
    peloton[end + 1]?.team === played.team &&
    peloton[end + 1]?.role === "sprinter"
  ) {
    end += 1;
  }
  if (end - start + 1 < 2 || start === 0) return { cards: peloton, moved: [] };

  const group = peloton.slice(start, end + 1);
  return {
    cards: [...group, ...peloton.slice(0, start), ...peloton.slice(end + 1)],
    moved: group.map((card) => card.id),
  };
}

function resolveMarathonChase(
  peloton: Card[],
  cardId: string,
  placement: Placement,
): {
  cards: Card[];
  pair: [string, string] | null;
  reason: "teammate" | "advance" | "all-rounder-barrier" | null;
  targetCardId: string | null;
  barrierCardIds?: [string, string];
} {
  if (placement.side !== "after" || !placement.targetCardId) {
    return { cards: peloton, pair: null, reason: null, targetCardId: null };
  }
  const marathonIndex = peloton.findIndex((card) => card.id === cardId);
  const marathoner = peloton[marathonIndex];
  const anchorIndex = peloton.findIndex((card) => card.id === placement.targetCardId);
  const anchor = peloton[anchorIndex];
  if (
    marathoner?.role !== "marathoner" ||
    !anchor ||
    anchor.role !== "sprinter" ||
    anchor.team !== marathoner.team ||
    marathonIndex !== anchorIndex + 1
  ) {
    return { cards: peloton, pair: null, reason: null, targetCardId: null };
  }

  let targetIndex = anchorIndex - 1;
  while (targetIndex >= 0 && peloton[targetIndex]?.team !== marathoner.team) targetIndex -= 1;
  const target = peloton[targetIndex];

  if (!target && anchorIndex === 0) {
    return { cards: peloton, pair: null, reason: null, targetCardId: null };
  }

  let insertionIndex = target ? targetIndex + 1 : anchorIndex - 1;
  let reason: "teammate" | "advance" | "all-rounder-barrier" = target ? "teammate" : "advance";
  let barrierCardIds: [string, string] | undefined;

  const lastBarrierRearIndex = target ? targetIndex + 2 : anchorIndex - 1;
  for (let rearIndex = anchorIndex - 1; rearIndex >= lastBarrierRearIndex; rearIndex -= 1) {
    const rear = peloton[rearIndex];
    const front = peloton[rearIndex - 1];
    if (rear?.role === "allRounder" && front?.role === "allRounder") {
      insertionIndex = rearIndex;
      reason = "all-rounder-barrier";
      barrierCardIds = [front.id, rear.id];
      break;
    }
  }

  const pair: [Card, Card] = [anchor, marathoner];
  const withoutPair = peloton.filter(
    (_, index) => index !== anchorIndex && index !== marathonIndex,
  );
  withoutPair.splice(insertionIndex, 0, ...pair);
  return {
    cards: withoutPair,
    pair: [anchor.id, marathoner.id],
    reason,
    targetCardId: target?.id ?? null,
    ...(barrierCardIds ? { barrierCardIds } : {}),
  };
}

export function calculateResult(peloton: Card[]): GameResult {
  const podium = peloton.slice(0, 3);
  if (podium.length !== 3) throw new GameRuleError("Для подиума нужны три гонщика");
  const scores = Object.fromEntries(teamIds.map((team) => [team, 0])) as Record<Team, number>;
  const points = [5, 3, 1] as const;
  podium.forEach((card, index) => {
    scores[card.team] += points[index] ?? 0;
  });
  const winner = [...teamIds].sort((left, right) => {
    const difference = scores[right] - scores[left];
    if (difference !== 0) return difference;
    return (
      podium.findIndex((card) => card.team === left) -
      podium.findIndex((card) => card.team === right)
    );
  })[0];
  if (!winner) throw new GameRuleError("Не удалось определить победителя");
  return {
    podium: podium as [Card, Card, Card],
    scores,
    winner,
    absoluteVictory: podium.every((card) => card.team === winner),
  };
}

export function applyPlayCard(
  state: EngineGameState,
  playerId: string,
  command: PlayCardCommand,
): ApplyResult {
  if (state.acceptedActionIds.includes(command.actionId)) {
    return { state, events: [], duplicate: true };
  }
  if (state.status !== "playing") throw new GameRuleError("Партия уже завершена");
  if (state.rulesVersion !== CURRENT_RULES_VERSION) {
    throw new GameRuleError("Эта партия создана в несовместимой версии правил");
  }
  if (command.expectedRevision !== state.revision) {
    throw new GameRuleError("Состояние партии устарело. Обновите поле и повторите ход");
  }
  if (state.turnPlayerId !== playerId) throw new GameRuleError("Сейчас ход другого игрока");

  const playerIndex = state.players.findIndex((player) => player.id === playerId);
  const player = state.players[playerIndex];
  if (!player) throw new GameRuleError("Игрок не найден");
  const cardIndex = player.hand.findIndex((card) => card.id === command.cardId);
  const card = player.hand[cardIndex];
  if (!card) throw new GameRuleError("Этой карты нет в вашей руке");
  let peloton = [...state.peloton];
  const events: DomainEvent[] = [];
  let playedEvent: EventCard | null = null;
  if (isEventCard(card)) {
    const targetIndex = command.targetCardId
      ? peloton.findIndex((rider) => rider.id === command.targetCardId)
      : -1;
    if (targetIndex < 0) throw new GameRuleError("Выберите гонщика для карты события");
    const target = peloton[targetIndex];
    if (!target) throw new GameRuleError("Выбранный гонщик больше не находится в пелотоне");
    playedEvent = card;
    events.push({ type: "event.played", playerId, card, targetCardId: target.id });
    if (card.event === "injury") {
      peloton.splice(targetIndex, 1);
      events.push({ type: "rider.injured", cardId: target.id });
    } else if (card.event === "breakdown") {
      peloton.splice(targetIndex, 1);
      peloton.push(target);
      events.push({ type: "rider.broken-down", cardId: target.id });
    } else {
      const destination = Math.min(targetIndex + 2, peloton.length - 1);
      peloton.splice(targetIndex, 1);
      peloton.splice(destination, 0, target);
      events.push({
        type: "rider.fatigued",
        cardId: target.id,
        positions: destination - targetIndex,
      });
    }
  } else {
    if (!command.placement || !isLegalPlacement(state.peloton, card, command.placement)) {
      throw new GameRuleError("Эту карту нельзя положить в выбранную позицию");
    }
    const insertAt = placementIndex(state.peloton, command.placement);
    if (insertAt === null) throw new GameRuleError("Опорная карта больше не находится в пелотоне");
    peloton.splice(insertAt, 0, card);
    events.push({ type: "card.played", playerId, card, placement: command.placement });
    if (card.role === "sprinter") {
      const attack = resolveSprinterAttack(peloton, card.id);
      peloton = attack.cards;
      if (attack.moved.length > 0)
        events.push({ type: "sprinters.attacked", cardIds: attack.moved });
    } else if (card.role === "marathoner") {
      const chase = resolveMarathonChase(peloton, card.id, command.placement);
      peloton = chase.cards;
      if (chase.pair && chase.reason) {
        events.push({
          type: "pair.chased",
          cardIds: chase.pair,
          reason: chase.reason,
          targetCardId: chase.targetCardId,
          ...(chase.barrierCardIds ? { barrierCardIds: chase.barrierCardIds } : {}),
        });
      }
    }
  }

  const nextPlayers = state.players.map((item, index) => {
    if (index !== playerIndex) return item;
    const hand = item.hand.filter((held) => held.id !== card.id);
    const deck = [...item.deck];
    const drawn = deck.shift();
    if (drawn) hand.push(drawn);
    return { ...item, hand, deck };
  });
  const finished = nextPlayers.every((item) => item.hand.length === 0 && item.deck.length === 0);
  const nextPlayer = nextPlayers[(playerIndex + 1) % nextPlayers.length];
  const result = finished ? calculateResult(peloton) : null;
  const nextState: EngineGameState = {
    ...state,
    status: finished ? "finished" : "playing",
    revision: state.revision + 1,
    turnPlayerId: finished ? null : (nextPlayer?.id ?? null),
    turnNumber: state.turnNumber + (finished ? 0 : 1),
    players: nextPlayers,
    peloton,
    result,
    discard: playedEvent ? [...state.discard, playedEvent] : state.discard,
    acceptedActionIds: [...state.acceptedActionIds.slice(-99), command.actionId],
  };

  if (result) events.push({ type: "game.finished", result });
  else if (nextState.turnPlayerId)
    events.push({ type: "turn.changed", playerId: nextState.turnPlayerId });
  return { state: nextState, events, duplicate: false };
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
    isHost: player.isHost,
  };
}
