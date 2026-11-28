import { expect, test } from "@playwright/test";

// sample-results/acme-drift: b <-> c broken, a <-> b appeared, new module d (make_sample_drift.py)
test("drift shows the analyzer's verdicts and classified changes", async ({
  page,
}) => {
  await page.goto("/acme-drift/drift");
  const verdicts = page.getByRole("region", { name: "Verdict per dimension" });
  await expect(verdicts).toContainText("Structure");
  await expect(verdicts).toContainText("Modules in cycles");
  await expect(verdicts).toContainText("1 improvement and 1 erosion");

  const changes = page.getByRole("region", {
    name: "What changed, and how it counts",
  });
  await expect(
    changes.getByRole("heading", { name: "Cycle appeared" }),
  ).toBeVisible();
  await expect(
    changes.getByRole("heading", { name: "Cycle broken" }),
  ).toBeVisible();

  const counts = page.getByRole("table", {
    name: "Findings at both snapshots, and per 1,000 analysed lines",
  });
  await expect(
    counts.getByRole("row", { name: /Dependency cycles/ }),
  ).toContainText("1");

  // the new cycle links to its finding at head
  await changes
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name: "Cycle appeared" }) })
    .getByRole("link")
    .first()
    .click();
  await expect(page).toHaveURL(/\/acme-drift\/findings\/cycle%3A/);
});

test("the overview and repos page show the drift verdicts", async ({
  page,
}) => {
  await page.goto("/acme-drift");
  const strip = page.getByRole("region", { name: "Since March 2025" });
  await expect(strip).toContainText("Structure");
  await expect(strip).toContainText("Change risk");
  await strip.getByRole("link", { name: "What changed and why" }).click();
  await expect(page).toHaveURL(/\/acme-drift\/drift$/);

  await page.goto("/");
  await expect(
    page.getByRole("link", {
      name: /^acme-drift:.*since March 2025 structure/,
    }),
  ).toBeVisible();
});

for (const path of ["/", "/acme-drift", "/acme-drift/drift"])
  test(`no sideways scrolling on ${path}`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole("main")).toBeVisible();
    await page.waitForLoadState("networkidle");
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

test("the report reads in order and prints without the app header", async ({
  page,
}) => {
  await page.goto("/acme-drift");
  await page.getByRole("link", { name: "Report" }).click();
  await expect(page).toHaveURL(/\/acme-drift\/report$/);
  for (const title of [
    "Since March 2025",
    "Module groups",
    "Resolver coverage",
    "Method",
    "AI usage ledger",
  ])
    await expect(
      page.getByRole("heading", { level: 2, name: title }),
    ).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 2, name: /^Fix first/ }),
  ).toBeVisible();
  await expect(
    page.getByText("No model was called for this analysis."),
  ).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(page.locator("header").first()).toBeHidden();
});

test("the drift page filters changes and shows the map of changes", async ({
  page,
}, info) => {
  await page.goto("/acme-drift/drift");
  const changes = page.getByRole("region", {
    name: "What changed, and how it counts",
  });
  await changes
    .getByRole("group", { name: "Class of change" })
    .getByRole("button", { name: "Improvement" })
    .click();
  await expect(page).toHaveURL(/class=improvement/);
  await expect(
    changes.getByRole("heading", { name: "Cycle broken" }),
  ).toBeVisible();
  await expect(
    changes.getByRole("heading", { name: "Cycle appeared" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("region", { name: "Most significant changes" }),
  ).toContainText("Top 3 erosions");
  await expect(
    page.getByRole("table", { name: /Changes per module group/ }),
  ).toBeVisible();
  if (info.project.name !== "phone")
    await expect(
      page.getByRole("group", { name: /with their changes since March 2025/ }),
    ).toBeVisible();
});
