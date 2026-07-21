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
  await expect(page.getByPlaceholder("Например, Миша")).toBeVisible();
  await page.getByPlaceholder("Например, Миша").fill("Борис");
  await page.getByLabel("Код комнаты").fill(code);
  await expect(page.getByRole("button", { name: /Создать комнату/ })).toBeDisabled();
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByText("Перед стартом")).toBeVisible();
  return page;
}

async function activePage(pages: Page[]): Promise<Page> {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    for (const page of pages) {
      if ((await page.locator(".hand-card-button:not([disabled])").count()) > 0) return page;
    }
    await pages[0]?.waitForTimeout(100);
  }
  throw new Error("Не найден активный игрок");
}

async function playAction(page: Page): Promise<void> {
  const rider = page
    .locator(".hand-card-button:not([disabled])")
    .filter({ has: page.locator(".race-card:not(.event-card)") })
    .first();
  if ((await rider.count()) > 0) {
    await rider.click();
    await page.locator(".drop-zone.legal:not([disabled])").first().click();
    return;
  }
  const event = page
    .locator(".hand-card-button:not([disabled])")
    .filter({ has: page.locator(".event-card") })
    .first();
  await event.click();
  await page.locator(".peloton-card.event-target:not([disabled])").first().click();
}

async function playUntil(pages: Page[], finishedText: string, reloadAt?: number): Promise<void> {
  const primary = pages[0];
  if (!primary) throw new Error("Нет страницы первого игрока");
  for (let action = 0; action < 32; action += 1) {
    if (
      await primary
        .getByText(finishedText)
        .isVisible()
        .catch(() => false)
    )
      return;
    if (action === reloadAt) {
      await primary.reload();
      await expect(primary.getByText(/Твой ход|Ходит/).first()).toBeVisible();
    }
    const active = await activePage(pages);
    await playAction(active);
    await active.waitForTimeout(150);
  }
  throw new Error(`Не дождались экрана «${finishedText}»`);
}

test("два игрока проводят два круга, видят движение и переживают reload", async ({
  browser,
  page,
}) => {
  const code = await createRoom(page);
  const secondContext = await browser.newContext();
  const second = await joinRoom(secondContext, code);

  await page.getByRole("button", { name: /Нева/ }).click();
  await second.getByRole("button", { name: /Луч/ }).click();
  await page.getByRole("button", { name: "Я готов" }).click();
  await second.getByRole("button", { name: "Я готов" }).click();
  await page.getByRole("button", { name: /Начать гонку/ }).click();
  await expect(page.getByText(/Твой ход|Ходит/).first()).toBeVisible();
  await expect(page.locator(".track-label span")).toHaveText(["ГОЛОВА ГОНКИ", "ХВОСТ ПЕЛОТОНА"]);

  await playUntil([page, second], "Первый круг завершён", 8);

  await expect(page.getByText("Первый круг завершён")).toBeVisible();
  await page.getByRole("button", { name: /Начать второй круг/ }).click();
  await expect(second.getByText(/круг 2/).first()).toBeVisible({ timeout: 15_000 });
  await playUntil([page, second], "Гонка завершена");

  await expect(page.getByText("Гонка завершена")).toBeVisible();
  await expect(second.getByText("Гонка завершена")).toBeVisible();
  await expect(page.locator(".podium-place")).toHaveCount(3);
  await secondContext.close();
});
