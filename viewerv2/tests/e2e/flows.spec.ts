import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const SCREENS = [
  "#/",
  "#/?include=all",
  "#/artemis",
  "#/artemis/finding/1",
  "#/artemis/hotspots",
  "#/n8n/drift",
  "#/keycloak/report",
];

for (const hash of SCREENS) {
  test(`axe: ${hash}`, async ({ page }) => {
    await page.goto(`/${hash}`);
    await page.waitForSelector("#main:not(.state)");
    await page.waitForTimeout(800);
    const res = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
    expect(
      res.violations.map(
        (v) =>
          `${v.id}: ${v.nodes
            .map((n) => n.target.join(" "))
            .slice(0, 3)
            .join(" | ")}`,
      ),
    ).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test("#1 fix and its code in three interactions", async ({ page }) => {
  await page.goto("/#/");
  await page
    .getByRole("link", { name: /Artemis/ })
    .first()
    .click();
  await page.locator(".fix").first().click();
  await expect(page.locator("h1")).toContainText("iris-base-chatbot");
  await expect(page.locator(".code pre")).toContainText("constructor");
});

test("change risk: the list twin lists every file of the language and shares the selection", async ({ page }) => {
  await page.goto("/#/artemis/hotspots");
  await expect(page.locator("h1")).toContainText("risky to change");
  const list = page.locator(".hs-list");
  if (!(await list.evaluate((d) => (d as HTMLDetailsElement).open))) await list.locator("summary").click();
  // Opens on the language that holds Finding 1 (TypeScript in Artemis): one row per file, in finding order.
  await expect(list.locator("li")).toHaveCount(144);
  await list.locator("li button").first().click();
  await expect(page.locator(".hs-side .lbl").first()).toHaveText("Finding 1");
  await expect(page).toHaveURL(/file=/);
});

test("change risk: dots are reachable by keyboard and Enter opens the finding", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) <= 760, "phones get the list instead of the chart");
  await page.goto("/#/artemis/hotspots");
  await page.locator(".scatter .pt[tabindex='0']").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".scatter .pt:focus")).toHaveAttribute("aria-label", /finding 2:/);
  await expect(page.locator(".sc-tip")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/finding\/2$/);
});

test("palette jumps to a finding", async ({ page }) => {
  await page.goto("/#/artemis");
  await page.getByRole("button", { name: /Search/ }).click();
  await page.getByRole("combobox").fill("GitService");
  // Wait for the filtered results, so Enter picks the match rather than whatever was first before typing.
  await expect(page.getByRole("option").first()).toContainText("GitService");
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
  // What to do (task, first step, effort) leads the page and is labelled as LLM output.
  const todo = page.locator(".fd-do");
  await expect(todo).toContainText("LLM judgement");
  await expect(todo.locator(".effort-tag")).toHaveText(/Small|Medium|Large/);
  await expect(page.getByRole("heading", { name: /Why it matters/ })).toBeVisible();
  const card = page.locator(".judge");
  await expect(card).toContainText("Written by");
  await card.locator(".chip.cite").first().click();
  await expect(page.locator(".code .ln.hl").first()).toBeVisible();
});

test("report shows the LLM summary and the AI ledger", async ({ page }) => {
  await page.goto("/#/artemis/report");
  // The measured Top 5 comes before the LLM summary, which is labelled and keyed to finding numbers in order.
  await expect(page.locator(".rf li")).toHaveCount(5);
  await expect(page.getByRole("heading", { name: /Summary/ })).toContainText("LLM summary");
  await expect(page.locator(".rp-summary .chip.cite").first()).toHaveText("Finding 1");
  await expect(page.locator(".rp-summary")).toContainText("Written by");
  await expect(page.locator("table.ledger tbody tr")).toHaveCount(6);
});

test("repo bar: three tabs, a finding sits under Overview, trust links reach the ledger", async ({ page }) => {
  await page.goto("/#/artemis/finding/2");
  const tabs = page.getByRole("navigation", { name: "Artemis views" });
  await expect(tabs.getByRole("link")).toHaveText([/Overview/, /Change risk/, /Drift/]);
  await expect(tabs.getByRole("link", { name: /Overview/ })).toHaveAttribute("aria-current", "page");
  if ((page.viewportSize()?.width ?? 0) > 760) {
    await page.getByRole("link", { name: /AI: \d+ calls/ }).click();
    await expect(page.locator("#ledger")).toBeInViewport();
  }
});

test("Findings sidebar is the same on Overview and on a finding; findings are links and arrows move focus", async ({
  page,
}) => {
  await page.goto("/#/artemis");
  const rail = page.locator(".rail");
  const before = await rail.boundingBox();
  const fixes = rail.getByRole("link", { name: /^Finding \d/ });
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

test("Findings sidebar pages five at a time; arrow keys turn the page", async ({ page }) => {
  await page.goto("/#/artemis");
  const rail = page.locator(".rail");
  await expect(rail.locator(".pager-at")).toContainText("1–5");
  await rail.getByRole("link", { name: /^Finding 5/ }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(rail.locator(".pager-at")).toContainText("6–10");
  await expect(rail.getByRole("link", { name: /^Finding 6/ })).toBeFocused();
});

test("drift: a card's count opens a list with the same number of changes", async ({ page }) => {
  await page.goto("/#/artemis/drift");
  await expect(page.locator("h1")).toHaveText(/^Since \w+ \d{4}, /);
  const card = page.locator(".dim", { has: page.getByRole("heading", { name: /Change risk/ }) });
  const link = card.getByRole("button", { name: /erosions/ });
  const n = Number((await link.locator("b").textContent())?.replace(/,/g, ""));
  await link.click();
  await expect(page.locator(".ev-note")).toContainText(`${n} erosions in change risk`);
  await expect(page.locator("#ev-list tbody tr")).toHaveCount(Math.min(20, n));
});
