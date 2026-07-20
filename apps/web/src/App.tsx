import { getLegalPlacements } from "@virazh/game-engine";
import {
  type Card,
  type DomainEvent,
  EVENT_NAMES,
  type EventCard,
  type GameActionCommand,
  type GameMode,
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
  return <RaceBoard snapshot={snapshot} />;
}

function RaceBoard({ snapshot }: { snapshot: RoomSnapshot }) {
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
  const yourTurn = game.turnPlayerId === game.you.id;
  const current = game.players.find((p) => p.id === game.turnPlayerId);
  const placementRequired = game.phase === "placement";
  const selectedCard = game.you.hand.find((c) => c.id === selectedRider);
  const selectedEventCard = game.you.eventHand.find((c) => c.id === selectedEvent);
  const flip = useFlip(game.revision, game.revision === 0);
  const blocked = Boolean(pending) || flip.animating;
  const legalByIndex = useMemo(
    () =>
      !selectedCard || !yourTurn || blocked
        ? new Map<number, Placement>()
        : new Map(
            getLegalPlacements(game.peloton, selectedCard.team, selectedCard.role).map((p) => [
              placementToIndex(game.peloton, p),
              p,
            ]),
          ),
    [game.peloton, selectedCard, yourTurn, blocked],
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
          {game.you.hand.map((card) => (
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
          {messages
            .slice(open ? -5 : -1)
            .reverse()
            .map((message) => (
              <li key={message}>{message}</li>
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
}: {
  card: Card;
  compact?: boolean;
  position?: number;
  runtime?:
    | { speed: number; staminaUsed: number; gelBonus: number; sheltered: boolean }
    | undefined;
}) {
  return (
    <article
      className={`race-card ${compact ? "compact" : ""} ${position && position <= 3 ? `podium-position podium-${position}` : ""}`}
      style={{ "--team": TEAM_COLORS[card.team] } as CSSProperties}
    >
      <div className="card-top">
        <span>{position ? String(position).padStart(2, "0") : TEAM_NAMES[card.team]}</span>
        <strong>{runtime ? `⚡${runtime.speed}` : card.number}</strong>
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
        <small>
          {runtime
            ? `${runtime.sheltered ? "в укрытии · " : ""}выносливость ${runtime.staminaUsed}${runtime.gelBonus ? " · гель +1" : ""}`
            : TEAM_NAMES[card.team]}
        </small>
      </div>
    </article>
  );
}
function EventCardView({ card }: { card: EventCard }) {
  const symbols = { injury: "✚", breakdown: "⚙", fatigue: "–2", gel: "+1" } as const;
  return (
    <article className={`race-card event-card ${card.event}`}>
      <div className="card-top">
        <span>СОБЫТИЕ</span>
        <strong>{symbols[card.event]}</strong>
      </div>
      <div className="event-icon">{symbols[card.event]}</div>
      <div className="card-bottom">
        <strong>{EVENT_NAMES[card.event]}</strong>
        <small>{card.event === "gel" ? "Только своему" : "Выбери гонщика"}</small>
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
        <p className="eyebrow">Правила версии 4</p>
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
                Спринтер быстрее всех, но теряет темп. За своим марафонцем он бережёт выносливость.
              </p>
            </div>
          </li>
          <li>
            <span>03</span>
            <div>
              <strong>Меняй тактику</strong>
              <p>
                Обменивай соседних своих гонщиков, применяй события или пасуй. После полного круга
                действий движется весь пелотон.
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
