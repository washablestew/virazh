import { getLegalPlacements } from "@virazh/game-engine";
import {
  type Card,
  EVENT_NAMES,
  type EventCard,
  type HandCard,
  isEventCard,
  type Placement,
  type PlayCardCommand,
  ROLE_NAMES,
  type RoomSnapshot,
  TEAM_NAMES,
  type Team,
  teamIds,
} from "@virazh/protocol";
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { socket } from "./socket";

const TEAM_COLORS: Record<Team, string> = {
  prima: "#d7422f",
  neva: "#2875b8",
  raketa: "#e09a24",
  luch: "#8d4aa8",
  voshod: "#2d8b68",
};

async function api<T>(path: string, body: unknown): Promise<T> {
  try {
    const response = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "include",
      body: JSON.stringify(body),
    });
    const raw = await response.text();
    let data = {} as T & { message?: string };
    if (raw) {
      try {
        data = JSON.parse(raw) as T & { message?: string };
      } catch {
        throw new Error("Сервер временно недоступен. Подождите несколько секунд и повторите");
      }
    }
    if (!response.ok) throw new Error(data.message ?? "Сервер временно не принял запрос");
    if (!raw) throw new Error("Сервер просыпается. Подождите несколько секунд и повторите");
    return data;
  } catch (error) {
    if (error instanceof Error && !error.message.includes("fetch")) throw error;
    throw new Error("Не удалось связаться с сервером. Проверьте интернет и повторите");
  }
}

function roomFromUrl(): string {
  return new URLSearchParams(window.location.search).get("room")?.toUpperCase() ?? "";
}

function updateRoomUrl(code: string | null): void {
  const url = new URL(window.location.href);
  if (code) url.searchParams.set("room", code);
  else url.searchParams.delete("room");
  window.history.replaceState(null, "", url.href);
}

export function App() {
  const [roomCode, setRoomCode] = useState(roomFromUrl);
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [error, setError] = useState("");
  const [rulesOpen, setRulesOpen] = useState(false);
  const [connecting, setConnecting] = useState(Boolean(roomCode));
  const roomCodeRef = useRef(roomCode);

  const subscribe = useCallback((code: string) => {
    const normalized = code.toUpperCase();
    setConnecting(true);
    setError("");
    setRoomCode(normalized);
    roomCodeRef.current = normalized;
    updateRoomUrl(normalized);
    if (socket.connected) socket.emit("room:subscribe", { code: normalized });
    else socket.connect();
  }, []);

  useEffect(() => {
    const onSnapshot = (next: RoomSnapshot) => {
      setSnapshot(next);
      setRoomCode(next.code);
      roomCodeRef.current = next.code;
      setConnecting(false);
      setError("");
    };
    const onRejected = ({ message }: { message: string }) => {
      setError(message);
      setConnecting(false);
    };
    const onConnect = () => {
      const code = roomCodeRef.current;
      if (code) socket.emit("room:subscribe", { code });
    };
    const onConnectError = (next: Error) => {
      if (next.message === "Сначала войдите в комнату") {
        setError(next.message);
        setConnecting(false);
        socket.disconnect();
      } else {
        setError("Связь с гонкой задерживается. Продолжаем подключаться…");
      }
    };
    const onDisconnect = (reason: string) => {
      if (roomCodeRef.current && reason !== "io client disconnect") {
        setError("Связь прервалась. Восстанавливаем состояние гонки…");
      }
    };
    socket.on("connect", onConnect);
    socket.on("room:snapshot", onSnapshot);
    socket.on("command:rejected", onRejected);
    socket.on("connect_error", onConnectError);
    socket.on("disconnect", onDisconnect);
    if (roomCodeRef.current && !socket.connected) socket.connect();
    return () => {
      socket.off("connect", onConnect);
      socket.off("room:snapshot", onSnapshot);
      socket.off("command:rejected", onRejected);
      socket.off("connect_error", onConnectError);
      socket.off("disconnect", onDisconnect);
    };
  }, []);

  const leave = () => {
    socket.disconnect();
    setSnapshot(null);
    setRoomCode("");
    roomCodeRef.current = "";
    setError("");
    updateRoomUrl(null);
  };

  return (
    <div className="app-shell">
      <header className="site-header">
        <button className="wordmark" type="button" onClick={leave} aria-label="На главную">
          <span className="wordmark-mark">В</span>
          <span>Вираж</span>
        </button>
        <button className="text-button" type="button" onClick={() => setRulesOpen(true)}>
          Как играть <span aria-hidden="true">↗</span>
        </button>
      </header>

      {error && (
        <div className="toast" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => setError("")} aria-label="Закрыть">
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
          : await api<{ code: string }>(`/api/rooms/${code.toUpperCase()}/join`, { nickname });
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
          Собирай связки, атакуй спринтерами и вклинивай универсалов в строй соперника. Три места.
          Один финиш.
        </p>
        <div className="route-line" aria-hidden="true">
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
            onChange={(event) => setNickname(event.target.value)}
            minLength={2}
            maxLength={20}
            placeholder="Например, Миша"
            autoComplete="nickname"
          />
        </label>
        <form onSubmit={(event) => submit(event, "create")}>
          <button
            className="primary-button"
            type="submit"
            disabled={busy || nickname.trim().length < 2}
          >
            Создать комнату <span>→</span>
          </button>
        </form>
        <div className="divider">
          <span>или по приглашению</span>
        </div>
        <form className="join-row" onSubmit={(event) => submit(event, "join")}>
          <input
            aria-label="Код комнаты"
            className="code-input"
            value={code}
            onChange={(event) =>
              setCode(
                event.target.value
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
  const taken = new Set(game.players.flatMap((player) => (player.team ? [player.team] : [])));
  const canStart =
    game.players.length >= 2 && game.players.every((player) => player.team && player.ready);
  const share = async () => {
    const url = `${window.location.origin}${window.location.pathname}?room=${code}`;
    if (navigator.share) await navigator.share({ title: "Играем в Вираж", url });
    else await navigator.clipboard.writeText(url);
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

      <section className="lobby-grid">
        <div className="team-picker">
          <div className="section-heading">
            <span>01</span>
            <div>
              <h2>Выбери команду</h2>
              <p>У каждой одинаковый состав. Отличается только характер.</p>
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
                  style={{ "--team": TEAM_COLORS[team] } as React.CSSProperties}
                >
                  <span className="team-badge">{TEAM_NAMES[team].slice(0, 1)}</span>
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
            {game.players.map((player, index) => (
              <div className="rider-row" key={player.id}>
                <span className="position">{String(index + 1).padStart(2, "0")}</span>
                <span
                  className="avatar"
                  style={{ background: player.team ? TEAM_COLORS[player.team] : undefined }}
                >
                  {player.nickname.slice(0, 1).toUpperCase()}
                </span>
                <div>
                  <strong>
                    {player.nickname} {player.id === game.you.id && <em>это ты</em>}
                  </strong>
                  <small>{player.team ? TEAM_NAMES[player.team] : "Выбирает команду"}</small>
                </div>
                <span className={`status-dot ${player.ready ? "ready" : ""}`}>
                  {player.ready ? "Готов" : "Ждём"}
                </span>
              </div>
            ))}
            {[0, 1, 2, 3].slice(game.players.length).map((seat) => (
              <div className="rider-row empty" key={`empty-seat-${seat}`}>
                <span className="position">{String(seat + 1).padStart(2, "0")}</span>
                <span className="avatar">+</span>
                <div>
                  <strong>Свободное место</strong>
                  <small>Отправь другу ссылку</small>
                </div>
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
          {!game.you.isHost && (
            <p className="waiting-note">
              Создатель комнаты запустит гонку, когда все будут готовы.
            </p>
          )}
        </div>
      </section>
    </main>
  );
}

function placementToIndex(peloton: Card[], placement: Placement): number {
  if (!placement.targetCardId) return 0;
  const target = peloton.findIndex((card) => card.id === placement.targetCardId);
  return placement.side === "before" ? target : target + 1;
}

function Race({ snapshot }: { snapshot: RoomSnapshot }) {
  const { game } = snapshot;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pending, setPending] = useState<PlayCardCommand | null>(null);
  const [slowCommand, setSlowCommand] = useState(false);
  const pendingRef = useRef<PlayCardCommand | null>(null);
  const needsResendRef = useRef(false);
  const selected = game.you.hand.find((card) => card.id === selectedId) ?? null;
  const yourTurn = game.turnPlayerId === game.you.id;
  const current = game.players.find((player) => player.id === game.turnPlayerId);
  const legalByIndex = useMemo(() => {
    if (!selected || isEventCard(selected) || !yourTurn || pending)
      return new Map<number, Placement>();
    return new Map(
      getLegalPlacements(game.peloton, selected.team, selected.role).map((placement) => [
        placementToIndex(game.peloton, placement),
        placement,
      ]),
    );
  }, [game.peloton, selected, yourTurn, pending]);

  useEffect(() => setSelectedId(null), []);

  useEffect(() => {
    pendingRef.current = pending;
    if (!pending) {
      setSlowCommand(false);
      return;
    }
    const timer = window.setTimeout(() => setSlowCommand(true), 2_000);
    return () => window.clearTimeout(timer);
  }, [pending]);

  useEffect(() => {
    const onDisconnect = () => {
      if (pendingRef.current) needsResendRef.current = true;
    };
    const onAccepted = ({ actionId }: { actionId: string }) => {
      if (pendingRef.current?.actionId === actionId) {
        socket.emit("room:subscribe", { code: snapshot.code });
      }
    };
    const onRejected = ({ actionId }: { actionId?: string }) => {
      if (pendingRef.current && (!actionId || pendingRef.current.actionId === actionId)) {
        pendingRef.current = null;
        needsResendRef.current = false;
        setPending(null);
      }
    };
    socket.on("disconnect", onDisconnect);
    socket.on("command:accepted", onAccepted);
    socket.on("command:rejected", onRejected);
    return () => {
      socket.off("disconnect", onDisconnect);
      socket.off("command:accepted", onAccepted);
      socket.off("command:rejected", onRejected);
    };
  }, [snapshot.code]);

  useEffect(() => {
    if (!pending) return;
    const applied =
      game.revision > pending.expectedRevision ||
      !game.you.hand.some((card) => card.id === pending.cardId);
    if (applied) {
      pendingRef.current = null;
      needsResendRef.current = false;
      setPending(null);
      setSelectedId(null);
    } else if (needsResendRef.current && socket.connected) {
      needsResendRef.current = false;
      socket.emit("game:play", pending);
    }
  }, [game.revision, game.you.hand, pending]);

  const submitCommand = (command: PlayCardCommand) => {
    if (pendingRef.current) return;
    pendingRef.current = command;
    needsResendRef.current = false;
    setPending(command);
    socket.emit("game:play", command);
  };

  const play = (placement: Placement) => {
    if (!selected || isEventCard(selected) || pendingRef.current) return;
    submitCommand({
      actionId: crypto.randomUUID(),
      expectedRevision: game.revision,
      cardId: selected.id,
      placement,
    });
  };

  const playEvent = (targetCardId: string) => {
    if (!selected || !isEventCard(selected) || pendingRef.current) return;
    submitCommand({
      actionId: crypto.randomUUID(),
      expectedRevision: game.revision,
      cardId: selected.id,
      targetCardId,
    });
  };

  return (
    <main className="race">
      <section className="race-topbar page-width">
        <div>
          <p className="eyebrow">
            Ход {game.turnNumber} · Пелотон {game.peloton.length}/{game.players.length * 9}
          </p>
          <h1>
            {pending
              ? slowCommand
                ? "Ход отправлен — ждём сервер"
                : "Отправляем ход…"
              : yourTurn
                ? "Твой ход"
                : `Ходит ${current?.nickname ?? "соперник"}`}
          </h1>
        </div>
        <div className="mini-standings">
          {game.players.map((player) => (
            <div key={player.id} className={player.id === game.turnPlayerId ? "active" : ""}>
              <span style={{ background: player.team ? TEAM_COLORS[player.team] : undefined }}>
                {player.nickname.slice(0, 1)}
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
        <div className="peloton-scroll">
          <div
            className="peloton"
            style={{ "--card-count": game.peloton.length } as React.CSSProperties}
          >
            {Array.from({ length: game.peloton.length + 1 }, (_, index) => {
              const placement = legalByIndex.get(index);
              const card = game.peloton[index];
              return (
                <div className="peloton-unit" key={card?.id ?? "race-tail"}>
                  <button
                    className={`drop-zone ${placement ? "legal" : ""} ${
                      pending?.placement &&
                      placementToIndex(game.peloton, pending.placement) === index
                        ? "pending"
                        : ""
                    }`}
                    type="button"
                    disabled={!placement}
                    onClick={() => placement && play(placement)}
                    aria-label={placement ? "Положить карту сюда" : "Недоступная позиция"}
                  >
                    <span>+</span>
                  </button>
                  {card &&
                    (selected && isEventCard(selected) ? (
                      <button
                        type="button"
                        className={`peloton-card event-target ${
                          pending?.targetCardId === card.id ? "pending" : ""
                        }`}
                        disabled={Boolean(pending)}
                        onClick={() => playEvent(card.id)}
                        aria-label={`Применить ${EVENT_NAMES[selected.event].toLowerCase()} к гонщику`}
                      >
                        <RaceCard card={card} compact position={index + 1} />
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="peloton-card"
                        aria-label={`${index + 1} место: ${ROLE_NAMES[card.role]}, ${TEAM_NAMES[card.team]}`}
                      >
                        <RaceCard card={card} compact position={index + 1} />
                      </button>
                    ))}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <section className="hand-area page-width">
        <div className="hand-heading">
          <div>
            <p className="eyebrow">Твоя рука</p>
            <h2>
              {pending
                ? slowCommand
                  ? "Не нажимай повторно — ход уже принят в обработку"
                  : "Подтверждаем ход"
                : selected
                  ? isEventCard(selected)
                    ? `Выбери гонщика: ${EVENT_NAMES[selected.event].toLowerCase()}`
                    : `Куда поставить: ${ROLE_NAMES[selected.role].toLowerCase()}?`
                  : yourTurn
                    ? "Выбери гонщика"
                    : "Ждём хода соперника"}
            </h2>
          </div>
          <p>
            {pending && slowCommand
              ? "Связь медленнее обычного. Команда сохранена и повторится безопасно при reconnect."
              : selected
                ? cardHint(selected)
                : "После хода ты автоматически доберёшь карту из колоды."}
          </p>
        </div>
        <div className="hand-cards">
          {game.you.hand.map((card) => (
            <button
              type="button"
              key={card.id}
              className={`hand-card-button ${selectedId === card.id ? "selected" : ""}`}
              disabled={!yourTurn || Boolean(pending)}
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
      </section>
    </main>
  );
}

function RaceCard({
  card,
  compact = false,
  position,
}: {
  card: Card;
  compact?: boolean;
  position?: number;
}) {
  return (
    <article
      className={`race-card ${compact ? "compact" : ""} ${
        position && position <= 3 ? `podium-position podium-${position}` : ""
      }`}
      style={{ "--team": TEAM_COLORS[card.team] } as React.CSSProperties}
    >
      <div className="card-top">
        <span>{position ? String(position).padStart(2, "0") : TEAM_NAMES[card.team]}</span>
        <strong>{card.number}</strong>
      </div>
      <div className={`cyclist-icon ${card.role}`} aria-hidden="true">
        <svg viewBox="0 0 120 76" focusable="false">
          <title>Велосипедист</title>
          <circle cx="27" cy="55" r="17" />
          <circle cx="93" cy="55" r="17" />
          <circle className="rider-head" cx="67" cy="12" r="7" />
          <path d="M27 55 46 30h24l23 25M46 30l17 25H27m36 0 13-32m-13 32h30M58 23l-12 7m30-7 13 3" />
        </svg>
      </div>
      <div className="card-bottom">
        <strong>{ROLE_NAMES[card.role]}</strong>
        <small>{TEAM_NAMES[card.team]}</small>
      </div>
    </article>
  );
}

function EventCardView({ card }: { card: EventCard }) {
  const symbols = { injury: "✚", breakdown: "⚙", fatigue: "–2" } as const;
  return (
    <article className={`race-card event-card ${card.event}`}>
      <div className="card-top">
        <span>СОБЫТИЕ</span>
        <strong>{symbols[card.event]}</strong>
      </div>
      <div className="event-icon" aria-hidden="true">
        {symbols[card.event]}
      </div>
      <div className="card-bottom">
        <strong>{EVENT_NAMES[card.event]}</strong>
        <small>Выбери гонщика</small>
      </div>
    </article>
  );
}

function cardHint(card: HandCard): string {
  if (isEventCard(card)) {
    if (card.event === "injury") return "Убирает выбранного гонщика из пелотона до конца партии.";
    if (card.event === "breakdown") return "Перемещает выбранного гонщика в хвост пелотона.";
    return "Смещает выбранного гонщика на две позиции назад, но не дальше хвоста.";
  }
  if (card.role === "sprinter") return "Ставится рядом со своим. Пара спринтеров атакует голову.";
  if (card.role === "marathoner")
    return "За своим спринтером запускает догон. Два универсала подряд остановят связку между собой.";
  return "Ставится в любой разрыв и может разрушить чужую связку.";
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
          ? "Абсолютная победа — весь подиум в цветах одной команды."
          : "Пелотон пересёк черту. Вот итоговая тройка."}
      </p>
      <div className="podium">
        {[1, 0, 2].map((podiumIndex) => {
          const card = result.podium[podiumIndex];
          if (!card) return null;
          return (
            <div className={`podium-place place-${podiumIndex + 1}`} key={card.id}>
              <RaceCard card={card} />
              <div className="podium-block">
                <strong>{podiumIndex + 1}</strong>
                <span>{[5, 3, 1][podiumIndex]} оч.</span>
              </div>
            </div>
          );
        })}
      </div>
      <div className="scoreboard">
        {snapshot.game.players
          .slice()
          .sort(
            (a, b) => (result.scores[b.team as Team] ?? 0) - (result.scores[a.team as Team] ?? 0),
          )
          .map((player, index) => (
            <div key={player.id}>
              <span>{index + 1}</span>
              <i style={{ background: player.team ? TEAM_COLORS[player.team] : undefined }} />
              <strong>{player.team ? TEAM_NAMES[player.team] : player.nickname}</strong>
              <b>{player.team ? result.scores[player.team] : 0}</b>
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
      <button
        className="modal-dismiss"
        type="button"
        aria-label="Закрыть правила"
        onClick={onClose}
      />
      <section
        className="rules-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rules-title"
      >
        <button className="modal-close" type="button" onClick={onClose} aria-label="Закрыть">
          ×
        </button>
        <p className="eyebrow">Правила первого этапа</p>
        <h2 id="rules-title">Как выиграть «Вираж»</h2>
        <ol>
          <li>
            <span>01</span>
            <div>
              <strong>Собери пелотон</strong>
              <p>В руке три карты. Сыграй гонщика в разрешённый разрыв и добери следующего.</p>
            </div>
          </li>
          <li>
            <span>02</span>
            <div>
              <strong>Используй специализацию</strong>
              <p>
                Спринтеры атакуют парами. Связка спринтера с марафонцем догоняет свою группу или
                обгоняет одного гонщика. Два универсала подряд останавливают её между собой.
              </p>
            </div>
          </li>
          <li>
            <span>03</span>
            <div>
              <strong>Разыгрывай события</strong>
              <p>
                Травма убирает гонщика, поломка отправляет его в хвост, усталость сдвигает на две
                позиции назад.
              </p>
            </div>
          </li>
          <li>
            <span>04</span>
            <div>
              <strong>Возьми подиум</strong>
              <p>Когда колоды опустеют, первые три гонщика получают 5, 3 и 1 очко.</p>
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
