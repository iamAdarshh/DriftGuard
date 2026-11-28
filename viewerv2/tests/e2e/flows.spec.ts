import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const SCREENS = ["#/", "#/?include=all", "#/artemis", "#/artemis/finding/1", "#/artemis/hotspots", "#/n8n/drift", "#/keycloak/report"];

for (const hash of SCREENS) {
  test(`axe: ${hash}`, async ({ page }) => {
    await page.goto(`/${hash}`);
    await page.waitForSelector("#main:not(.state)");
    await page.waitForTimeout(800);
    const res = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
    expect(res.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test("#1 fix and its code in three interactions", async ({ page }) => {
  await page.goto("/#/");
  await page.getByRole("link", { name: /Artemis/ }).first().click();
  await page.locator(".fix").first().click();
  await expect(page.locator("h1")).toContainText("iris-base-chatbot");
  await expect(page.locator(".code pre")).toContainText("constructor");
});

test("hotspots: table shows 20, then all", async ({ page }) => {
  await page.goto("/#/artemis/hotspots");
  await expect(page.locator(".hs-table tbody tr")).toHaveCount(20);
  await page.getByRole("button", { name: /Show all 290/ }).click();
  await expect(page.locator(".hs-table tbody tr")).toHaveCount(290);
});

test("palette jumps to a finding", async ({ page }) => {
  await page.goto("/#/artemis");
  await page.getByRole("button", { name: /Search/ }).click();
  await page.getByRole("combobox").fill("GitService");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/finding\/4/);
});

test("home: robustness toggle shows the other runs and keeps them in the link", async ({ page }) => {
  await page.goto("/#/");
  const rows = page.locator(".repo-list > li");
  await expect(rows.first()).toBeVisible();
  const delivery = await rows.count();
  const toggle = page.getByRole("checkbox", { name: /Include robustness and other runs/ });
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await expect(page).toHaveURL(/#\/\?include=all$/);
  expect(await rows.count()).toBeGreaterThan(delivery);
  await toggle.uncheck();
  await expect(rows).toHaveCount(delivery);
});

test("a repo without ranked findings shows an empty state, not a crash", async ({ page }) => {
  await page.goto("/#/hadoop/finding/1");
  await expect(page.locator("h1")).toContainText("No ranked findings");
});

test("finding shows the LLM interpretation and effort, and a cited span highlights its lines", async ({ page }) => {
  await page.goto("/#/artemis/finding/1");
  const card = page.locator(".judge");
  await expect(card).toContainText("LLM judgement");
  await expect(card).toContainText("Why it matters");
  await expect(card.locator(".effort-tag")).toHaveText(/Small|Medium|Large/);
  await card.locator(".chip.cite").first().click();
  await expect(page.locator(".code .ln.hl").first()).toBeVisible();
});

test("report shows the LLM summary and the AI ledger", async ({ page }) => {
  await page.goto("/#/artemis/report");
  await expect(page.locator(".rp-summary")).toContainText("LLM summary");
  await expect(page.locator("table.ledger tbody tr")).toHaveCount(6);
});

test("repo bar: three tabs, a finding sits under Overview, trust links reach the ledger", async ({ page }) => {
  await page.goto("/#/artemis/finding/2");
  const tabs = page.getByRole("navigation", { name: "Artemis views" });
  await expect(tabs.getByRole("link")).toHaveText([/Overview/, /Hotspots/, /Drift/]);
  await expect(tabs.getByRole("link", { name: /Overview/ })).toHaveAttribute("aria-current", "page");
  if ((page.viewportSize()?.width ?? 0) > 760) {
    await page.getByRole("link", { name: /AI: \d+ calls/ }).click();
    await expect(page.locator("#ledger")).toBeInViewport();
  }
});

test("Fix first sidebar is the same on Overview and on a finding; fixes are links and arrows move focus", async ({ page }) => {
  await page.goto("/#/artemis");
  const rail = page.locator(".rail");
  const before = await rail.boundingBox();
  const fixes = rail.getByRole("link", { name: /^Fix \d/ });
  await expect(fixes).toHaveCount(5);
  await fixes.nth(1).click();
  await expect(page).toHaveURL(/finding\/2$/);
  await expect(fixes.nth(1)).toHaveAttribute("aria-current", "page");
  const after = await rail.boundingBox();
  expect(after?.width).toBe(before?.width);
  await fixes.nth(1).focus();
  await page.keyboard.press("ArrowDown");
  await expect(fixes.nth(2)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/finding\/3$/);
});
