"""Java extraction with tree-sitter: one parse and one query pass per file.

Produces a `ParsedFile`: package, imports, top-level type declarations (nested
types are folded into their top-level type), methods with cyclomatic
complexity, and type references with their kind. Names are emitted as
written; `model/` resolves them through imports.
"""

import hashlib
import re
from bisect import bisect_left, bisect_right
from typing import Literal

import tree_sitter as ts
import tree_sitter_java as tsj

from driftguard.model.types import (
    Import,
    Method,
    ParsedFile,
    Ref,
    RefKind,
    Span,
    TypeDecl,
    TypeKind,
)

_LANGUAGE = ts.Language(tsj.language())
_PARSER = ts.Parser(_LANGUAGE)
_QUERY = ts.Query(
    _LANGUAGE,
    """
    (type_identifier) @type
    (scoped_type_identifier) @scoped
    (type_parameter (type_identifier) @type_param)
    [(method_declaration) (constructor_declaration) (compact_constructor_declaration)] @method
    [
      (if_statement) (while_statement) (for_statement) (enhanced_for_statement)
      (do_statement) (catch_clause) (ternary_expression) (switch_label)
    ] @branch
    (binary_expression operator: ["&&" "||"]) @branch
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
_NAME_NODES = frozenset({"scoped_identifier", "identifier"})
_MAX_SIGNATURE = 200
_WS = re.compile(r"\s+")

_Kind = RefKind | Literal["ctor_param", "field"]


class _Decl:
    """A top-level type declaration and what we need to know about it."""

    __slots__ = ("annotations", "fqn", "is_bean", "is_public", "lombok_ctor", "name", "node")

    def __init__(self, node: ts.Node, package: str) -> None:
        name_node = node.child_by_field_name("name")
        modifiers = _modifiers(node)
        self.node = node
        self.name = _text(name_node) if name_node is not None else ""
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
    types = tuple(
        TypeDecl(
            name=d.name,
            fqn=d.fqn,
            kind=_DECL_KINDS[d.node.type],
            span=_span(d.node),
            is_public=d.is_public,
            annotations=d.annotations,
            methods=methods[i],
        )
        for i, d in enumerate(decls.items)
    )
    errors = len(captures.get("error", []))
    return ParsedFile(
        path=path,
        language="java",
        content_hash=hashlib.sha256(source).hexdigest(),
        package=package,
        loc=_loc(source, captures.get("comment", [])),
        imports=_imports(root),
        types=types,
        refs=_refs(captures, decls),
        parse_errors=errors if errors or not root.has_error else 1,  # MISSING nodes only
    )


# ------------------------------------------------------------------- helpers


def _text(node: ts.Node) -> str:
    return node.text.decode("utf-8", "replace") if node.text is not None else ""


def _line(node: ts.Node) -> int:
    return node.start_point.row + 1


def _span(node: ts.Node) -> Span:
    return Span(start=node.start_point.row + 1, end=node.end_point.row + 1)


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
            names.add(_text(name).rsplit(".", 1)[-1])
    return tuple(sorted(names))


def _has_keyword(modifiers: ts.Node | None, keyword: str) -> bool:
    return modifiers is not None and any(c.type == keyword for c in modifiers.children)


def _package(root: ts.Node) -> str:
    for child in root.named_children:
        if child.type == "package_declaration":
            for part in child.named_children:
                if part.type in _NAME_NODES:
                    return _text(part)
    return ""


def _imports(root: ts.Node) -> tuple[Import, ...]:
    imports: list[Import] = []
    for child in root.named_children:
        if child.type != "import_declaration":
            continue
        target = next(
            (_text(c) for c in child.named_children if c.type in _NAME_NODES),
            "",
        )
        is_wildcard = any(c.type == "asterisk" for c in child.children)
        imports.append(
            Import(
                target=f"{target}.*" if is_wildcard else target,
                line=_line(child),
                is_static=any(c.type == "static" for c in child.children),
                is_wildcard=is_wildcard,
            )
        )
    return tuple(sorted(imports, key=lambda i: (i.line, i.target)))


def _loc(source: bytes, comments: list[ts.Node]) -> int:
    """Non-blank lines that are not only comment."""
    lines = source.split(b"\n")
    code = {i for i, line in enumerate(lines) if line.strip()}
    for c in comments:
        first, last = c.start_point.row, c.end_point.row
        for row in range(first, last + 1):
            line = lines[row]
            before = line[: c.start_point.column] if row == first else b""
            after = line[c.end_point.column :] if row == last else b""
            if not before.strip() and not after.strip():
                code.discard(row)
    return len(code)


# ------------------------------------------------------------------- methods


def _methods(
    method_nodes: list[ts.Node], branch_nodes: list[ts.Node], decls: _Decls
) -> list[tuple[Method, ...]]:
    branches = sorted(
        b.start_byte
        for b in branch_nodes
        if b.type != "switch_label" or (b.text or b"").startswith(b"case")
    )
    nodes = sorted(method_nodes, key=lambda n: (n.start_byte, -n.end_byte))

    # Complexity = 1 + branches in range - branches of directly nested methods
    # (methods of anonymous/local classes count for themselves, not the outer one).
    total = [bisect_left(branches, n.end_byte) - bisect_left(branches, n.start_byte) for n in nodes]
    own = total.copy()
    stack: list[int] = []
    for i, node in enumerate(nodes):
        while stack and nodes[stack[-1]].end_byte <= node.start_byte:
            stack.pop()
        if stack:
            own[stack[-1]] -= total[i]
        stack.append(i)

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
                name=_text(name_node) if name_node is not None else "",
                signature=_signature(node, modifiers),
                span=_span(node),
                complexity=1 + branch_count,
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
    text = _WS.sub(" ", raw.decode("utf-8", "replace")).strip().rstrip(";").strip()
    return text[:_MAX_SIGNATURE]


# ---------------------------------------------------------------------- refs


def _refs(captures: dict[str, list[ts.Node]], decls: _Decls) -> tuple[Ref, ...]:
    type_params = {_text(n) for n in captures.get("type_param", [])}
    candidates = [
        n
        for n in (*captures.get("type", []), *captures.get("scoped", []))
        if n.parent is None or n.parent.type != "scoped_type_identifier"
    ]

    found: set[tuple[int, RefKind, str, str]] = set()
    for node in candidates:
        target = _WS.sub("", _text(node))
        owner = decls.owner(node.start_byte)
        if owner is None or target in _IGNORED_TYPES or target in type_params:
            continue
        decl = decls.items[owner]
        if target == decl.name:
            continue
        found.add((_line(node), _resolve_kind(_context(node), node, decl), target, decl.fqn))
    return tuple(
        Ref(src=src, target=target, kind=kind, line=line)
        for line, kind, target, src in sorted(found)
    )


def _context(node: ts.Node) -> _Kind:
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


def _resolve_kind(context: _Kind, node: ts.Node, decl: _Decl) -> RefKind:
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
