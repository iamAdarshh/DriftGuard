import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearDataCache } from "../lib/data";
import { routes } from "../routes";

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

function snap(snapshot: string, sha: string, lines: number) {
  return {
    repo: "artemis", sha: sha.padEnd(40, "0"), snapshot,
    committed_at: snapshot === "head" ? "2026-11-27T14:07:06+01:00" : "2025-02-28T14:58:56+01:00",
    url: "https://github.com/ls1intum/Artemis",
    languages: [{ language: "java", files: 1, lines }],
    coverage: [{ language: "java", ratio: 0.99844, target: 0.95 }],
    groups: [
      { id: "group:a", name: "server · core", lines: lines - 1 },
      { id: "group:b", name: "server · exam", lines: 1 },
    ],
    modules: 72, edges: 96, findings: 0,
  };
}

function renderAt(path = "/") {
  return render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />);
}

afterEach(() => {
  vi.unstubAllGlobals();
  clearDataCache();
});

describe("Repos page", () => {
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

  it("shows one row per repo, using the head snapshot", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => json({ results: "/r", snapshots: [snap("head", "d8fc451", 548903), snap("pre_ai", "93eba08", 271144)] })),
    );
    renderAt();
    const row = await screen.findByRole("link", { name: /^Artemis: 549k lines, 2 groups$/ });
    expect(row).toHaveAttribute("href", "/artemis");
    expect(row).toHaveTextContent("d8fc451");
    expect(row).toHaveTextContent("Since March 2025 available");
    expect(row).toHaveTextContent("Java 99.8%");
    expect(screen.getAllByRole("link", { name: /^Artemis/ })).toHaveLength(1);
  });

  it("flags coverage below target with text, not only colour", async () => {
    const low = { ...snap("head", "abc1234", 1000), coverage: [{ language: "java", ratio: 0.9, target: 0.95 }] };
    vi.stubGlobal("fetch", vi.fn(() => json({ results: "/r", snapshots: [low] })));
    renderAt();
    expect(await screen.findByText("below the 95.0% target")).toBeInTheDocument();
  });
});

describe("repo route", () => {
  it("explains an unknown repo", async () => {
    vi.stubGlobal("fetch", vi.fn(() => json({ results: "/r", snapshots: [snap("head", "d8fc451", 10)] })));
    renderAt("/nope");
    expect(await screen.findByText("No results for “nope”")).toBeInTheDocument();
  });

  it("opens a known repo", async () => {
    vi.stubGlobal("fetch", vi.fn(() => json({ results: "/r", snapshots: [snap("head", "d8fc451", 10)] })));
    renderAt("/artemis");
    expect(await screen.findByRole("heading", { name: "Artemis" })).toBeInTheDocument();
  });
});

describe("routing", () => {
  it("shows a helpful page for unknown links", () => {
    vi.stubGlobal("fetch", vi.fn(() => json({ results: "/r", snapshots: [] })));
    renderAt("/a/b/c");
    expect(screen.getByText("This page does not exist")).toBeInTheDocument();
  });
});
