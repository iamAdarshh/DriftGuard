"""The analysis.json contract: example documents, invariants, JSON Schema export."""

import copy
from pathlib import Path
from typing import Any

import orjson
import pytest
from pydantic import ValidationError

from driftguard.schema import (
    HASH_EXCLUDED,
    SCHEMA_VERSION,
    Analysis,
    ReferenceTable,
    json_schema,
    main,
)

HERE = Path(__file__).parent


def _example() -> dict[str, Any]:
    return orjson.loads((HERE / "example_analysis.json").read_bytes())


def test_examples_validate() -> None:
    analysis = Analysis.model_validate(_example())
    refs = ReferenceTable.model_validate(
        orjson.loads((HERE / "example_references.json").read_bytes())
    )
    assert analysis.schema_version == refs.schema_version == SCHEMA_VERSION
    # every edge's references live in the reference table (PLAN 3.3: on demand)
    known = {r.id for r in refs.references}
    assert all(set(ids) <= known for ids in refs.edge_references.values())
    # the Keycloak spot check (PLAN 3.2): import on line 9, use on line 26
    assert [(r.kind, r.evidence.start_line) for r in refs.references] == [
        ("import", 9),
        ("type_ref", 26),
    ]


def test_roundtrip_is_stable() -> None:
    analysis = Analysis.model_validate(_example())
    dumped = orjson.dumps(analysis.model_dump(mode="json"), option=orjson.OPT_SORT_KEYS)
    again = Analysis.model_validate(orjson.loads(dumped))
    assert orjson.dumps(again.model_dump(mode="json"), option=orjson.OPT_SORT_KEYS) == dumped


def test_floats_rounded_to_six_decimals() -> None:
    doc = _example()
    doc["findings"][0]["score"] = 0.123456789
    assert Analysis.model_validate(doc).findings[0].score == 0.123457


def _broken(mutate: str) -> dict[str, Any]:
    doc = copy.deepcopy(_example())
    match mutate:
        case "unsorted_nodes":
            doc["nodes"].reverse()
        case "edge_to_unknown_node":
            doc["edges"][0]["dst"] = "class:nope"
        case "ranking_unknown_finding":
            doc["ranking"] = ["nope"]
        case "finding_without_evidence":
            doc["findings"][0]["evidence"] = []
        case "tactic_outside_catalogue":
            doc["findings"][0]["tactics"] = ["refactor_everything"]
        case "evidence_end_before_start":
            doc["findings"][0]["evidence"][0]["end_line"] = 1
        case "short_sha":
            doc["meta"]["sha"] = "f291cdda9895"
        case "unknown_field":
            doc["meta"]["surprise"] = 1
        case "more_than_five_ranked":
            doc["ranking"] = [doc["findings"][0]["id"]] * 6
        case _:
            raise AssertionError(mutate)
    return doc


@pytest.mark.parametrize(
    "mutate",
    [
        "unsorted_nodes",
        "edge_to_unknown_node",
        "ranking_unknown_finding",
        "finding_without_evidence",
        "tactic_outside_catalogue",
        "evidence_end_before_start",
        "short_sha",
        "unknown_field",
        "more_than_five_ranked",
    ],
)
def test_invariants_enforced(mutate: str) -> None:
    with pytest.raises(ValidationError):
        Analysis.model_validate(_broken(mutate))


def test_hash_exclusions_name_real_fields() -> None:
    fields = set(Analysis.model_fields)
    for path in HASH_EXCLUDED:
        head = path.split(".", 1)[0].removesuffix("[]")
        assert head in fields, path


def test_json_schema_covers_both_files(capsys: pytest.CaptureFixture[str]) -> None:
    schema = json_schema()
    defs = schema["$defs"]
    assert {"Analysis", "ReferenceTable", "Finding", "Reference", "Evidence"} <= set(defs)
    assert main(["--json-schema"]) == 0
    printed = orjson.loads(capsys.readouterr().out)
    assert printed["version"] == SCHEMA_VERSION
    assert main(["--json-schema"]) == 0
    assert orjson.loads(capsys.readouterr().out) == printed  # deterministic output
