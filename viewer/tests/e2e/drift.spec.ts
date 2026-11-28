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
