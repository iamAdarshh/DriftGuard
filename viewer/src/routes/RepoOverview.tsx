import { Link, useParams } from "react-router";
import { EmptyState, ErrorState, Loading } from "../components/states";
import { useIndex } from "../lib/data";
import { displayName, summariseRepos } from "../lib/repos";

/* Placeholder until the overview page lands: resolves the repo from the URL. */
export function RepoOverview() {
  const { repo = "" } = useParams();
  const index = useIndex();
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
  const found = summariseRepos(index.data.snapshots).find(
    (r) => r.repo === repo,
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
  return (
    <section aria-labelledby="overview-title" className="grid gap-2">
      <h1 id="overview-title" className="text-xl font-bold tracking-tight">
        {found.name}
      </h1>
      <p className="text-text-2">
        The overview with the module map is the next page to be built.
      </p>
    </section>
  );
}
