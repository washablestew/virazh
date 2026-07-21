import { getLegalPlacements } from "@virazh/game-engine";
import {
  type Card,
  type CircuitCommand,
  type DomainEvent,
  EVENT_NAMES,
  type EventCard,
  type GameActionCommand,
  type GameMode,
  type HandCard,
  isEventCard,
  MODE_NAMES,
  type Placement,
  ROLE_NAMES,
  type RoomSnapshot,
  type Tactic,
  TEAM_NAMES,
  type Team,
  teamIds,
} from "@virazh/protocol";
import {
  type CSSProperties,
  type FormEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { socket } from "./socket";

const TEAM_COLORS: Record<Team, string> = {
  prima: "#d7422f",
  neva: "#2875b8",
  raketa: "#e09a24",
  luch: "#8d4aa8",
  voshod: "#2d8b68",
};
const PHASE_NAMES = {
  rosterSelection: "Выбор состава",
  placement: "Расстановка",
  racing: "Гонка",
  roundResult: "Итоги круга",
  finished: "Финиш",
  lobby: "Лобби",
} as const;

async function api<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "include",
    body: JSON.stringify(body),
  });
  const raw = await response.text();
  const data = raw
    ? (JSON.parse(raw) as T & { message?: string })
    : ({} as T & { message?: string });
  if (!response.ok) throw new Error(data.message ?? "Сервер временно не принял запрос");
  return data;
}
const roomFromUrl = () =>
  new URL(window.location.href).searchParams.get("room")?.toUpperCase() ?? "";
function updateRoomUrl(code: string | null) {
  const url = new URL(window.location.href);
  code ? url.searchParams.set("room", code) : url.searchParams.delete("room");
  window.history.replaceState(null, "", url);
}

export function App() {
  const [roomCode, setRoomCode] = useState(roomFromUrl);
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [error, setError] = useState("");
  const [rulesOpen, setRulesOpen] = useState(false);
  const [connecting, setConnecting] = useState(Boolean(roomCode));
  const roomCodeRef = useRef(roomCode);
  const seenSnapshot = useRef(false);
  const subscribe = useCallback((code: string) => {
    const normalized = code.toUpperCase();
    setConnecting(true);
    setError("");
    setRoomCode(normalized);
    roomCodeRef.current = normalized;
    updateRoomUrl(normalized);
    socket.connected ? socket.emit("room:subscribe", { code: normalized }) : socket.connect();
  }, []);
  useEffect(() => {
    const onSnapshot = (next: RoomSnapshot) => {
      setSnapshot(next);
      setRoomCode(next.code);
      roomCodeRef.current = next.code;
      setConnecting(false);
      if (!seenSnapshot.current && next.game.status === "playing")
        setError("Состояние гонки восстановлено");
      seenSnapshot.current = true;
    };
    const onRejected = ({ message }: { message: string }) => {
      setError(message);
      setConnecting(false);
    };
    const onConnect = () => {
      if (roomCodeRef.current) socket.emit("room:subscribe", { code: roomCodeRef.current });
    };
    const onDisconnect = (reason: string) => {
      if (roomCodeRef.current && reason !== "io client disconnect")
        setError("Связь прервалась. Восстанавливаем состояние гонки…");
    };
    const onConnectError = () => {
      setConnecting(false);
      setError("Сначала войдите в комнату по имени и коду");
      socket.disconnect();
    };
    socket.on("room:snapshot", onSnapshot);
    socket.on("command:rejected", onRejected);
    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("connect_error", onConnectError);
    if (roomCodeRef.current && !socket.connected) socket.connect();
    return () => {
      socket.off("room:snapshot", onSnapshot);
      socket.off("command:rejected", onRejected);
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("connect_error", onConnectError);
    };
  }, []);
  const leave = () => {
    socket.disconnect();
    setSnapshot(null);
    setRoomCode("");
    roomCodeRef.current = "";
    seenSnapshot.current = false;
    updateRoomUrl(null);
  };
  return (
    <div className="app-shell">
      <header className="site-header">
        <button className="wordmark" type="button" onClick={leave}>
          <span className="wordmark-mark">В</span>
          <span>Вираж</span>
        </button>
        <button className="text-button" type="button" onClick={() => setRulesOpen(true)}>
          Как играть ↗
        </button>
      </header>
      {error && (
        <div className="toast" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => setError("")}>
            ×
          </button>
        </div>
      )}
      {connecting && !snapshot ? (
        <main className="loading-screen">
          <div className="spinner" />
          <p>Возвращаемся в пелотон…</p>
        </main>
      ) : snapshot ? (
        snapshot.game.status === "lobby" ? (
          <Lobby snapshot={snapshot} />
        ) : snapshot.game.status === "finished" ? (
          <Results snapshot={snapshot} leave={leave} />
        ) : (
          <Race snapshot={snapshot} />
        )
      ) : (
        <Home onEnter={subscribe} initialCode={roomCode} />
      )}
      <Rules open={rulesOpen} onClose={() => setRulesOpen(false)} />
    </div>
  );
}

function Home({ onEnter, initialCode }: { onEnter: (code: string) => void; initialCode: string }) {
  const [nickname, setNickname] = useState("");
  const [code, setCode] = useState(initialCode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event: FormEvent, mode: "create" | "join") => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result =
        mode === "create"
          ? await api<{ code: string }>("/api/rooms", { nickname })
          : await api<{ code: string }>(`/api/rooms/${code}/join`, { nickname });
      onEnter(result.code);
    } catch (next) {
      setError(next instanceof Error ? next.message : "Что-то пошло не так");
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="home">
      <section className="hero-copy">
        <p className="eyebrow">Карточная велогонка · 2–4 игрока</p>
        <h1>
          Веди команду.
          <br />
          <em>Разрывай</em> пелотон.
        </h1>
        <p className="hero-description">
          Подбирай состав, береги выносливость и атакуй в нужный момент. Три места. Один финиш.
        </p>
        <div className="route-line">
          <span>СТАРТ</span>
          <i />
          <i />
          <i />
          <span>ФИНИШ</span>
        </div>
      </section>
      <section className="entry-card">
        <div className="entry-number">01</div>
        <h2>Выходи на старт</h2>
        <label>
          <span>Твоё имя</span>
          <input
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
            minLength={2}
            maxLength={20}
            placeholder="Например, Миша"
          />
        </label>
        <form onSubmit={(e) => submit(e, "create")}>
          <button
            className="primary-button"
            type="submit"
            disabled={busy || nickname.trim().length < 2 || code.length > 0}
          >
            Создать комнату <span>→</span>
          </button>
        </form>
        <div className="divider">
          <span>или по приглашению</span>
        </div>
        <form className="join-row" onSubmit={(e) => submit(e, "join")}>
          <input
            aria-label="Код комнаты"
            className="code-input"
            value={code}
            onChange={(e) =>
              setCode(
                e.target.value
                  .toUpperCase()
                  .replace(/[^A-Z2-9]/g, "")
                  .slice(0, 6),
              )
            }
            placeholder="КОД123"
          />
          <button
            className="secondary-button"
            type="submit"
            disabled={busy || nickname.trim().length < 2 || code.length !== 6}
          >
            Войти
          </button>
        </form>
        {error && <p className="form-error">{error}</p>}
      </section>
    </main>
  );
}

function Lobby({ snapshot }: { snapshot: RoomSnapshot }) {
  const { game, code } = snapshot;
  const taken = new Set(game.players.flatMap((p) => (p.team ? [p.team] : [])));
  const canStart = game.players.length >= 2 && game.players.every((p) => p.team && p.ready);
  const share = async () => {
    const url = new URL(window.location.href);
    url.searchParams.set("room", code);
    if (navigator.share) await navigator.share({ title: "Играем в Вираж", url: url.href });
    else await navigator.clipboard.writeText(url.href);
  };
  return (
    <main className="lobby page-width">
      <div className="page-title-row">
        <div>
          <p className="eyebrow">Сбор команд</p>
          <h1>Перед стартом</h1>
        </div>
        <button className="room-code" type="button" onClick={share}>
          <span>Код комнаты</span>
          <strong>{code}</strong>
          <i>Копировать ссылку</i>
        </button>
      </div>
      <section className="mode-picker">
        <p className="eyebrow">Режим гонки</p>
        <div className="mode-switch">
          {(["circuit", "marathon"] as GameMode[]).map((mode) => (
            <button
              type="button"
              key={mode}
              className={game.mode === mode ? "selected" : ""}
              disabled={!game.you.isHost || game.you.ready}
              onClick={() => socket.emit("lobby:set-mode", { mode })}
            >
              <strong>{MODE_NAMES[mode]}</strong>
              <small>
                {mode === "circuit" ? "2 круга · случайная колода" : "Выбери 6 гонщиков · 1 заезд"}
              </small>
            </button>
          ))}
        </div>
      </section>
      <section className="lobby-grid">
        <div className="team-picker">
          <div className="section-heading">
            <span>01</span>
            <div>
              <h2>Выбери команду</h2>
              <p>Команды различаются цветом, состав одинаков.</p>
            </div>
          </div>
          <div className="team-list">
            {teamIds.map((team) => {
              const selected = game.you.team === team;
              const unavailable = taken.has(team) && !selected;
              return (
                <button
                  key={team}
                  type="button"
                  className={`team-option ${selected ? "selected" : ""}`}
                  disabled={unavailable || game.you.ready}
                  onClick={() => socket.emit("lobby:select-team", { team })}
                  style={{ "--team": TEAM_COLORS[team] } as CSSProperties}
                >
                  <span className="team-badge">{TEAM_NAMES[team][0]}</span>
                  <strong>{TEAM_NAMES[team]}</strong>
                  <small>{unavailable ? "Занята" : selected ? "Твоя команда" : "Свободна"}</small>
                  <i>{selected ? "✓" : "→"}</i>
                </button>
              );
            })}
          </div>
        </div>
        <div className="riders-panel">
          <div className="section-heading">
            <span>02</span>
            <div>
              <h2>Участники</h2>
              <p>{game.players.length} из 4 на старте</p>
            </div>
          </div>
          <div className="rider-list">
            {game.players.map((p, index) => (
              <div className="rider-row" key={p.id}>
                <span className="position">{String(index + 1).padStart(2, "0")}</span>
                <span
                  className="avatar"
                  style={{ background: p.team ? TEAM_COLORS[p.team] : undefined }}
                >
                  {p.nickname[0]?.toUpperCase()}
                </span>
                <div>
                  <strong>
                    {p.nickname} {p.id === game.you.id && <em>это ты</em>}
                  </strong>
                  <small>{p.team ? TEAM_NAMES[p.team] : "Выбирает команду"}</small>
                </div>
                <span className={`status-dot ${p.ready ? "ready" : ""}`}>
                  {p.ready ? "Готов" : "Ждём"}
                </span>
              </div>
            ))}
          </div>
          <button
            className="ready-button"
            type="button"
            disabled={!game.you.team}
            onClick={() => socket.emit("lobby:set-ready", { ready: !game.you.ready })}
          >
            {game.you.ready ? "Отменить готовность" : "Я готов"}
          </button>
          {game.you.isHost && (
            <button
              className="primary-button start-button"
              type="button"
              disabled={!canStart}
              onClick={() => socket.emit("game:start")}
            >
              Начать гонку <span>→</span>
            </button>
          )}
        </div>
      </section>
    </main>
  );
}

function placementToIndex(peloton: Card[], placement: Placement) {
  if (!placement.targetCardId) return 0;
  const target = peloton.findIndex((c) => c.id === placement.targetCardId);
  return placement.side === "before" ? target : target + 1;
}
function RosterSelection({ snapshot }: { snapshot: RoomSnapshot }) {
  const game = snapshot.game;
  const [selected, setSelected] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  if (game.you.rosterReady)
    return (
      <main className="loading-screen">
        <div className="spinner" />
        <h2>Состав сохранён</h2>
        <p>Соперники ещё выбирают гонщиков. Твой состав скрыт.</p>
      </main>
    );
  const submit = () => {
    const command = {
      actionId: crypto.randomUUID(),
      expectedRevision: game.revision,
      cardIds: selected,
    };
    setPending(true);
    socket.emit("game:select-roster", command);
  };
  return (
    <main className="roster page-width">
      <p className="eyebrow">Марафон · тайный выбор</p>
      <h1>Выбери 6 гонщиков</h1>
      <p>Соперники увидят их только во время расстановки.</p>
      <div className="roster-grid">
        {game.you.rosterOptions.map((card) => (
          <button
            type="button"
            key={card.id}
            className={selected.includes(card.id) ? "selected" : ""}
            disabled={pending || (!selected.includes(card.id) && selected.length >= 6)}
            onClick={() =>
              setSelected((list) =>
                list.includes(card.id) ? list.filter((id) => id !== card.id) : [...list, card.id],
              )
            }
          >
            <RaceCard card={card} />
          </button>
        ))}
      </div>
      <button
        className="primary-button"
        type="button"
        disabled={selected.length !== 6 || pending}
        onClick={submit}
      >
        {pending ? "Сохраняем…" : `Подтвердить состав ${selected.length}/6`} <span>→</span>
      </button>
    </main>
  );
}

function useFlip(revision: number, disabled: boolean) {
  const nodes = useRef(new Map<string, HTMLElement>());
  const previous = useRef(new Map<string, DOMRect>());
  const [animating, setAnimating] = useState(false);
  useLayoutEffect(() => {
    void revision;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const next = new Map<string, DOMRect>();
    nodes.current.forEach((node, id) => {
      next.set(id, node.getBoundingClientRect());
    });
    if (!disabled && !reduce && previous.current.size) {
      let moved = false;
      next.forEach((rect, id) => {
        const old = previous.current.get(id);
        const node = nodes.current.get(id);
        if (!old || !node) return;
        const dx = old.left - rect.left;
        const dy = old.top - rect.top;
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
          moved = true;
          node.animate(
            [
              {
                transform: `translate(${dx}px, ${dy}px)`,
                zIndex: 20,
                boxShadow: "0 16px 30px #0005",
              },
              { transform: "translate(0, 0)", zIndex: 20, boxShadow: "0 0 0 transparent" },
            ],
            { duration: 700, easing: "cubic-bezier(.2,.8,.2,1)" },
          );
        }
      });
      if (moved) {
        setAnimating(true);
        const timer = window.setTimeout(() => setAnimating(false), 720);
        previous.current = next;
        return () => window.clearTimeout(timer);
      }
    }
    previous.current = next;
  }, [revision, disabled]);
  return {
    animating,
    register: (id: string) => (node: HTMLElement | null) => {
      if (node) nodes.current.set(id, node);
      else nodes.current.delete(id);
    },
  };
}

function Race({ snapshot }: { snapshot: RoomSnapshot }) {
  const { game } = snapshot;
  if (game.phase === "rosterSelection") return <RosterSelection snapshot={snapshot} />;
  return game.mode === "circuit" ? (
    <CircuitRaceBoard snapshot={snapshot} />
  ) : (
    <MarathonRaceBoard snapshot={snapshot} />
  );
}

const RIDER_HELP = {
  sprinter: {
    stats: "Скорость 3 · две ступени выносливости по 3 такта",
    text: "Ставится рядом со своим гонщиком. За своим марафонцем идёт на колесе: копирует его скорость и не тратит выносливость.",
  },
  allRounder: {
    stats: "Скорость 2 · выносливость 5/5",
    text: "Ставится непосредственно за своим гонщиком. Если это первый гонщик команды — только в хвост.",
  },
  marathoner: {
    stats: "Скорость 1 · выносливость не расходуется",
    text: "Ставится непосредственно за своим гонщиком. Если это первый гонщик команды — только в хвост.",
  },
} as const;
const EVENT_HELP = {
  injury: "Убрать выбранного гонщика соперника с трассы.",
  breakdown: "Отправить выбранного гонщика соперника в хвост пелотона.",
  fatigue: "Сместить выбранного гонщика соперника назад на две позиции.",
  gel: "Дать своему гонщику +1 к скорости до конца текущего круга.",
} as const;

function CircuitRaceBoard({ snapshot }: { snapshot: RoomSnapshot }) {
  const { game } = snapshot;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [swapMode, setSwapMode] = useState(false);
  const [swapFirst, setSwapFirst] = useState<string | null>(null);
  const [swapSecond, setSwapSecond] = useState<string | null>(null);
  const [pending, setPending] = useState<CircuitCommand | null>(null);
  const [slow, setSlow] = useState(false);
  const [feedOpen, setFeedOpen] = useState(false);
  const [tickEvent, setTickEvent] = useState<Extract<
    DomainEvent,
    { type: "tick.resolved" }
  > | null>(null);
  const yourTurn = game.turnPlayerId === game.you.id;
  const current = game.players.find((player) => player.id === game.turnPlayerId);
  const selected = game.you.hand.find((card) => card.id === selectedId);
  const selectedRider = selected && !isEventCard(selected) ? selected : undefined;
  const selectedEvent = selected && isEventCard(selected) ? selected : undefined;
  const flip = useFlip(game.revision, game.revision === 0);
  const blocked = Boolean(pending) || flip.animating;
  useEffect(() => {
    let clearTimer: number | undefined;
    const handler = (event: DomainEvent) => {
      if (event.type !== "tick.resolved") return;
      setTickEvent(event);
      if (clearTimer) window.clearTimeout(clearTimer);
      clearTimer = window.setTimeout(() => setTickEvent(null), 1100);
    };
    socket.on("game:event", handler);
    return () => {
      if (clearTimer) window.clearTimeout(clearTimer);
      socket.off("game:event", handler);
    };
  }, []);
  const legalByIndex = useMemo(
    () =>
      !selectedRider || !yourTurn || blocked
        ? new Map<number, Placement>()
        : new Map(
            getLegalPlacements(game.peloton, selectedRider.team, selectedRider.role).map(
              (placement) => [placementToIndex(game.peloton, placement), placement],
            ),
          ),
    [game.peloton, selectedRider, yourTurn, blocked],
  );
  const firstIndex = game.peloton.findIndex((card) => card.id === swapFirst);
  const secondIndex = game.peloton.findIndex((card) => card.id === swapSecond);
  const swapGap = firstIndex >= 0 && secondIndex >= 0 ? Math.max(firstIndex, secondIndex) : -1;

  const send = useCallback((command: CircuitCommand) => {
    setPending(command);
    socket.emit("game:action", command);
  }, []);
  useEffect(() => {
    if (!pending || game.revision <= pending.expectedRevision) return;
    setPending(null);
    setSelectedId(null);
    setSwapMode(false);
    setSwapFirst(null);
    setSwapSecond(null);
  }, [game.revision, pending]);
  useEffect(() => {
    if (!pending) {
      setSlow(false);
      return;
    }
    const timer = window.setTimeout(() => setSlow(true), 2000);
    const resend = () => socket.emit("game:action", pending);
    const rejected = ({ actionId }: { actionId?: string }) => {
      if (actionId === pending.actionId) setPending(null);
    };
    socket.on("connect", resend);
    socket.on("command:rejected", rejected);
    return () => {
      window.clearTimeout(timer);
      socket.off("connect", resend);
      socket.off("command:rejected", rejected);
    };
  }, [pending]);

  const playRider = (position: Placement) => {
    if (!selectedRider || blocked) return;
    send({
      kind: "circuit.play-rider",
      actionId: crypto.randomUUID(),
      expectedRevision: game.revision,
      cardId: selectedRider.id,
      position,
    });
  };
  const playEvent = (target: Card) => {
    if (!selectedEvent || blocked) return;
    const valid =
      selectedEvent.event === "gel" ? target.team === game.you.team : target.team !== game.you.team;
    if (!valid) return;
    send({
      kind: "circuit.play-event",
      actionId: crypto.randomUUID(),
      expectedRevision: game.revision,
      cardId: selectedEvent.id,
      targetCardId: target.id,
    });
  };
  const chooseSwapCard = (card: Card, index: number) => {
    if (!swapMode || card.team !== game.you.team || blocked) return;
    if (!swapFirst) {
      setSwapFirst(card.id);
      return;
    }
    const adjacent = Math.abs(firstIndex - index) === 1;
    const left = Math.min(firstIndex, index);
    const crossesGap = game.gapsAfter.includes(game.peloton[left]?.id ?? "");
    if (!adjacent || crossesGap) {
      setSwapFirst(card.id);
      setSwapSecond(null);
      return;
    }
    setSwapSecond(card.id);
  };
  const confirmSwap = () => {
    if (!swapFirst || !swapSecond || blocked) return;
    const frontCardId = game.peloton[Math.min(firstIndex, secondIndex)]?.id;
    const backCardId = game.peloton[Math.max(firstIndex, secondIndex)]?.id;
    if (!frontCardId || !backCardId) return;
    send({
      kind: "circuit.swap",
      actionId: crypto.randomUUID(),
      expectedRevision: game.revision,
      frontCardId,
      backCardId,
    });
  };

  if (game.phase === "roundResult" && game.result) return <RoundResult snapshot={snapshot} />;
  return (
    <main className="race circuit-race">
      <section className="race-topbar page-width">
        <div>
          <p className="eyebrow">
            Круговая гонка · круг {game.round} · такт {game.tick}
          </p>
          <h1>
            {flip.animating
              ? "Пелотон перестраивается…"
              : pending
                ? slow
                  ? "Ход отправлен — сервер отвечает медленнее обычного"
                  : "Отправляем ход…"
                : yourTurn
                  ? game.swapUsedThisTurn
                    ? "Обмен выполнен — разыграй карту"
                    : "Твой ход"
                  : `Ходит ${current?.nickname ?? "соперник"}`}
          </h1>
        </div>
        <div className="mini-standings">
          {game.players.map((player) => (
            <div key={player.id} className={player.id === game.turnPlayerId ? "active" : ""}>
              <span style={{ background: player.team ? TEAM_COLORS[player.team] : undefined }}>
                {player.nickname[0]}
              </span>
              <small>{player.nickname}</small>
              <strong>{player.handCount}</strong>
            </div>
          ))}
        </div>
      </section>
      <section className="track-section">
        <div className="track-label page-width">
          <span>ГОЛОВА ГОНКИ</span>
          <i />
          <span>ХВОСТ ПЕЛОТОНА</span>
        </div>
        <div className="peloton-scroll page-width">
          <div className="peloton peloton-linear">
            {Array.from({ length: game.peloton.length + 1 }, (_, index) => {
              const placement = legalByIndex.get(index);
              const card = game.peloton[index];
              const previous = game.peloton[index - 1];
              const pairGap = swapGap === index;
              const formation = game.sprintFormations.find((candidate) => {
                const boundary = candidate.cardIds.indexOf(card?.id ?? "");
                return (
                  boundary > 0 &&
                  candidate.cardIds[boundary - 1] === previous?.id &&
                  (candidate.type === "pair" || boundary === 1)
                );
              });
              return (
                <div className="peloton-segment" key={card?.id ?? `tail-${index}`}>
                  <div className="placement-slot">
                    {pairGap ? (
                      <button
                        className="swap-confirm"
                        type="button"
                        disabled={blocked}
                        onClick={confirmSwap}
                        aria-label="Поменять выбранных гонщиков"
                      >
                        ↔
                      </button>
                    ) : placement ? (
                      <button
                        className="drop-zone legal"
                        type="button"
                        disabled={blocked}
                        onClick={() => playRider(placement)}
                        aria-label={`Выложить гонщика на позицию ${index + 1}`}
                      >
                        +
                      </button>
                    ) : null}
                    {previous && game.gapsAfter.includes(previous.id) && (
                      <span className="gap-marker">РАЗРЫВ</span>
                    )}
                    {formation && !placement && !pairGap && (
                      <span
                        className={`formation-marker ${formation.type} ${formation.status}`}
                        title={
                          formation.status === "spent"
                            ? "Бонус уже использован"
                            : "Построение готово"
                        }
                      >
                        {formation.type === "trio" ? "СПРИНТЕРСКИЙ ПОЕЗД" : "СВЯЗКА"}
                      </span>
                    )}
                  </div>
                  {card && (
                    <button
                      ref={flip.register(card.id)}
                      type="button"
                      className={`peloton-card ${swapFirst === card.id || swapSecond === card.id ? "swap-selected" : ""} ${selectedEvent && (selectedEvent.event === "gel" ? card.team === game.you.team : card.team !== game.you.team) ? "event-target" : ""} ${tickEvent?.formations.some((effect) => effect.cardIds.includes(card.id)) ? "formation-active" : ""}`}
                      disabled={!yourTurn || blocked}
                      onClick={() =>
                        selectedEvent ? playEvent(card) : chooseSwapCard(card, index)
                      }
                    >
                      <RaceCard
                        card={card}
                        compact
                        position={index + 1}
                        runtime={game.riderRuntime[card.id]}
                        leader={index === 0}
                        speedOverride={tickEvent?.effectiveSpeeds[card.id]}
                      />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
        <div className="page-width">
          <EventFeed messages={game.eventFeed} open={feedOpen} setOpen={setFeedOpen} />
        </div>
      </section>
      <section className="hand-area page-width">
        <div className="hand-heading">
          <div>
            <p className="eyebrow">Твой ход</p>
            <h2>Выбери карту из руки</h2>
          </div>
          <button
            className={`swap-mode-button ${swapMode ? "selected" : ""}`}
            type="button"
            disabled={!yourTurn || blocked || game.swapUsedThisTurn}
            onClick={() => {
              setSwapMode(!swapMode);
              setSelectedId(null);
              setSwapFirst(null);
              setSwapSecond(null);
            }}
          >
            {game.swapUsedThisTurn ? "Соседи уже поменяны" : "Поменять соседей"}
          </button>
        </div>
        {swapMode && (
          <p className="action-help">
            Выбери своего гонщика, затем соседнего гонщика своей команды. Нажми ↔ между ними. Обмен
            не завершает ход.
          </p>
        )}
        <div className="hand-cards">
          {game.you.hand.map((card: HandCard) => (
            <button
              type="button"
              key={card.id}
              className={`hand-card-button ${selectedId === card.id ? "selected" : ""}`}
              disabled={!yourTurn || blocked || swapMode}
              onClick={() => setSelectedId(selectedId === card.id ? null : card.id)}
            >
              {isEventCard(card) ? <EventCardView card={card} /> : <RaceCard card={card} />}
            </button>
          ))}
          <div className="deck-counter">
            <span>{game.you.deckCount}</span>
            <small>в колоде</small>
          </div>
        </div>
        {selected && (
          <aside className="card-description" aria-live="polite">
            <p className="eyebrow">Описание карты</p>
            {isEventCard(selected) ? (
              <>
                <h3>{EVENT_NAMES[selected.event]}</h3>
                <strong>{EVENT_HELP[selected.event]}</strong>
                <p>Выбери подсвеченного гонщика на трассе, чтобы разыграть событие.</p>
              </>
            ) : (
              <>
                <h3>{ROLE_NAMES[selected.role]}</h3>
                <strong>{RIDER_HELP[selected.role].stats}</strong>
                <p>{RIDER_HELP[selected.role].text}</p>
                <p>Выбери доступный знак + на трассе.</p>
              </>
            )}
          </aside>
        )}
      </section>
    </main>
  );
}

function MarathonRaceBoard({ snapshot }: { snapshot: RoomSnapshot }) {
  const { game } = snapshot;
  const [selectedRider, setSelectedRider] = useState<string | null>(null);
  const [draftPlacement, setDraftPlacement] = useState<
    { cardId: string; position: Placement } | undefined
  >();
  const [selectedEvent, setSelectedEvent] = useState<string | null>(null);
  const [tactic, setTactic] = useState<Tactic>({ type: "pass" });
  const [swapFront, setSwapFront] = useState<string | null>(null);
  const [pending, setPending] = useState<GameActionCommand | null>(null);
  const [feed, setFeed] = useState(game.eventFeed);
  const [feedOpen, setFeedOpen] = useState(false);
  const [slow, setSlow] = useState(false);
  const riderHand = game.you.hand.filter((card): card is Card => !isEventCard(card));
  const yourTurn = game.turnPlayerId === game.you.id;
  const current = game.players.find((p) => p.id === game.turnPlayerId);
  const placementRequired = game.phase === "placement";
  const selectedCard = riderHand.find((c) => c.id === selectedRider);
  const selectedEventCard = game.you.eventHand.find((c) => c.id === selectedEvent);
  const flip = useFlip(game.revision, game.revision === 0);
  const blocked = Boolean(pending) || flip.animating;
  const legalByIndex = useMemo(
    () =>
      !selectedCard || !yourTurn || blocked
        ? new Map<number, Placement>()
        : new Map(
            getLegalPlacements(game.peloton, selectedCard.team, selectedCard.role, game.mode).map(
              (p) => [placementToIndex(game.peloton, p), p],
            ),
          ),
    [game.peloton, selectedCard, yourTurn, blocked, game.mode],
  );
  useEffect(() => {
    const handler = (event: DomainEvent) => {
      if (event.type === "tick.resolved") setFeed((old) => [...old, ...event.messages].slice(-5));
    };
    socket.on("game:event", handler);
    return () => {
      socket.off("game:event", handler);
    };
  }, []);
  useEffect(() => {
    if (!pending) return;
    if (game.revision > pending.expectedRevision) {
      setPending(null);
      setDraftPlacement(undefined);
      setSelectedRider(null);
      setSelectedEvent(null);
      setTactic({ type: "pass" });
      setSwapFront(null);
    }
  }, [game.revision, pending]);
  useEffect(() => {
    if (!pending) {
      setSlow(false);
      return;
    }
    const timer = window.setTimeout(() => setSlow(true), 2000);
    return () => clearTimeout(timer);
  }, [pending]);
  if (game.phase === "roundResult" && game.result) return <RoundResult snapshot={snapshot} />;
  const choosePlacement = (position: Placement) => {
    if (selectedCard) setDraftPlacement({ cardId: selectedCard.id, position });
  };
  const chooseTarget = (card: Card) => {
    if (!selectedEventCard) return;
    if (selectedEventCard.event === "gel" && card.team !== game.you.team) return;
    setTactic({ type: "event", cardId: selectedEventCard.id, targetCardId: card.id });
  };
  const chooseSwap = (card: Card, index: number) => {
    if (card.team !== game.you.team) return;
    if (!swapFront) {
      setSwapFront(card.id);
      return;
    }
    const frontIndex = game.peloton.findIndex((c) => c.id === swapFront);
    if (Math.abs(frontIndex - index) !== 1) {
      setSwapFront(card.id);
      return;
    }
    const first = Math.min(frontIndex, index);
    const front = game.peloton[first];
    const back = game.peloton[first + 1];
    if (front && back) setTactic({ type: "swap", frontCardId: front.id, backCardId: back.id });
  };
  const submit = () => {
    if (!yourTurn || blocked || (placementRequired && !draftPlacement)) return;
    const command: GameActionCommand = {
      actionId: crypto.randomUUID(),
      expectedRevision: game.revision,
      ...(draftPlacement ? { placement: draftPlacement } : {}),
      ...(game.mode === "circuit" || game.phase === "racing" ? { tactic } : {}),
    };
    setPending(command);
    socket.emit("game:action", command);
  };
  return (
    <main className="race">
      <section className="race-topbar page-width">
        <div>
          <p className="eyebrow">
            {MODE_NAMES[game.mode]} · круг {game.round} · такт {game.tick}/10 ·{" "}
            {PHASE_NAMES[game.phase]}
          </p>
          <h1>
            {flip.animating
              ? "Пелотон перестраивается…"
              : pending
                ? slow
                  ? "Ход принят — сервер отвечает медленнее обычного"
                  : "Отправляем ход…"
                : yourTurn
                  ? "Твой ход"
                  : `Ходит ${current?.nickname ?? "соперник"}`}
          </h1>
        </div>
        <div className="mini-standings">
          {game.players.map((p) => (
            <div key={p.id} className={p.id === game.turnPlayerId ? "active" : ""}>
              <span style={{ background: p.team ? TEAM_COLORS[p.team] : undefined }}>
                {p.nickname[0]}
              </span>
              <small>{p.nickname}</small>
              <strong>{p.handCount}</strong>
            </div>
          ))}
        </div>
      </section>
      <section className="track-section">
        <div className="track-label page-width">
          <span>ГОЛОВА ГОНКИ</span>
          <i />
          <span>ХВОСТ ПЕЛОТОНА</span>
        </div>
        <div className="race-layout">
          <div className="peloton-scroll">
            <div
              className="peloton"
              style={{ "--card-count": game.peloton.length } as CSSProperties}
            >
              {Array.from({ length: game.peloton.length + 1 }, (_, index) => {
                const placement = legalByIndex.get(index);
                const card = game.peloton[index];
                const gap = card && game.gapsAfter.includes(card.id);
                return (
                  <div className={`peloton-unit ${gap ? "has-gap" : ""}`} key={card?.id ?? "tail"}>
                    <button
                      className={`drop-zone ${placement ? "legal" : ""}`}
                      type="button"
                      disabled={!placement || blocked}
                      onClick={() => placement && choosePlacement(placement)}
                    >
                      <span>+</span>
                    </button>
                    {card && (
                      <button
                        ref={flip.register(card.id)}
                        type="button"
                        className={`peloton-card ${tactic.type === "event" && tactic.targetCardId === card.id ? "event-selected" : ""} ${swapFront === card.id ? "swap-selected" : ""}`}
                        disabled={blocked || !yourTurn}
                        onClick={() =>
                          selectedEventCard
                            ? chooseTarget(card)
                            : game.phase === "racing" || game.mode === "circuit"
                              ? chooseSwap(card, index)
                              : undefined
                        }
                      >
                        <RaceCard
                          card={card}
                          compact
                          position={index + 1}
                          runtime={game.riderRuntime[card.id]}
                        />
                      </button>
                    )}
                    {gap && <span className="gap-marker">РАЗРЫВ</span>}
                  </div>
                );
              })}
            </div>
          </div>
          <EventFeed messages={feed} open={feedOpen} setOpen={setFeedOpen} />
        </div>
      </section>
      <section className="hand-area page-width">
        <div className="hand-heading">
          <div>
            <p className="eyebrow">Твой ход</p>
            <h2>
              {placementRequired && !draftPlacement
                ? "1. Выложи гонщика"
                : "2. Выбери тактику или пас"}
            </h2>
          </div>
          <button
            className="primary-button action-submit"
            type="button"
            disabled={!yourTurn || blocked || (placementRequired && !draftPlacement)}
            onClick={submit}
          >
            {pending ? "Отправляем…" : "Завершить ход"} <span>→</span>
          </button>
        </div>
        <div className="hand-cards">
          {riderHand.map((card) => (
            <button
              type="button"
              key={card.id}
              className={`hand-card-button ${selectedRider === card.id ? "selected" : ""}`}
              disabled={!yourTurn || blocked || Boolean(draftPlacement)}
              onClick={() => setSelectedRider(selectedRider === card.id ? null : card.id)}
            >
              <RaceCard card={card} />
            </button>
          ))}
          <div className="deck-counter">
            <span>{game.you.deckCount}</span>
            <small>в колоде</small>
          </div>
        </div>
        <div className="tactics">
          <button
            type="button"
            className={tactic.type === "pass" ? "selected" : ""}
            onClick={() => {
              setTactic({ type: "pass" });
              setSelectedEvent(null);
              setSwapFront(null);
            }}
          >
            Пас
          </button>
          <button
            type="button"
            className={swapFront ? "selected" : ""}
            onClick={() => {
              setSelectedEvent(null);
              setSwapFront(swapFront ? null : "choose");
              setTactic({ type: "pass" });
            }}
          >
            Поменять соседей
          </button>
          {game.you.eventHand.map((card) => (
            <button
              type="button"
              key={card.id}
              className={selectedEvent === card.id ? "selected" : ""}
              onClick={() => {
                setSelectedEvent(card.id);
                setSwapFront(null);
                setTactic({ type: "pass" });
              }}
            >
              <EventCardView card={card} />
            </button>
          ))}
        </div>
      </section>
    </main>
  );
}

function EventFeed({
  messages,
  open,
  setOpen,
}: {
  messages: string[];
  open: boolean;
  setOpen: (value: boolean) => void;
}) {
  const visibleMessages = messages
    .map((message, sequence) => ({ id: `${sequence}:${message}`, message }))
    .slice(open ? -50 : -1)
    .reverse();
  return (
    <aside className={`event-feed ${open ? "open" : ""}`} aria-live="polite">
      <div>
        <p className="eyebrow">Что происходит</p>
        <button type="button" onClick={() => setOpen(!open)}>
          {open ? "Свернуть" : "Все события"}
        </button>
      </div>
      {messages.length ? (
        <ol>
          {visibleMessages.map(({ id, message }) => (
            <li key={id}>{message}</li>
          ))}
        </ol>
      ) : (
        <p>После такта здесь появятся объяснения движения.</p>
      )}
    </aside>
  );
}
function RoundResult({ snapshot }: { snapshot: RoomSnapshot }) {
  const game = snapshot.game;
  const result = game.result;
  if (!result) return null;
  return (
    <main className="results page-width">
      <p className="eyebrow">Первый круг завершён</p>
      <h1>Лидер — {TEAM_NAMES[result.winner]}</h1>
      <Podium result={result} />
      {game.you.isHost ? (
        <button
          className="primary-button"
          type="button"
          onClick={() =>
            socket.emit("game:continue", {
              actionId: crypto.randomUUID(),
              expectedRevision: game.revision,
            })
          }
        >
          Начать второй круг <span>→</span>
        </button>
      ) : (
        <p>Создатель комнаты запустит второй круг.</p>
      )}
    </main>
  );
}

function RaceCard({
  card,
  compact = false,
  position,
  runtime,
  leader = false,
  speedOverride,
}: {
  card: Card;
  compact?: boolean;
  position?: number;
  leader?: boolean;
  speedOverride?: number | undefined;
  runtime?:
    | { speed: number; staminaUsed: number; gelBonus: number; sheltered: boolean }
    | undefined;
}) {
  const initialSpeed = card.role === "sprinter" ? 3 : card.role === "allRounder" ? 2 : 1;
  const stamina = (() => {
    if (card.role === "marathoner") return "выносливость не расходуется";
    const used = runtime?.staminaUsed ?? 0;
    if (card.role === "allRounder") return `выносливость ${Math.max(0, 5 - used)}/5`;
    if (used >= 6) return "истощён";
    return `выносливость ${3 - (used % 3)}/3`;
  })();
  const tags = [
    runtime?.sheltered ? "на колесе" : "",
    stamina,
    leader ? "ветер −1" : "",
    runtime?.gelBonus ? `гель +${runtime.gelBonus}` : "",
  ].filter(Boolean);
  return (
    <article
      className={`race-card ${compact ? "compact" : ""} ${position && position <= 3 ? `podium-position podium-${position}` : ""}`}
      style={{ "--team": TEAM_COLORS[card.team] } as CSSProperties}
    >
      <div className="card-top">
        <span>{position ? String(position).padStart(2, "0") : TEAM_NAMES[card.team]}</span>
        <strong>СКР {speedOverride ?? runtime?.speed ?? initialSpeed}</strong>
      </div>
      <div className={`cyclist-icon ${card.role}`} aria-hidden="true">
        <svg viewBox="0 0 120 76">
          <title>Велосипедист</title>
          <circle cx="27" cy="55" r="17" />
          <circle cx="93" cy="55" r="17" />
          <circle className="rider-head" cx="67" cy="12" r="7" />
          <path d="M27 55 46 30h24l23 25M46 30l17 25H27m36 0 13-32m-13 32h30M58 23l-12 7m30-7 13 3" />
        </svg>
      </div>
      <div className="card-bottom">
        <strong>{ROLE_NAMES[card.role]}</strong>
        <small>{tags.join(" · ")}</small>
      </div>
    </article>
  );
}
function EventCardView({ card }: { card: EventCard }) {
  const symbols = { injury: "✚", breakdown: "⚙", fatigue: "−2", gel: "+1" } as const;
  return (
    <article className={`race-card event-card ${card.event}`}>
      <div className="card-top">
        <span>СОБЫТИЕ</span>
        <strong>{symbols[card.event]}</strong>
      </div>
      <div className="event-icon">{symbols[card.event]}</div>
      <div className="card-bottom">
        <strong>{EVENT_NAMES[card.event]}</strong>
        <small>{EVENT_HELP[card.event]}</small>
      </div>
    </article>
  );
}
function Podium({ result }: { result: NonNullable<RoomSnapshot["game"]["result"]> }) {
  return (
    <div className="podium">
      {[1, 0, 2].map((index) => {
        const card = result.podium[index];
        return card ? (
          <div className={`podium-place place-${index + 1}`} key={card.id}>
            <RaceCard card={card} />
            <div className="podium-block">
              <strong>{index + 1}</strong>
              <span>{[5, 3, 1][index]} оч.</span>
            </div>
          </div>
        ) : null;
      })}
    </div>
  );
}
function Results({ snapshot, leave }: { snapshot: RoomSnapshot; leave: () => void }) {
  const result = snapshot.game.result;
  if (!result) return null;
  return (
    <main className="results page-width">
      <p className="eyebrow">Гонка завершена</p>
      <h1>{TEAM_NAMES[result.winner]} берёт финиш</h1>
      <p className="result-lead">
        {result.absoluteVictory
          ? "Абсолютная победа — весь подиум одной команды."
          : snapshot.game.mode === "circuit"
            ? "Результат двух кругов по сумме очков."
            : "Итоговая тройка марафона."}
      </p>
      <Podium result={result} />
      <div className="scoreboard">
        {snapshot.game.players
          .slice()
          .sort(
            (a, b) => (result.scores[b.team as Team] ?? 0) - (result.scores[a.team as Team] ?? 0),
          )
          .map((p, index) => (
            <div key={p.id}>
              <span>{index + 1}</span>
              <i style={{ background: p.team ? TEAM_COLORS[p.team] : undefined }} />
              <strong>{p.team ? TEAM_NAMES[p.team] : p.nickname}</strong>
              <b>{p.team ? result.scores[p.team] : 0}</b>
            </div>
          ))}
      </div>
      <button className="primary-button result-button" type="button" onClick={leave}>
        На главную <span>→</span>
      </button>
    </main>
  );
}
function Rules({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null;
  return (
    <div className="modal-backdrop">
      <button className="modal-dismiss" type="button" onClick={onClose} />
      <section className="rules-modal" role="dialog" aria-modal="true">
        <button className="modal-close" type="button" onClick={onClose}>
          ×
        </button>
        <p className="eyebrow">Правила версии 6</p>
        <h2>Как проходит гонка</h2>
        <ol>
          <li>
            <span>01</span>
            <div>
              <strong>Собери пелотон</strong>
              <p>
                В круговой гонке карты приходят случайно, в марафоне ты тайно выбираешь шесть
                гонщиков.
              </p>
            </div>
          </li>
          <li>
            <span>02</span>
            <div>
              <strong>Следи за скоростью</strong>
              <p>
                Гонщик с большей скоростью обгоняет более медленных чужих и своих. При равной
                скорости порядок не меняется. Спринтер на колесе у своего марафонца не обгоняет его
                и бережёт выносливость.
              </p>
            </div>
          </li>
          <li>
            <span>03</span>
            <div>
              <strong>Меняй тактику</strong>
              <p>
                Два соседних свежих спринтера одной команды делают рывок через ближайшего соперника.
                Три спринтера образуют поезд и получают +1 к скорости на такт. Обе связки тратят
                дополнительную выносливость.
              </p>
            </div>
          </li>
          <li>
            <span>04</span>
            <div>
              <strong>Возьми подиум</strong>
              <p>Первые три места дают 5, 3 и 1 очко.</p>
            </div>
          </li>
        </ol>
        <button className="primary-button" type="button" onClick={onClose}>
          Понятно <span>→</span>
        </button>
      </section>
    </div>
  );
}
