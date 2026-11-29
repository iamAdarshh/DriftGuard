from datetime import date
from pathlib import Path

import pytest
from pydantic import ValidationError

from driftguard.config import Corpus, RepoConfig, load_corpus

CORPUS = Path(__file__).resolve().parents[2] / "corpus" / "corpus.yaml"
SHA = "a" * 40


def _repo(**overrides: object) -> dict[str, object]:
    base: dict[str, object] = {
        "id": "demo",
        "url": "https://example.com/demo",
        "role": "delivery",
        "snapshots": {"head": SHA},
        "languages": ["java"],
    }
    return base | overrides


def test_project_corpus_loads_with_pinned_delivery_repos() -> None:
    corpus = load_corpus(CORPUS)
    delivery = {r.id: r.snapshots.head for r in corpus.repos if r.role == "delivery"}
    assert delivery == {
        "artemis": "d8fc4519563de28366e80edd77d2020a2c7a5157",
        "keycloak": "f291cdda9895cc33986290e8dfcf38960c798327",
        "n8n": "71e12b4b1283a464b860f467b92a8029400d0759",
    }


def test_n8n_groups_first_match_wins() -> None:
    n8n = load_corpus(CORPUS).repo("n8n")
    assert 10 <= len(n8n.groups) <= 25
    assert n8n.group_of("packages/frontend/editor-ui/src/App.vue.ts") == "editor-ui"
    assert n8n.group_of("packages/frontend/@n8n/design-system/src/a.ts") == "frontend libs"
    assert n8n.group_of("packages/@n8n/nodes-langchain/nodes/x.ts") == "AI nodes"
    assert n8n.group_of("packages/@n8n/db/src/entities/user.ts") == "@n8n backend libs"
    assert n8n.group_of("packages/node-dev/src/index.ts") == "other"


def test_unknown_repo_lists_known_ids() -> None:
    with pytest.raises(KeyError, match="artemis"):
        load_corpus(CORPUS).repo("nope")


@pytest.mark.parametrize(
    "overrides",
    [
        {"snapshots": {"head": "d8fc4519"}},  # short SHA
        {"id": "Not A Slug"},
        {"languages": []},
        {"role": "tier1"},
        {"surprise": True},  # typo-safe: unknown keys rejected
        {"groups": [{"name": "a", "paths": ["x/**"]}, {"name": "a", "paths": ["y/**"]}]},
    ],
)
def test_invalid_repo_entries_rejected(overrides: dict[str, object]) -> None:
    with pytest.raises(ValidationError):
        RepoConfig.model_validate(_repo(**overrides))


def test_duplicate_repo_ids_rejected() -> None:
    with pytest.raises(ValidationError, match="duplicate repo ids"):
        Corpus.model_validate({"repos": [_repo(), _repo()]})


def test_repo_without_groups_has_no_group() -> None:
    assert RepoConfig.model_validate(_repo()).group_of("src/A.java") is None


def test_project_corpus_sets_the_cutoff_once_for_every_repo() -> None:
    corpus = load_corpus(CORPUS)
    assert corpus.cutoff == date(2025, 3, 1)
    assert {r.cutoff for r in corpus.repos} == {corpus.cutoff}


def test_corpus_cutoff_is_shared_and_a_repo_may_override_it() -> None:
    corpus = Corpus.model_validate(
        {
            "cutoff": "2024-06-01",
            "repos": [_repo(id="a"), _repo(id="b", cutoff="2023-01-01")],
        }
    )
    assert corpus.repo("a").cutoff == date(2024, 6, 1)
    assert corpus.repo("b").cutoff == date(2023, 1, 1)


def test_cutoff_defaults_when_the_corpus_omits_it() -> None:
    corpus = Corpus.model_validate({"repos": [_repo()]})
    assert corpus.cutoff == corpus.repo("demo").cutoff == date(2025, 3, 1)
