import { useEffect, useState } from "react";
import { Palette, Top } from "./components/Shell";
import { repoName } from "./lib/format";
import { errorMessage, getProfileResult, type RunResult } from "./lib/onboarding";
import { repoHref, useRoute } from "./lib/route";
import type { Repo } from "./lib/types";
import { Drift } from "./routes/Drift";
import { Finding } from "./routes/Finding";
import { Hotspots } from "./routes/Hotspots";
import { Overview } from "./routes/Overview";
import { Report } from "./routes/Report";
import { Repos } from "./routes/Repos";

type Load = { state: "loading" } | { state: "error"; msg: string } | { state: "ready"; repos: Repo[] };
type RunLoad = { key: string } & ({ result: RunResult } | { error: string });

function useRunResult(repoId: string | null, runId: string | null) {
  const [load, setLoad] = useState<RunLoad>();
  const key = repoId && runId !== null ? `${repoId}/${runId}` : null;

  useEffect(() => {
    if (!key || runId === null) return;
    const requestKey = key;
    const request = new AbortController();

    async function read() {
      try {
        if (!runId || !/^[a-z0-9-]{1,64}$/i.test(runId)) throw new Error("The run ID is invalid.");
        const result = await getProfileResult(runId, request.signal);
        if (result.repo?.id !== repoId || !result.profile) {
          throw new Error("This run belongs to a different repository or is incomplete.");
        }
        if (!request.signal.aborted)
          setLoad({ key: requestKey, result: { ...result, repo: { ...result.repo, runId } } });
      } catch (error) {
        if (!request.signal.aborted) {
          setLoad({ key: requestKey, error: errorMessage(error) });
        }
      }
    }

    void read();
    return () => request.abort();
  }, [key, repoId, runId]);

  return key && load?.key === key ? load : null;
}

export function App() {
  const route = useRoute();
  const [pal, setPal] = useState(false);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const runId = route.repo ? route.q.get("run") : null;
  const run = useRunResult(route.repo, runId);

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}data/repos.json`, { cache: "no-cache" })
      .then((res) => (res.ok ? (res.json() as Promise<Repo[]>) : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((repos) => setLoad({ state: "ready", repos }))
      .catch((e: unknown) => setLoad({ state: "error", msg: String(e) }));
  }, []);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPal(true);
      }
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, []);

  const repos = load.state === "ready" ? load.repos : [];
  const baseline = route.repo ? (repos.find((x) => x.id === route.repo) ?? null) : null;
  const result = run && "result" in run ? run.result : null;
  const r = runId === null ? baseline : (result?.repo ?? null);
  useEffect(() => {
    document.title = r ? `${repoName(r)} · DriftGuard` : "DriftGuard";
  }, [r]);

  let view;
  if (runId !== null && !result)
    view = (
      <main id="main" className="state">
        {run && "error" in run ? (
          <>
            <h1>Customized report unavailable</h1>
            <p className="meta">{run.error}</p>
            <button className="btn" onClick={() => location.reload()}>
              Reload
            </button>
            <a className="btn" href={route.repo ? repoHref({ id: route.repo }, "/report") : "#/"}>
              Open default report
            </a>
          </>
        ) : (
          <p role="status">Loading customized report…</p>
        )}
      </main>
    );
  else if (runId === null && load.state === "loading")
    view = (
      <main id="main" className="state" role="status">
        Loading the analysis…
      </main>
    );
  else if (runId === null && load.state === "error")
    view = (
      <main id="main" className="state">
        <h1>No analysis data found</h1>
        <p className="meta">
          Run <code>npm run data</code> in <code>viewerv2/</code> after the analyzer has written <code>results/</code>,
          then reload. ({load.msg})
        </p>
        <button className="btn" onClick={() => location.reload()}>
          Reload
        </button>
      </main>
    );
  else if (route.repo && !r)
    view = (
      <main id="main" className="state">
        <h1>No repository called “{route.repo}”</h1>
        <a className="btn" href="#/">
          See all repositories
        </a>
      </main>
    );
  else if (!r) view = <Repos repos={repos} q={route.q} />;
  else if (route.view === "finding") view = <Finding key={repoHref(r)} r={r} arg={route.arg} />;
  // Change risk writes its own state with replaceState; route.nav still resets it on a real navigation.
  else if (route.view === "hotspots")
    view = <Hotspots key={`${repoHref(r)}?${route.q}#${route.nav ?? 0}`} r={r} q={route.q} />;
  else if (route.view === "drift") view = <Drift key={repoHref(r)} r={r} />;
  else if (route.view === "report")
    view = <Report key={`${r.id}?${route.q}`} r={r} profile={result?.profile} message={result?.message} />;
  else
    view = <Overview key={`${repoHref(r)}:${route.q.get("group") ?? ""}`} r={r} initialGroup={route.q.get("group")} />;

  return (
    <div className="shell">
      <Top r={r} route={route} onSearch={() => setPal(true)} />
      {view}
      <Palette open={pal} onClose={() => setPal(false)} r={r} repos={repos} />
      <div id="toast" className="toast" role="status" aria-live="polite" />
    </div>
  );
}
