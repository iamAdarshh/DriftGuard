"""Java extraction with tree-sitter: one parse and one query pass per file.

Produces a `ParsedFile`: package, imports, top-level type declarations (nested
types are folded into their top-level type), methods with cyclomatic
branch counts, nested type names, and type references with their usage.
Names are emitted as written; pass 2 (the resolver) resolves them via imports.
"""

import hashlib
from bisect import bisect_right
from typing import Literal

import tree_sitter as ts
import tree_sitter_java as tsj

from driftguard.model.types import (
    Import,
    Method,
    ParsedFile,
    Ref,
    TypeDecl,
    TypeKind,
    Usage,
)
from driftguard.parse.common import line, loc, one_line, own_branches, span, text

_LANGUAGE = ts.Language(tsj.language())
_PARSER = ts.Parser(_LANGUAGE)

# Branch points per method (PLAN 3.2): a versioned list, published in the report.
# Bump the version (and PARSER_REVISION) whenever the list changes.
BRANCH_RULES_VERSION = "java-1"
BRANCH_NODES: tuple[str, ...] = (
    "catch_clause",
    "do_statement",
    "enhanced_for_statement",
    "for_statement",
    "if_statement",
    "switch_label",  # `case` only; `default` is not a branch
    "ternary_expression",
    "while_statement",
)
BRANCH_OPERATORS: tuple[str, ...] = ("&&", "||")

_QUERY = ts.Query(
    _LANGUAGE,
    f"""
    (type_identifier) @type
    (scoped_type_identifier) @scoped
    (type_parameter (type_identifier) @type_param)
    [(method_declaration) (constructor_declaration) (compact_constructor_declaration)] @method
    [{" ".join(f"({n})" for n in BRANCH_NODES)}] @branch
    (binary_expression operator: [{" ".join(f'"{o}"' for o in BRANCH_OPERATORS)}]) @branch
    [
      (class_declaration) (interface_declaration) (enum_declaration)
      (record_declaration) (annotation_type_declaration)
    ] @decl
    [(line_comment) (block_comment)] @comment
    (ERROR) @error
    """,
)

_DECL_KINDS: dict[str, TypeKind] = {
    "class_declaration": "class",
    "interface_declaration": "interface",
    "enum_declaration": "enum",
    "record_declaration": "record",
    "annotation_type_declaration": "annotation",
}
# Spring stereotypes: a bean's constructor parameters are injected dependencies.
_BEAN_ANNOTATIONS = frozenset(
    {"Component", "Configuration", "Controller", "Repository", "RestController", "Service"}
)
_INJECT_FIELD_ANNOTATIONS = frozenset({"Autowired", "Inject", "Resource"})
_ANNOTATION_NODES = frozenset({"marker_annotation", "annotation"})
# Walking up from a type name stops here: anything above is a plain usage.
_STOP_NODES = frozenset(
    {
        "block",
        "constructor_body",
        "class_body",
        "interface_body",
        "enum_body",
        "annotation_type_body",
        "program",
        "local_variable_declaration",
        "method_declaration",
        "lambda_expression",
    }
)
_IGNORED_TYPES = frozenset({"var"})
_CODE_BODIES = frozenset({"block", "constructor_body", "lambda_expression"})
_NAME_NODES = frozenset({"scoped_identifier", "identifier"})

_Context = Usage | Literal["ctor_param", "field"]


class _Decl:
    """A top-level type declaration and what we need to know about it."""

    __slots__ = ("annotations", "fqn", "is_bean", "is_public", "lombok_ctor", "name", "node")

    def __init__(self, node: ts.Node, package: str) -> None:
        name_node = node.child_by_field_name("name")
        modifiers = _modifiers(node)
        self.node = node
        self.name = text(name_node) if name_node is not None else ""
        self.fqn = f"{package}.{self.name}" if package else self.name
        self.is_public = _has_keyword(modifiers, "public")
        self.annotations = _annotation_names(modifiers)
        self.is_bean = not _BEAN_ANNOTATIONS.isdisjoint(self.annotations)
        self.lombok_ctor = "RequiredArgsConstructor" in self.annotations


class _Decls:
    """Top-level declarations, sorted by position, with containment lookup."""

    __slots__ = ("items", "starts")

    def __init__(self, root: ts.Node, package: str) -> None:
        self.items = [_Decl(n, package) for n in root.named_children if n.type in _DECL_KINDS]
        self.starts = [d.node.start_byte for d in self.items]

    def owner(self, byte: int) -> int | None:
        i = bisect_right(self.starts, byte) - 1
        if i >= 0 and byte < self.items[i].node.end_byte:
            return i
        return None


def parse_java(path: str, source: bytes) -> ParsedFile:
    root = _PARSER.parse(source).root_node
    captures = ts.QueryCursor(_QUERY).captures(root)

    package = _package(root)
    decls = _Decls(root, package)
    methods = _methods(captures.get("method", []), captures.get("branch", []), decls)
    nested, local_types = _nested(captures.get("decl", []), decls)
    types = tuple(
        TypeDecl(
            name=d.name,
            fqn=d.fqn,
            kind=_DECL_KINDS[d.node.type],
            span=span(d.node),
            is_public=d.is_public,
            annotations=d.annotations,
            methods=methods[i],
            nested=nested[i],
            locals=local_types[i],
        )
        for i, d in enumerate(decls.items)
    )
    errors = len(captures.get("error", []))
    return ParsedFile(
        path=path,
        language="java",
        content_hash=hashlib.sha256(source).hexdigest(),
        package=package,
        loc=loc(source, captures.get("comment", [])),
        imports=_imports(root),
        types=types,
        refs=_refs(captures, decls),
        parse_errors=errors if errors or not root.has_error else 1,  # MISSING nodes only
    )


# ------------------------------------------------------------------- helpers


def _modifiers(node: ts.Node) -> ts.Node | None:
    for child in node.children:
        if child.type == "modifiers":
            return child
    return None


def _annotation_names(modifiers: ts.Node | None) -> tuple[str, ...]:
    if modifiers is None:
        return ()
    names: set[str] = set()
    for child in modifiers.named_children:
        if child.type in _ANNOTATION_NODES and (name := child.child_by_field_name("name")):
            names.add(text(name).rsplit(".", 1)[-1])
    return tuple(sorted(names))


def _has_keyword(modifiers: ts.Node | None, keyword: str) -> bool:
    return modifiers is not None and any(c.type == keyword for c in modifiers.children)


def _package(root: ts.Node) -> str:
    for child in root.named_children:
        if child.type == "package_declaration":
            for part in child.named_children:
                if part.type in _NAME_NODES:
                    return text(part)
    return ""


def _imports(root: ts.Node) -> tuple[Import, ...]:
    imports: list[Import] = []
    for child in root.named_children:
        if child.type != "import_declaration":
            continue
        target = next(
            (text(c) for c in child.named_children if c.type in _NAME_NODES),
            "",
        )
        is_wildcard = any(c.type == "asterisk" for c in child.children)
        imports.append(
            Import(
                target=f"{target}.*" if is_wildcard else target,
                line=line(child),
                kind="static_import"
                if any(c.type == "static" for c in child.children)
                else "import",
                is_wildcard=is_wildcard,
            )
        )
    return tuple(sorted(imports, key=lambda i: (i.line, i.target, i.kind)))


# ------------------------------------------------------------------- methods


def _methods(
    method_nodes: list[ts.Node], branch_nodes: list[ts.Node], decls: _Decls
) -> list[tuple[Method, ...]]:
    nodes = sorted(method_nodes, key=lambda n: (n.start_byte, -n.end_byte))
    own = own_branches(
        nodes,
        branch_nodes,
        lambda b: b.type != "switch_label" or (b.text or b"").startswith(b"case"),
    )

    result: list[list[Method]] = [[] for _ in decls.items]
    for node, branch_count in zip(nodes, own, strict=True):
        owner = decls.owner(node.start_byte)
        if owner is None:
            continue
        name_node = node.child_by_field_name("name")
        modifiers = _modifiers(node)
        in_interface = decls.items[owner].node.type in (
            "interface_declaration",
            "annotation_type_declaration",
        )
        result[owner].append(
            Method(
                name=text(name_node) if name_node is not None else "",
                signature=_signature(node, modifiers),
                span=span(node),
                branches=branch_count,
                is_public=_has_keyword(modifiers, "public")
                or (in_interface and not _has_keyword(modifiers, "private")),
            )
        )
    return [tuple(sorted(ms, key=lambda m: (m.span.start, m.name))) for ms in result]


def _signature(node: ts.Node, modifiers: ts.Node | None) -> str:
    """Declaration text without annotations and body, on one line."""
    start = node.start_byte
    if modifiers is not None:
        for child in modifiers.named_children:
            if child.type in _ANNOTATION_NODES:
                start = child.end_byte
    body = node.child_by_field_name("body")
    end = body.start_byte if body is not None else node.end_byte
    raw = (node.text or b"")[start - node.start_byte : end - node.start_byte]
    return one_line(raw)


def _nested(
    decl_nodes: list[ts.Node], decls: _Decls
) -> tuple[list[tuple[str, ...]], list[tuple[str, ...]]]:
    """Per top-level declaration: nested type FQNs (`p.Outer.Inner`) and the simple
    names of local types (declared in method bodies, not nameable from outside)."""
    result: list[set[str]] = [set() for _ in decls.items]
    local_names: list[set[str]] = [set() for _ in decls.items]
    for node in decl_nodes:
        owner = decls.owner(node.start_byte)
        if owner is None or node.id == decls.items[owner].node.id:
            continue
        names: list[str] = []
        current: ts.Node | None = node
        local = False  # declared inside a method body: not nameable from outside
        while current is not None and current.id != decls.items[owner].node.id:
            if current.type in _CODE_BODIES:
                local = True
                break
            if current.type in _DECL_KINDS and (name := current.child_by_field_name("name")):
                names.append(text(name))
            current = current.parent
        if local:
            if name := node.child_by_field_name("name"):
                local_names[owner].add(text(name))
        else:
            result[owner].add(".".join([decls.items[owner].fqn, *reversed(names)]))
    return [tuple(sorted(n)) for n in result], [tuple(sorted(n)) for n in local_names]


# ---------------------------------------------------------------------- refs


def _refs(captures: dict[str, list[ts.Node]], decls: _Decls) -> tuple[Ref, ...]:
    type_params = {text(n) for n in captures.get("type_param", [])}
    candidates = [
        n
        for n in (*captures.get("type", []), *captures.get("scoped", []))
        if n.parent is None or n.parent.type != "scoped_type_identifier"
    ]

    found: set[tuple[int, Usage, str, str]] = set()
    for node in candidates:
        target = _type_name(node)
        owner = decls.owner(node.start_byte)
        if owner is None or target in _IGNORED_TYPES or target in type_params:
            continue
        decl = decls.items[owner]
        if target == decl.name:
            continue
        found.add((line(node), _resolve_usage(_context(node), node, decl), target, decl.fqn))
    return tuple(
        Ref(src=src, target=target, usage=usage, line=line)
        for line, usage, target, src in sorted(found)
    )


def _type_name(node: ts.Node) -> str:
    """`a.b.Outer.Inner` from identifier parts only (skips `Outer.@Nullable Inner`)."""
    if node.type != "scoped_type_identifier":
        return text(node)
    return ".".join(
        _type_name(part)
        for part in node.named_children
        if part.type in ("type_identifier", "scoped_type_identifier")
    )


def _context(node: ts.Node) -> _Context:
    """Classify a type name by the nearest meaningful ancestor."""
    current = node
    while (parent := current.parent) is not None:
        kind = parent.type
        if kind == "type_arguments":
            return "type_ref"  # generic argument: List<Foo>, new Box<Foo>()
        if kind == "superclass":
            return "extends"
        if kind == "extends_interfaces":
            return "extends"
        if kind == "super_interfaces":
            return "implements"
        if kind == "object_creation_expression":
            return "instantiates"
        if kind == "formal_parameter":
            owner = parent.parent.parent if parent.parent is not None else None
            if owner is not None and owner.type == "constructor_declaration":
                return "ctor_param"
            return "type_ref"
        if kind == "field_declaration":
            return "field"
        if kind in _STOP_NODES:
            return "type_ref"
        current = parent
    return "type_ref"


def _resolve_usage(context: _Context, node: ts.Node, decl: _Decl) -> Usage:
    if context == "ctor_param":
        return "injects" if decl.is_bean else "type_ref"
    if context == "field":
        field = node.parent
        while field is not None and field.type != "field_declaration":
            field = field.parent
        modifiers = _modifiers(field) if field is not None else None
        if not _INJECT_FIELD_ANNOTATIONS.isdisjoint(_annotation_names(modifiers)):
            return "injects"
        if (
            decl.lombok_ctor
            and _has_keyword(modifiers, "final")
            and not _has_keyword(modifiers, "static")
        ):
            return "injects"
        return "type_ref"
    return context
