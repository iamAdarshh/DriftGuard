"""Layer roles of class-level nodes (PLAN 3.3, D3 project rules).

Deterministic and versioned (`ROLE_RULES_VERSION`): bump it when a rule changes.
The first matching rule wins.

- **Java** (Artemis, Spring): stereotype annotations on the top-level type,
  then naming (`*Repository` interfaces, `*DTO` / `dto` packages).
- **TypeScript / Vue** (n8n, Artemis client): file naming as documented by
  n8n (`*.service.ts`, `*.controller.ts`, `*.handler.ts`, ...; PLAN 4.2), CLI
  commands under `commands/`, migrations under `migrations/`, then Angular
  decorators and `.vue` components.
"""

import posixpath
import re
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from driftguard.model.types import ParsedFile, Role, TypeDecl

ROLE_RULES_VERSION = "roles-1"

_JAVA_ANNOTATIONS: tuple[tuple[frozenset[str], Role], ...] = (
    (
        frozenset({"RestController", "Controller", "ControllerAdvice", "RestControllerAdvice"}),
        "controller",
    ),
    (frozenset({"Repository"}), "repository"),
    (frozenset({"Service"}), "service"),
    (frozenset({"Configuration", "ConfigurationProperties", "AutoConfiguration"}), "config"),
    (frozenset({"Entity", "Document", "Embeddable", "MappedSuperclass", "Table"}), "entity"),
    (frozenset({"Component"}), "component"),
)

# File-name suffix (before `.ts` / `.tsx`) -> role.
_TS_SUFFIXES: dict[str, Role] = {
    "migration": "migration",
    "controller": "controller",
    "service": "service",
    "repository": "repository",
    "entity": "entity",
    "subscriber": "persistence",  # TypeORM entity subscribers
    "handler": "handler",
    "command": "command",
    "factory": "factory",
    "dto": "dto",
    "config": "config",
    "component": "component",
    "directive": "component",
    "pipe": "component",
}
_TS_DECORATORS: tuple[tuple[frozenset[str], Role], ...] = (
    (frozenset({"Component", "Directive", "Pipe"}), "component"),
    (frozenset({"Injectable", "Service"}), "service"),
    (frozenset({"RestController"}), "controller"),
)
_SUFFIX = re.compile(r"\.([a-z]+)\.tsx?$")
_FACTORY_STEM = re.compile(r"(?:-f|F)actory$")


def java_role(f: ParsedFile, decl: TypeDecl) -> Role:
    annotations = set(decl.annotations)
    for names, role in _JAVA_ANNOTATIONS:
        if annotations & names:
            return role
    if decl.kind == "interface" and decl.name.endswith("Repository"):
        return "repository"  # Spring Data repositories need no annotation
    if decl.name.endswith(("DTO", "Dto")) or ".dto." in f".{f.package}.":
        return "dto"
    return "other"


def ts_role(f: ParsedFile) -> Role:
    """Role of a TS/Vue file (a TS class-level node is the file)."""
    directories = f"/{posixpath.dirname(f.path)}/"
    name = posixpath.basename(f.path)
    if "/migrations/" in directories:
        return "migration"
    if (match := _SUFFIX.search(name)) and (role := _TS_SUFFIXES.get(match.group(1))):
        return role
    if "/commands/" in directories:
        return "command"
    stem = name.split(".", 1)[0]
    if _FACTORY_STEM.search(stem):
        return "factory"
    if name.endswith(".vue"):
        return "component"
    decorators = {a for t in f.types for a in t.annotations}
    for names, role in _TS_DECORATORS:
        if decorators & names:
            return role
    return "other"
