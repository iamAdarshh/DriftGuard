import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import sample from "../../../../tests/data/sample-results/dependency-cycle/b336659ef71af35cf92b46e12420972bc87b35c7/analysis.json";
import driftHead from "../../../../tests/data/sample-results/acme-drift/9cc643247410747388460df2bb2ef5850f4e8228/analysis.json";
import driftOld from "../../../../tests/data/sample-results/acme-drift/d1beff80e213927028166bf15bc76ffcdea32dbd/analysis.json";
import driftMatch from "../../../../tests/data/sample-results/acme-drift/9cc643247410747388460df2bb2ef5850f4e8228/match-d1beff80e213927028166bf15bc76ffcdea32dbd.json";
import driftFile from "../../../../tests/data/sample-results/acme-drift/9cc643247410747388460df2bb2ef5850f4e8228/drift-d1beff80e213927028166bf15bc76ffcdea32dbd.json";
import App from "../../../App";
import { clearDataCache } from "../../../lib/data";
import { useDependencyGraph } from "../../shared/graph/useDependencyGraph";
import type { Analysis } from "../../../types/analysis";
import type { SnapshotSummary } from "../../../lib/index-types";

vi.mock("../../shared/graph/useDependencyGraph", () => ({
  useDependencyGraph: vi.fn(() => ({ containerRef: { current: null }, zoom: 100, changeZoom: vi.fn() })),
}));

vi.mock("./RepositoryGraph", () => ({
  default: ({ analysis }: { analysis: Analysis }) => <div data-testid="p3-graph">Cytoscape graph at {analysis.meta.sha}</div>,
}));

const current = { ...sample, meta: { ...sample.meta, repo: "artemis", snapshot: "head" } } as unknown as Analysis;
const older: Analysis = { ...current, meta: { ...current.meta, sha: "a".repeat(40), snapshot: "pre_ai", committed_at: "2025-02-01T00:00:00Z" } };
function summary(analysis: Analysis, overrides: Partial<SnapshotSummary> = {}): SnapshotSummary {
  return {
    repo: analysis.meta.repo, sha: analysis.meta.sha, snapshot: analysis.meta.snapshot,
    committed_at: analysis.meta.committed_at, url: analysis.meta.url,
    languages: analysis.meta.languages, coverage: [], groups: [], modules: 3,
    edges: analysis.edges.length, findings: analysis.findings.length,
    matches: [], drifts: [], verdicts: null, stability: null, role: "delivery", ...overrides,
  };
}
let snapshots: SnapshotSummary[];
let api: Map<string, unknown>;
const analysisPath = (a: Analysis) => `/data/${a.meta.repo}/${a.meta.sha}/analysis.json`;
function renderAt(path = "/artemis/") {
  render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);
}
beforeEach(() => {
  clearDataCache();
  snapshots = [summary(current)];
  api = new Map([[analysisPath(current), current], [analysisPath(older), older]]);
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const body = url === "/data/index.json" ? { results: "/results", snapshots } : api.get(url);
    return new Response(JSON.stringify(body ?? {}), { status: body ? 200 : 404 });
  }));
});
afterEach(() => vi.unstubAllGlobals());

it("loads /artemis/ through the API while preserving P3's overview, logo and dark graph panel", async () => {
  renderAt();
  expect(screen.getByRole("heading", { name: "A clearer view of your code." })).toBeVisible();
  expect(screen.getByRole("region", { name: "Repository graph panel" })).toHaveClass("bg-[#131621]");
  expect(await screen.findByTestId("p3-graph")).toHaveTextContent(current.meta.sha);
  expect(screen.getByRole("combobox", { name: "Select repository" })).toHaveValue("artemis");
  expect(screen.getByRole("img", { name: "DriftGuard Logo" })).toHaveAttribute("src", "/driftGuardLogo.png");
  expect(fetch).toHaveBeenCalledWith(analysisPath(current));
});

it("uses measured stability and analyzer verdicts, independently of finding counts", async () => {
  snapshots = [summary(current, {
    stability: { ratio: 2 / 3, runs: 3, identical: 2, top5Identical: false },
    verdicts: [{ dimension: "structure", verdict: "better" }, { dimension: "change_risk", verdict: "worse" }],
  })];
  renderAt();
  expect(await screen.findByText("67%")).toBeVisible();
  expect(screen.getByText("2 of 3 runs identical · Top 5 differs")).toBeVisible();
  expect(screen.getByLabelText("Structure verdict")).toHaveTextContent("Better");
  expect(screen.getByLabelText("Change risk verdict")).toHaveTextContent("Worse");
});

it("does not invent stability or a verdict when those measurements are absent", async () => {
  renderAt();
  await screen.findByTestId("p3-graph");
  expect(screen.getByText("Stability not measured for this snapshot.")).toBeVisible();
  expect(screen.getAllByText("Not compared")).toHaveLength(2);
  expect(document.getElementById("code-health")).not.toHaveTextContent("100%");
});

it("defaults to delivery repositories and can reveal robustness runs", async () => {
  snapshots.push(summary(current, { repo: "aaa-robustness", role: "robustness" }));
  renderAt("/");
  await screen.findByTestId("p3-graph");
  const selector = screen.getByRole("combobox", { name: "Select repository" });
  expect(selector).toHaveValue("artemis");
  expect(within(selector).queryByText("aaa-robustness")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("checkbox", { name: "Include robustness and other runs" }));
  expect(within(selector).getByText("aaa-robustness")).toBeVisible();
});

it("keeps directly linked robustness repositories accessible", async () => {
  const robustness = { ...current, meta: { ...current.meta, repo: "aaa-robustness" } };
  snapshots.push(summary(robustness, { role: "robustness" }));
  api.set(analysisPath(robustness), robustness);
  renderAt("/aaa-robustness");
  await screen.findByTestId("p3-graph");
  expect(screen.getByRole("combobox", { name: "Select repository" })).toHaveValue("aaa-robustness");
});

it("switches snapshots through the API and keeps report links on that snapshot", async () => {
  snapshots.push(summary(older));
  renderAt();
  await screen.findByTestId("p3-graph");
  await userEvent.selectOptions(screen.getByRole("combobox", { name: "Snapshot" }), "pre_ai");
  expect(await screen.findByText(`Cytoscape graph at ${older.meta.sha}`)).toBeVisible();
  expect(screen.getByRole("link", { name: "Report" })).toHaveAttribute("href", "/artemis/report?snapshot=pre_ai");
  await userEvent.click(screen.getByRole("button", { name: "Export report" }));
  expect(await screen.findByRole("heading", { name: "Artemis" })).toBeVisible();
  expect(screen.getByText(/before March 2025\)/)).toHaveTextContent(older.meta.sha);
});

it("opens the report from the existing Export report button inside P3's navigation", async () => {
  renderAt();
  await screen.findByTestId("p3-graph");
  await userEvent.click(screen.getByRole("button", { name: "Export report" }));
  expect(await screen.findByRole("button", { name: "Print or save as PDF" })).toBeVisible();
  expect(screen.getByRole("main")).toHaveClass("p3-detail");
  expect(screen.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Method" })).toBeVisible();
});

it("opens a ranked finding with facts, source evidence, and a link to the exact cycle highlight", async () => {
  renderAt();
  const finding = current.findings.find((f) => f.id === current.ranking[0])!;
  await userEvent.click(await screen.findByRole("link", { name: finding.title }));
  expect(await screen.findByRole("heading", { name: finding.title })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Facts" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Evidence" })).toBeVisible();
  expect(screen.getByRole("link", { name: "Highlight cited loop" })).toHaveAttribute("href", expect.stringContaining("?issue="));
  expect(screen.queryByRole("img", { name: /finding and their dependencies/ })).not.toBeInTheDocument();
});

it("loads drift with the shared graph, filters, tables and a URL-backed overlay toggle", async () => {
  const head = driftHead as unknown as Analysis;
  const old = driftOld as unknown as Analysis;
  snapshots = [summary(head, { matches: [old.meta.sha], drifts: [old.meta.sha] }), summary(old)];
  api.set(analysisPath(head), head);
  api.set(analysisPath(old), old);
  api.set(`/data/acme-drift/${head.meta.sha}/match-${old.meta.sha}.json`, driftMatch);
  api.set(`/data/acme-drift/${head.meta.sha}/drift-${old.meta.sha}.json`, driftFile);
  renderAt("/acme-drift/drift");
  expect(await screen.findByRole("heading", { name: "Top 3 improvements" })).toBeVisible();
  expect(screen.getByRole("group", { name: "Class of change" })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Erosion" }));
  expect(screen.getByRole("button", { name: "Erosion" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("table", { name: /Module arrows that changed/ })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Where it changed" })).toBeVisible();
  const overlay = screen.getByRole("checkbox", { name: "Show drift overlay" });
  expect(overlay).toBeChecked();
  await userEvent.click(overlay);
  expect(overlay).not.toBeChecked();
  expect(screen.queryByRole("list", { name: "Drift graph legend" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Erosion" })).toHaveAttribute("aria-pressed", "true");
  expect(vi.mocked(useDependencyGraph).mock.lastCall?.[0].diff).toBeNull();
  await userEvent.selectOptions(screen.getByRole("combobox", { name: "Drift graph level" }), "group");
  await userEvent.click(overlay);
  expect(screen.getByRole("list", { name: "Drift graph legend" })).toBeVisible();
  expect(vi.mocked(useDependencyGraph).mock.lastCall?.[0].diff?.groups.get("group:all")).toBe("mixed");
});

it("loads Explore from the same API and honors deep links to modules", async () => {
  const module = current.nodes.find((node) => node.level === "module")!;
  renderAt(`/artemis/explore?view=table&node=${encodeURIComponent(module.id)}`);
  expect(await screen.findByRole("table")).toBeVisible();
  expect(fetch).toHaveBeenCalledWith(analysisPath(current));
  expect(screen.getByRole("heading", { name: "Explore your architecture." })).toBeVisible();
});

it("shows a missing comparison state inside the P3 layout", async () => {
  renderAt("/artemis/drift");
  expect(await screen.findByText("No comparison for Artemis yet")).toBeVisible();
  expect(screen.getByRole("main")).toHaveClass("p3-detail");
});

it("reports a failed API request and can retry", async () => {
  api.delete(analysisPath(current));
  renderAt();
  expect(await screen.findByRole("alert")).toHaveTextContent("This result does not exist.");
  api.set(analysisPath(current), current);
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByTestId("p3-graph")).toBeVisible();
});

it("explains an empty results directory without an endless spinner", async () => {
  snapshots = [];
  renderAt("/");
  expect(await screen.findByRole("alert")).toHaveTextContent("No repository analyses were found");
  expect(screen.queryByText("Loading repository analysis…")).not.toBeInTheDocument();
});

it("shows an unknown finding inside the P3 layout", async () => {
  renderAt("/artemis/findings/missing");
  expect(await screen.findByText("This finding is not in the current analysis")).toBeVisible();
  expect(screen.getByRole("main")).toHaveClass("p3-detail");
});

it("retries an index failure before requesting any analysis", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(new Response("{}", { status: 503 }));
  renderAt();
  expect(await screen.findByRole("alert")).toHaveTextContent("The data server answered 503.");
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByTestId("p3-graph")).toBeVisible();
});

it("Explore sends weighted module edges to the shared renderer and exposes their counts and selection", async () => {
  renderAt("/artemis/explore");
  const panel = await screen.findByRole("complementary", { name: "Selected module details" });
  const edge = current.edges.find((item) => item.level === "module" && item.src === current.nodes.find((node) => node.level === "module")?.id)!;
  expect(vi.mocked(useDependencyGraph).mock.lastCall?.[0].active).toBe(true);
  const element = vi.mocked(useDependencyGraph).mock.lastCall?.[0].elements.find((item) => item.data.id === edge.id);
  expect(element?.data).toMatchObject({ source_files: edge.source_files, references: edge.references });
  const src = current.nodes.find((node) => node.id === edge.src)!.name;
  const dst = current.nodes.find((node) => node.id === edge.dst)!.name;
  const button = within(panel).getByRole("button", { name: `${src} → ${dst} ${edge.source_files} source files · ${edge.references} references` });
  await userEvent.click(button);
  expect(vi.mocked(useDependencyGraph).mock.lastCall?.[0].selectedId).toBe(edge.id);
  expect(within(panel).getByRole("heading", { level: 2 })).toHaveTextContent(dst);
});
