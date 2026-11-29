"""`corpus/corpus.yaml`: the repos we analyse (boundary model, pydantic v2).

One entry per repo: pinned snapshots, extra excludes (on top of the defaults
in `git/paths.py`) and an optional module-group map for the overview (D2).
"""

import re
from datetime import date
from pathlib import PurePosixPath
from typing import TYPE_CHECKING, Literal, cast

import msgspec
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

if TYPE_CHECKING:
    from pathlib import Path

_SHA = re.compile(r"^[0-9a-f]{40}$")
_ID = re.compile(r"^[a-z0-9][a-z0-9-]*$")

# Where "before AI" ends: pre_ai is the last mainline commit before this day, and drift is
# reported "since" it. Set once at the top of corpus.yaml (`cutoff:`); a repo may override it.
DEFAULT_CUTOFF = date(2025, 3, 1)

Role = Literal["delivery", "backup", "robustness", "evaluation"]
Language = Literal["java", "typescript"]


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class Snapshots(_Model):
    head: str  # full 40-char SHA
    pre_ai: str | None = None  # resolved at run time if absent (last commit before `cutoff`)

    @field_validator("head", "pre_ai")
    @classmethod
    def _full_sha(cls, value: str | None) -> str | None:
        if value is not None and not _SHA.match(value):
            raise ValueError(f"expected a full 40-char lowercase SHA, got {value!r}")
        return value


class ModuleGroup(_Model):
    """A named overview box: files matching any glob (first group wins)."""

    name: str
    paths: tuple[str, ...] = Field(min_length=1)
    collapsed: bool = False  # shown as one box with a member count (e.g. nodes-base)


class RepoConfig(_Model):
    id: str
    url: str
    role: Role
    snapshots: Snapshots
    languages: tuple[Language, ...] = Field(min_length=1)
    exclude: tuple[str, ...] = ()  # globs on top of the default excludes
    # Feature directories that are modules on top of build manifests (PLAN 3.3),
    # as directory globs, e.g. `src/main/webapp/app/*`.
    modules: tuple[str, ...] = ()
    groups: tuple[ModuleGroup, ...] = ()  # empty: one group per top-level directory
    why: str = ""
    cutoff: date = DEFAULT_CUTOFF  # from the corpus-level `cutoff:` unless set on the repo

    @field_validator("id")
    @classmethod
    def _slug(cls, value: str) -> str:
        if not _ID.match(value):
            raise ValueError(f"repo id must be a lowercase slug, got {value!r}")
        return value

    @model_validator(mode="after")
    def _unique_groups(self) -> RepoConfig:
        names = [g.name for g in self.groups]
        if len(set(names)) != len(names):
            raise ValueError(f"{self.id}: duplicate module-group names")
        return self

    def group_of(self, path: str) -> str | None:
        """Name of the first module group whose glob matches `path`."""
        pure = PurePosixPath(path)
        for group in self.groups:
            if any(pure.full_match(pattern) for pattern in group.paths):
                return group.name
        return None


class Corpus(_Model):
    cutoff: date = DEFAULT_CUTOFF
    repos: tuple[RepoConfig, ...]

    @model_validator(mode="before")
    @classmethod
    def _share_cutoff(cls, data: object) -> object:
        """The corpus-level `cutoff` is every repo's default, so no repo repeats it."""
        if not isinstance(data, dict):
            return data
        raw = cast("dict[str, object]", data)
        if "cutoff" not in raw:
            return raw
        repos = raw.get("repos", ())
        if not isinstance(repos, (list, tuple)):
            return raw
        entries = list(cast("list[object] | tuple[object, ...]", repos))
        return {**raw, "repos": [_with_cutoff(r, raw["cutoff"]) for r in entries]}

    @model_validator(mode="after")
    def _unique_ids(self) -> Corpus:
        ids = [r.id for r in self.repos]
        if len(set(ids)) != len(ids):
            raise ValueError("duplicate repo ids in corpus")
        return self

    def repo(self, repo_id: str) -> RepoConfig:
        for repo in self.repos:
            if repo.id == repo_id:
                return repo
        known = ", ".join(sorted(r.id for r in self.repos))
        raise KeyError(f"unknown repo {repo_id!r} (known: {known})")


def _with_cutoff(repo: object, cutoff: object) -> object:
    if not isinstance(repo, dict):
        return repo
    entry = cast("dict[str, object]", repo)
    return entry if "cutoff" in entry else {**entry, "cutoff": cutoff}


def load_corpus(path: Path) -> Corpus:
    return Corpus.model_validate(msgspec.yaml.decode(path.read_bytes()))
