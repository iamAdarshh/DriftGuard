import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";
import sample from "../../../../tests/data/sample-results/dependency-cycle/b336659ef71af35cf92b46e12420972bc87b35c7/analysis.json";
import App from "../../../App";

vi.mock("../repositories", () => ({
  repositories: [
    {
      id: "artemis",
      load: async () => ({
        ...sample,
        meta: { ...sample.meta, repo: "artemis" },
      }),
    },
  ],
}));
vi.mock("./RepositoryGraph", () => ({
  default: () => <div data-testid="p3-graph">Cytoscape graph</div>,
}));

it("/artemis/ renders P3's original overview and dark graph panel", async () => {
  render(
    <MemoryRouter initialEntries={["/artemis/"]}>
      <App />
    </MemoryRouter>,
  );
  expect(
    screen.getByRole("heading", { name: "A clearer view of your code." }),
  ).toBeVisible();
  expect(
    screen.getByRole("region", { name: "Repository graph panel" }),
  ).toHaveClass("bg-[#131621]");
  expect(
    screen.getByRole("combobox", { name: "Select repository" }),
  ).toHaveValue("artemis");
  expect(await screen.findByTestId("p3-graph")).toBeVisible();
  expect(screen.getByRole("img", { name: "DriftGuard Logo" })).toHaveAttribute(
    "src",
    "/driftGuardLogo.png",
  );
});
