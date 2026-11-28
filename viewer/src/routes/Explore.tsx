import { ExternalLink } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { ModuleMap } from "../components/ModuleMap";
import { NodeTable } from "../components/NodeTable";
import { RepoData } from "../components/RepoData";
import { EmptyState } from "../components/states";
import { Button } from "../components/ui/button";
import {
  ancestors,
  CHILD_LEVEL,
  dependents,
  exploreUrl,
  graphIndex,
  levelCount,
  type GraphIndex,
  LEVEL_NAMES,
} from "../lib/graph";
import { displayName } from "../lib/repos";
import type { Analysis, Edge, Node } from "../types/analysis";

/* DESIGN.md §2.3: drill-down group → module → package → class. Groups show their
   modules on the analyzer's positions; lower levels have no precomputed layout,
   so they are tables (the viewer never runs a layout of its own). */

const fmt = (n: number) => n.toLocaleString("en-US");

function Metrics({ node }: { node: Node }) {
  const m = node.metrics;
  const items: [string, number][] = [
    ["lines", m.lines],
    ["classes", m.classes],
    ["methods", m.methods],
    ["commits in 12 months", m.commits],
    ["authors", m.authors],
    ["branches in the largest method", m.max_branches],
  ];
  return (
    <dl className="flex flex-wrap gap-x-6 gap-y-2">
      {items.map(([label, v]) => (
        <div key={label} className="grid">
          <dt className="text-xs text-text-2">{label}</dt>
          <dd className="font-mono text-base font-semibold">{fmt(v)}</dd>
        </div>
      ))}
    </dl>
  );
}

function DependencyList({
  title,
  edges,
  other,
  index,
  href,
}: {
  title: string;
  edges: Edge[];
  other: "src" | "dst";
  index: GraphIndex;
  href: (id: string) => string;
}) {
  const [all, setAll] = useState(false);
  const sorted = [...edges].sort(
    (a, b) => b.source_files - a.source_files || a.id.localeCompare(b.id),
  );
  const shown = all ? sorted : sorted.slice(0, 10);
  return (
    <section aria-label={title} className="grid content-start gap-2 p-4">
      <h3 className="text-sm font-semibold">
        {title} <span className="font-normal text-text-2">{edges.length}</span>
      </h3>
      {edges.length === 0 ? (
        <p className="text-text-2">Nothing at this level.</p>
      ) : (
        <ul className="grid gap-1">
          {shown.map((e) => (
            <li
              key={e.id}
              className="flex items-baseline justify-between gap-3"
            >
              <Link to={href(e[other])} className="break-all">
                {index.byId.get(e[other])?.name ?? e[other]}
              </Link>
              <span className="shrink-0 font-mono text-xs text-text-2">
                {e.level === "class"
                  ? `${e.references} ${e.references === 1 ? "reference" : "references"}`
                  : `${e.source_files} ${e.source_files === 1 ? "file" : "files"}`}
                {e.type_only ? " · types only" : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
      {edges.length > 10 && (
        <div>
          <Button
            variant="ghost"
            className="min-h-7 px-2 text-xs"
            aria-expanded={all}
            onClick={() => setAll(!all)}
          >
            {all ? "Show fewer" : `Show all ${edges.length}`}
          </Button>
        </div>
      )}
    </section>
  );
}

function NodeView({ analysis, id }: { analysis: Analysis; id: string }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const snapshot = params.get("snapshot") ?? undefined;
  const index = graphIndex(analysis);
  const node = index.byId.get(id);
  const repo = analysis.meta.repo;
  const href = (nid: string) => exploreUrl(repo, nid, snapshot);
  const children = useMemo(
    () => (node ? (index.children.get(node.id) ?? []) : []),
    [index, node],
  );
  const childIds = useMemo(
    () => new Set(children.map((c) => c.id)),
    [children],
  );
  const innerEdges = useMemo(
    () =>
      node?.level === "group"
        ? analysis.edges.filter(
            (e) =>
              e.level === "module" &&
              childIds.has(e.src) &&
              childIds.has(e.dst),
          )
        : [],
    [analysis, node, childIds],
  );
  const reach = useMemo(
    () => (node ? dependents(index, node.id) : []),
    [index, node],
  );
  const [showReach, setShowReach] = useState(false);

  if (!node)
    return (
      <EmptyState title="This element is not in the analysis">
        <p>
          It may have been renamed or removed in this snapshot.{" "}
          <Link to={`/${encodeURIComponent(repo)}`}>Back to the overview</Link>.
        </p>
      </EmptyState>
    );

  const trail = ancestors(index, node);
  const childLevel = CHILD_LEVEL[node.level];
  const fileUrl =
    node.level === "class"
      ? `${analysis.meta.url}/blob/${analysis.meta.sha}/${node.path}`
      : null;
  const levelName = LEVEL_NAMES[node.level].toLowerCase();

  return (
    <div className="grid gap-6">
      <nav aria-label="Location in the repository">
        <ol className="flex flex-wrap items-center gap-2 text-text-2">
          <li>
            <Link
              to={`/${encodeURIComponent(repo)}${snapshot === "pre_ai" ? "?snapshot=pre_ai" : ""}`}
            >
              {displayName(repo)}
            </Link>
          </li>
          {trail.map((a) => (
            <li key={a.id} className="flex items-center gap-2">
              <span aria-hidden="true" className="text-border-strong">
                /
              </span>
              <Link to={href(a.id)}>{a.name}</Link>
            </li>
          ))}
        </ol>
      </nav>

      <header className="grid gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <span className="rounded border border-border px-2 py-0.5 text-xs text-text-2">
            {LEVEL_NAMES[node.level]}
          </span>
          {node.role && node.role !== "other" && (
            <span className="rounded border border-border px-2 py-0.5 text-xs text-text-2">
              {node.role}
            </span>
          )}
          <h1 className="text-xl font-bold tracking-tight break-all">
            {node.name}
          </h1>
        </div>
        {node.path && (
          <p className="flex flex-wrap items-center gap-3 font-mono text-xs break-all text-text-2">
            {node.path}
            {fileUrl && (
              <a
                href={fileUrl}
                className="inline-flex items-center gap-1 font-sans text-sm"
              >
                Open at {analysis.meta.sha.slice(0, 7)}
                <ExternalLink aria-hidden="true" className="size-3.5" />
              </a>
            )}
          </p>
        )}
        <Metrics node={node} />
        <p className="text-text-2">
          {reach.length === 0 ? (
            <>No other {levelName} depends on this one.</>
          ) : (
            <>
              A change here can reach{" "}
              <span className="font-semibold text-text">
                {levelCount(node.level, reach.length).replace(
                  /^([\d,]+) /,
                  "$1 other ",
                )}
              </span>{" "}
              through their dependencies.{" "}
              <Button
                variant="ghost"
                className="min-h-6 px-1.5 text-sm"
                aria-expanded={showReach}
                onClick={() => setShowReach(!showReach)}
              >
                {showReach ? "Hide them" : "Show them"}
              </Button>
            </>
          )}
        </p>
        {showReach && reach.length > 200 && (
          <p className="text-xs text-text-2">
            The 200 first by name of {reach.length.toLocaleString("en-US")}:
          </p>
        )}
        {showReach && (
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            {reach.slice(0, 200).map((n) => (
              <li key={n.id}>
                <Link to={href(n.id)}>{n.name}</Link>
              </li>
            ))}
          </ul>
        )}
      </header>

      {childLevel && (
        <section
          aria-labelledby="children-title"
          className="min-w-0 rounded-card border border-border bg-surface"
        >
          <div className="flex items-baseline gap-3 border-b border-border px-4 py-3">
            <h2
              id="children-title"
              className="text-base font-semibold capitalize"
            >
              {childLevel}
            </h2>
            <span className="text-text-2">{children.length}</span>
          </div>
          {node.level === "group" && children.some((c) => c.position) && (
            <div className="max-h-[60vh] overflow-auto border-b border-border bg-bg p-2 max-sm:hidden">
              <ModuleMap
                groups={children}
                edges={innerEdges}
                threshold={1}
                selected={null}
                onSelect={(cid) => cid && navigate(href(cid))}
                label={`Modules of ${node.name} and the dependencies between them`}
              />
            </div>
          )}
          <NodeTable
            nodes={children}
            href={(c) => href(c.id)}
            caption={`${childLevel} of ${node.name}`}
          />
        </section>
      )}

      <section
        aria-labelledby="deps-title"
        className="rounded-card border border-border bg-surface"
      >
        <div className="border-b border-border px-4 py-3">
          <h2 id="deps-title" className="text-base font-semibold">
            Dependencies at {levelName} level
          </h2>
        </div>
        <div className="grid grid-cols-2 divide-x divide-border max-md:grid-cols-1 max-md:divide-x-0 max-md:divide-y">
          <DependencyList
            title="Uses"
            edges={index.out.get(node.id) ?? []}
            other="dst"
            index={index}
            href={href}
          />
          <DependencyList
            title="Used by"
            edges={index.in.get(node.id) ?? []}
            other="src"
            index={index}
            href={href}
          />
        </div>
      </section>
    </div>
  );
}

export function Explore() {
  const [params] = useSearchParams();
  const id = params.get("node");
  return (
    <RepoData>
      {(analysis) =>
        id ? (
          <NodeView key={id} analysis={analysis} id={id} />
        ) : (
          <EmptyState title="Pick something to explore">
            <p>
              Open a group from the{" "}
              <Link to={`/${encodeURIComponent(analysis.meta.repo)}`}>
                module map
              </Link>
              .
            </p>
          </EmptyState>
        )
      }
    </RepoData>
  );
}
