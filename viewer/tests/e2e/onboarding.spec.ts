import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("skipping onboarding opens the existing report without contacting the service", async ({ page }) => {
  const calls: string[] = [];
  await page.route("**/api/onboarding/**", async (route) => {
    calls.push(route.request().url());
    await route.abort();
  });

  await page.goto("/#/");
  await expect(page.getByRole("button", { name: "Customize with AI" })).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("button", { name: "Use defaults" }).click();
  await expect(page.getByRole("heading", { name: "Open a repository" })).toBeFocused();
  await page.locator(".repo-row[href='#/artemis']").click();
  await expect(page).toHaveURL(/#\/artemis$/);
  expect(calls).toEqual([]);
});

test("review, approve, and run guidance for a pinned repository", async ({ page }) => {
  const sha = /^[0-9a-f]{40}$/;
  const runId = "a".repeat(32);
  await page.route("**/api/onboarding/draft", async (route) => {
    expect(route.request().postDataJSON()).toEqual({
      repo: "artemis",
      sha: expect.stringMatching(sha),
      context: "Focus on assessment boundaries.",
    });
    await route.fulfill({
      json: {
        guidance: {
          domainNotes: ["Assessment is a separate domain."],
          suggestedRules: ["Keep assessment dependencies explicit."],
          reviewFocus: ["Focus on persistent storage."],
        },
      },
    });
  });
  let startCalls = 0;
  await page.route("**/api/onboarding/runs", async (route) => {
    startCalls++;
    expect(route.request().postDataJSON()).toEqual({
      repo: "artemis",
      sha: expect.stringMatching(sha),
      guidance: {
        domainNotes: ["Assessment is a separate domain."],
        suggestedRules: [],
        reviewFocus: ["Explain evidence about assessment boundaries."],
      },
    });
    await route.fulfill({ json: { id: runId, state: "queued" } });
  });
  let statusCalls = 0;
  await page.route(`**/api/onboarding/runs/${runId}`, async (route) => {
    statusCalls++;
    await route.fulfill({ json: { id: runId, state: statusCalls > 1 ? "ready" : "running" } });
  });

  await page.goto("/#/");
  await page.getByRole("button", { name: "Customize with AI" }).click();
  await expect(page.getByRole("combobox", { name: "Repository and pinned commit" })).toBeFocused();
  await page.getByRole("combobox", { name: "Repository and pinned commit" }).selectOption("artemis");
  await page.getByRole("textbox", { name: "Context for the AI" }).fill("Focus on assessment boundaries.");
  await page.getByRole("button", { name: "Suggest guidance" }).click();

  await expect(page.getByRole("heading", { name: "Review guidance" })).toBeVisible();
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations.map(({ id }) => id)).toEqual([]);
  await page.getByRole("textbox", { name: "Review focus 1" }).fill("Explain evidence about assessment boundaries.");
  await page.getByRole("button", { name: "Remove suggested rule 1" }).click();
  await page.getByRole("button", { name: "Use this profile" }).click();

  await expect(page.getByText("Profile ready")).toBeVisible();
  expect(startCalls).toBe(0);
  await page.getByRole("button", { name: "Run with profile" }).click();
  await expect(page.getByText("Analysis running")).toBeVisible();
  await expect(page.getByRole("link", { name: "Open customized report" })).toHaveAttribute(
    "href",
    `#/artemis/report?run=${runId}`,
  );
  await expect(page.locator(".repo-row[href='#/artemis']")).toBeVisible();
  expect(startCalls).toBe(1);
});

test("an unavailable AI draft leaves manual input and default reports available", async ({ page }) => {
  await page.route("**/api/onboarding/draft", (route) =>
    route.fulfill({
      status: 503,
      json: { message: "AI drafting is currently unavailable." },
    }),
  );
  await page.goto("/#/");
  await page.getByRole("button", { name: "Customize with AI" }).click();
  await page.getByRole("textbox", { name: "Context for the AI" }).fill("Focus on assessment boundaries.");
  await page.getByRole("button", { name: "Suggest guidance" }).click();
  await expect(page.getByRole("alert")).toHaveText("AI drafting is currently unavailable.");
  await page.getByRole("button", { name: "Enter guidance manually" }).click();
  await page.getByRole("button", { name: "Add review priority" }).click();
  await page.getByRole("textbox", { name: "Review focus 1" }).fill("Assess the billing boundary.");
  await page.getByRole("button", { name: "Use this profile" }).click();
  await expect(page.getByRole("button", { name: "Run with profile" })).toBeVisible();
  await page.locator(".repo-row[href='#/artemis']").click();
  await expect(page).toHaveURL(/#\/artemis$/);
});
