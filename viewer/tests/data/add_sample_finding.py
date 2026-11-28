"""Add one schema-valid dependency-cycle finding to the dependency-cycle fixture result.

The detectors (Iva) do not write findings yet, so the viewer tests use this one.
Everything in it is measured from the fixture: the loop catalog -> checkout ->
pricing -> catalog, the witness references and their lines. Only the ranking
and wording are hand-written. Run from the repo root after regenerating the
fixture results:

    analyzer/.venv/bin/python viewer/tests/data/add_sample_finding.py
"""

from pathlib import Path

import orjson

from driftguard.schema import Analysis, Evidence, Fact, Finding

ROOT = Path(__file__).resolve().parent / "sample-results" / "dependency-cycle"
LOOP = ["module:catalog", "module:checkout", "module:pricing", "module:catalog"]


def main() -> None:
    (folder,) = [p for p in ROOT.iterdir() if p.is_dir()]
    analysis_path = folder / "analysis.json"
    raw = orjson.loads(analysis_path.read_bytes())
    refs = orjson.loads((folder / "references.json").read_bytes())
    by_id = {r["id"]: r for r in refs["references"]}
    module_of = {n["id"]: n["parent"] for n in raw["nodes"] if n["level"] == "package"}
    parent = {n["id"]: n["parent"] for n in raw["nodes"]}

    def module(class_id: str) -> str:
        return module_of.get(parent.get(class_id, ""), "")

    witnesses: list[dict] = []
    for src, dst in zip(LOOP, LOOP[1:], strict=False):
        hop = sorted(
            (r for r in refs["references"]
             if r["status"] == "resolved" and module(r["source"]) == src and module(r["target"] or "") == dst),
            key=lambda r: (r["evidence"]["file"], r["evidence"]["start_line"], r["id"]),
        )
        witnesses.append(hop[0])
    edges = {(e["src"], e["dst"]): e for e in raw["edges"] if e["level"] == "module"}
    files = sum(edges[(s, d)]["source_files"] for s, d in zip(LOOP, LOOP[1:], strict=False))
    nodes = tuple(sorted(set(LOOP)))
    finding = Finding(
        id="cycle:" + "+".join(nodes),
        type="dependency_cycle",
        label="structural_observation",
        dimension="structure",
        level="module",
        title="Dependency cycle between 3 modules: catalog → checkout → pricing",
        group="group:catalog",
        nodes=nodes,
        evidence=tuple(sorted(
            (Evidence(file=w["evidence"]["file"], start_line=w["evidence"]["start_line"], end_line=w["evidence"]["end_line"]) for w in witnesses),
            key=lambda e: (e.file, e.start_line),
        )),
        reference_ids=tuple(sorted(w["id"] for w in witnesses)),
        facts=(
            Fact(name="modules_in_cycle", value=3, unit="modules"),
            Fact(name="witness_files", value=files, unit="files"),
        ),
        tactics=("restrict_dependencies",),
        first_inspection="Inspect PricingService.java line 3: its import of CatalogRepository closes the loop back to catalog.",
    )
    raw["findings"] = [orjson.loads(finding.model_dump_json())]
    raw["ranking"] = [finding.id]
    Analysis.model_validate(raw)  # the whole file must still satisfy the contract
    analysis_path.write_bytes(orjson.dumps(raw, option=orjson.OPT_SORT_KEYS | orjson.OPT_INDENT_2))
    print(finding.id, [(e.file, e.start_line) for e in finding.evidence])


if __name__ == "__main__":
    main()
