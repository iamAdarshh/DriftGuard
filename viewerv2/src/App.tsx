import { useEffect, useState } from "react";
import { Palette, Top } from "./components/Shell";
import { repoName } from "./lib/format";
import { useRoute } from "./lib/route";
import type { Repo } from "./lib/types";
import { Drift } from "./routes/Drift";
import { Finding } from "./routes/Finding";
import { Hotspots } from "./routes/Hotspots";
import { Overview } from "./routes/Overview";
import { Report } from "./routes/Report";
import { Repos } from "./routes/Repos";

type Load = { state: "loading" } | { state: "error"; msg: string } | { state: "ready"; repos: Repo[] };

export function App() {
  const route = useRoute();
  const [pal, setPal] = useState(false);
  const [load, setLoad] = useState<Load>({ state: "loading" });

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
  const r = route.repo ? (repos.find((x) => x.id === route.repo) ?? null) : null;
  useEffect(() => {
    document.title = r ? `${repoName(r)} · DriftGuard` : "DriftGuard";
  }, [r]);

  let view;
  if (load.state === "loading")
    view = (
      <main id="main" className="state" role="status">
        Loading the analysis…
      </main>
    );
  else if (load.state === "error")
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
  else if (route.view === "finding") view = <Finding r={r} arg={route.arg} />;
  else if (route.view === "hotspots") view = <Hotspots key={`${r.id}${route.q}${route.nav ?? 0}`} r={r} q={route.q} />;
  else if (route.view === "drift") view = <Drift key={r.id} r={r} />;
  else if (route.view === "report") view = <Report r={r} />;
  else view = <Overview key={`${r.id}${route.q.get("group") ?? ""}`} r={r} initialGroup={route.q.get("group")} />;

  return (
    <div className="shell">
      <Top r={r} route={route} onSearch={() => setPal(true)} />
      {view}
      <Palette open={pal} onClose={() => setPal(false)} r={r} repos={repos} />
      <div id="toast" className="toast" role="status" aria-live="polite" />
    </div>
  );
}
