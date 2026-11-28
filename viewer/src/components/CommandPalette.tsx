import {
  type Action,
  KBarAnimator,
  KBarPortal,
  KBarPositioner,
  KBarResults,
  KBarSearch,
  useMatches,
  useRegisterActions,
} from "kbar";
import { useMemo } from "react";
import { useNavigate, useMatches as useRouteMatches } from "react-router";
import { useAnalysis, useIndex } from "../lib/data";
import { exploreUrl, LEVEL_NAMES } from "../lib/graph";
import { summariseRepos } from "../lib/repos";
import { cn } from "../lib/utils";

/* ⌘K / Ctrl+K (DESIGN.md §2): jump to a repo, or to a group, module or package of
   the repo on screen. Classes are reached from their package. */

const LEVELS = new Set(["group", "module", "package"]);

function useActions(): Action[] {
  const navigate = useNavigate();
  const matches = useRouteMatches();
  const repo =
    matches.map((m) => m.params.repo).find((r): r is string => !!r) ?? null;
  const index = useIndex();
  const snapshots = index.status === "ready" ? index.data.snapshots : null;
  const repos = useMemo(
    () => (snapshots ? summariseRepos(snapshots) : []),
    [snapshots],
  );
  const current = repos.find((r) => r.repo === repo) ?? null;
  const analysis = useAnalysis(repo ?? "", current?.current.sha ?? null);

  return useMemo(() => {
    const actions: Action[] = repos.flatMap((r) => {
      const list: Action[] = [
        {
          id: `repo:${r.repo}`,
          name: r.name,
          section: "Repositories",
          subtitle: "overview",
          perform: () => navigate(`/${r.repo}`),
        },
      ];
      if (r.hasPreAi)
        list.push({
          id: `drift:${r.repo}`,
          name: `${r.name} since March 2025`,
          section: "Repositories",
          subtitle: "changes",
          perform: () => navigate(`/${r.repo}/drift`),
        });
      return list;
    });
    if (repo && analysis.status === "ready") {
      for (const n of analysis.data.nodes) {
        if (!LEVELS.has(n.level)) continue;
        actions.push({
          id: n.id,
          name: n.name,
          keywords: n.path,
          section: `${LEVEL_NAMES[n.level]}s in ${current?.name ?? repo}`,
          subtitle: n.level === "package" ? n.path : undefined,
          priority: n.level === "group" ? 3 : n.level === "module" ? 2 : 1,
          perform: () => navigate(exploreUrl(repo, n.id)),
        });
      }
    }
    return actions;
  }, [repos, repo, current, analysis, navigate]);
}

function Results() {
  const { results } = useMatches();
  return (
    <KBarResults
      items={results}
      maxHeight={420}
      onRender={({ item, active }) =>
        typeof item === "string" ? (
          <div className="px-4 pt-3 pb-1 text-xs font-medium text-text-2">
            {item}
          </div>
        ) : (
          <div
            className={cn(
              "flex cursor-pointer items-baseline justify-between gap-4 px-4 py-2",
              active ? "bg-accent text-accent-ink" : "text-text",
            )}
          >
            <span className="truncate">{item.name}</span>
            {item.subtitle && (
              <span
                className={cn(
                  "truncate font-mono text-xs",
                  active ? "text-accent-ink/80" : "text-text-2",
                )}
              >
                {item.subtitle}
              </span>
            )}
          </div>
        )
      }
    />
  );
}

export function CommandPalette() {
  const actions = useActions();
  useRegisterActions(actions, [actions]);
  return (
    <KBarPortal>
      <KBarPositioner className="z-50 bg-text/40 p-4">
        <KBarAnimator className="w-full max-w-xl overflow-hidden rounded-card border border-border bg-surface shadow-2">
          <KBarSearch
            defaultPlaceholder="Jump to a repo, group, module or package"
            className="w-full border-b border-border bg-surface px-4 py-3 text-base text-text outline-none placeholder:text-text-2"
          />
          <Results />
          <p className="border-t border-border px-4 py-2 text-xs text-text-2">
            ↑ ↓ to move · Enter to open · Esc to close
          </p>
        </KBarAnimator>
      </KBarPositioner>
    </KBarPortal>
  );
}
