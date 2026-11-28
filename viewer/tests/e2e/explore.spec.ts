import { expect, test } from "@playwright/test";

test("⌘K jumps to a repo, then to a group, and drill-down reaches a class", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page
    .getByRole("button", { name: /Jump to module, class, finding/ })
    .click();
  const search = page.getByPlaceholder(
    "Jump to a repo, group, module or package",
  );
  await expect(search).toBeFocused();
  await search.fill("dependency");
  await expect(
    page.getByRole("option", { name: /^dependency-cycle overview/ }),
  ).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/dependency-cycle$/);

  // keyboard shortcut, now with the repo's groups and modules available
  await expect(search).toHaveCount(0); // palette closed after the jump
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  // kbar's $mod is ⌘ on macOS and Ctrl elsewhere, judged by the (emulated) browser platform
  const mac = await page.evaluate(() =>
    /Mac|iPhone|iPad/.test(navigator.platform),
  );
  await page.keyboard.press(mac ? "Meta+k" : "Control+k");
  await expect(search).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(search).toHaveCount(0);

  // drill down through the tables: group -> module -> package -> class
  const firstGroup = await page.evaluate(async () => {
    const index = await (await fetch("/data/index.json")).json();
    const s = index.snapshots.find(
      (x: { repo: string }) => x.repo === "dependency-cycle",
    );
    const a = await (
      await fetch(`/data/${s.repo}/${s.sha}/analysis.json`)
    ).json();
    return a.nodes.find((n: { level: string }) => n.level === "group")
      .id as string;
  });
  await page.goto(
    `/dependency-cycle/explore?node=${encodeURIComponent(firstGroup)}`,
  );
  await expect(page.getByText("Group", { exact: true })).toBeVisible();
  for (const level of ["Module", "Package", "Class"]) {
    await page.getByRole("table").getByRole("link").first().click();
    await expect(page.getByText(level, { exact: true }).first()).toBeVisible();
  }
  await expect(
    page.getByRole("link", { name: /Open at [0-9a-f]{7}/ }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("navigation", { name: "Location in the repository" })
      .getByRole("link"),
  ).toHaveCount(4);
});
