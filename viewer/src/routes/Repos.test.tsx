import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearDataCache } from "../lib/data";
import { routes } from "../routes";

const json = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );

function snap(
  snapshot: string,
  sha: string,
  lines: number,
  repo = "artemis",
  role: string | null = null,
) {
  return {
    repo,
    sha: sha.padEnd(40, "0"),
    snapshot,
    committed_at:
      snapshot === "head"
        ? "2026-11-27T14:07:06+01:00"
        : "2025-02-28T14:58:56+01:00",
    url: "https://github.com/ls1intum/Artemis",
    languages: [{ language: "java", files: 1, lines }],
    coverage: [{ language: "java", ratio: 0.99844, target: 0.95 }],
    groups: [
      { id: "group:a", name: "server · core", lines: lines - 1 },
      { id: "group:b", name: "server · exam", lines: 1 },
    ],
    modules: 72,
    edges: 96,
    findings: 0,
    matches: [],
    drifts: [],
    verdicts: null,
    stability: null,
    role,
  };
}

function renderAt(path = "/") {
  return render(
    <RouterProvider
      router={createMemoryRouter(routes, { initialEntries: [path] })}
    />,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  clearDataCache();
});

describe("Repos page", () => {
  it("explains how to get results when there are none", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => json({ results: "/repo/results", snapshots: [] })),
    );
    renderAt();
    expect(
      await screen.findByText("No analysis results yet"),
    ).toBeInTheDocument();
    expect(screen.getByText("/repo/results")).toBeInTheDocument();
  });

  it("shows an error with a working retry", async () => {
    const fetch = vi
      .fn()
      .mockImplementationOnce(() => json({ error: "boom" }, 500))
      .mockImplementation(() => json({ results: "/r", snapshots: [] }));
    vi.stubGlobal("fetch", fetch);
    renderAt();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The data server answered 500.",
    );
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByText("No analysis results yet"),
    ).toBeInTheDocument();
  });

  it("shows one row per repo, using the head snapshot", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        json({
          results: "/r",
          snapshots: [
            snap("head", "d8fc451", 548903),
            snap("pre_ai", "93eba08", 271144),
          ],
        }),
      ),
    );
    renderAt();
    const row = await screen.findByRole("link", {
      name: /^Artemis: 549k lines, 2 groups$/,
    });
    expect(row).toHaveAttribute("href", "/artemis");
    expect(row).toHaveTextContent("d8fc451");
    expect(row).toHaveTextContent("Since March 2025not compared yet");
    expect(row).toHaveTextContent("Java 99.8%");
    expect(screen.getAllByRole("link", { name: /^Artemis/ })).toHaveLength(1);
  });

  it("flags coverage below target with text, not only colour", async () => {
    const low = {
      ...snap("head", "abc1234", 1000),
      coverage: [{ language: "java", ratio: 0.9, target: 0.95 }],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(() => json({ results: "/r", snapshots: [low] })),
    );
    renderAt();
    expect(
      await screen.findByText("below the 95.0% target"),
    ).toBeInTheDocument();
  });
});

describe("repo route", () => {
  it("explains an unknown repo", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        json({ results: "/r", snapshots: [snap("head", "d8fc451", 10)] }),
      ),
    );
    renderAt("/nope");
    expect(
      await screen.findByText("No results for “nope”"),
    ).toBeInTheDocument();
  });

  it("opens a known repo: facts, empty findings, map and list twin", async () => {
    const analysis = {
      meta: {
        repo: "artemis",
        sha: "d8fc451".padEnd(40, "0"),
        snapshot: "head",
        committed_at: "2026-11-27T14:07:06+01:00",
        url: "https://github.com/ls1intum/Artemis",
        languages: [{ language: "java", files: 1, lines: 10 }],
        coverage: [
          {
            language: "java",
            target: 0.95,
            coverage: {
              ratio: 0.99844,
              resolved: 999,
              unresolved: 1,
              ambiguous: 0,
              external: 5,
              parse_error: 0,
            },
          },
        ],
        history: {
          commits: 1233,
          excluded_bot: 0,
          excluded_bulk: 274,
          since: "2025-11-27",
        },
        timings: { total: 11.1, lines_per_second: 1, stages: {} },
      },
      nodes: [
        {
          id: "group:a",
          name: "server · core",
          level: "group",
          parent: null,
          path: "",
          language: "java",
          position: { x: 0, y: 60 },
          metrics: {
            lines: 9,
            classes: 1,
            commits: 3,
            authors: 2,
            files: 1,
            methods: 1,
            max_branches: 4,
          },
        },
        {
          id: "group:b",
          name: "server · exam",
          level: "group",
          parent: null,
          path: "",
          language: "java",
          position: { x: 0, y: 400 },
          metrics: {
            lines: 1,
            classes: 1,
            commits: 1,
            authors: 1,
            files: 1,
            methods: 1,
            max_branches: 0,
          },
        },
      ],
      edges: [
        {
          id: "e1",
          src: "group:b",
          dst: "group:a",
          level: "group",
          source_files: 7,
          references: 12,
          kinds: ["import"],
          type_only: false,
        },
      ],
      groups: [],
      findings: [],
      ranking: [],
      generated_at: "",
    };
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        url.endsWith("index.json")
          ? json({ results: "/r", snapshots: [snap("head", "d8fc451", 10)] })
          : json(analysis),
      ),
    );
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    renderAt("/artemis");
    expect(
      await screen.findByRole("heading", { name: "Artemis" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("No findings in this analysis"),
    ).toBeInTheDocument();
    expect(screen.getByText("Java 99.8%")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^server · exam: 1 lines/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("table")).toHaveTextContent("server · exam");
    await userEvent.click(
      screen.getByRole("button", { name: /^server · exam/ }),
    );
    const details = await screen.findByRole("complementary", {
      name: "server · exam",
    });
    expect(
      within(details).getByRole("heading", { name: "Uses (1)" }),
    ).toBeInTheDocument();
    expect(within(details).getByText("server · core")).toBeInTheDocument();
    expect(within(details).getByText("7 source files")).toBeInTheDocument();
  });
});

describe("routing", () => {
  it("shows a helpful page for unknown links", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => json({ results: "/r", snapshots: [] })),
    );
    renderAt("/a/b/c");
    expect(screen.getByText("This page does not exist")).toBeInTheDocument();
  });

  it("hides robustness and other runs behind a filter when delivery repos exist", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        json({
          results: "/r",
          snapshots: [
            snap("head", "a", 1000, "artemis", "delivery"),
            snap("head", "b", 500, "hadoop", null),
            snap("head", "c", 100, "spring-petclinic", "robustness"),
          ],
        }),
      ),
    );
    renderAt();
    const list = await screen.findByRole("list", {
      name: "Analysed repositories",
    });
    expect(within(list).getAllByRole("link")).toHaveLength(1);
    await userEvent.click(
      screen.getByRole("checkbox", {
        name: "Include robustness and other runs (2)",
      }),
    );
    expect(within(list).getAllByRole("link")).toHaveLength(3);
    expect(list).toHaveTextContent("Robustness run");
    expect(list).toHaveTextContent("Not in the corpus");
  });
});
