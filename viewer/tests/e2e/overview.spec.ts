import { expect, test } from "@playwright/test";

test.describe("repo overview", () => {
  test("opens from the repos page and shows facts, findings and the map", async ({
    page,
  }, info) => {
    await page.goto("/");
    await page.getByRole("link", { name: /^dependency-cycle:/ }).click();
    await expect(page).toHaveURL(/\/dependency-cycle$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "dependency-cycle" }),
    ).toBeVisible();
    await expect(page.getByRole("region", { name: "Key facts" })).toContainText(
      "Resolver coverage",
    );
    const fixFirst = page.getByRole("region", { name: "Fix first" });
    await expect(
      fixFirst.getByRole("list", { name: "Ranked findings" }).getByRole("link"),
    ).toHaveCount(1);
    const findingsBox = (await fixFirst.boundingBox())!;
    const mapBox = (await page
      .getByRole("region", { name: "Module map" })
      .boundingBox())!;
    expect(findingsBox.y + findingsBox.height).toBeLessThan(mapBox.y);
    expect(findingsBox.width).toBeCloseTo(mapBox.width);
    if (info.project.name === "phone") {
      // DESIGN.md §8: on phones the map is replaced by its list
      await expect(page.getByRole("table")).toBeVisible();
      return;
    }
    const finding = fixFirst.getByRole("listitem");
    const titleBox = (await finding.getByRole("link").boundingBox())!;
    const factsBox = (await finding.locator("p").boundingBox())!;
    const labelBox = (await finding
      .getByText("Structural observation", { exact: true })
      .boundingBox())!;
    expect(titleBox.x + titleBox.width).toBeLessThan(factsBox.x);
    expect(factsBox.x + factsBox.width).toBeLessThan(labelBox.x);
    expect(labelBox.y).toBeLessThan(titleBox.y + titleBox.height);
    expect(labelBox.y + labelBox.height).toBeGreaterThan(titleBox.y);
    const map = page.getByRole("group", {
      name: /Module groups of dependency-cycle/,
    });
    await expect(map).toBeVisible();
    const first = map.getByRole("button").first();
    await first.focus();
    await page.keyboard.press("Enter");
    await expect(first).toHaveAttribute("aria-pressed", "true");
    await expect(page).toHaveURL(/group=/);
    const details = page.getByRole("complementary");
    const name = (await first.getAttribute("aria-label"))!.split(":")[0];
    await expect(
      details.getByRole("heading", { name, exact: true }),
    ).toBeVisible();
    await expect(
      details.getByRole("heading", { name: /^Uses \(\d+\)$/ }),
    ).toBeVisible();
    await expect(first).toBeFocused();

    const second = map.getByRole("button").nth(1);
    await second.scrollIntoViewIfNeeded();
    const scrollY = await page.evaluate(() => window.scrollY);
    await second.click();
    const secondName = (await second.getAttribute("aria-label"))!.split(":")[0];
    await expect(
      details.getByRole("heading", { name: secondName, exact: true }),
    ).toBeVisible();
    expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);
    const canvas = await page
      .getByRole("region", { name: "Map canvas" })
      .boundingBox();
    const panel = await details.boundingBox();
    expect(panel!.x).toBeGreaterThanOrEqual(canvas!.x + canvas!.width - 1);

    await page.getByRole("button", { name: "List", exact: true }).click();
    await expect(page.getByLabel("Group", { exact: true })).toHaveValue(
      "group:" + secondName,
    );
    await expect(
      details.getByRole("heading", { name: secondName, exact: true }),
    ).toBeVisible();
    await details
      .getByRole("button", { name: "Clear group selection" })
      .click();
    await expect(page).not.toHaveURL(/group=/);
    await expect(
      details.getByRole("heading", { name: "Select a group" }),
    ).toBeVisible();
    await expect(page.getByLabel("Group", { exact: true })).toBeFocused();
  });

  test("group deep links open details and the list can change selection", async ({
    page,
  }) => {
    await page.goto("/dependency-cycle?view=list&group=group%3Acheckout");
    const picker = page.getByLabel("Group", { exact: true });
    const details = page.getByRole("complementary");
    await expect(picker).toHaveValue("group:checkout");
    await expect(
      details.getByRole("heading", { name: "checkout", exact: true }),
    ).toBeVisible();
    await expect(
      details.getByRole("link", { name: "Open its modules" }),
    ).toHaveAttribute("href", /explore.*checkout/);
    await picker.selectOption("group:pricing");
    await expect(page).toHaveURL(/group=group%3Apricing/);
    await expect(
      details.getByRole("heading", { name: "pricing", exact: true }),
    ).toBeVisible();
  });

  test("map zoom controls stay in place and fit the graph after resizing", async ({
    page,
  }, info) => {
    test.skip(info.project.name !== "desktop");
    await page.goto("/dependency-cycle?group=group%3Acheckout");
    const canvas = page.getByRole("region", { name: "Map canvas" });
    const graph = canvas.getByRole("group", { name: /Module groups of/ });
    const controls = page.getByRole("group", { name: "Map zoom" });
    const zoomIn = controls.getByRole("button", { name: "Zoom in" });
    await expect(zoomIn).toBeVisible();
    const initialWidth = (await graph.boundingBox())!.width;

    await zoomIn.press("Enter");
    await expect
      .poll(async () => (await graph.boundingBox())!.width)
      .toBeGreaterThan(initialWidth);
    const toolbarPosition = await controls.boundingBox();
    await canvas.evaluate((el) => el.scrollTo(1000, 1000));
    expect(await controls.boundingBox()).toEqual(toolbarPosition);
    await controls.getByRole("button", { name: "Zoom out" }).click();
    await expect
      .poll(async () => (await graph.boundingBox())!.width)
      .toBeCloseTo(initialWidth);
    await controls.getByRole("button", { name: "Fit map" }).click();
    await expect(page).toHaveURL(/group=group%3Acheckout/);

    await page.setViewportSize({ width: 900, height: 400 });
    await expect
      .poll(async () =>
        canvas.evaluate(
          (el) =>
            el.scrollHeight <= el.clientHeight + 1 &&
            el.scrollWidth <= el.clientWidth + 1,
        ),
      )
      .toBe(true);
  });

  test("tablet displays a dismissible bottom sheet", async ({ page }, info) => {
    test.skip(info.project.name !== "desktop");
    await page.setViewportSize({ width: 900, height: 800 });
    await page.goto("/dependency-cycle?group=group%3Acheckout");
    const details = page.getByRole("complementary");
    await expect(
      details.getByRole("heading", { name: "checkout", exact: true }),
    ).toBeInViewport();
    const sheet = await details.boundingBox();
    expect(sheet!.y + sheet!.height).toBe(800);
    await details
      .getByRole("button", { name: "Clear group selection" })
      .focus();
    await page.keyboard.press("Escape");
    await expect(details).toBeHidden();
    await expect(page).not.toHaveURL(/group=/);
  });

  test("list view is the same data and keeps the selection in the URL", async ({
    page,
  }, info) => {
    test.skip(
      info.project.name === "phone",
      "the phone layout always shows the list",
    );
    await page.goto("/dependency-cycle?view=list");
    await expect(page.getByRole("button", { name: "List" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const rows = page.getByRole("table").getByRole("row");
    expect(await rows.count()).toBeGreaterThan(1);
    await page.getByRole("button", { name: "Source files" }).click();
    await expect(
      page.getByRole("columnheader", { name: "Source files" }),
    ).toHaveAttribute("aria-sort", "ascending");
  });
});

test("drift explains how to produce a comparison when there is none", async ({
  page,
}) => {
  await page.goto("/dependency-cycle/drift");
  await expect(
    page.getByText("No comparison for dependency-cycle yet"),
  ).toBeVisible();
  await expect(
    page.getByText("uv run driftguard compare dependency-cycle"),
  ).toBeVisible();
});
