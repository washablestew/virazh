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
      if (
        (await page
          .locator(".hand-card-button:not([disabled]), .action-submit:not([disabled])")
          .count()) > 0
      )
        return page;
    }
    await pages[0]?.waitForTimeout(100);
  }
  throw new Error("Не найден активный игрок");
}

async function playAction(page: Page): Promise<void> {
  const rider = page.locator(".hand-card-button:not([disabled])").first();
  if (await rider.isVisible().catch(() => false)) {
    await rider.click();
    await page.locator(".drop-zone.legal:not([disabled])").first().click();
  }
  await page.getByRole("button", { name: /Завершить ход/ }).click();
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

  for (let action = 0; action < 20; action += 1) {
    if (action === 8) {
      await page.reload();
      await expect(page.getByText(/Твой ход|Ходит/).first()).toBeVisible();
    }
    const active = await activePage([page, second]);
    await playAction(active);
    if (action < 19)
      await expect(active.getByText(/Твой ход|Ходит/).first()).toBeVisible({ timeout: 10_000 });
  }

  await expect(page.getByText("Первый круг завершён")).toBeVisible();
  await page.getByRole("button", { name: /Начать второй круг/ }).click();
  await expect(second.getByText(/круг 2/).first()).toBeVisible({ timeout: 15_000 });
  for (let action = 0; action < 20; action += 1) {
    const active = await activePage([page, second]);
    await playAction(active);
    await expect(active.getByText(/Твой ход|Ходит|Гонка завершена/).first()).toBeVisible({
      timeout: 10_000,
    });
  }

  await expect(page.getByText("Гонка завершена")).toBeVisible();
  await expect(second.getByText("Гонка завершена")).toBeVisible();
  await expect(page.locator(".podium-place")).toHaveCount(3);
  await secondContext.close();
});
