import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import type { Analysis } from "../../src/types/analysis.js";

test("the report leads with rank one and exports the same finding and source", async ({
  page,
}) => {
  await page.goto("/dependency-cycle");
  await page.getByRole("link", { name: "Report", exact: true }).click();
  await expect(
    page.getByText("DriftGuard maintainability report"),
  ).toBeVisible();
  const top = page.getByRole("region", { name: /^Fix first/ });
  await expect(
    top.getByRole("link", { name: /Dependency cycle between 3 modules/ }),
  ).toBeVisible();
  await expect(top).toContainText("First step");
  await expect(
    page.getByText("No model was called for this analysis."),
  ).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download Markdown" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^dependency-cycle-.*-report\.md$/);
  const markdown = await readFile(await file.path(), "utf8");
  expect(markdown).toContain("Dependency cycle between 3 modules");
  expect(markdown).toContain("First inspection");
  expect(markdown).toContain("#evidence-title");
});

test("both prompts generate one cited judgement for each of the top five", async ({
  page,
}) => {
  const issued: string[] = [];
  let rejectLastIssue = false;
  let evidence: Analysis["findings"][number]["evidence"][number];
  await page.route(
    "**/data/dependency-cycle/*/analysis.json",
    async (route) => {
      const response = await route.fetch();
      const analysis = (await response.json()) as Analysis;
      const finding = analysis.findings[0];
      evidence = finding.evidence[0];
      analysis.findings = Array.from({ length: 6 }, (_, index) => ({
        ...finding,
        id: `finding-${index + 1}`,
        judgement: {
          model: "mock-model",
          prompt_version: "judgement.v2",
          interpretation: `Saved judgement ${index + 1}.`,
          first_inspection: finding.first_inspection,
          maintenance_task: "Update dependencies",
          uncertainty: "Inspect the cited import",
          tactic: "restrict_dependencies",
          evidence_ids: [
            `span:${evidence.file}:${evidence.start_line}-${evidence.end_line}`,
          ],
        },
      }));
      const ranking = analysis.findings.map(({ id }) => id);
      await route.fulfill({ response, json: { ...analysis, ranking } });
    },
  );
  await page.route(/\/api\/explain(?:\?|$)/, async (route) => {
    const request = route.request();
    const post = request.method() === "POST";
    const { finding_id, mode } = post
      ? request.postDataJSON()
      : Object.fromEntries(new URL(request.url()).searchParams);
    const key = `${mode}:${finding_id}`;
    if (post) issued.push(key);
    await route.fulfill({
      json: issued.includes(key)
        ? rejectLastIssue && key === "issue:finding-5"
          ? { state: "exhausted" }
          : {
              state: "ready",
              answer: `Generated ${key}.`,
              citations: [evidence],
            }
        : { state: "idle" },
    });
  });

  await page.goto("/dependency-cycle");
  const section = page.getByRole("region", { name: "LLM judgement" });
  const rows = section.getByRole("listitem");
  await expect(rows).toHaveCount(5);
  await expect(rows.first()).toContainText("Saved judgement 1.");
  expect(issued).toEqual([]);
  const fixFirst = page.getByRole("region", { name: "Fix first" });
  const map = page.getByRole("region", { name: "Module map" });
  const judgementBounds = (await section.boundingBox())!;
  expect((await fixFirst.boundingBox())!.y).toBeLessThan(judgementBounds.y);
  expect((await map.boundingBox())!.y).toBeGreaterThan(judgementBounds.y);

  for (const [label, mode] of [
    ["Issue", "issue"],
    ["Issue and suggested fix", "issue-fix"],
  ]) {
    await section
      .getByRole("button", {
        name: `Generate judgement · ${label}`,
        exact: true,
      })
      .press("Enter");
    await expect(rows.first()).toContainText(`Generated ${mode}:finding-1.`);
    await expect(rows.last()).toContainText(`Generated ${mode}:finding-5.`);
    await expect(
      rows.first().getByRole("link", { name: /\.java, line/ }),
    ).toHaveAttribute("href", /#evidence-title$/);
  }
  expect(issued.sort()).toEqual(
    ["issue", "issue-fix"]
      .flatMap((mode) =>
        [1, 2, 3, 4, 5].map((rank) => `${mode}:finding-${rank}`),
      )
      .sort(),
  );
  await page.goto("/dependency-cycle/report?judgement=issue-fix");
  await expect(rows.first()).toContainText("Generated issue-fix:finding-1.");
  expect(issued).toHaveLength(10);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download Markdown" }).click();
  const file = await download;
  expect(await readFile(await file.path(), "utf8")).toContain(
    "1. Generated issue-fix:finding-1.",
  );

  rejectLastIssue = true;
  await page.goto("/dependency-cycle");
  await section
    .getByRole("button", { name: "Generate judgement · Issue", exact: true })
    .click();
  await expect(section.getByRole("status")).toHaveText(
    "Using saved judgements for 1 of 5 findings.",
  );
  await expect(rows.last()).toContainText("Saved judgement 5.");
  await expect(rows.last()).toContainText("· Saved judgement");
});
