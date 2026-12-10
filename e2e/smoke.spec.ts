import { expect, test, type Page } from "@playwright/test";

async function count(page: Page, side: "left" | "right"): Promise<number> {
  return Number(await page.locator(`#count-${side}`).getAttribute("data-count"));
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
});

test("drawing on the left board shows up on the right board", async ({ page }) => {
  const box = (await page.locator("#left").boundingBox())!;
  const before = await count(page, "right");
  await page.mouse.move(box.x + 120, box.y + 160);
  await page.mouse.down();
  for (let i = 1; i <= 20; i++) await page.mouse.move(box.x + 120 + i * 10, box.y + 160 + Math.sin(i / 3) * 40);
  await page.mouse.up();
  await expect.poll(() => count(page, "right")).toBe(before + 1);
  expect(await count(page, "left")).toBe(before + 1);
});

test("undo on one board does not revert the other board's work", async ({ page }) => {
  const l = (await page.locator("#left").boundingBox())!;
  const r = (await page.locator("#right").boundingBox())!;
  const line = async (x: number, y: number) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 150, y + 40, { steps: 10 });
    await page.mouse.up();
  };
  await line(l.x + 150, l.y + 200);
  await line(r.x + 150, r.y + 300);
  await expect.poll(() => count(page, "left")).toBe(2);
  const undo = page.locator("#left").getByRole("button", { name: "Undo (Ctrl+Z)" });
  await undo.click();
  await expect.poll(() => count(page, "right")).toBe(1);
  // Nothing of the left user's is left to undo; the right user's stroke stays.
  await expect(undo).toBeDisabled();
  expect(await count(page, "left")).toBe(1);
});

test("read-only board hides drawing tools and cannot draw", async ({ page }) => {
  await page.locator("#readonly").check();
  await expect(page.locator("#right .wb-toolbar")).toBeHidden();
  await expect(page.locator("#right").getByText("View only")).toBeVisible();
  const r = (await page.locator("#right").boundingBox())!;
  await page.mouse.move(r.x + 200, r.y + 200);
  await page.mouse.down();
  await page.mouse.move(r.x + 300, r.y + 260, { steps: 8 });
  await page.mouse.up();
  expect(await count(page, "right")).toBe(0);
});
