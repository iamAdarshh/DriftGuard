import { useIndex } from "../lib/data";
import { formatLines } from "../lib/utils";
import { EmptyState, ErrorState, Loading } from "../components/states";

/* Placeholder until the Repos page lands: proves the data path end to end. */
export function Home() {
  const index = useIndex();
  return (
    <section aria-labelledby="home-title" className="grid gap-4">
      <h1 id="home-title" className="text-xl font-bold tracking-tight">
        Repositories
      </h1>
      {index.status === "loading" && (
        <Loading label="Loading analysed repositories" />
      )}
      {index.status === "error" && (
        <ErrorState
          title="Could not load the list of repositories"
          error={index.error}
          retry={index.retry}
        />
      )}
      {index.status === "ready" && index.data.snapshots.length === 0 && (
        <EmptyState title="No analysis results yet">
          <p>
            Nothing was found in{" "}
            <code className="font-mono">{index.data.results}</code>. Run{" "}
            <code className="font-mono">uv run driftguard analyze artemis</code>{" "}
            in <code className="font-mono">analyzer/</code>, then reload.
          </p>
        </EmptyState>
      )}
      {index.status === "ready" && index.data.snapshots.length > 0 && (
        <ul className="grid gap-2">
          {index.data.snapshots.map((s) => (
            <li
              key={`${s.repo}/${s.sha}`}
              className="rounded-card border border-border bg-surface p-4"
            >
              <span className="font-semibold">{s.repo}</span>{" "}
              <span className="text-text-2">
                {s.snapshot} ·{" "}
                <span className="font-mono">{s.sha.slice(0, 7)}</span> ·{" "}
                {formatLines(s.languages.reduce((sum, l) => sum + l.lines, 0))}{" "}
                lines
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
