import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const PAGES = [
  "/",
  "/dependency-cycle",
  "/dependency-cycle/report",
  "/dependency-cycle?group=group%3Acheckout",
  "/dependency-cycle/drift",
  "/acme-drift/drift",
  "/acme-drift/report",
  "/dependency-cycle/explore?node=missing",
  `/dependency-cycle/findings/${encodeURIComponent("cycle:module:catalog+module:checkout+module:pricing")}`,
  "/no-such-repo",
  "/a/b/c",
];

for (const path of PAGES) {
  test(`no serious or critical axe violations on ${path}`, async ({ page }) => {
    // Reduced motion: colours switch instantly, so axe measures the final theme, not a transition.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(path);
    await expect(page.getByRole("main")).toBeVisible();
    if (path.endsWith("/report")) {
      await expect(
        page.getByText("DriftGuard maintainability report"),
      ).toBeVisible();
    }
    for (const theme of ["light", "dark"]) {
      await page.evaluate(
        (t) => (document.documentElement.dataset.theme = t),
        theme,
      );
      const result = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
        .analyze();
      const blocking = result.violations.filter(
        (v) => v.impact === "serious" || v.impact === "critical",
      );
      expect(
        blocking,
        `${theme}: ${blocking.map((v) => v.id).join(", ")}`,
      ).toEqual([]);
    }
  });
}

test("skip link is the first stop and moves focus to main", async ({
  page,
}) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to main content" });
  await expect(skip).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#main$/);
});

test("theme toggle switches and remembers dark mode", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("the fixture results are listed", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("link", { name: /^dependency-cycle:/ }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: /^clean-chain:/ })).toBeVisible();
});
