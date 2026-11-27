from typing import TYPE_CHECKING

import msgspec

from driftguard.parse.typescript import parse_typescript

if TYPE_CHECKING:
    from driftguard.model.types import ParsedFile, RefKind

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


def _refs(pf: ParsedFile, kind: RefKind) -> set[str]:
    return {r.target for r in pf.refs if r.kind == kind}


def test_file_is_the_class_level_unit() -> None:
    pf = _parse()
    assert (pf.language, pf.package) == ("typescript", "src/main/webapp/app/foo")
    (decl,) = pf.types
    assert (decl.name, decl.fqn, decl.kind, decl.is_public) == ("foo.component", PATH, "file", True)
    assert decl.annotations == ("Component",)
    assert pf.parse_errors == 0


def test_imports_with_bound_names() -> None:
    imports = [(i.target, i.line, i.is_wildcard, i.names) for i in _parse().imports]
    assert imports == [
        ("@angular/core", 1, False, ("Component", "inject")),
        ("@angular/common/http", 2, False, ("HttpClient",)),
        ("../shared/utils", 3, True, ("utils",)),
        ("./a", 4, False, ("B", "Default")),
        ("./polyfills", 5, False, ()),
        ("./x", 6, True, ()),
        ("./y", 7, False, ("Z",)),
        ("./lazy/lazy.component", 39, False, ()),
    ]


def test_ref_kinds() -> None:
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
    assert [(r.target, r.kind) for r in pf.refs] == [("Dep", "type_ref")]


def test_methods_signatures_and_complexity() -> None:
    (decl,) = _parse().types
    methods = {m.name: m for m in decl.methods}
    assert set(methods) == {"constructor", "ngOnInit", "handle", "helper", "arrow"}
    # if + && + ?? + for + ternary inside an anonymous local arrow
    assert methods["ngOnInit"].complexity == 6
    assert methods["helper"].complexity == 2  # `default` is not a branch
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
    assert [(m.name, m.complexity) for m in pf.types[0].methods] == [("App", 2)]


def test_syntax_errors_are_counted_not_fatal() -> None:
    pf = parse_typescript("broken.ts", b"export class A { foo( { }")
    assert pf.parse_errors > 0


def test_output_is_deterministic() -> None:
    first = msgspec.msgpack.encode(_parse())
    assert all(msgspec.msgpack.encode(_parse()) == first for _ in range(3))


def test_angular_service_decorator_marks_ctor_injection() -> None:
    src = b"@Service()\nexport class S { constructor(private dep: Dep) {} }"
    pf = parse_typescript("s.service.ts", src)
    assert [(r.target, r.kind) for r in pf.refs] == [("Dep", "injects")]
