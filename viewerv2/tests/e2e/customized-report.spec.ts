import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import type { Repo } from "../../src/lib/types.js";

test("a customized report keeps its run in finding links and can return to defaults", async ({ page }) => {
  const repos = JSON.parse(readFileSync(new URL("../../public/data/repos.json", import.meta.url), "utf8")) as Repo[];
  const repo = repos.find((item) => item.id === "artemis")!;
  const id = "demo-customized-run";
  const report = `/#/artemis/report?run=${id}`;

  await page.route(`**/api/onboarding/runs/${id}/result`, (route) => route.fulfill({
    json: {
      repo,
      profile: { domainNotes: ["Assessment and courses are separate domains."], suggestedRules: [], reviewFocus: [] },
    },
  }));
  await page.goto(report);
  await expect(page.getByRole("heading", { name: /Artemis maintainability report/ })).toBeVisible();
  await page.getByText("Approved review profile", { exact: true }).click();
  await expect(page.getByText("Assessment and courses are separate domains.")).toBeVisible();

  await page.locator(".rf a").first().click();
  await expect(page).toHaveURL(`/#/artemis/finding/1?run=${id}`);
  await page.getByRole("link", { name: "Report", exact: true }).click();
  await expect(page).toHaveURL(report);

  await page.getByRole("link", { name: "Open default report" }).click();
  await expect(page).toHaveURL("/#/artemis/report");
  await expect(page.getByText("Approved review profile", { exact: true })).toHaveCount(0);
});
