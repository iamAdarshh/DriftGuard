"""Build data.js for the v2 mockup from real analyzer output in results/.

Run from the repo root: python3 docs/mockups/v2/make_data.py
LLM judgements and summaries are deliberately left out: the mockup shows
placeholders for them.
"""

import glob
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
OUT = Path(__file__).with_name("data.js")
CORPUS = ROOT / "corpus" / "corpus.yaml"
REPOS = ["artemis", "keycloak", "n8n"]
TINTS = [
    "#8fb8d9", "#a6cf8a", "#e8cf7a", "#d9a3b8", "#c7d8a8", "#b9c4cc",
    "#cdb8dc", "#f0b48a", "#9fd0c8", "#d6c3a0", "#a9b6e0", "#e3a9a1",
]


def snapshots(repo: str) -> tuple[str, str]:
    text = CORPUS.read_text()
    block = text[text.index(f"id: {repo}") :]
    head = re.search(r"head:\s*([0-9a-f]{40})", block).group(1)
    drift = sorted(glob.glob(str(ROOT / "results" / repo / head / "drift-*.json")))
    pre = Path(drift[0]).stem.removeprefix("drift-")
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


def load(repo: str, sha: str) -> dict:
    return json.loads((ROOT / "results" / repo / sha / "analysis.json").read_text())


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


def build(repo: str) -> dict:
    head, pre = snapshots(repo)
    d = load(repo, head)
    p = load(repo, pre)
    nodes = {n["id"]: n for n in d["nodes"]}
    groups, gedges = group_block(d)
    pgroups, pgedges = group_block(p)
    mod_group = {m["id"]: g["id"] for g in groups for m in g["modules"]}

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
    top = []
    for rank, fid in enumerate(d["ranking"][:5], 1):
        f = findings[fid]
        mods = sorted({m for n in f["nodes"] if (m := module_of(n, nodes))})
        ev = f["evidence"][: {"dependency_cycle": 3, "project_rule": 2}.get(f["type"], 1)]
        snips = [snippet(repo, head, e["file"], max(1, e["start_line"] - 3) if e["end_line"] == e["start_line"] else e["start_line"],
                         e["end_line"] + 3 if e["end_line"] == e["start_line"] else e["end_line"],
                         12 if f["type"] == "dependency_cycle" else 36) for e in ev]
        commits = [{"sha": c, "subject": git(repo, "log", "-1", "--format=%s", c).strip()[:110],
                    "date": git(repo, "log", "-1", "--format=%cs", c).strip()} for c in f.get("commits", [])]
        node = nodes.get(f["nodes"][0]) if f["nodes"] else None
        top.append({
            "rank": rank, "id": fid, "type": f["type"], "title": f["title"], "label": f["label"],
            "dimension": f["dimension"], "group": f.get("group"), "modules": mods,
            "groups": sorted({mod_group[m] for m in mods if m in mod_group} | ({f["group"]} if f.get("group") else set())),
            "node": node["name"] if node else None, "path": node.get("path") if node else None,
            "facts": f["facts"], "tactics": f.get("tactics", []), "firstInspection": f.get("first_inspection"),
            "activity": f.get("activity_percentile"), "exposure": f.get("exposure_percentile"),
            "evidence": snips, "evidenceCount": len(f["evidence"]), "commits": commits,
            "cycleSize": len(f["nodes"]) if f["type"] == "dependency_cycle" else None,
        })

    drift_file = next(iter(glob.glob(str(ROOT / "results" / repo / head / f"drift-{pre}.json"))), None)
    drift = None
    if drift_file:
        dr = json.loads(Path(drift_file).read_text())
        weight = {"cycle_grew": 5, "cycle_appeared": 5, "cycle_broken": 5, "cycle_shrank": 4,
                  "rule_violations_up": 6, "rule_violations_down": 6, "oversized_grew": 3,
                  "oversized_split": 3, "oversized_entered": 2, "hotspot_entered": 1, "hotspot_left": 1}

        def label(ev: dict) -> dict:
            n = nodes.get(ev["nodes"][0]) if ev["nodes"] else None
            mods = sorted({m for x in ev["nodes"] if (m := module_of(x, nodes))})
            return {"id": ev["id"], "kind": ev["kind"], "cls": ev["classification"], "dim": ev["dimension"],
                    "before": ev["before"], "after": ev["after"], "newCode": ev["new_code"],
                    "name": (n["name"] if n else leaf(ev["nodes"][0])) if ev["nodes"] else repo,
                    "size": len(ev["nodes"]),
                    "groups": sorted({mod_group[m] for m in mods if m in mod_group})}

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
            "erosions": sorted([e for e in evs if e["cls"] == "erosion"], key=rank_key)[:40],
            "improvements": sorted([e for e in evs if e["cls"] == "improvement"], key=rank_key)[:40],
            "neutral": sorted([e for e in evs if e["cls"] == "neutral"], key=rank_key)[:20],
            "groupArrows": sorted([[k[0], k[1], v["added"], v["removed"], v["cyclic"]]
                                   for k, v in group_arrows.items()]),
        }

    stab_path = ROOT / "results" / repo / head / "stability.json"
    stab = json.loads(stab_path.read_text()) if stab_path.exists() else None
    meta = d["meta"]
    return {
        "id": repo, "name": meta["repo"] if isinstance(meta["repo"], str) else repo,
        "url": meta.get("url"), "sha": head, "preSha": pre,
        "committed": str(meta.get("committed_at", ""))[:10], "preCommitted": str(p["meta"].get("committed_at", ""))[:10],
        "languages": meta["languages"], "coverage": [{"language": c["language"], "ratio": c["coverage"]["ratio"],
                                                       "target": c["target"]} for c in meta["coverage"]],
        "history": meta["history"], "seconds": meta["timings"]["total"],
        "stability": {"runs": len(stab["runs"]), "identical": stab["identical_runs"],
                      "top5": stab["top5_identical"]} if stab else None,
        "groups": groups, "groupEdges": gedges, "moduleEdges": medges,
        "pre": {"groups": [{k: g[k] for k in ("id", "lines", "files", "commits")} for g in pgroups],
                "groupEdges": pgedges, "lines": sum(x["lines"] for x in p["meta"]["languages"])},
        "findingCounts": by_type, "findingTotal": len(d["findings"]), "top": top, "drift": drift,
    }


def main() -> None:
    data = [build(r) for r in REPOS]
    OUT.write_text("/* Generated by make_data.py from results/ (real analyzer output; LLM text omitted). */\n"
                   "window.DG = " + json.dumps(data, separators=(",", ":")) + ";\n")
    print(OUT, OUT.stat().st_size)


if __name__ == "__main__":
    main()
