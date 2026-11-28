"""TypeScript (Angular) extraction with tree-sitter: one parse and one query pass.

The class-level unit for TypeScript is the file (`TypeKind = "file"`, fqn = path):
TS files often hold functions and constants rather than one class. Its
annotations are the class decorators in the file (`Component`, `Injectable`, ...).
"""

import hashlib
import posixpath
import re
from typing import Literal

import tree_sitter as ts
import tree_sitter_typescript as tsts

from driftguard.model.types import (
    ExportedName,
    Import,
    ImportedName,
    Method,
    ParsedFile,
    Ref,
    Span,
    TypeDecl,
    Usage,
)
from driftguard.parse.common import line, loc, one_line, own_branches, span, text

# Branch points per function (PLAN 3.2): a versioned list, published in the report.
# Bump the version (and PARSER_REVISION) whenever the list changes.
BRANCH_RULES_VERSION = "typescript-1"
BRANCH_NODES: tuple[str, ...] = (
    "catch_clause",
    "do_statement",
    "for_in_statement",
    "for_statement",
    "if_statement",
    "switch_case",  # `default` is a separate node and not a branch
    "ternary_expression",
    "while_statement",
)
BRANCH_OPERATORS: tuple[str, ...] = ("&&", "||", "??")

_QUERY_SOURCE = f"""
(type_identifier) @type
(nested_type_identifier) @scoped
(type_parameter name: (type_identifier) @type_param)
(extends_clause value: (_) @extends)
(new_expression constructor: (_) @new)
((call_expression function: (identifier) @_fn) @inject (#eq? @_fn "inject"))
(call_expression function: (import) arguments: (arguments (string) @dynamic_import))
[
  (class_declaration) (abstract_class_declaration) (interface_declaration)
  (type_alias_declaration) (enum_declaration)
] @decl
[(method_definition) (function_declaration) (generator_function_declaration)] @method
(variable_declarator value: [(arrow_function) (function_expression)]) @fn_var
(public_field_definition value: [(arrow_function) (function_expression)]) @fn_field
[{" ".join(f"({n})" for n in BRANCH_NODES)}] @branch
(binary_expression operator: [{" ".join(f'"{o}"' for o in BRANCH_OPERATORS)}]) @branch
(comment) @comment
(ERROR) @error
"""

Dialect = Literal["typescript", "tsx"]


class _Grammar:
    __slots__ = ("parser", "query")

    def __init__(self, language: ts.Language) -> None:
        self.parser = ts.Parser(language)
        self.query = ts.Query(language, _QUERY_SOURCE)


_GRAMMARS: dict[Dialect, _Grammar] = {
    "typescript": _Grammar(ts.Language(tsts.language_typescript())),
    "tsx": _Grammar(ts.Language(tsts.language_tsx())),
}

# Angular class decorators: constructor parameters of these classes are injected.
# `Service` is the newer @angular/core replacement for `Injectable`.
_ANGULAR_DECORATORS = frozenset(
    {"Component", "Directive", "Injectable", "NgModule", "Pipe", "Service"}
)
_CLASS_NODES = frozenset({"class_declaration", "abstract_class_declaration"})
_DECL_NAME_PARENTS = frozenset(
    {
        "class_declaration",
        "abstract_class_declaration",
        "interface_declaration",
        "type_alias_declaration",
    }
)
_NAME_EXPRESSIONS = frozenset({"identifier", "member_expression"})
_PARAMETER_NODES = frozenset({"required_parameter", "optional_parameter"})
_HIDDEN = frozenset({"private", "protected"})
_STOP_NODES = frozenset(
    {
        "statement_block",
        "class_body",
        "interface_body",
        "object_type",
        "program",
        "lexical_declaration",
        "variable_declaration",
        "arrow_function",
        "function_expression",
        "method_definition",
        "function_declaration",
    }
)
_MODULE_SCOPE = frozenset({"program", "export_statement"})

# TS 5 `export type * [as ns] from '...'` is not in the tree-sitter grammar yet
# (0.23.2): it parses as an ERROR. Files with errors recover exactly this form.
_EXPORT_TYPE_STAR = re.compile(
    rb"^[ \t]*export[ \t]+type[ \t]+\*[ \t]+(?:as[ \t]+([A-Za-z_$][\w$]*)[ \t]+)?"
    rb"from[ \t]+(['\"])([^'\"\n]+)\2",
    re.MULTILINE,
)


def parse_typescript(path: str, source: bytes) -> ParsedFile:
    grammar = _GRAMMARS["tsx" if path.endswith(".tsx") else "typescript"]
    root = grammar.parser.parse(source).root_node
    captures = ts.QueryCursor(grammar.query).captures(root)

    decls = captures.get("decl", [])
    classes = [d for d in decls if d.type in _CLASS_NODES]
    decorators = {c.start_byte: _decorator_names(c) for c in classes}
    angular = {
        start for start, names in decorators.items() if not _ANGULAR_DECORATORS.isdisjoint(names)
    }

    file_decl = TypeDecl(
        name=_stem(path),
        fqn=path,
        kind="file",
        span=Span(start=1, end=max(1, root.end_point.row + (1 if root.end_point.column else 0))),
        is_public=any(c.type == "export_statement" for c in root.named_children),
        annotations=tuple(sorted({n for names in decorators.values() for n in names})),
        methods=_methods(captures),
    )
    errors = len(captures.get("error", []))
    return ParsedFile(
        path=path,
        language="typescript",
        content_hash=hashlib.sha256(source).hexdigest(),
        package=posixpath.dirname(path),
        loc=loc(source, captures.get("comment", [])),
        imports=_imports(root, captures.get("dynamic_import", []), source),
        exports=_exports(root),
        types=(file_decl,),
        refs=_refs(path, captures, decls, angular),
        parse_errors=errors if errors or not root.has_error else 1,  # MISSING nodes only
    )


# ------------------------------------------------------------------- helpers


def _stem(path: str) -> str:
    name = posixpath.basename(path)
    for suffix in (".d.ts", ".tsx", ".ts", ".vue"):
        if name.endswith(suffix):
            return name.removesuffix(suffix)
    return name


def _string_value(node: ts.Node) -> str:
    return text(node)[1:-1]  # strip the quotes


def _decorator_name(decorator: ts.Node) -> str:
    expr = decorator.named_children[0] if decorator.named_children else None
    if expr is not None and expr.type == "call_expression":
        expr = expr.child_by_field_name("function")
    return text(expr).rsplit(".", 1)[-1] if expr is not None else ""


def _decorator_names(cls: ts.Node) -> frozenset[str]:
    """Decorators on a class; exported classes carry them on the export statement."""
    nodes = [c for c in cls.children if c.type == "decorator"]
    if cls.parent is not None and cls.parent.type == "export_statement":
        nodes += [c for c in cls.parent.children if c.type == "decorator"]
    return frozenset(name for name in map(_decorator_name, nodes) if name)


def _accessibility_hidden(node: ts.Node) -> bool:
    return any(c.type == "accessibility_modifier" and text(c) in _HIDDEN for c in node.children)


# ------------------------------------------------------------------- imports


def _imports(root: ts.Node, dynamic: list[ts.Node], file_bytes: bytes) -> tuple[Import, ...]:
    imports: list[Import] = []
    for child in root.named_children:
        source = child.child_by_field_name("source")
        if source is None or child.type not in ("import_statement", "export_statement"):
            continue
        reexport = child.type == "export_statement"
        names: set[ImportedName] = set()
        for clause in child.named_children:
            if clause.type in ("import_clause", "export_clause", "namespace_export"):
                _collect_bindings(clause, names)
        imports.append(
            Import(
                target=_string_value(source),
                line=line(child),
                kind="reexport" if reexport else "import",
                is_wildcard=reexport and any(c.type == "*" for c in child.children),
                type_only=_has_type_keyword(child),
                names=tuple(sorted(names, key=lambda n: (n.local, n.imported))),
            )
        )
    imports += [
        Import(target=_string_value(s), line=line(s), kind="dynamic") for s in dynamic
    ]  # literal `import('./x')`: Angular lazy routes
    if root.has_error:
        # The grammar may keep `export * from` but drop `type`: the recovered record wins.
        recovered = {(i.line, i.target): i for i in _recover_export_type_star(file_bytes)}
        imports = [i for i in imports if (i.line, i.target) not in recovered]
        imports += recovered.values()
    return tuple(sorted(imports, key=lambda i: (i.line, i.target, i.kind)))


def _recover_export_type_star(source: bytes) -> list[Import]:
    recovered: list[Import] = []
    for match in _EXPORT_TYPE_STAR.finditer(source):
        alias = match.group(1)
        recovered.append(
            Import(
                target=match.group(3).decode("utf-8", "replace"),
                line=source.count(b"\n", 0, match.start()) + 1,
                kind="reexport",
                is_wildcard=alias is None,
                type_only=True,
                names=(ImportedName(imported="*", local=alias.decode()),) if alias else (),
            )
        )
    return recovered


def _has_type_keyword(node: ts.Node) -> bool:
    return any(c.type == "type" and not c.is_named for c in node.children)


def _collect_bindings(clause: ts.Node, names: set[ImportedName]) -> None:
    """Bindings of an import / export clause (`import {A as B}`, `export * as ns`)."""
    if clause.type == "namespace_export":  # export * as ns from '...'
        for c in clause.named_children:
            if c.type == "identifier":
                names.add(ImportedName(imported="*", local=text(c)))
        return
    for part in clause.named_children:
        if part.type == "identifier":  # default import
            names.add(ImportedName(imported="default", local=text(part)))
        elif part.type == "namespace_import":  # import * as ns
            for c in part.named_children:
                if c.type == "identifier":
                    names.add(ImportedName(imported="*", local=text(c)))
        elif part.type in ("named_imports", "export_clause"):
            _collect_bindings(part, names)
        elif part.type in ("import_specifier", "export_specifier"):
            name = part.child_by_field_name("name")
            alias = part.child_by_field_name("alias")
            if name is not None:
                names.add(
                    ImportedName(
                        imported=text(name),
                        local=text(alias if alias is not None else name),
                        type_only=_has_type_keyword(part),
                    )
                )


_DECLARATIONS = frozenset(
    {
        "class_declaration",
        "abstract_class_declaration",
        "interface_declaration",
        "type_alias_declaration",
        "enum_declaration",
        "function_declaration",
        "generator_function_declaration",
    }
)


def _exports(root: ts.Node) -> tuple[ExportedName, ...]:
    """Names the file exports itself (re-exports with a source are imports)."""
    found: set[ExportedName] = set()
    for stmt in root.named_children:
        if stmt.type != "export_statement" or stmt.child_by_field_name("source") is not None:
            continue
        is_default = any(c.type == "default" for c in stmt.children)
        declaration = stmt.child_by_field_name("declaration")
        value = stmt.child_by_field_name("value")
        if declaration is not None:
            for name in _declared_names(declaration):
                found.add(ExportedName(exported="default" if is_default else name, local=name))
            if is_default and not _declared_names(declaration):
                found.add(ExportedName(exported="default", local="default"))
        elif value is not None and is_default:  # export default foo;
            local = text(value) if value.type == "identifier" else "default"
            found.add(ExportedName(exported="default", local=local))
        for clause in stmt.named_children:
            if clause.type != "export_clause":
                continue
            for spec in clause.named_children:
                name = spec.child_by_field_name("name")
                alias = spec.child_by_field_name("alias")
                if name is not None:
                    exported = text(alias if alias is not None else name)
                    found.add(ExportedName(exported=exported, local=text(name)))
    return tuple(sorted(found, key=lambda e: (e.exported, e.local)))


def _declared_names(declaration: ts.Node) -> list[str]:
    if declaration.type in _DECLARATIONS:
        name = declaration.child_by_field_name("name")
        return [text(name)] if name is not None else []
    if declaration.type in ("lexical_declaration", "variable_declaration"):
        return [
            text(n)
            for d in declaration.named_children
            if d.type == "variable_declarator"
            and (n := d.child_by_field_name("name")) is not None
            and n.type == "identifier"
        ]
    return []


# ------------------------------------------------------------------- methods


def _methods(captures: dict[str, list[ts.Node]]) -> tuple[Method, ...]:
    candidates = [*captures.get("method", []), *captures.get("fn_field", [])]
    candidates += [
        v
        for v in captures.get("fn_var", [])
        if v.parent is not None
        and v.parent.parent is not None
        and v.parent.parent.type in _MODULE_SCOPE
    ]
    nodes = sorted(candidates, key=lambda n: (n.start_byte, -n.end_byte))
    own = own_branches(nodes, captures.get("branch", []))
    methods = [
        Method(
            name=_method_name(node),
            signature=_signature(node),
            span=span(node),
            branches=branches,
            is_public=_is_public(node),
        )
        for node, branches in zip(nodes, own, strict=True)
    ]
    return tuple(sorted(methods, key=lambda m: (m.span.start, m.name)))


def _method_name(node: ts.Node) -> str:
    name = node.child_by_field_name("name")
    return text(name) if name is not None else ""


def _signature(node: ts.Node) -> str:
    """Declaration head without decorators and body, on one line."""
    if node.type in ("variable_declarator", "public_field_definition"):
        value = node.child_by_field_name("value")
        if value is None:
            return ""
        head = _head(value).removesuffix("=>").strip()
        return one_line(f"{_method_name(node)} = {head}".encode())
    return _head(node)


def _head(node: ts.Node) -> str:
    start = node.start_byte
    for child in node.children:
        if child.type != "decorator":
            break
        start = child.end_byte
    body = node.child_by_field_name("body")
    end = body.start_byte if body is not None else node.end_byte
    return one_line((node.text or b"")[start - node.start_byte : end - node.start_byte])


def _is_public(node: ts.Node) -> bool:
    if node.type in ("method_definition", "public_field_definition"):
        return not _accessibility_hidden(node) and not _method_name(node).startswith("#")
    if node.type == "variable_declarator":
        declaration = node.parent
        return declaration is not None and (
            declaration.parent is not None and declaration.parent.type == "export_statement"
        )
    return node.parent is not None and node.parent.type == "export_statement"


# ---------------------------------------------------------------------- refs


def _refs(
    path: str, captures: dict[str, list[ts.Node]], decls: list[ts.Node], angular: set[int]
) -> tuple[Ref, ...]:
    skip = {text(n) for n in captures.get("type_param", [])}
    skip.update(text(name) for d in decls if (name := d.child_by_field_name("name")) is not None)

    found: set[tuple[int, Usage, str]] = set()

    def add(node: ts.Node, usage: Usage) -> None:
        target = "".join(text(node).split())
        if target and target not in skip:
            found.add((line(node), usage, target))

    for node in (*captures.get("type", []), *captures.get("scoped", [])):
        parent = node.parent
        if parent is not None and (
            parent.type == "nested_type_identifier" or parent.type in _DECL_NAME_PARENTS
        ):
            continue
        add(node, _context(node, angular))
    for node in captures.get("extends", []):
        if node.type in _NAME_EXPRESSIONS:
            add(node, "extends")
    for node in captures.get("new", []):
        if node.type in _NAME_EXPRESSIONS:
            add(node, "instantiates")
    for call in captures.get("inject", []):  # Angular `inject(FooService)`
        args = call.child_by_field_name("arguments")
        first = args.named_children[0] if args is not None and args.named_children else None
        if first is not None and first.type in _NAME_EXPRESSIONS:
            add(first, "injects")

    return tuple(
        Ref(src=path, target=target, usage=usage, line=ln) for ln, usage, target in sorted(found)
    )


def _context(node: ts.Node, angular: set[int]) -> Usage:
    """Classify a type name by the nearest meaningful ancestor."""
    current = node
    while (parent := current.parent) is not None:
        kind = parent.type
        if kind == "type_arguments":
            return "type_ref"
        if kind == "implements_clause":
            return "implements"
        if kind == "extends_type_clause":  # interface A extends B
            return "extends"
        if kind in _PARAMETER_NODES:
            return "injects" if _is_angular_ctor_param(parent, angular) else "type_ref"
        if kind in _STOP_NODES:
            return "type_ref"
        current = parent
    return "type_ref"


def _is_angular_ctor_param(param: ts.Node, angular: set[int]) -> bool:
    params = param.parent
    method = params.parent if params is not None else None
    if (
        method is None
        or method.type != "method_definition"
        or _method_name(method) != "constructor"
    ):
        return False
    body = method.parent
    cls = body.parent if body is not None else None
    return cls is not None and cls.start_byte in angular
