import msgspec

from driftguard.model.types import ParsedFile, Ref, Usage
from driftguard.parse.java import parse_java

SERVICE = b"""package de.tum.app;

import static java.util.Map.entry;
import de.tum.repo.*;
import de.tum.repo.UserRepository;

/**
 * A service.
 */
@Service
@RequiredArgsConstructor
public class UserService<T> extends Base<Foo> implements Api, de.tum.x.Other {
    @Autowired private Mailer mailer;      // field injection
    private final Clock clock;             // lombok constructor injection
    private static final Logger LOG = null;
    private Map.Entry<String, Bar> entry;

    public UserService(UserRepository repo) {
        this.helper = new Helper<Baz>();
        var x = repo;
    }

    @Override
    @Transactional(readOnly = true)
    public int score(int a, T t) throws IOException {
        if (a > 1 && a < 3 || a == 9) {
            for (int i : list) {}
        } else {
            while (true) {}
        }
        try {} catch (Exception ex) {}
        int y = a > 0 ? 1 : 2;
        switch (a) { case 1: break; case 2: break; default: break; }
        Runnable r = new Runnable() {
            public void run() { if (a > 0) {} }
        };
        return y;
    }

    private UserService self() { return this; }
}

interface Internal { void ping(); }
"""


def _parse() -> ParsedFile:
    return parse_java("src/main/java/de/tum/app/UserService.java", SERVICE)


def _refs(pf: ParsedFile, usage: Usage) -> set[str]:
    return {r.target for r in pf.refs if r.usage == usage}


def test_package_imports_and_types() -> None:
    pf = _parse()
    assert pf.language == "java"
    assert pf.package == "de.tum.app"
    assert [(i.target, i.line, i.kind, i.is_wildcard) for i in pf.imports] == [
        ("java.util.Map.entry", 3, "static_import", False),
        ("de.tum.repo.*", 4, "import", True),
        ("de.tum.repo.UserRepository", 5, "import", False),
    ]
    assert [(t.fqn, t.kind, t.is_public) for t in pf.types] == [
        ("de.tum.app.UserService", "class", True),
        ("de.tum.app.Internal", "interface", False),
    ]
    service = pf.types[0]
    assert service.annotations == ("RequiredArgsConstructor", "Service")
    assert (service.span.start, service.span.end) == (10, 41)
    assert pf.parse_errors == 0


def test_ref_usages() -> None:
    pf = _parse()
    assert _refs(pf, "extends") == {"Base"}
    assert _refs(pf, "implements") == {"Api", "de.tum.x.Other"}
    assert _refs(pf, "injects") == {"Mailer", "Clock", "UserRepository"}
    assert _refs(pf, "instantiates") == {"Helper", "Runnable"}
    type_refs = _refs(pf, "type_ref")
    assert {"Foo", "Baz", "Logger", "Map.Entry", "String", "Bar", "IOException"} <= type_refs
    assert {"Exception"} <= type_refs


def test_filters_type_params_var_and_self() -> None:
    targets = {r.target for r in _parse().refs}
    assert "T" not in targets
    assert "var" not in targets
    assert "UserService" not in targets
    # scoped names are emitted whole, never their parts
    assert not {"de", "tum", "x", "Map", "Entry"} & targets


def test_refs_attributed_to_their_top_level_type() -> None:
    pf = _parse()
    assert {r.src for r in pf.refs} == {"de.tum.app.UserService"}
    assert all(isinstance(r, Ref) for r in pf.refs)


def test_methods_signatures_and_branches() -> None:
    service, internal = _parse().types
    methods = {m.name: m for m in service.methods}
    assert set(methods) == {"UserService", "score", "run", "self"}
    # if + && + || + for + while + catch + ternary + 2 cases; anonymous run() counts alone
    assert methods["score"].branches == 9
    assert methods["run"].branches == 1
    assert methods["self"].branches == 0
    assert methods["score"].signature == "public int score(int a, T t) throws IOException"
    assert methods["score"].is_public
    assert not methods["self"].is_public
    assert [(m.name, m.is_public, m.signature) for m in internal.methods] == [
        ("ping", True, "void ping()")
    ]


def test_loc_ignores_blank_and_comment_only_lines() -> None:
    src = b"""// header
package p;

/* block
   comment */
class A { // trailing comment keeps the line
    int x; /* inline */
}
"""
    assert parse_java("A.java", src).loc == 4


def test_syntax_errors_are_counted_not_fatal() -> None:
    pf = parse_java("Broken.java", b"package p; class A { void f( { }")
    assert pf.parse_errors > 0
    assert [t.name for t in pf.types] == ["A"]


def test_empty_file() -> None:
    pf = parse_java("Empty.java", b"")
    assert (pf.package, pf.loc, pf.types, pf.refs) == ("", 0, (), ())


def test_output_is_deterministic() -> None:
    first = msgspec.msgpack.encode(_parse())
    assert all(msgspec.msgpack.encode(_parse()) == first for _ in range(3))


def test_refs_sorted_and_unique() -> None:
    refs = [(r.line, r.usage, r.target, r.src) for r in _parse().refs]
    assert refs == sorted(set(refs))


def test_nested_types_are_named_under_their_top_level_type() -> None:
    src = b"""package p;
public class Outer {
    public static class Inner { enum Mode { A } }
    interface Callback {}
    void f() { class Local {} }
}
"""
    (outer,) = parse_java("Outer.java", src).types
    # `Local` is declared inside a method body and is not nameable from outside
    assert outer.nested == ("p.Outer.Callback", "p.Outer.Inner", "p.Outer.Inner.Mode")
    assert outer.locals == ("Local",)


def test_type_use_annotations_dropped_from_qualified_names() -> None:
    src = b"package p; class A { Outer.@Nullable Inner x; de.tum.@Deprecated Foo y; }"
    targets = {r.target for r in parse_java("A.java", src).refs}
    assert {"Outer.Inner", "de.tum.Foo"} <= targets
