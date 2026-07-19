import { describe, expect, it } from "vitest";
import { buildApp } from "./app";
import { MemoryStore } from "./store";

describe("HTTP API", () => {
  it("создаёт комнату, ставит защищённую cookie и отвечает health", async () => {
    const { app } = await buildApp({ store: new MemoryStore() });
    const response = await app.inject({
      method: "POST",
      url: "/api/rooms",
      payload: { nickname: "Анна" },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json<{ code: string }>().code).toHaveLength(6);
    expect(response.headers["set-cookie"]).toContain("HttpOnly");
    const health = await app.inject({ method: "GET", url: "/health" });
    expect(health.json()).toEqual({ status: "ok", storage: "memory" });
    await app.close();
  });

  it("не пускает пятого игрока", async () => {
    const store = new MemoryStore();
    const created = await store.createRoom("one", "Первый");
    await store.joinRoom(created.room.code, "two", "Второй");
    await store.joinRoom(created.room.code, "three", "Третий");
    await store.joinRoom(created.room.code, "four", "Четвёртый");
    await expect(store.joinRoom(created.room.code, "five", "Пятый")).rejects.toThrow(/четыре/);
  });
});
