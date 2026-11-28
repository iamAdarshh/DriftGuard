import type { ReactNode } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { useAnalysis, useIndex } from "../lib/data";
import {
  displayName,
  type RepoSummary,
  summariseRepos,
  totalLines,
} from "../lib/repos";
import { formatLines } from "../lib/utils";
import type { Analysis } from "../types/analysis";
import { EmptyState, ErrorState, Loading } from "./states";

/**
 * Resolves `:repo` and `?snapshot=` from the URL, loads that analysis and shows
 * loading / not-found / error states; renders `children` once the data is ready.
 */
export function RepoData({
  children,
}: {
  children: (analysis: Analysis, repo: RepoSummary) => ReactNode;
}) {
  const { repo = "" } = useParams();
  const [params] = useSearchParams();
  const wanted = params.get("snapshot") === "pre_ai" ? "pre_ai" : "head";
  const index = useIndex();
  const found =
    index.status === "ready"
      ? summariseRepos(index.data.snapshots).find((r) => r.repo === repo)
      : undefined;
  const snapshot = found
    ? ([found.current, ...found.others].find((s) => s.snapshot === wanted) ??
      found.current)
    : null;
  const analysis = useAnalysis(repo, snapshot?.sha ?? null);

  if (index.status === "loading")
    return <Loading label={`Loading ${displayName(repo)}`} rows={2} />;
  if (index.status === "error")
    return (
      <ErrorState
        title="Could not load this repository"
        error={index.error}
        retry={index.retry}
      />
    );
  if (!found)
    return (
      <EmptyState title={`No results for “${repo}”`}>
        <p>
          It has not been analysed, or the link is wrong.{" "}
          <Link to="/">See the analysed repositories</Link>.
        </p>
      </EmptyState>
    );
  if (analysis.status === "loading")
    return (
      <Loading
        label={`Loading the ${displayName(repo)} analysis (${formatLines(totalLines(snapshot!))} lines)`}
        rows={4}
      />
    );
  if (analysis.status === "error")
    return (
      <ErrorState
        title={`Could not load the ${displayName(repo)} analysis`}
        error={analysis.error}
        retry={analysis.retry}
      />
    );
  return <>{children(analysis.data, found)}</>;
}
