"""Check delivery report evidence against the pinned Git blobs and print a JSON audit."""

import hashlib
import heapq
import json
from dataclasses import dataclass

from driftguard import schema
from driftguard.config import load_corpus
from driftguard.git.repo import snapshot_sources
from driftguard.git.run import git
from driftguard.parse.driver import parse_file
from driftguard.pipeline import CACHE, CORPUS, RESULTS


@dataclass(frozen=True)
class Witness:
    repo: str
    reference: schema.Reference
    target_file: str


def sample_key(witness: Witness) -> bytes:
    return hashlib.sha256(f"{witness.repo}:{witness.reference.id}".encode()).digest()


def spot_checks(repo: str, witnesses: list[Witness]) -> list[Witness]:
    if repo == "keycloak":
        wanted = [
            w
            for w in witnesses
            if w.reference.evidence.file.endswith(
                "/FilesKeystoreVaultProviderFactory.java"
            )
            and w.reference.evidence.start_line in {9, 25}
            and w.target_file.startswith("server-spi/")
            and w.target_file.endswith("/KeycloakSession.java")
        ]
        if {w.reference.evidence.start_line for w in wanted} != {9, 25}:
            raise ValueError("missing KeycloakSession import or use witness")
        return wanted
    imports = [w for w in witnesses if w.reference.kind == "import"]

    def for_specifier(specifier: str) -> Witness:
        witness = next(
            (
                w
                for w in imports
                if w.reference.target_text.partition("#")[0] == specifier
            ),
            None,
        )
        if witness is None:
            raise ValueError(f"{repo} has no resolved witness for {specifier}")
        return witness

    if repo == "artemis":
        return [for_specifier("app/core/auth/account.service")]
    return [
        for_specifier("@/app/constants"),
        for_specifier("@n8n/api-types"),
        next(w for w in imports if w.reference.evidence.file.endswith(".vue")),
    ]


def bounds(blob: bytes, span: schema.Evidence) -> list[str]:
    lines = blob.decode("utf-8", "replace").splitlines()
    if span.end_line > len(lines):
        raise ValueError(f"{span.file}:{span.end_line} is outside the pinned blob")
    return lines[span.start_line - 1 : span.end_line]


def describe(witness: Witness, blobs: dict[str, bytes]) -> dict[str, object]:
    ref = witness.reference
    span = ref.evidence
    blob = blobs[span.file]
    lines = bounds(blob, span)
    specifier, separator, binding = ref.target_text.rpartition("#")
    if separator and ref.kind == "import":
        imports = parse_file(span.file, blob).imports
        if not any(
            item.line == span.start_line
            and item.target == specifier
            and (not item.names or any(name.imported == binding for name in item.names))
            for item in imports
        ):
            raise ValueError(
                f"{witness.repo} {span.file}:{span.start_line} lacks {ref.target_text}"
            )
        # An import reference records the start of the declaration, including multiline imports.
        following = blob.decode("utf-8", "replace").splitlines()[span.start_line - 1 :]
        for offset, line in enumerate(following, 1):
            if f"'{specifier}'" in line or f'"{specifier}"' in line:
                lines = following[:offset]
                break
    elif ref.target_text not in "\n".join(lines):
        span = ref.evidence
        raise ValueError(
            f"{witness.repo} {span.file}:{span.start_line} lacks {ref.target_text}"
        )
    if witness.target_file not in blobs:
        raise ValueError(f"{ref.id} resolves to a file absent at the pinned SHA")
    return {
        "repo": witness.repo,
        "ref": ref.id,
        "file": ref.evidence.file,
        "line": ref.evidence.start_line,
        "target": ref.target_text,
        "target_file": witness.target_file,
        "source": "\n".join(lines).strip(),
    }


def main() -> None:
    repos = {
        r.id: r.snapshots.head
        for r in load_corpus(CORPUS).repos
        if r.role == "delivery"
    }
    sample: dict[str, list[Witness]] = {"java": [], "typescript": []}
    spots: list[Witness] = []
    published: dict[str, list[schema.Evidence]] = {}
    for repo, sha in repos.items():
        out = RESULTS / repo / sha
        analysis = schema.Analysis.model_validate_json(
            (out / "analysis.json").read_bytes()
        )
        table = schema.ReferenceTable.model_validate_json(
            (out / "references.json").read_bytes()
        )
        if (analysis.meta.repo, analysis.meta.sha) != (repo, sha) or (
            table.repo,
            table.sha,
        ) != (repo, sha):
            raise ValueError(
                f"{repo} does not have a matching pinned report and reference table"
            )
        nodes = {node.id: node.path for node in analysis.nodes if node.level == "class"}
        by_id = {ref.id: ref for ref in table.references}
        published[repo] = [
            span for finding in analysis.findings for span in finding.evidence
        ]
        published[repo].extend(
            by_id[rid].evidence
            for finding in analysis.findings
            for rid in finding.reference_ids
        )
        witnesses = [
            Witness(repo, ref, nodes[ref.target])
            for ref in table.references
            if ref.status == "resolved" and ref.target is not None
        ]
        spots.extend(spot_checks(repo, witnesses))
        for language, chosen in sample.items():
            sample[language] = heapq.nsmallest(
                20,
                chosen
                + [
                    w
                    for w in witnesses
                    if w.reference.kind in {"import", "type_ref", "static_import"}
                    and (
                        w.reference.evidence.file.endswith(".java")
                        == (language == "java")
                    )
                ],
                key=sample_key,
            )

    selected = [*spots, *sample["java"], *sample["typescript"]]
    audited: dict[str, dict[str, object]] = {}
    for repo, sha in repos.items():
        matching = [w for w in selected if w.repo == repo]
        paths = {span.file for span in published[repo]}
        for witness in matching:
            paths.update((witness.reference.evidence.file, witness.target_file))
        blobs = dict(snapshot_sources(CACHE / "repos" / repo, sha, paths.__contains__))
        for span in published[repo]:
            bounds(blobs[span.file], span)
        for witness in matching:
            audited[witness.reference.id + ":" + repo] = describe(witness, blobs)

    n8n_baseline = json.loads(
        git(
            CACHE / "repos" / "n8n",
            "show",
            f"{repos['n8n']}:.code-health-baseline.json",
        )
    )
    typeorm = [
        {"file": path, "line": entry["line"], "hash": entry["hash"]}
        for path, entries in sorted(n8n_baseline["violations"].items())
        for entry in entries
        if entry["rule"] == "typeorm-persistence-boundary"
    ]
    print(
        json.dumps(
            {
                "snapshots": repos,
                "published_spans_checked": {
                    repo: len(spans) for repo, spans in published.items()
                },
                "spot_checks": [audited[w.reference.id + ":" + w.repo] for w in spots],
                "sample": {
                    lang: [audited[w.reference.id + ":" + w.repo] for w in ws]
                    for lang, ws in sample.items()
                },
                "n8n_typeorm_baseline": typeorm,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
