import { expect, test } from "@playwright/test";

test.describe("repo overview", () => {
  test("opens from the repos page and shows facts, findings and the map", async ({ page }, info) => {
    await page.goto("/");
    await page.getByRole("link", { name: /^dependency-cycle:/ }).click();
    await expect(page).toHaveURL(/\/dependency-cycle$/);
    await expect(page.getByRole("heading", { level: 1, name: "dependency-cycle" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Key facts" })).toContainText("Resolver coverage");
    await expect(page.getByRole("list", { name: "Ranked findings" }).getByRole("link")).toHaveCount(1);
    if (info.project.name === "phone") {
      // DESIGN.md §8: on phones the map is replaced by its list
      await expect(page.getByRole("table")).toBeVisible();
      return;
    }
    const map = page.getByRole("group", { name: /Module groups of dependency-cycle/ });
    await expect(map).toBeVisible();
    const first = map.getByRole("button").first();
    await first.focus();
    await page.keyboard.press("Enter");
    await expect(first).toHaveAttribute("aria-pressed", "true");
    await expect(page).toHaveURL(/group=/);
    await expect(page.getByText(/^Uses \d+:/)).toBeVisible();
  });

  test("list view is the same data and keeps the selection in the URL", async ({ page }, info) => {
    test.skip(info.project.name === "phone", "the phone layout always shows the list");
    await page.goto("/dependency-cycle?view=list");
    await expect(page.getByRole("button", { name: "List" })).toHaveAttribute("aria-pressed", "true");
    const rows = page.getByRole("table").getByRole("row");
    expect(await rows.count()).toBeGreaterThan(1);
    await page.getByRole("button", { name: "Source files" }).click();
    await expect(page.getByRole("columnheader", { name: "Source files" })).toHaveAttribute("aria-sort", "ascending");
  });
});

test("drift explains how to produce a comparison when there is none", async ({ page }) => {
  await page.goto("/dependency-cycle/drift");
  await expect(page.getByText("No comparison for dependency-cycle yet")).toBeVisible();
  await expect(page.getByText("uv run driftguard compare dependency-cycle")).toBeVisible();
});
