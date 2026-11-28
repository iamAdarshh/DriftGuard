from typing import TYPE_CHECKING

import msgspec

from driftguard.parse.typescript import parse_typescript

if TYPE_CHECKING:
    from driftguard.model.types import ParsedFile, Usage

PATH = "src/main/webapp/app/foo/foo.component.ts"
COMPONENT = b"""import { Component, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import * as utils from '../shared/utils';
import Default, { A as B } from './a';
import './polyfills';
export * from './x';
export { Y as Z } from './y';

/** A component. */
@Component({ selector: 'x' })
export class FooComponent extends Base<Bar> implements OnInit, ns.Other {
    private svc = inject(FooService);
    items: Map<string, Item[]> = new Map();

    constructor(private http: HttpClient, @Inject(TOKEN) tok: Tok) {
        super();
    }

    ngOnInit(): void {
        if (a && b ?? c) {
            for (const x of y) {}
        }
        const f = (q: Q) => (q ? 1 : 2);
    }

    private handle = (e: Ev): void => {};
}

export function helper<K>(k: K): Res {
    switch (k) {
        case 1:
            break;
        default:
    }
    return new Res();
}

export const arrow = async (): Promise<void> => {};
const routes = [{ path: 'a', loadComponent: () => import('./lazy/lazy.component') }];
interface Shape extends Base2 {
    a: number;
}
type Alias = Shape | null;
"""


def _parse() -> ParsedFile:
    return parse_typescript(PATH, COMPONENT)


def _refs(pf: ParsedFile, usage: Usage) -> set[str]:
    return {r.target for r in pf.refs if r.usage == usage}


def test_file_is_the_class_level_unit() -> None:
    pf = _parse()
    assert (pf.language, pf.package) == ("typescript", "src/main/webapp/app/foo")
    (decl,) = pf.types
    assert (decl.name, decl.fqn, decl.kind, decl.is_public) == ("foo.component", PATH, "file", True)
    assert decl.annotations == ("Component",)
    assert pf.parse_errors == 0


def test_imports_reexports_and_dynamic_imports() -> None:
    imports = [
        (i.target, i.line, i.kind, i.is_wildcard, [(n.imported, n.local) for n in i.names])
        for i in _parse().imports
    ]
    assert imports == [
        ("@angular/core", 1, "import", False, [("Component", "Component"), ("inject", "inject")]),
        ("@angular/common/http", 2, "import", False, [("HttpClient", "HttpClient")]),
        ("../shared/utils", 3, "import", False, [("*", "utils")]),
        ("./a", 4, "import", False, [("A", "B"), ("default", "Default")]),
        ("./polyfills", 5, "import", False, []),
        ("./x", 6, "reexport", True, []),
        ("./y", 7, "reexport", False, [("Y", "Z")]),
        ("./lazy/lazy.component", 39, "dynamic", False, []),
    ]


def test_type_only_imports_and_reexports() -> None:
    src = b"""import type { T1 } from './t';
import { type T2, V } from './v';
export type { T3 } from './t3';
export * as ns from './ns';
"""
    t1, v, t3, ns = parse_typescript("a.ts", src).imports
    assert (t1.type_only, [(n.local, n.type_only) for n in t1.names]) == (True, [("T1", False)])
    assert (v.type_only, [(n.local, n.type_only) for n in v.names]) == (
        False,
        [("T2", True), ("V", False)],
    )
    assert (t3.kind, t3.type_only) == ("reexport", True)
    assert (ns.kind, ns.is_wildcard, [(n.imported, n.local) for n in ns.names]) == (
        "reexport",
        False,
        [("*", "ns")],
    )


def test_exports_of_the_file_itself() -> None:
    src = b"""import { A } from './a';
export class C {}
export abstract class Abs {}
export const x = 1, y = 2;
export function f() {}
export interface I {}
export type Al = string;
export enum E { M }
export { local as pub, A };
export default class D {}
export { R } from './r';
"""
    exports = [(e.exported, e.local) for e in parse_typescript("index.ts", src).exports]
    assert exports == [
        ("A", "A"),  # re-exported import binding: the resolver follows `import { A }`
        ("Abs", "Abs"),
        ("Al", "Al"),
        ("C", "C"),
        ("E", "E"),
        ("I", "I"),
        ("default", "D"),
        ("f", "f"),
        ("pub", "local"),
        ("x", "x"),
        ("y", "y"),
    ]  # `export { R } from './r'` is a re-export import, not a local export


def test_default_export_of_a_value() -> None:
    exports = parse_typescript("a.ts", b"const foo = 1;\nexport default foo;").exports
    assert [(e.exported, e.local) for e in exports] == [("default", "foo")]


def test_ref_usages() -> None:
    pf = _parse()
    assert _refs(pf, "extends") == {"Base", "Base2"}
    assert _refs(pf, "implements") == {"OnInit", "ns.Other"}
    assert _refs(pf, "injects") == {"FooService", "HttpClient", "Tok"}
    assert _refs(pf, "instantiates") == {"Map", "Res"}
    assert {"Bar", "Item", "Map", "Q", "Ev", "Res", "Promise"} <= _refs(pf, "type_ref")


def test_filters_type_params_and_local_declarations() -> None:
    targets = {r.target for r in _parse().refs}
    assert not {"K", "Shape", "Alias", "FooComponent", "ns", "Other"} & targets
    assert {r.src for r in _parse().refs} == {PATH}


def test_ctor_params_of_plain_classes_are_not_injected() -> None:
    src = b"export class Plain { constructor(private dep: Dep) {} }"
    pf = parse_typescript("plain.ts", src)
    assert [(r.target, r.usage) for r in pf.refs] == [("Dep", "type_ref")]


def test_methods_signatures_and_branches() -> None:
    (decl,) = _parse().types
    methods = {m.name: m for m in decl.methods}
    assert set(methods) == {"constructor", "ngOnInit", "handle", "helper", "arrow"}
    # if + && + ?? + for + ternary inside an anonymous local arrow
    assert methods["ngOnInit"].branches == 5
    assert methods["helper"].branches == 1  # `default` is not a branch
    assert methods["helper"].signature == "function helper<K>(k: K): Res"
    assert methods["arrow"].signature == "arrow = async (): Promise<void>"
    assert methods["handle"].signature == "handle = (e: Ev): void"
    assert not methods["handle"].is_public
    assert methods["helper"].is_public
    assert methods["arrow"].is_public


def test_tsx_dialect() -> None:
    src = b"export const App = (p: Props) => <div className={p.x ? 'a' : 'b'} />;"
    pf = parse_typescript("src/App.tsx", src)
    assert pf.parse_errors == 0
    assert _refs(pf, "type_ref") == {"Props"}
    assert [(m.name, m.branches) for m in pf.types[0].methods] == [("App", 1)]


def test_syntax_errors_are_counted_not_fatal() -> None:
    pf = parse_typescript("broken.ts", b"export class A { foo( { }")
    assert pf.parse_errors > 0


def test_output_is_deterministic() -> None:
    first = msgspec.msgpack.encode(_parse())
    assert all(msgspec.msgpack.encode(_parse()) == first for _ in range(3))


def test_angular_service_decorator_marks_ctor_injection() -> None:
    src = b"@Service()\nexport class S { constructor(private dep: Dep) {} }"
    pf = parse_typescript("s.service.ts", src)
    assert [(r.target, r.usage) for r in pf.refs] == [("Dep", "injects")]


def test_export_type_star_recovered_when_grammar_fails() -> None:
    src = b"""export * from './a';
export type * from './types';
  export type * as dto from "./dto";
// export type * from './commented';
export const ok = 1;
"""
    pf = parse_typescript("packages/api-types/src/index.ts", src)
    reexports = [(i.target, i.line, i.is_wildcard, i.type_only, i.names) for i in pf.imports]
    assert reexports[0] == ("./a", 1, True, False, ())
    assert reexports[1] == ("./types", 2, True, True, ())
    assert reexports[2][:4] == ("./dto", 3, False, True)
    assert [(n.imported, n.local) for n in reexports[2][4]] == [("*", "dto")]
    assert len(reexports) == 3  # the commented-out line is not recovered
    assert [e.exported for e in pf.exports] == ["ok"]
