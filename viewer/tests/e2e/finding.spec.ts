import { expect, test } from "@playwright/test";

const ID = "cycle:module:catalog+module:checkout+module:pricing";

test("Fix first opens the finding, and evidence shows the cited source line", async ({
  page,
}) => {
  await page.goto("/dependency-cycle");
  const link = page
    .getByRole("region", { name: "Fix first" })
    .getByRole("link", {
      name: /Dependency cycle between 3 modules/,
    });
  await expect(link).toBeVisible();
  await link.click();
  await expect(page).toHaveURL(
    new RegExp(
      `/dependency-cycle/findings/${encodeURIComponent(ID).replace(/[+]/g, "\\+")}$`,
    ),
  );
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    /catalog → checkout → pricing/,
  );
  await expect(
    page.getByText("No LLM judgement for this finding yet."),
  ).toBeVisible();
  await expect(page.getByText("Restrict dependencies")).toBeVisible();

  const tabs = page.getByRole("tab");
  await expect(tabs).toHaveCount(3);
  await expect(page.getByRole("tabpanel")).toContainText(
    "import dev.driftguard.fixture.checkout.CheckoutController;",
  );
  await tabs.nth(2).click();
  await expect(tabs.nth(2)).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel")).toContainText(
    "import dev.driftguard.fixture.catalog.CatalogRepository;",
  );
});

test("an unknown finding says so", async ({ page }) => {
  await page.goto("/dependency-cycle/findings/nope");
  await expect(page.getByRole("alert")).toContainText(
    "No finding with id nope",
  );
});
