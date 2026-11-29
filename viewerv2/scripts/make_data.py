"""Build public/data/repos.json for viewerv2 from real analyzer output in results/.

Run: npm --prefix viewerv2 run data (or python3 viewerv2/scripts/make_data.py)
The local onboarding service can project one isolated run to stdout.
"""

import argparse
import glob
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "viewerv2" / "public" / "data" / "repos.json"
CORPUS = ROOT / "corpus" / "corpus.yaml"
RESULTS = ROOT / "results"
TINTS = [
    "#8fb8d9", "#a6cf8a", "#e8cf7a", "#d9a3b8", "#c7d8a8", "#b9c4cc",
    "#cdb8dc", "#f0b48a", "#9fd0c8", "#d6c3a0", "#a9b6e0", "#e3a9a1",
]


def corpus() -> dict[str, dict[str, str]]:
    """Role, pinned head and cutoff per repo id, read from corpus/corpus.yaml (same parse as
    viewer/dev/results-plugin.ts). The cutoff is set once at the top level; a repo may override it."""
    out: dict[str, dict[str, str]] = {}
    cur: str | None = None
    shared = "2025-03-01"
    for line in CORPUS.read_text().splitlines():
        if m := re.match(r"^cutoff:\s*(\d{4}-\d{2}-\d{2})", line):
            shared = m.group(1)
        elif m := re.match(r"^  - id:\s*(\S+)", line):
            cur = m.group(1)
            out[cur] = {}
        elif cur and (m := re.match(r"^ {4}role:\s*([a-z]+)", line)):
            out[cur]["role"] = m.group(1)
        elif cur and (m := re.match(r"^\s+head:\s*([0-9a-f]{40})", line)):
            out[cur].setdefault("head", m.group(1))
        elif cur and (m := re.match(r"^ {4}cutoff:\s*(\d{4}-\d{2}-\d{2})", line)):
            out[cur]["cutoff"] = m.group(1)
    for info in out.values():
        info.setdefault("cutoff", shared)
    return out


CORPUS_INFO = corpus()
# The drift verdict band, read from the analyzer so the viewer states the same rule it applies.
VERDICT_BAND = float(
    re.search(r"^BAND = ([0-9.]+)", (ROOT / "analyzer/driftguard/drift/compute.py").read_text(), re.M).group(1)
)
# The corpus-wide cutoff, for repos in results/ that corpus.yaml doesn't list.
CORPUS_CUTOFF = next(
    (m.group(1) for line in CORPUS.read_text().splitlines() if (m := re.match(r"^cutoff:\s*(\d{4}-\d{2}-\d{2})", line))),
    "2025-03-01",
)


def repos_in_results() -> list[str]:
    """Every repo with at least one analysed snapshot; delivery repos first, in corpus order."""
    found = sorted({Path(f).parts[-3] for f in glob.glob(str(ROOT / "results" / "*" / "*" / "analysis.json"))})
    order = list(CORPUS_INFO)
    return sorted(found, key=lambda r: (CORPUS_INFO.get(r, {}).get("role") != "delivery",
                                        order.index(r) if r in order else len(order), r))


def snapshots(repo: str) -> tuple[str, str | None]:
    """The pinned head (or the newest analysed commit), and the pre-AI snapshot when a drift file exists."""
    shas = [Path(f).parent.name for f in glob.glob(str(ROOT / "results" / repo / "*" / "analysis.json"))]
    pinned = CORPUS_INFO.get(repo, {}).get("head")
    if pinned in shas:
        head = pinned
    else:
        head = max(shas, key=lambda s: json.loads((ROOT / "results" / repo / s / "analysis.json").read_text())["meta"].get("committed_at", ""))
    drift = sorted(glob.glob(str(ROOT / "results" / repo / head / "drift-*.json")))
    pre = Path(drift[0]).stem.removeprefix("drift-") if drift else None
    return head, pre


def git(repo: str, *args: str) -> str:
    out = subprocess.run(
        ["git", "-C", str(ROOT / ".cache" / "repos" / repo), *args],
        capture_output=True, text=True, check=False,
    )
    return out.stdout


def snippet(repo: str, sha: str, path: str, start: int, end: int, cap: int = 36) -> dict:
    lines = git(repo, "show", f"{sha}:{path}").splitlines()
    end = min(end, start + cap - 1, len(lines))
    return {"file": path, "start": start, "end": end,
            "lines": [line[:160] for line in lines[start - 1 : end]]}


def short(name: str) -> tuple[str | None, str]:
    if " · " in name:
        lane, rest = name.split(" · ", 1)
        return lane, rest
    return None, name


def codes(names: list[str]) -> dict[str, str]:
    out: dict[str, str] = {}
    used: set[str] = set()
    for n in names:
        letters = re.sub(r"[^A-Za-z]", "", n) or "X"
        cands = [letters[0].upper() + c.lower() for c in letters[1:]] + [letters[0].upper() + "x"]
        for c in cands:
            if c not in used:
                used.add(c)
                out[n] = c
                break
    return out


def leaf(node_id: str) -> str:
    key = node_id.split(":", 1)[-1].split("@")[0]
    return key.rsplit("/", 1)[-1] if "/" in key else key.rsplit(".", 1)[-1]


def load(repo: str, sha: str, results: Path = RESULTS) -> dict:
    return json.loads((results / repo / sha / "analysis.json").read_text())


def group_block(d: dict) -> tuple[list[dict], list[list]]:
    nodes = {n["id"]: n for n in d["nodes"]}
    groups = []
    for g in d["groups"]:
        n = nodes[g["id"]]
        m = n["metrics"]
        mods = []
        for mid in g["modules"]:
            mn = nodes.get(mid)
            if mn:
                mods.append({"id": mid, "name": mn["name"], "lines": mn["metrics"]["lines"],
                             "files": mn["metrics"]["files"], "commits": mn["metrics"]["commits"]})
        mods.sort(key=lambda x: -x["lines"])
        groups.append({"id": g["id"], "full": g["name"], "lines": m["lines"], "files": m["files"],
                       "commits": m["commits"], "authors": m["authors"], "maxBranches": m["max_branches"],
                       "coverage": (n.get("coverage") or {}).get("ratio"), "modules": mods})
    gedges = sorted([e["src"], e["dst"], e["source_files"], e["references"]]
                    for e in d["edges"] if e["level"] == "group")
    return groups, gedges


def module_of(node_id: str, nodes: dict) -> str | None:
    cur = nodes.get(node_id)
    while cur and cur["level"] not in ("module",):
        cur = nodes.get(cur.get("parent") or "")
    return cur["id"] if cur else None


def build(repo: str, *, run: Path | None = None, sha: str | None = None, baseline: bool = False) -> dict:
    if run is None:
        head, pre = snapshots(repo)
        baseline = True
    else:
        if sha is None:
            raise ValueError("An isolated run requires its exact commit SHA.")
        head, pre = sha, None
        if baseline:
            drift_files = sorted((RESULTS / repo / head).glob("drift-*.json"))
            if drift_files:
                candidate = drift_files[0].stem.removeprefix("drift-")
                if (RESULTS / repo / candidate / "analysis.json").is_file():
                    pre = candidate
    d = load(repo, head, run or RESULTS)
    p = load(repo, pre) if pre else None
    nodes = {n["id"]: n for n in d["nodes"]}
    groups, gedges = group_block(d)
    pgroups, pgedges = group_block(p) if p else ([], [])
    mod_group = {m["id"]: g["id"] for g in groups for m in g["modules"]}
    # The baseline's graph, for changes whose class no longer exists today (deleted, renamed or moved):
    # they are placed on the map by the group they belonged to back then, when that group still exists.
    pnodes = {n["id"]: n for n in p["nodes"]} if p else {}
    pmod_group = {m["id"]: g["id"] for g in pgroups for m in g["modules"]}
    today_groups = {g["id"] for g in groups}

    size = {}
    for g in groups:
        size[short(g["full"])[1]] = size.get(short(g["full"])[1], 0) + g["lines"]
    names = sorted(size, key=lambda n: (-size[n], n))
    code = codes(names)
    tint = {n: TINTS[i % len(TINTS)] for i, n in enumerate(sorted(names, key=lambda n: -sum(
        g["lines"] for g in groups if short(g["full"])[1] == n)))}
    for g in groups + pgroups:
        lane, nm = short(g["full"])
        g["lane"], g["name"], g["code"], g["tint"] = lane, nm, code.get(nm, "Xx"), tint.get(nm, "#d0d0c8")

    medges = sorted([e["src"], e["dst"], e["source_files"]] for e in d["edges"] if e["level"] == "module")

    by_type: dict[str, int] = {}
    for f in d["findings"]:
        by_type[f["type"]] = by_type.get(f["type"], 0) + 1
    findings = {f["id"]: f for f in d["findings"]}

    def card(rank: int, f: dict, full: bool) -> dict:
        """One finding for the viewer. Only the Top 5 (full) carry code excerpts, commits and the judgement;
        the rest carry evidence locations only, so the file stays small and needs no git calls."""
        mods = sorted({m for n in f["nodes"] if (m := module_of(n, nodes))})
        ev = f["evidence"][: {"dependency_cycle": 3, "project_rule": 2}.get(f["type"], 1)]
        if full:
            snips = [snippet(repo, head, e["file"], max(1, e["start_line"] - 3) if e["end_line"] == e["start_line"] else e["start_line"],
                             e["end_line"] + 3 if e["end_line"] == e["start_line"] else e["end_line"],
                             12 if f["type"] == "dependency_cycle" else 36) for e in ev]
            commits = [{"sha": c, "subject": git(repo, "log", "-1", "--format=%s", c).strip()[:110],
                        "date": git(repo, "log", "-1", "--format=%cs", c).strip()} for c in f.get("commits", [])]
        else:
            snips = [{"file": e["file"], "start": e["start_line"], "end": e["end_line"], "lines": []} for e in ev]
            commits = []
        node = nodes.get(f["nodes"][0]) if f["nodes"] else None
        return {
            "rank": rank, "id": f["id"], "type": f["type"], "title": f["title"], "label": f["label"],
            "dimension": f["dimension"], "group": f.get("group"), "modules": mods,
            "groups": sorted({mod_group[m] for m in mods if m in mod_group} | ({f["group"]} if f.get("group") else set())),
            "node": node["name"] if node else None, "path": node.get("path") if node else None,
            "facts": f["facts"], "tactics": f.get("tactics", []), "firstInspection": f.get("first_inspection"),
            "activity": f.get("activity_percentile"), "exposure": f.get("exposure_percentile"),
            "evidence": snips, "evidenceCount": len(f["evidence"]), "commits": commits,
            "cycleSize": len(f["nodes"]) if f["type"] == "dependency_cycle" else None,
            "judgement": judgement(f.get("judgement")) if full else None,
        }

    top = [card(rank, findings[fid], True) for rank, fid in enumerate(d["ranking"][:5], 1)]
    # Everything outside the Top 5, in the analyzer's card order (rule breaches first, then score, then id),
    # numbered on from 6. These positions are not the analyzer's ranking: the Top 5 also applies variety caps.
    ranked = set(d["ranking"][:5])
    others = sorted((f for f in d["findings"] if f["id"] not in ranked),
                    key=lambda f: (f["type"] != "project_rule", -(f.get("score") or 0), f["id"]))
    rest = [card(i, f, False) for i, f in enumerate(others, len(top) + 1)]

    drift_file = RESULTS / repo / head / f"drift-{pre}.json"
    drift = None
    if pre and drift_file.is_file():
        dr = json.loads(drift_file.read_text())
        weight = {"cycle_grew": 5, "cycle_appeared": 5, "cycle_broken": 5, "cycle_shrank": 4,
                  "rule_violations_up": 6, "rule_violations_down": 6, "oversized_grew": 3,
                  "oversized_split": 3, "oversized_entered": 2, "hotspot_entered": 1, "hotspot_left": 1}

        def label(ev: dict) -> dict:
            n = nodes.get(ev["nodes"][0]) if ev["nodes"] else None
            mods = sorted({m for x in ev["nodes"] if (m := module_of(x, nodes))})
            gs = sorted({mod_group[m] for m in mods if m in mod_group})
            past = False
            if not gs and pnodes:
                pmods = {m for x in ev["nodes"] if (m := module_of(x, pnodes))}
                gs = sorted({pmod_group[m] for m in pmods if m in pmod_group} & today_groups)
                past = bool(gs)
            pn = n or (pnodes.get(ev["nodes"][0]) if ev["nodes"] else None)
            return {"id": ev["id"], "kind": ev["kind"], "cls": ev["classification"], "dim": ev["dimension"],
                    "before": ev["before"], "after": ev["after"], "newCode": ev["new_code"],
                    "name": (pn["name"] if pn else leaf(ev["nodes"][0])) if ev["nodes"] else repo,
                    "size": len(ev["nodes"]),
                    "groups": gs,
                    # True when `groups` is where the class was at the baseline (it is gone today).
                    "past": past}

        evs = [label(e) for e in dr["events"]]

        def rank_key(e: dict) -> tuple:
            return (-weight.get(e["kind"], 0), -abs((e["after"] or 0) - (e["before"] or 0)), e["id"])

        counts: dict[str, int] = {}
        for e in evs:
            counts[e["cls"]] = counts.get(e["cls"], 0) + 1
        group_arrows = {}
        for a in dr["arrows"]:
            sg, dg = mod_group.get(a["src"]), mod_group.get(a["dst"])
            if not sg or not dg or sg == dg:
                continue
            k = (sg, dg)
            s = group_arrows.setdefault(k, {"added": 0, "removed": 0, "cyclic": 0})
            if a["kind"] == "added":
                s["added"] += 1
                s["cyclic"] += a["classification"] == "erosion"
            elif a["kind"] == "removed":
                s["removed"] += 1
        group_counts: dict[str, dict[str, int]] = {}
        for e in evs:
            for g in e["groups"]:
                c = group_counts.setdefault(g, {"erosion": 0, "improvement": 0, "neutral": 0})
                c[e["cls"]] += 1
        drift = {
            "groupCounts": group_counts,
            "verdicts": [{"dimension": v["dimension"], "verdict": v["verdict"], "improvements": v["improvements"],
                          "erosions": v["erosions"], "measures": v["measures"]} for v in dr["verdicts"]],
            "summary": {k: dr["summary"][k] for k in ("lines", "modules", "module_arrows", "hotspots",
                                                       "oversized", "cycles", "modules_in_cycles", "arrows_added",
                                                       "arrows_removed") if k in dr["summary"]},
            "counts": counts,
            # Every event, biggest first: a card's count must match the list it opens.
            "erosions": sorted([e for e in evs if e["cls"] == "erosion"], key=rank_key),
            "improvements": sorted([e for e in evs if e["cls"] == "improvement"], key=rank_key),
            "neutral": sorted([e for e in evs if e["cls"] == "neutral"], key=rank_key),
            # The verdict rule: a rate must move by more than this share to count as better or worse.
            "band": VERDICT_BAND,
            "groupArrows": sorted([[k[0], k[1], v["added"], v["removed"], v["cyclic"]]
                                   for k, v in group_arrows.items()]),
        }

    # Every hotspot, ranked by the same two percentiles the Top 5 uses.
    mod_of = {n["id"]: module_of(n["id"], nodes) for n in d["nodes"] if n["level"] == "class"}
    hotspots = []
    for f in d["findings"]:
        if f["type"] != "hotspot":
            continue
        fx = {x["name"]: x["value"] for x in f["facts"]}
        n = nodes[f["nodes"][0]]
        hotspots.append({
            "id": f["id"], "name": n["name"], "path": n.get("path"), "lang": n["language"],
            "group": mod_group.get(mod_of.get(n["id"]) or ""), "commits": fx.get("qualifying_commits"),
            "branches": fx.get("method_branches"), "churn": fx.get("file_churn"),
            "act": f.get("activity_percentile"), "exp": f.get("exposure_percentile"),
            "score": round(((f.get("activity_percentile") or 0) + (f.get("exposure_percentile") or 0)) / 2, 6),
            "rank": next((t["rank"] for t in top if t["id"] == f["id"]), None),
        })
    hotspots.sort(key=lambda h: (-h["score"], h["id"]))
    # Background for the scatter: every analysed file, as (commits, branches) counts per language.
    scatter: dict[str, dict] = {}
    seen: set[str] = set()
    for n in d["nodes"]:
        if n["level"] != "class" or not n.get("path") or n["path"] in seen:
            continue
        seen.add(n["path"])
        lang = scatter.setdefault(n["language"], {"pts": {}, "files": 0})
        lang["files"] += 1
        k = (n["metrics"]["commits"], n["metrics"]["max_branches"])
        lang["pts"][k] = lang["pts"].get(k, 0) + 1
    for lang, v in scatter.items():
        hs = [h for h in hotspots if h["lang"] == lang]
        v["pts"] = sorted([a, b, c] for (a, b), c in v["pts"].items())
        v["cut"] = {"commits": min((h["commits"] for h in hs), default=None),
                    "branches": min((h["branches"] for h in hs), default=None), "count": len(hs)}

    stab_path = RESULTS / repo / head / "stability.json"
    stab = json.loads(stab_path.read_text()) if baseline and stab_path.is_file() else None
    meta = d["meta"]
    return {
        "id": repo, "name": meta["repo"] if isinstance(meta["repo"], str) else repo,
        "role": CORPUS_INFO.get(repo, {}).get("role"),
        # Drift is reported "since" this day (corpus.yaml `cutoff:`); pre_ai is the last commit before it.
        "cutoff": CORPUS_INFO.get(repo, {}).get("cutoff", CORPUS_CUTOFF),
        "url": meta.get("url"), "sha": head, "preSha": pre,
        "committed": str(meta.get("committed_at", ""))[:10],
        "preCommitted": str(p["meta"].get("committed_at", ""))[:10] if p else None,
        "modules": sum(1 for n in d["nodes"] if n["level"] == "module"),
        "languages": meta["languages"], "coverage": [{"language": c["language"], "ratio": c["coverage"]["ratio"],
                                                       "target": c["target"]} for c in meta["coverage"]],
        "history": meta["history"], "seconds": meta["timings"]["total"],
        "stability": {"runs": len(stab["runs"]), "identical": stab["identical_runs"],
                      "top5": stab["top5_identical"]} if stab else None,
        "groups": groups, "groupEdges": gedges, "moduleEdges": medges,
        "pre": {"groups": [{k: g[k] for k in ("id", "lines", "files", "commits")} for g in pgroups],
                "groupEdges": pgedges, "lines": sum(x["lines"] for x in p["meta"]["languages"])} if p else None,
        "hotspots": hotspots, "scatter": scatter, "findingCounts": by_type, "findingTotal": len(d["findings"]), "top": top, "rest": rest, "drift": drift,
        # LLM output, excluded from the determinism hash; shown labelled, never as a measurement.
        "summary": {"text": d["summary"]["text"], "findingIds": d["summary"]["finding_ids"], "model": d["summary"]["model"]}
        if d.get("summary") else None,
        "ledger": [{"purpose": e["purpose"], "findingId": e.get("finding_id"), "model": e["model"], "in": e["input_tokens"],
                    "out": e["output_tokens"],
                    "cost": e["cost_usd"] if e.get("cost_usd") is not None else e.get("cost_eur"),
                    "currency": "USD" if e.get("cost_usd") is not None else "EUR",
                    "cached": e["cached"]} for e in d.get("ai_ledger") or []],
    }



def judgement(j: dict | None) -> dict | None:
    """The judge's reading of one Top-5 finding; cited spans are `span:<file>:<start>-<end>`."""
    if not j:
        return None
    spans = []
    for e in j.get("evidence_ids", []):
        if e.startswith("span:"):
            file, _, rng = e[5:].rpartition(":")
            start, _, end = rng.partition("-")
            if start.isdigit():
                spans.append({"file": file, "start": int(start), "end": int(end or start)})
    return {"task": j["maintenance_task"], "interpretation": j["interpretation"], "firstInspection": j["first_inspection"],
            "uncertainty": j["uncertainty"], "tactic": j["tactic"], "effort": j.get("effort"),
            "effortReason": j.get("effort_reason"), "spans": spans, "model": j["model"]}

def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", type=Path, help="Results directory for one isolated run")
    parser.add_argument("--repo")
    parser.add_argument("--sha")
    parser.add_argument("--baseline", action="store_true", help="Include matching baseline comparisons")
    args = parser.parse_args()
    if args.run is not None:
        if args.repo not in CORPUS_INFO or not re.fullmatch(r"[0-9a-f]{40}", args.sha or ""):
            parser.error("--run requires a known --repo and exact --sha")
        print(json.dumps(build(args.repo, run=args.run, sha=args.sha, baseline=args.baseline), separators=(",", ":")))
        return
    if args.repo or args.sha or args.baseline:
        parser.error("--repo, --sha, and --baseline require --run")
    data = [build(r) for r in repos_in_results()]
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(data, separators=(",", ":")))
    print(OUT, OUT.stat().st_size)


if __name__ == "__main__":
    main()
