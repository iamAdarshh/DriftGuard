import { ArrowRight, CircleAlert, CircleCheck, History } from "lucide-react";
import { Verdict } from "../components/bits";
import { DIM, langName, repoName, short, totalLines, verdictOf, since } from "../lib/format";
import type { Dimension, Repo } from "../lib/types";

/* Content follows viewer v1's Repositories page: everything shown is measured, nothing is phrased for the reader. */

const ROLE_TAG: Record<string, string> = { robustness: "Robustness run", evaluation: "Evaluation" };
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
/** 548,903 → 549k, 1,966,381 → 1.97M, as v1 shows sizes. */
const compact = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toPrecision(3)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n);
const DIMS: Dimension[] = ["structure", "change_risk"];

function GroupStrip({ r }: { r: Repo }) {
  const shown = [...r.groups].filter((g) => g.lines > 0).sort((a, b) => b.lines - a.lines);
  const largest = shown[0];
  return (
    <div className="strip-wrap">
      <div className="strata" aria-hidden="true">
        {shown.map((g) => (
          <i
            key={g.id}
            style={{ flexGrow: g.lines, background: g.tint }}
            title={`${g.name}: ${compact(g.lines)} lines`}
          />
        ))}
      </div>
      <p className="strip-meta">
        <span className="nowrap">
          {r.groups.length} groups · {r.modules} modules
        </span>
        {largest && (
          <span className="trunc">
            largest: {largest.lane ? `${largest.name} (${largest.lane})` : largest.name} ({compact(largest.lines)})
          </span>
        )}
      </p>
    </div>
  );
}

function Coverage({ r }: { r: Repo }) {
  return (
    <ul className="cov">
      {r.coverage.map((c) => {
        const below = c.ratio < c.target;
        const Icon = below ? CircleAlert : CircleCheck;
        return (
          <li key={c.language}>
            <Icon size={14} aria-hidden="true" className={below ? "bad" : "ok"} />
            <span>
              {langName(c.language)} <b>{pct(c.ratio)}</b>
            </span>
            <span className="sr-only">
              {below ? "below" : "meets"} the {pct(c.target)} target
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function RepoRow({ r }: { r: Repo }) {
  const lines = totalLines(r);
  const s = r.stability;
  const stable = s && s.identical === s.runs && s.top5;
  const tag = r.role === "delivery" ? null : r.role ? ROLE_TAG[r.role] : "Not in the corpus";
  return (
    <li>
      <a className="repo-row" href={`#/${r.id}`}>
        <span className="rr-name">
          <span className="rr-title">
            <b>{repoName(r)}</b>
            {tag && <span className="role-tag">{tag}</span>}
          </span>
          <span className="meta">
            {r.languages.map((l) => langName(l.language)).join(" + ")} ·{" "}
            <span className="nowrap">
              <span className="mono">{short(r.sha)}</span> · {r.committed}
            </span>
          </span>
        </span>
        <span className="rr-strip">
          <GroupStrip r={r} />
        </span>
        <span className="rr-col">
          <span className="meta">Analysed</span>
          <span className="mono rr-num">{compact(lines)} lines</span>
          {s ? (
            <span className="meta rr-stab" title="Empty-cache runs, the last with one worker, compared byte for byte">
              {stable ? (
                <CircleCheck size={14} aria-hidden="true" className="ok" />
              ) : (
                <CircleAlert size={14} aria-hidden="true" className="bad" />
              )}
              <span>
                Stable {pct(s.identical / s.runs)} · {s.identical} of {s.runs} runs identical
                {s.top5 ? ", same Top 5" : ", Top 5 differs"}
              </span>
            </span>
          ) : (
            <span className="meta">stability not measured</span>
          )}
          {!r.preSha && <span className="meta">Current snapshot only</span>}
        </span>
        <span className="rr-col">
          <span className="meta rr-since">
            <History size={14} aria-hidden="true" />
            Since {since(r) ?? "the baseline"}
          </span>
          {r.drift ? (
            <span className="vgrid">
              {DIMS.map((d) => (
                <span key={d} className="vgrid-row">
                  <span>{DIM[d]}</span>
                  <Verdict v={verdictOf(r, d)} dim={d} bare />
                </span>
              ))}
            </span>
          ) : (
            <span className="meta">{r.preSha ? "not compared yet" : "no earlier snapshot"}</span>
          )}
        </span>
        <span className="rr-col">
          <span className="meta">Resolver coverage</span>
          <Coverage r={r} />
        </span>
        <ArrowRight size={16} aria-hidden="true" className="rr-arrow" />
      </a>
    </li>
  );
}

export function Repos({ repos, q }: { repos: Repo[]; q: URLSearchParams }) {
  // The delivery repos are the report; robustness and other runs only check determinism, runtime and coverage.
  const hasDelivery = repos.some((r) => r.role === "delivery");
  const others = repos.filter((r) => r.role !== "delivery");
  const showOthers = !hasDelivery || q.get("include") === "all";
  const shown = showOthers ? repos : repos.filter((r) => r.role === "delivery");
  return (
    <main id="main" className="repos">
      <h1>Repositories</h1>
      <p className="intro">
        Each repository is parsed at a pinned commit and resolved without guessing. Open one to see its modules and what
        to fix first.
      </p>
      {hasDelivery && others.length > 0 && (
        <label className="include">
          <input
            type="checkbox"
            checked={showOthers}
            onChange={(e) => {
              history.replaceState(null, "", e.target.checked ? "#/?include=all" : "#/");
              dispatchEvent(new HashChangeEvent("hashchange"));
            }}
          />
          Include robustness and other runs ({others.length})
        </label>
      )}
      <ul className="repo-list" aria-label="Analysed repositories">
        {shown.map((r) => (
          <RepoRow key={r.id} r={r} />
        ))}
      </ul>
      <p className="meta foot-note">
        Coverage = resolved / (resolved + ambiguous + unresolved), external libraries left out. Targets: Java 95%,
        TypeScript 90%.
      </p>
    </main>
  );
}
