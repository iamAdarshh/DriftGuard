import { useParams, useSearchParams } from "react-router";
import { useAnalysis, useIndex } from "../../lib/data";
import { summariseRepos } from "../../lib/repos";

/** One source for P3 pages and report/detail routes, including URL snapshots. */
export function useRepository() {
  const { repo } = useParams();
  const [params] = useSearchParams();
  const index = useIndex();
  const all = summariseRepos(index.status === "ready" ? index.data.snapshots : []);
  const requested = repo ?? params.get("repo");
  const hasDelivery = all.some((item) => item.current.role === "delivery");
  const includeOthers = params.get("include") === "all" || !hasDelivery;
  // A direct link to a robustness/local run must remain accessible.
  const repositories = all.filter(
    (item) => includeOthers || item.current.role === "delivery" || item.repo === requested,
  );
  const selectedId = requested ?? repositories[0]?.repo ?? "";
  const selected = all.find((item) => item.repo === selectedId);
  const wanted = params.get("snapshot") === "pre_ai" ? "pre_ai" : "head";
  const snapshots = selected ? [selected.current, ...selected.others] : [];
  const snapshot = snapshots.find((item) => item.snapshot === wanted) ?? selected?.current;
  const resource = useAnalysis(selectedId, snapshot?.sha ?? null);
  const failure = index.status === "error" ? index : resource.status === "error" ? resource : null;
  const error = failure?.error.message ?? (
    index.status === "ready" && !selected
      ? requested ? `No results for “${requested}”.` : "No repository analyses were found in results/."
      : null
  );
  return {
    repositories,
    selectedId,
    selected,
    snapshot,
    snapshots,
    includeOthers,
    hasOthers: hasDelivery && all.some((item) => item.current.role !== "delivery"),
    analysis: index.status === "ready" && selected && resource.status === "ready" ? resource.data : null,
    error,
    loading: !error && (index.status === "loading" || resource.status === "loading"),
    retry: failure?.retry,
  };
}
