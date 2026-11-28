import cytoscape, { type ElementDefinition } from "cytoscape";
import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router";
import { Minus, Plus, ArrowRight, AlertTriangle } from "lucide-react";
import type { Analysis, Node } from "../../../types/analysis";
import { Button } from "../../shared/components/shadcn/button";
import { repositories } from "../../overview/repositories";
import Navbar from "../../shared/components/Navbar";

type ViewMode = "map" | "list" | "table";

const moduleStyle: cytoscape.StylesheetJson = [
  {
    selector: "node",
    style: {
      shape: "round-rectangle",
      width: 176,
      height: 58,
      padding: "8px",
      "background-color": "#202436",
      "border-width": 1.5,
      "border-color": "#454b64",
      label: "data(label)",
      color: "#e2e5f0",
      "font-family": "ui-sans-serif, system-ui, sans-serif",
      "font-size": 11,
      "text-valign": "center",
      "text-halign": "center",
      "text-wrap": "wrap",
      "overlay-opacity": 0,
    },
  },
  {
    selector: "node.cluster",
    style: {
      shape: "round-rectangle",
      label: "data(label)",
      "background-color": "#29253d",
      "background-opacity": 0.7,
      "border-color": "#62568c",
      "border-width": 1.5,
      padding: "28px",
      color: "#c6bbe8",
      "font-size": 12,
      "font-weight": 600,
      "text-valign": "top",
      "text-halign": "left",
      "text-margin-x": 12,
      "text-margin-y": 12,
      "compound-sizing-wrt-labels": "include",
    },
  },
  {
    selector: "node.outlier-zone",
    style: {
      shape: "round-rectangle",
      label: "data(label)",
      "background-color": "#1b1f2d",
      "background-opacity": 0.45,
      "border-color": "#454b64",
      "border-style": "dashed",
      "border-width": 1.5,
      padding: "28px",
      color: "#aeb4c8",
      "font-size": 12,
      "font-weight": 600,
      "text-valign": "top",
      "text-halign": "left",
      "text-margin-x": 12,
      "text-margin-y": 12,
      "compound-sizing-wrt-labels": "include",
    },
  },
  {
    selector: "node.selected",
    style: {
      "background-color": "#332d52",
      "border-color": "#a28ae9",
      "border-width": 2.5,
      color: "#ffffff",
    },
  },
  {
    selector: "edge",
    style: {
      "curve-style": "straight",
      "target-arrow-shape": "none",
      "source-arrow-shape": "none",
    },
  },
  {
    selector: "edge.strong",
    style: { "line-color": "#a28ae9", width: 3.2, opacity: 0.92 },
  },
  {
    selector: "edge.weak",
    style: { "line-color": "#737b95", width: 0.8, opacity: 0.16 },
  },
  {
    selector: "edge.highlighted",
    style: { width: 3.5, opacity: 1, "line-color": "#c1b5ef" },
  },
];

interface ModuleGraph {
  elements: ElementDefinition[];
  clusters: number;
  outliers: number;
  strongEdges: number;
  weakEdges: number;
}

function moduleGraphElements(
  analysis: Analysis,
  modules: Node[],
  selectedId: string,
): ModuleGraph {
  const moduleIds = new Set(modules.map((node) => node.id));
  const edges = analysis.edges
    .filter(
      (edge) =>
        edge.level === "module" &&
        moduleIds.has(edge.src) &&
        moduleIds.has(edge.dst),
    )
    .sort((a, b) => a.src.localeCompare(b.src) || a.dst.localeCompare(b.dst));
  const rankedWeights = edges
    .map((edge) => edge.references)
    .sort((a, b) => a - b);
  const strongThreshold = rankedWeights.length
    ? rankedWeights[Math.floor((rankedWeights.length - 1) * 0.9)]
    : Number.POSITIVE_INFINITY;
  const strongEdges = edges.filter(
    (edge) => edge.references >= strongThreshold && edge.references > 0,
  );
  const strongStrengthByModule = new Map(modules.map((node) => [node.id, 0]));
  strongEdges.forEach((edge) => {
    strongStrengthByModule.set(
      edge.src,
      (strongStrengthByModule.get(edge.src) ?? 0) + edge.references,
    );
    if (edge.dst !== edge.src) {
      strongStrengthByModule.set(
        edge.dst,
        (strongStrengthByModule.get(edge.dst) ?? 0) + edge.references,
      );
    }
  });
  const nonzeroStrengths = [...strongStrengthByModule.values()]
    .filter((strength) => strength > 0)
    .sort((a, b) => a - b);
  const relianceThreshold = nonzeroStrengths.length
    ? nonzeroStrengths[Math.floor((nonzeroStrengths.length - 1) * 0.75)]
    : Number.POSITIVE_INFINITY;
  const clusterCandidates = new Set(
    [...strongStrengthByModule]
      .filter(([, strength]) => strength >= relianceThreshold && strength > 0)
      .map(([id]) => id),
  );

  const rootById = new Map(
    [...clusterCandidates].map((moduleId) => [moduleId, moduleId]),
  );
  const root = (id: string): string => {
    let current = id;
    while (rootById.get(current) !== current) {
      current = rootById.get(current) ?? current;
    }
    let next = id;
    while (rootById.get(next) !== current) {
      const parent = rootById.get(next) ?? current;
      rootById.set(next, current);
      next = parent;
    }
    return current;
  };
  strongEdges.forEach((edge) => {
    if (!clusterCandidates.has(edge.src) || !clusterCandidates.has(edge.dst))
      return;
    const sourceRoot = root(edge.src);
    const targetRoot = root(edge.dst);
    if (sourceRoot !== targetRoot) {
      const [first, second] = [sourceRoot, targetRoot].sort();
      rootById.set(second, first);
    }
  });
  const components = new Map<string, Node[]>();
  modules
    .filter((node) => clusterCandidates.has(node.id))
    .forEach((node) => {
      const key = root(node.id);
      components.set(key, [...(components.get(key) ?? []), node]);
    });
  const clusters = [...components.values()]
    .filter((component) => component.length > 1)
    .map((component) => component.sort((a, b) => a.id.localeCompare(b.id)))
    .sort((a, b) => b.length - a.length || a[0].id.localeCompare(b[0].id));
  const clusteredIds = new Set(
    clusters.flatMap((cluster) => cluster.map((node) => node.id)),
  );
  const outliers = modules
    .filter((node) => !clusteredIds.has(node.id))
    .sort((a, b) => a.id.localeCompare(b.id));

  const elements: ElementDefinition[] = [];
  const clusterLaneCount = Math.min(2, clusters.length);
  const laneHeights = Array.from({ length: clusterLaneCount }, () => 0);
  clusters.forEach((cluster, index) => {
    const lane = laneHeights.indexOf(Math.min(...laneHeights));
    const columns = Math.min(5, Math.ceil(Math.sqrt(cluster.length)));
    const rows = Math.ceil(cluster.length / columns);
    const left = 90 + lane * 1600;
    const top = 90 + laneHeights[lane];
    const clusterId = `strong-cluster-${index}`;
    elements.push({
      data: {
        id: clusterId,
        label: `Strongly coupled · ${cluster.length} modules`,
      },
      classes: "cluster",
    });
    cluster.forEach((node, nodeIndex) => {
      const column = nodeIndex % columns;
      const row = Math.floor(nodeIndex / columns);
      elements.push({
        data: {
          id: node.id,
          parent: clusterId,
          label: `${node.name}\n${node.metrics.files.toLocaleString()} files · ${node.metrics.lines.toLocaleString()} LOC`,
        },
        position: { x: left + 100 + column * 220, y: top + 100 + row * 100 },
        classes: node.id === selectedId ? "selected" : "",
      });
    });
    laneHeights[lane] += rows * 100 + 150;
  });

  if (outliers.length) {
    const columns = Math.min(6, Math.ceil(Math.sqrt(outliers.length * 1.4)));
    const left = 90 + clusterLaneCount * 1600;
    elements.push({
      data: {
        id: "weak-outlier-zone",
        label: `Lower reliance · ${outliers.length} outliers`,
      },
      classes: "outlier-zone",
    });
    outliers.forEach((node, index) => {
      const column = index % columns;
      const row = Math.floor(index / columns);
      elements.push({
        data: {
          id: node.id,
          parent: "weak-outlier-zone",
          label: `${node.name}\n${node.metrics.files.toLocaleString()} files · ${node.metrics.lines.toLocaleString()} LOC`,
        },
        position: { x: left + 100 + column * 220, y: 100 + row * 100 },
        classes: node.id === selectedId ? "selected" : "",
      });
    });
  }

  const strongEdgeIds = new Set(strongEdges.map((edge) => edge.id));
  edges.forEach((edge) => {
    elements.push({
      data: { id: edge.id, source: edge.src, target: edge.dst },
      classes: [
        strongEdgeIds.has(edge.id) ? "strong" : "weak",
        edge.src === selectedId || edge.dst === selectedId ? "highlighted" : "",
      ]
        .filter(Boolean)
        .join(" "),
    });
  });
  return {
    elements,
    clusters: clusters.length,
    outliers: outliers.length,
    strongEdges: strongEdges.length,
    weakEdges: edges.length - strongEdges.length,
  };
}

function Explore() {
  const { repo } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedRepoId = searchParams.get("repo") ?? repo ?? repositories[0]?.id ?? "";
  const selectedModuleId = searchParams.get("module") ?? "";
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<ViewMode>("map");
  const [packagesView, setPackagesView] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [completedRequest, setCompletedRequest] = useState("");
  const [zoom, setZoom] = useState(100);
  const graphRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<cytoscape.Core | null>(null);
  const requestKey = `${selectedRepoId}:${reloadToken}`;
  const repositoryExists = repositories.some(
    (item) => item.id === selectedRepoId,
  );
  const loading = repositoryExists && completedRequest !== requestKey;

  useEffect(() => {
    let active = true;
    const repository = repositories.find((item) => item.id === selectedRepoId);
    if (!repository) return;
    repository
      .load()
      .then((data) => {
        if (active) {
          setAnalysis(data);
          setError(null);
        }
      })
      .catch(() => {
        if (active) setError(`Could not load the ${selectedRepoId} analysis.`);
      })
      .finally(() => {
        if (active) setCompletedRequest(requestKey);
      });
    return () => {
      active = false;
    };
  }, [requestKey, selectedRepoId]);

  const modules = useMemo(
    () => analysis?.nodes.filter((node) => node.level === "module") ?? [],
    [analysis],
  );
  const graph = useMemo(
    () =>
      analysis
        ? moduleGraphElements(analysis, modules, "")
        : {
            elements: [],
            clusters: 0,
            outliers: 0,
            strongEdges: 0,
            weakEdges: 0,
          },
    [analysis, modules],
  );
  const selectedModule =
    modules.find((node) => node.id === selectedModuleId) ?? modules[0] ?? null;
  const resolvedSelectedModuleId = selectedModule?.id ?? "";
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
  const connectedModules = connectedEdges
    .map((edge) =>
      modules.find(
        (node) =>
          node.id === (edge.src === selectedModule?.id ? edge.dst : edge.src),
      ),
    )
    .filter((node): node is Node => node !== undefined)
    .filter(
      (node, index, all) =>
        all.findIndex((item) => item.id === node.id) === index,
    );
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

  useEffect(() => {
    if (!graphRef.current || !analysis || view !== "map" || !modules.length)
      return;
    const cy = cytoscape({
      container: graphRef.current,
      elements: graph.elements,
      style: moduleStyle,
      layout: { name: "preset", fit: false },
      minZoom: 0.04,
      maxZoom: 1.6,
    });
    cyRef.current = cy;
    const updateZoom = () => setZoom(Math.round(cy.zoom() * 100));
    const fitGraph = () => {
      cy.fit(cy.nodes(), 56);
      updateZoom();
    };
    cy.on("zoom", updateZoom);
    cy.on("tap", "node", (event) => {
      const id = event.target.id();
      if (!modules.some((module) => module.id === id)) return;
      setSearchParams((params) => {
        const next = new URLSearchParams(params);
        next.set("module", id);
        return next;
      });
    });
    fitGraph();
    const observer = new ResizeObserver(fitGraph);
    observer.observe(graphRef.current);
    return () => {
      observer.disconnect();
      cy.destroy();
      cyRef.current = null;
    };
  }, [analysis, graph, modules, setSearchParams, view]);

  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || view !== "map") return;
    cy.nodes().removeClass("selected");
    cy.edges().removeClass("highlighted");
    const selected = cy.getElementById(resolvedSelectedModuleId);
    selected.addClass("selected");
    selected.connectedEdges().addClass("highlighted");
  }, [resolvedSelectedModuleId, view]);

  const updateRepo = (repoId: string) => {
    setError(null);
    setSearchParams((params) => {
      const next = new URLSearchParams(params);
      next.set("repo", repoId);
      next.delete("module");
      return next;
    });
  };
  const selectModule = (moduleId: string) => {
    setSearchParams((params) => {
      const next = new URLSearchParams(params);
      next.set("module", moduleId);
      return next;
    });
  };
  const changeZoom = (factor: number) => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.zoom(Math.max(cy.minZoom(), Math.min(cy.maxZoom(), cy.zoom() * factor)));
  };

  return (
    <>
      <Navbar />
      <main className="min-h-screen bg-[#f4f5f8] px-[3.8%] pb-8 pt-8 max-[900px]:px-6 max-[640px]:px-4">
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
              <option key={repository.id} value={repository.id}>
                {repository.id}
              </option>
            ))}
          </select>
        </section>

        {error || !repositoryExists ? (
          <section
            role="alert"
            className="rounded-xl border border-[#e1e4eb] bg-white p-6 text-[#42485b]"
          >
            <p>{error ?? "No repository analyses were found in results/."}</p>
            <Button
              className="mt-4"
              onClick={() => setReloadToken((token) => token + 1)}
            >
              Retry
            </Button>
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
          <section className="grid grid-cols-[minmax(0,1.7fr)_minmax(320px,0.8fr)] items-stretch gap-6 max-[1100px]:grid-cols-1">
            <section
              aria-label="Module map"
              className="relative flex min-h-[680px] flex-col overflow-hidden rounded-[20px] bg-[#131621] p-7 text-[#e9eaf2] max-[640px]:min-h-[580px] max-[640px]:p-4"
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
                      {graph.clusters} close clusters · {graph.outliers}{" "}
                      outliers · Bold = closely coupled ({graph.strongEdges}) ·
                      Light = weakly reliant ({graph.weakEdges})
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
                className="flex flex-col rounded-[20px] border border-[#e0e3ea] bg-white p-7 text-[#42485b] max-[640px]:p-5"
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
                  {connectedModules.length ? (
                    <ul className="mt-3 flex flex-wrap gap-3">
                      {connectedModules.map((node) => (
                        <li key={node.id} className="text-sm text-[#7052e8]">
                          {node.name}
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
    </>
  );
}

export default Explore;
