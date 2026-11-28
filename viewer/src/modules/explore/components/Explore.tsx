import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { Minus, Plus, ArrowRight, AlertTriangle } from "lucide-react";
import { Button } from "../../shared/components/shadcn/button";
import { useRepository } from "../../overview/repositories";
import Navbar from "../../shared/components/Navbar";

import { dependencyGraph } from "../../shared/graph/dependencyGraph";
import { useCycleHighlight } from "../../shared/graph/useCycleHighlight";
import { useDependencyGraph } from "../../shared/graph/useDependencyGraph";

type ViewMode = "map" | "list" | "table";

function Explore() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { repositories, selectedId: selectedRepoId, analysis, error, loading, retry } = useRepository();
  const selectedElement = searchParams.get("graphSelection");
  const edgeTarget = analysis?.edges.find((edge) => edge.id === selectedElement)?.dst;
  const requestedNode = edgeTarget ?? searchParams.get("module") ?? searchParams.get("node") ?? "";
  const selectedModuleId = useMemo(() => {
    let node = analysis?.nodes.find((item) => item.id === requestedNode);
    if (node?.level === "group") {
      return analysis?.nodes.find((item) => item.level === "module" && item.parent === requestedNode)?.id ?? "";
    }
    while (node && node.level !== "module") {
      if (!node.parent) return "";
      const parentId = node.parent;
      node = analysis?.nodes.find((item) => item.id === parentId);
    }
    return node?.id ?? "";
  }, [analysis, requestedNode]);
  const view: ViewMode = searchParams.get("view") === "table" ? "table" : searchParams.get("view") === "list" ? "list" : "map";
  const setView = (nextView: ViewMode) => setSearchParams((current) => {
    const next = new URLSearchParams(current);
    next.set("view", nextView);
    return next;
  });
  const [packagesView, setPackagesView] = useState(false);

  const modules = useMemo(
    () => analysis?.nodes.filter((node) => node.level === "module") ?? [],
    [analysis],
  );
  const graph = useMemo(
    () => analysis ? dependencyGraph(analysis, "module", Infinity) : { elements: [], connections: [] },
    [analysis],
  );
  const selectedModule =
    modules.find((node) => node.id === selectedModuleId) ?? modules[0] ?? null;
  const moduleFindings = selectedModule
    ? (analysis?.findings.filter((finding) =>
        finding.nodes.includes(selectedModule.id),
      ) ?? [])
    : [];
  const connectedEdges = selectedModule
    ? (analysis?.edges.filter(
        (edge) =>
          edge.level === "module" &&
          (edge.src === selectedModule.id || edge.dst === selectedModule.id),
      ) ?? [])
    : [];
  const packages = selectedModule
    ? (analysis?.nodes.filter(
        (node) => node.level === "package" && node.parent === selectedModule.id,
      ) ?? [])
    : [];
  const tableNodes = packagesView ? packages : modules;
  const totalFiles =
    analysis?.meta.languages.reduce(
      (sum, language) => sum + language.files,
      0,
    ) ?? 0;
  const totalLines =
    analysis?.meta.languages.reduce(
      (sum, language) => sum + language.lines,
      0,
    ) ?? 0;

  const selectGraphElement = (id: string | null) => {
    setSearchParams((params) => {
      const next = new URLSearchParams(params);
      next.delete("module");
      next.delete("node");
      next.delete("graphSelection");
      if (id && id !== (selectedElement ?? selectedModuleId)) {
        if (modules.some((node) => node.id === id)) next.set("module", id);
        else next.set("graphSelection", id);
      }
      return next;
    }, { replace: true });
  };
  const { issueEdges } = useCycleHighlight(analysis, "module");
  const { containerRef: graphRef, zoom, changeZoom } = useDependencyGraph({
    elements: graph.elements, selectedId: selectedElement ?? (selectedModuleId || null),
    onSelect: selectGraphElement, issueEdges, active: view === "map" && !!analysis && modules.length > 0,
  });

  const updateRepo = (repoId: string) => {
    navigate(`/${encodeURIComponent(repoId)}/explore`);
    setPackagesView(false);
  };
  const selectModule = (moduleId: string) => {
    setSearchParams((params) => {
      const next = new URLSearchParams(params);
      next.set("module", moduleId);
      next.delete("graphSelection");
      next.delete("node");
      return next;
    });
  };
  return (
    // On wide screens the page is exactly one viewport tall so the module map
    // fits on screen at a fixed size; the graph refits to it, never the reverse.
    <div className="flex min-h-dvh flex-col bg-[#f4f5f8] min-[1101px]:h-dvh">
      <Navbar repoId={selectedRepoId} />
      <main id="main" tabIndex={-1} className="flex min-h-0 flex-1 flex-col px-[3.8%] pb-8 pt-8 max-[900px]:px-6 max-[640px]:px-4">
        <section className="mb-8 flex flex-wrap items-end justify-between gap-5">
          <div>
            <p className="text-sm font-semibold tracking-wide text-[#7d879e]">
              EXPLORE / {analysis?.meta.repo ?? selectedRepoId}
            </p>
            <h1 className="mt-3 text-4xl font-bold tracking-tight text-[#171a25] max-[640px]:text-3xl">
              Explore your architecture.
            </h1>
            <p className="mt-2 text-sm text-[#7d879e]">
              {analysis
                ? `${modules.length} modules · ${totalFiles.toLocaleString()} files · ${totalLines.toLocaleString()} lines of code`
                : "Choose a repository to inspect its modules."}
            </p>
          </div>
          <label className="sr-only" htmlFor="explore-repository">
            Select repository
          </label>
          <select
            id="explore-repository"
            aria-label="Select repository"
            value={selectedRepoId}
            onChange={(event) => updateRepo(event.target.value)}
            className="h-12 min-w-64 rounded-lg border border-[#d8dce5] bg-white px-4 text-sm font-semibold text-[#42485b] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#7052e8]"
          >
            {repositories.map((repository) => (
              <option key={repository.repo} value={repository.repo}>
                {repository.name}
              </option>
            ))}
          </select>
        </section>

        {error ? (
          <section
            role="alert"
            className="rounded-xl border border-[#e1e4eb] bg-white p-6 text-[#42485b]"
          >
            <p>{error}</p>
            {retry && <Button className="mt-4" onClick={retry}>Retry</Button>}
          </section>
        ) : loading ? (
          <p
            role="status"
            aria-live="polite"
            className="rounded-xl bg-white p-6 text-sm text-[#7d879e]"
          >
            Loading repository analysis…
          </p>
        ) : !modules.length ? (
          <p className="rounded-xl bg-white p-6 text-sm text-[#7d879e]">
            This analysis has no module nodes to explore.
          </p>
        ) : (
          <section className="grid min-h-[460px] flex-1 grid-cols-[minmax(0,1.7fr)_minmax(320px,0.8fr)] grid-rows-[minmax(0,1fr)] gap-6 max-[1100px]:min-h-0 max-[1100px]:flex-none max-[1100px]:grid-cols-1 max-[1100px]:grid-rows-none">
            <section
              aria-label="Module map"
              className="relative flex h-full min-h-0 flex-col overflow-hidden rounded-[20px] bg-[#131621] p-7 text-[#e9eaf2] max-[1100px]:h-[max(460px,calc(100dvh-160px))] max-[640px]:p-4"
            >
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h2 className="text-xl font-semibold">Module map</h2>
                  <p className="mt-1 text-xs uppercase tracking-wide text-[#9690b5]">
                    Module level
                  </p>
                </div>
                <div
                  role="tablist"
                  aria-label="Module map view"
                  className="flex rounded-lg bg-[#202436] p-1"
                >
                  {(["map", "list", "table"] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      role="tab"
                      aria-selected={view === mode}
                      onClick={() => {
                        setView(mode);
                        setPackagesView(false);
                      }}
                      className={`rounded-md px-4 py-2 text-sm capitalize focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#b8a6ef] ${view === mode ? "bg-[#7052e8] text-white" : "text-[#b0b5c6] hover:text-white"}`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
                {packagesView && (
                  <button
                    type="button"
                    onClick={() => setPackagesView(false)}
                    className="text-xs text-[#c1b5ef] underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#b8a6ef]"
                  >
                    Back to modules
                  </button>
                )}
              </div>

              {view === "map" ? (
                <>
                  <div className="absolute inset-x-7 bottom-24 top-24 bg-[radial-gradient(#252939_0.8px,transparent_0.8px)] bg-[length:32px_32px] max-[640px]:inset-x-3">
                    <div
                      ref={graphRef}
                      className="size-full"
                      aria-label="Interactive module dependency graph"
                      role="img"
                    />
                  </div>
                  <div className="absolute inset-x-7 bottom-5 flex items-center justify-between border-t border-[#303341] pt-4 text-xs text-[#aeb4c8] max-[640px]:inset-x-3">
                    <span aria-live="polite">
                      {modules.length} modules · {graph.connections.length} connections · Source files: fewer → more (thin gray → bold white) · ≤2 white links/node
                    </span>
                    <div className="flex items-center gap-1 rounded-lg border border-[#393d4d] bg-[#232634] p-1">
                      <button
                        type="button"
                        className="grid size-8 place-items-center rounded hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#b8a6ef]"
                        onClick={() => changeZoom(1 / 1.15)}
                        aria-label="Zoom out"
                      >
                        <Minus size={14} />
                      </button>
                      <span className="min-w-12 text-center">{zoom}%</span>
                      <button
                        type="button"
                        className="grid size-8 place-items-center rounded hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#b8a6ef]"
                        onClick={() => changeZoom(1.15)}
                        aria-label="Zoom in"
                      >
                        <Plus size={14} />
                      </button>
                    </div>
                  </div>
                </>
              ) : view === "list" ? (
                <ul className="mt-6 flex-1 space-y-2 overflow-auto">
                  {modules.map((module) => (
                    <li key={module.id}>
                      <button
                        type="button"
                        onClick={() => selectModule(module.id)}
                        className={`w-full rounded-lg border p-4 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#b8a6ef] ${selectedModule?.id === module.id ? "border-[#a28ae9] bg-[#302b49]" : "border-[#34394d] bg-[#1b1f2d] hover:bg-[#252a3b]"}`}
                      >
                        <span className="font-semibold text-white">
                          {module.name}
                        </span>
                        <span className="mt-1 block text-xs text-[#aeb4c8]">
                          {module.metrics.files.toLocaleString()} files ·{" "}
                          {module.metrics.lines.toLocaleString()} LOC
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="mt-6 flex-1 overflow-auto rounded-lg border border-[#34394d]">
                  <table className="w-full text-left text-sm">
                    <thead className="sticky top-0 bg-[#202436] text-xs uppercase text-[#aeb4c8]">
                      <tr>
                        <th className="p-3">
                          {packagesView ? "Package" : "Module"}
                        </th>
                        <th className="p-3">Files</th>
                        <th className="p-3">Lines</th>
                        <th className="p-3">Findings</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tableNodes.map((module) => {
                        const count =
                          analysis?.findings.filter((finding) =>
                            finding.nodes.includes(module.id),
                          ).length ?? 0;
                        return (
                          <tr
                            key={module.id}
                            className={`border-t border-[#34394d] hover:bg-[#252a3b] ${!packagesView && selectedModule?.id === module.id ? "bg-[#302b49]" : ""}`}
                          >
                            <td className="p-3 font-medium">
                              {packagesView ? (
                                module.name
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => selectModule(module.id)}
                                  className="text-left hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#b8a6ef]"
                                >
                                  {module.name}
                                </button>
                              )}
                            </td>
                            <td className="p-3 tabular-nums">
                              {module.metrics.files.toLocaleString()}
                            </td>
                            <td className="p-3 tabular-nums">
                              {module.metrics.lines.toLocaleString()}
                            </td>
                            <td className="p-3 tabular-nums">{count}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {selectedModule && (
              <aside
                aria-label="Selected module details"
                className="flex min-h-0 flex-col overflow-y-auto rounded-[20px] border border-[#e0e3ea] bg-white p-7 text-[#42485b] max-[640px]:p-5"
              >
                <p className="text-xs font-bold tracking-wide text-[#8790a3]">
                  SELECTION DETAILS
                </p>
                <h2 className="mt-4 break-words text-3xl font-bold text-[#202330]">
                  {selectedModule.name}
                </h2>
                <p className="mt-2 break-all text-sm text-[#8790a3]">
                  {selectedModule.path || "Module root"}
                </p>
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <span className="rounded-md bg-[#f1edfb] px-3 py-1.5 text-xs font-semibold uppercase text-[#7052e8]">
                    Module
                  </span>
                  {moduleFindings.length > 0 && (
                    <span className="flex items-center gap-1.5 rounded-md bg-[#fff4e2] px-3 py-1.5 text-xs font-semibold text-[#a56d20]">
                      <AlertTriangle size={13} aria-hidden="true" />
                      Needs attention
                    </span>
                  )}
                </div>
                <dl className="mt-6 grid grid-cols-2 gap-x-4 gap-y-5 border-y border-[#e9ebf0] py-5">
                  <div>
                    <dt className="text-xs text-[#8790a3]">Packages</dt>
                    <dd className="mt-1 text-xl font-semibold">
                      {packages.length}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#8790a3]">Classes</dt>
                    <dd className="mt-1 text-xl font-semibold">
                      {selectedModule.metrics.classes.toLocaleString()}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#8790a3]">Files</dt>
                    <dd className="mt-1 text-xl font-semibold">
                      {selectedModule.metrics.files.toLocaleString()}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#8790a3]">Lines of code</dt>
                    <dd className="mt-1 text-xl font-semibold">
                      {selectedModule.metrics.lines.toLocaleString()}
                    </dd>
                  </div>
                </dl>
                <section className="mt-5">
                  <h3 className="text-xs font-bold tracking-wide text-[#8790a3]">
                    DEPENDENCIES
                  </h3>
                  {connectedEdges.length ? (
                    <ul className="mt-3 space-y-2">
                      {connectedEdges.map((edge) => (
                        <li key={edge.id}>
                          <button type="button" aria-pressed={selectedElement === edge.id} onClick={() => selectGraphElement(edge.id)} className="w-full rounded-lg border p-3 text-left text-sm text-brand hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-brand">
                            {modules.find((node) => node.id === edge.src)?.name} → {modules.find((node) => node.id === edge.dst)?.name}{" "}
                            <span className="mt-1 block text-xs text-text-2">{edge.source_files.toLocaleString()} source files · {edge.references.toLocaleString()} references</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-3 text-sm text-[#8790a3]">
                      No module-level dependencies recorded.
                    </p>
                  )}
                </section>
                {moduleFindings.length > 0 && (
                  <section
                    className="mt-5 rounded-lg bg-[#fff4e2] p-4 text-sm text-[#8a5b1b]"
                    aria-live="polite"
                  >
                    <p className="flex items-center gap-2 font-semibold">
                      <AlertTriangle size={15} aria-hidden="true" />
                      {moduleFindings.length} finding
                      {moduleFindings.length === 1 ? "" : "s"} in this module
                    </p>
                    <ul className="mt-2 list-inside list-disc space-y-1">
                      {moduleFindings.map((finding) => (
                        <li key={finding.id}>{finding.title}</li>
                      ))}
                    </ul>
                  </section>
                )}
                <Button
                  className="mt-auto flex h-[69px] w-full items-center justify-between rounded-[15px] bg-[#7052e8] px-6 text-xl font-semibold text-white transition-colors hover:bg-[#6245d7] max-[640px]:h-[58px] max-[640px]:text-[17px]"
                  onClick={() => {
                    setPackagesView(true);
                    setView("table");
                  }}
                  disabled={!packages.length}
                >
                  Explore packages <ArrowRight size={18} aria-hidden="true" />
                </Button>
              </aside>
            )}
          </section>
        )}
      </main>
    </div>
  );
}

export default Explore;
