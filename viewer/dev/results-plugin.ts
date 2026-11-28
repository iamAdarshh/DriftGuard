/**
 * Serves the analyzer's output to the viewer during development and preview.
 *
 *   GET /data/index.json                     every analysed repo and snapshot, summarised
 *   GET /data/<repo>/<sha>/analysis.json     the file itself, streamed from results/
 *   GET /data/<repo>/<sha>/match-<old>.json  how the nodes of an older snapshot map onto this one
 *   GET /data/<repo>/<sha>/drift-<old>.json  the analyzer's classified drift since that snapshot
 *   GET /data/<repo>/<sha>/cycle-evidence.json  compact index of cited cycle references
 *   GET /data/<repo>/<sha>/source?path=&from=&to=   a few lines of a file at that commit
 *       (from the clone in .cache/repos/<repo>, or fixtures/<repo>/ for fixtures)
 *
 * Reads `results/` at the repo root, or the folder in DRIFTGUARD_RESULTS. The index
 * is rebuilt when a snapshot folder's analysis.json changes (mtime), so a fresh
 * `driftguard analyze` shows up on reload. The static production build gets a
 * copy step later, once the output-size decision is made.
 */
import { execFileSync } from "node:child_process";
import {
  createReadStream,
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
} from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import type { Plugin } from "vite";

import type { SnapshotSummary } from "../src/lib/index-types.ts";
import type { Analysis, ReferenceTable } from "../src/types/analysis.ts";
import { cycleEvidenceIndex } from "../src/lib/cycleHighlight.ts";

type Entry = { mtimeMs: number; summary: SnapshotSummary };

const FILES = new Set(["analysis.json", "references.json"]);
const SAFE = /^[A-Za-z0-9._-]+$/;
const MATCH = /^match-([0-9a-f]{40})\.json$/;
const DRIFT = /^drift-([0-9a-f]{40})\.json$/;
const cycleIndexes = new Map<string, { stamp: string; json: string }>();

const CONTEXT = 4; // lines shown around the cited span
const MAX_LINES = 80;

/** File contents at a commit, or null. Paths are repo-relative and may not leave the repo. */
function readSource(
  repoRoot: string,
  repo: string,
  sha: string,
  file: string,
): string | null {
  const normal = path.posix.normalize(file);
  if (
    !file ||
    path.posix.isAbsolute(normal) ||
    normal.startsWith("..") ||
    !/^[0-9a-f]{40}$/.test(sha)
  )
    return null;
  const clone = path.join(repoRoot, ".cache", "repos", repo);
  if (existsSync(path.join(clone, ".git"))) {
    try {
      return execFileSync("git", ["-C", clone, "show", `${sha}:${normal}`], {
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
        stdio: ["ignore", "pipe", "ignore"],
      });
    } catch {
      return null;
    }
  }
  const fixtureName = repo.startsWith("fixture-")
    ? repo.slice("fixture-".length)
    : repo;
  const fixture = path.join(repoRoot, "fixtures", fixtureName);
  const target = path.join(fixture, normal);
  if (!target.startsWith(fixture + path.sep) || !existsSync(target))
    return null;
  return readFileSync(target, "utf8");
}

/** Corpus role per repo id (`corpus/corpus.yaml`): delivery, robustness or evaluation. */
function corpusRoles(repoRoot: string): Map<string, string> {
  const roles = new Map<string, string>();
  let text: string;
  try {
    text = readFileSync(path.join(repoRoot, "corpus", "corpus.yaml"), "utf8");
  } catch {
    return roles;
  }
  let id: string | null = null;
  for (const line of text.split("\n")) {
    const entry = /^ {2}- id:\s*([A-Za-z0-9._-]+)/.exec(line);
    if (entry) id = entry[1];
    const role = /^ {4}role:\s*([a-z]+)/.exec(line);
    if (role && id) roles.set(id, role[1]);
  }
  return roles;
}

export function resultsPlugin(resultsDir: string, repoRoot: string): Plugin {
  const root = path.resolve(process.env.DRIFTGUARD_RESULTS ?? resultsDir);
  const cache = new Map<string, Entry>();

  const summarise = (file: string): SnapshotSummary => {
    const siblings = readdirSync(path.dirname(file));
    const older = (pattern: RegExp) =>
      siblings
        .map((f) => pattern.exec(f)?.[1])
        .filter((sha): sha is string => sha !== undefined)
        .sort();
    const matches = older(MATCH);
    const drifts = older(DRIFT);
    // the verdicts only, so the Repos page needs no extra request per repo
    const verdicts =
      drifts.length > 0
        ? (
            JSON.parse(
              readFileSync(
                path.join(path.dirname(file), `drift-${drifts[0]}.json`),
                "utf8",
              ),
            ).verdicts as { dimension: string; verdict: string }[]
          ).map(({ dimension, verdict }) => ({ dimension, verdict }))
        : null;
    // determinism record (driftguard determinism): the stability % on the card
    let stability: SnapshotSummary["stability"];
    try {
      const r = JSON.parse(
        readFileSync(path.join(path.dirname(file), "stability.json"), "utf8"),
      );
      stability = {
        runs: r.runs.length,
        identical: r.identical_runs,
        ratio: r.stability,
        top5Identical: r.top5_identical,
      };
    } catch {
      stability = null;
    }
    const a = JSON.parse(readFileSync(file, "utf8"));
    const lines = new Map<string, number>();
    let modules = 0;
    for (const n of a.nodes) {
      if (n.level === "group") lines.set(n.id, n.metrics.lines);
      if (n.level === "module") modules += 1;
    }
    return {
      repo: a.meta.repo,
      sha: a.meta.sha,
      snapshot: a.meta.snapshot,
      committed_at: a.meta.committed_at,
      url: a.meta.url,
      languages: a.meta.languages,
      coverage: a.meta.coverage.map(
        (c: {
          language: string;
          target: number;
          coverage: { ratio: number | null };
        }) => ({
          language: c.language,
          ratio: c.coverage.ratio,
          target: c.target,
        }),
      ),
      groups: a.groups
        .map((g: { id: string; name: string }) => ({
          id: g.id,
          name: g.name,
          lines: lines.get(g.id) ?? 0,
        }))
        .sort(
          (
            x: { lines: number; id: string },
            y: { lines: number; id: string },
          ) => y.lines - x.lines || x.id.localeCompare(y.id),
        ),
      modules,
      edges: a.edges.length,
      findings: a.findings.length,
      matches,
      drifts,
      verdicts: verdicts as SnapshotSummary["verdicts"],
      stability,
      role: null, // filled from corpus.yaml when the index is built
    };
  };

  const index = () => {
    const snapshots: SnapshotSummary[] = [];
    const roles = corpusRoles(repoRoot);
    let repos: string[];
    try {
      repos = readdirSync(root)
        .filter((r) => SAFE.test(r))
        .sort();
    } catch {
      return { results: root, snapshots };
    }
    for (const repo of repos) {
      const dir = path.join(root, repo);
      if (!statSync(dir).isDirectory()) continue;
      for (const sha of readdirSync(dir).sort()) {
        const file = path.join(dir, sha, "analysis.json");
        let mtimeMs: number;
        try {
          mtimeMs = Math.max(
            statSync(file).mtimeMs,
            statSync(path.dirname(file)).mtimeMs,
          );
        } catch {
          continue;
        }
        const hit = cache.get(file);
        if (hit?.mtimeMs !== mtimeMs) {
          try {
            cache.set(file, { mtimeMs, summary: summarise(file) });
          } catch {
            continue; // half-written or foreign file: skip, the next request retries
          }
        }
        snapshots.push({
          ...cache.get(file)!.summary,
          role: (roles.get(repo) ?? null) as SnapshotSummary["role"],
        });
      }
    }
    return { results: root, snapshots };
  };

  const handle = (
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void,
  ) => {
    const url = (req.url ?? "").split("?")[0];
    if (!url.startsWith("/data/")) return next();
    const parts = url.slice("/data/".length).split("/");
    res.setHeader("Cache-Control", "no-store");
    if (parts.length === 1 && parts[0] === "index.json") {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(index()));
      return;
    }
    if (
      parts.length === 3 &&
      parts[2] === "source" &&
      SAFE.test(parts[0]) &&
      SAFE.test(parts[1])
    ) {
      const q = new URL(req.url ?? "", "http://x").searchParams;
      const text = readSource(
        repoRoot,
        parts[0],
        parts[1],
        q.get("path") ?? "",
      );
      const lines = text?.split("\n") ?? null;
      const from = Math.max(1, Number(q.get("from") ?? 1) - CONTEXT);
      const to = Math.min(
        lines?.length ?? 0,
        Number(q.get("to") ?? 1) + CONTEXT,
        from + MAX_LINES - 1,
      );
      res.setHeader("Content-Type", "application/json");
      if (lines === null) {
        res.statusCode = 404;
        res.end(
          JSON.stringify({
            error: "source not available",
            path: q.get("path"),
          }),
        );
      } else {
        res.end(
          JSON.stringify({
            start: from,
            total: lines.length,
            lines: lines.slice(from - 1, to),
          }),
        );
      }
      return;
    }
    if (
      parts.length === 3 &&
      parts[2] === "cycle-evidence.json" &&
      SAFE.test(parts[0]) &&
      SAFE.test(parts[1])
    ) {
      const directory = path.join(root, parts[0], parts[1]);
      try {
        const analysisFile = path.join(directory, "analysis.json");
        const referenceFile = path.join(directory, "references.json");
        const stamp = `${statSync(analysisFile).mtimeMs}:${statSync(referenceFile).mtimeMs}`;
        let entry = cycleIndexes.get(directory);
        if (!entry || entry.stamp !== stamp) {
          const analysis = JSON.parse(
            readFileSync(analysisFile, "utf8"),
          ) as Analysis;
          const references = JSON.parse(
            readFileSync(referenceFile, "utf8"),
          ) as ReferenceTable;
          entry = {
            stamp,
            json: JSON.stringify(cycleEvidenceIndex(analysis, references)),
          };
          cycleIndexes.set(directory, entry);
        }
        res.setHeader("Content-Type", "application/json");
        res.end(entry.json);
        return;
      } catch {
        /* fall through to 404; the viewer never guesses a loop */
      }
    }
    if (
      parts.length === 3 &&
      SAFE.test(parts[0]) &&
      SAFE.test(parts[1]) &&
      (FILES.has(parts[2]) || MATCH.test(parts[2]) || DRIFT.test(parts[2]))
    ) {
      const file = path.join(root, ...parts);
      try {
        const { size } = statSync(file);
        res.setHeader("Content-Type", "application/json");
        res.setHeader("Content-Length", String(size));
        createReadStream(file).pipe(res);
        return;
      } catch {
        /* fall through to 404 */
      }
    }
    res.statusCode = 404;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ error: "not found", path: url }));
  };

  return {
    name: "driftguard-results",
    configureServer(server) {
      server.middlewares.use(handle);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handle);
    },
  };
}
