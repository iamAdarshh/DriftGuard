import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearDataCache } from "../lib/data";
import { routes } from "../routes";

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

function renderAt(path = "/") {
  return render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />);
}

afterEach(() => {
  vi.unstubAllGlobals();
  clearDataCache();
});

describe("Home", () => {
  it("explains how to get results when there are none", async () => {
    vi.stubGlobal("fetch", vi.fn(() => json({ results: "/repo/results", snapshots: [] })));
    renderAt();
    expect(await screen.findByText("No analysis results yet")).toBeInTheDocument();
    expect(screen.getByText("/repo/results")).toBeInTheDocument();
  });

  it("shows an error with a working retry", async () => {
    const fetch = vi
      .fn()
      .mockImplementationOnce(() => json({ error: "boom" }, 500))
      .mockImplementation(() => json({ results: "/r", snapshots: [] }));
    vi.stubGlobal("fetch", fetch);
    renderAt();
    expect(await screen.findByRole("alert")).toHaveTextContent("The data server answered 500.");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No analysis results yet")).toBeInTheDocument();
  });

  it("lists every analysed snapshot", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        json({
          results: "/r",
          snapshots: [
            {
              repo: "artemis", sha: "d8fc4519563de28366e80edd77d2020a2c7a5157", snapshot: "head",
              committed_at: "2026-11-27T14:07:06+01:00", url: "https://github.com/ls1intum/Artemis",
              languages: [{ language: "java", files: 1, lines: 548903 }], coverage: [], groups: [],
              modules: 72, edges: 96, findings: 0,
            },
          ],
        }),
      ),
    );
    renderAt();
    expect(await screen.findByText("artemis")).toBeInTheDocument();
    expect(screen.getByText(/d8fc451/)).toBeInTheDocument();
    expect(screen.getByText(/549k lines/)).toBeInTheDocument();
  });
});

describe("routing", () => {
  it("shows a helpful page for unknown links", () => {
    vi.stubGlobal("fetch", vi.fn(() => json({ results: "/r", snapshots: [] })));
    renderAt("/nope");
    expect(screen.getByText("This page does not exist")).toBeInTheDocument();
  });
});
