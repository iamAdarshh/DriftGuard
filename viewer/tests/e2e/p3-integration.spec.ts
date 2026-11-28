import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("P3 overview opens report and finding detail without changing its navigation", async ({ page }) => {
  await page.goto("/dependency-cycle");
  await expect(page.getByRole("heading", { name: "A clearer view of your code." })).toBeVisible();
  await expect(page.getByRole("button", { name: "Export report" })).toBeEnabled();
  await expect(page.getByText("Stability not measured for this snapshot.")).toBeVisible();
  await page.getByRole("button", { name: "Export report" }).click();
  await expect(page).toHaveURL(/\/dependency-cycle\/report$/);
  await expect(page.getByRole("button", { name: "Print or save as PDF" })).toBeVisible();
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  const top = page.getByRole("region", { name: /Fix first/ });
  await top.getByRole("link", { name: /cycle/i }).first().click();
  await expect(page.getByRole("heading", { name: "Facts", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Evidence", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Highlight cited loop" }).click();
  await expect(page).toHaveURL(/issue=/);
  await expect(page.getByText(/Orange dashed: cited loop/)).toBeVisible();
});

for (const route of ["/dependency-cycle/report", "/acme-drift/drift"]) {
  test(`P3 reading layout is accessible on ${route}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(route);
    await expect(page.getByRole("heading", { name: route.endsWith("report") ? "Method" : "Top 3 improvements", exact: true })).toBeVisible();
    const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
    expect(result.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

test("drift overlay and graph level keep the event filters in the URL", async ({ page }) => {
  await page.goto("/acme-drift/drift?class=erosion");
  await expect(page.getByRole("heading", { name: "Where it changed" })).toBeVisible();
  const overlay = page.getByRole("checkbox", { name: "Show drift overlay" });
  await expect(overlay).toBeChecked();
  await expect(page.getByRole("combobox", { name: "Drift graph level" })).toHaveValue("module");
  await overlay.uncheck();
  await expect(page).toHaveURL(/map=plain/);
  await expect(page).toHaveURL(/class=erosion/);
  await page.getByRole("combobox", { name: "Drift graph level" }).selectOption("group");
  await expect(page).toHaveURL(/mapLevel=group/);
  await expect(page.getByRole("list", { name: "Drift graph legend" })).toHaveCount(0);
  await overlay.check();
  await expect(page.getByRole("list", { name: "Drift graph legend" })).toBeVisible();
  await expect(page.getByRole("table", { name: /Changes per module group/ })).toBeVisible();
});

test("Explore keeps the P3 shell and exposes the continuous coupling legend", async ({ page }) => {
  await page.goto("/dependency-cycle/explore");
  await expect(page.getByRole("heading", { name: "Explore your architecture." })).toBeVisible();
  const graph = page.getByRole("region", { name: "Module map", exact: true });
  await expect(graph.getByText(/thin gray → bold white/)).toBeVisible();
  await graph.getByRole("tab", { name: "table", exact: true }).click();
  await expect(graph.getByRole("table")).toBeVisible();
  await expect(page).toHaveURL(/view=table/);
});
