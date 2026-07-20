import { type BrowserContext, expect, type Page, test } from "@playwright/test";

async function createRoom(page: Page): Promise<string> {
  await page.goto("/");
  await page.getByPlaceholder("Например, Миша").fill("Анна");
  await page.getByRole("button", { name: /Создать комнату/ }).click();
  await expect(page.getByText("Перед стартом")).toBeVisible();
  return new URL(page.url()).searchParams.get("room") as string;
}

async function joinRoom(context: BrowserContext, code: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`/?room=${code}`);
  await expect(page.getByText(/Сначала войдите/)).toBeVisible();
  await page.getByRole("button", { name: "Закрыть" }).click();
  await page.getByPlaceholder("Например, Миша").fill("Борис");
  await page.getByLabel("Код комнаты").fill(code);
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByText("Перед стартом")).toBeVisible();
  return page;
}

test("двое игроков проводят гонку, переподключаются и видят подиум", async ({
  browser,
  page,
}, testInfo) => {
  const code = await createRoom(page);
  const secondContext = await browser.newContext();
  const second = await joinRoom(secondContext, code);

  await page.getByRole("button", { name: /Нева/ }).click();
  await second.getByRole("button", { name: /Луч/ }).click();
  await page.getByRole("button", { name: "Я готов" }).click();
  await second.getByRole("button", { name: "Я готов" }).click();
  await expect(page.getByRole("button", { name: /Начать гонку/ })).toBeEnabled();
  await page.getByRole("button", { name: /Начать гонку/ }).click();
  await expect(page.getByText(/Твой ход|Ходит/).first()).toBeVisible();
  await expect(page.locator(".track-label span")).toHaveText(["ГОЛОВА ГОНКИ", "ХВОСТ ПЕЛОТОНА"]);

  for (let turn = 0; turn < 22; turn += 1) {
    if (turn === 8) {
      await page.reload();
      await expect(page.getByText(/Твой ход|Ходит/).first()).toBeVisible();
    }
    const candidates = [page, second];
    let active: Page | null = null;
    for (const candidate of candidates) {
      if (
        await candidate
          .getByText("Твой ход", { exact: true })
          .isVisible()
          .catch(() => false)
      )
        active = candidate;
    }
    expect(active).not.toBeNull();
    const cardButton = active?.locator(".hand-card-button:not([disabled])").first();
    const isEvent = (await cardButton?.locator(".event-card").count()) === 1;
    await cardButton?.click();
    const target = isEvent
      ? active?.locator(".event-target").first()
      : active?.locator(".drop-zone.legal").first();
    if (turn === 6 && active) {
      await active.context().setOffline(true);
      await target?.click();
      await expect(active.getByText("Отправляем ход…", { exact: true })).toBeVisible();
      await expect(active.getByText("Ход отправлен — ждём сервер", { exact: true })).toBeVisible({
        timeout: 5_000,
      });
      await active.context().setOffline(false);
    } else {
      await target?.click();
    }
    if (turn < 21)
      await expect(
        active?.locator(".hand-card-button.selected") ?? page.locator("body"),
      ).toHaveCount(0);
    if (turn === 10) {
      await expect(page.locator(".peloton-card svg").first()).toBeVisible();
      await expect(page.locator(".podium-1")).toHaveCount(1);
      await expect(page.locator(".podium-2")).toHaveCount(1);
      await expect(page.locator(".podium-3")).toHaveCount(1);
      const dimensions = await page.locator(".peloton-scroll").evaluate((element) => ({
        clientWidth: element.clientWidth,
        scrollWidth: element.scrollWidth,
      }));
      if (testInfo.project.name === "desktop") {
        expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth + 1);
      } else {
        expect(dimensions.scrollWidth).toBeGreaterThan(dimensions.clientWidth);
      }
    }
  }

  await expect(page.getByText("Гонка завершена")).toBeVisible();
  await expect(second.getByText("Гонка завершена")).toBeVisible();
  await secondContext.close();
});
