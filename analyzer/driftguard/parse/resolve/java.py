"""Java resolver (D1 Must + Should): pass-1 index -> `ResolvedRef`s.

Import statements:
- `import a.b.C` / `import a.b.C.Inner` -> the declaring top-level entity.
- `import static a.b.C.m` / `import static a.b.C.*` -> class `a.b.C`.
- `import a.b.*` is a scope, not a reference (type names resolve through it).
A name not in the repo is `unresolved` if its package is a repo package
(e.g. generated code), else `external` (JDK, libraries).

Type names in code, in JLS order: types of this file (incl. nested) -> single-type
imports -> same package -> member types inherited from supertypes -> on-demand
(wildcard) imports -> `java.lang`. Two wildcard hits are `ambiguous`. If nothing
matches, the name is `external` when the file has an external wildcard import
(it must come from there), else `unresolved`. Qualified names (`Map.Entry`,
`de.tum.x.Other`) resolve as a full name, then as a resolved head + member type.
Packages are lowercase and types uppercase by Java convention: a lowercase head
is read as a package name.
"""

from collections import defaultdict
from typing import TYPE_CHECKING

from driftguard.model.types import ResolvedRef
from driftguard.parse.resolve.common import class_entity_id, reference_id

if TYPE_CHECKING:
    from collections.abc import Iterable, Sequence

    from driftguard.model.types import Import, ParsedFile, ReferenceKind, ReferenceStatus, Usage

MAX_SUPERTYPE_DEPTH = 5

# Implicitly imported (JLS 7.3). Names here are JDK types, never repo types.
JAVA_LANG: frozenset[str] = frozenset(
    {
        "AbstractMethodError",
        "Appendable",
        "ArithmeticException",
        "ArrayIndexOutOfBoundsException",
        "ArrayStoreException",
        "AssertionError",
        "AutoCloseable",
        "Boolean",
        "BootstrapMethodError",
        "Byte",
        "CharSequence",
        "Character",
        "Class",
        "ClassCastException",
        "ClassCircularityError",
        "ClassFormatError",
        "ClassLoader",
        "ClassNotFoundException",
        "ClassValue",
        "CloneNotSupportedException",
        "Cloneable",
        "Comparable",
        "Deprecated",
        "Double",
        "Enum",
        "EnumConstantNotPresentException",
        "Error",
        "Exception",
        "ExceptionInInitializerError",
        "Float",
        "FunctionalInterface",
        "IllegalAccessError",
        "IllegalAccessException",
        "IllegalArgumentException",
        "IllegalCallerException",
        "IllegalMonitorStateException",
        "IllegalStateException",
        "IllegalThreadStateException",
        "IncompatibleClassChangeError",
        "IndexOutOfBoundsException",
        "InheritableThreadLocal",
        "InstantiationError",
        "InstantiationException",
        "Integer",
        "InternalError",
        "InterruptedException",
        "Iterable",
        "LayerInstantiationException",
        "LinkageError",
        "Long",
        "MatchException",
        "Math",
        "Module",
        "ModuleLayer",
        "NegativeArraySizeException",
        "NoClassDefFoundError",
        "NoSuchFieldError",
        "NoSuchFieldException",
        "NoSuchMethodError",
        "NoSuchMethodException",
        "NullPointerException",
        "Number",
        "NumberFormatException",
        "Object",
        "OutOfMemoryError",
        "Override",
        "Package",
        "Process",
        "ProcessBuilder",
        "ProcessHandle",
        "Readable",
        "Record",
        "ReflectiveOperationException",
        "Runnable",
        "Runtime",
        "RuntimeException",
        "SafeVarargs",
        "ScopedValue",
        "SecurityException",
        "Short",
        "StackOverflowError",
        "StackTraceElement",
        "StackWalker",
        "StrictMath",
        "String",
        "StringBuffer",
        "StringBuilder",
        "StringIndexOutOfBoundsException",
        "StringTemplate",
        "SuppressWarnings",
        "System",
        "Thread",
        "ThreadDeath",
        "ThreadGroup",
        "ThreadLocal",
        "Throwable",
        "TypeNotPresentException",
        "UnknownError",
        "UnsatisfiedLinkError",
        "UnsupportedClassVersionError",
        "UnsupportedOperationException",
        "VerifyError",
        "VirtualMachineError",
        "Void",
        "WrongThreadException",
    }
)


class _Hit:
    """Outcome of resolving one name: status plus the type FQNs it may denote."""

    __slots__ = ("fqns", "status")
    status: ReferenceStatus
    fqns: tuple[str, ...]

    def __init__(self, status: ReferenceStatus, fqns: tuple[str, ...] = ()) -> None:
        self.status = status
        self.fqns = fqns


_EXTERNAL = _Hit("external")
_UNRESOLVED = _Hit("unresolved")


class JavaIndex:
    """Every Java type (top-level and nested) mapped to its declaring entity."""

    def __init__(self, files: Sequence[ParsedFile], generated_packages: Iterable[str] = ()) -> None:
        java = [f for f in files if f.language == "java"]
        declared: defaultdict[str, int] = defaultdict(int)
        for f in java:
            for decl in f.types:
                declared[decl.fqn] += 1

        self.entities: dict[str, list[str]] = defaultdict(list)  # type fqn -> entity ids
        self.members: dict[str, dict[str, str]] = defaultdict(dict)  # type -> name -> fqn
        self.entity_of: dict[tuple[str, str], str] = {}  # (path, top-level fqn) -> id
        self.in_file: defaultdict[str, set[str]] = defaultdict(set)  # path -> entity ids
        self.packages: set[str] = set()
        for f in java:
            self.packages.add(f.package)
            for decl in f.types:
                eid = class_entity_id(decl.fqn, f.path, declared[decl.fqn] > 1)
                self.entity_of[(f.path, decl.fqn)] = eid
                self.in_file[f.path].add(eid)
                for fqn in (decl.fqn, *decl.nested):
                    self.entities[fqn].append(eid)
                for nested in decl.nested:
                    parent, _, name = nested.rpartition(".")
                    self.members[parent][name] = nested
        for ids in self.entities.values():
            ids.sort()
        self.packages.update(generated_packages)

    def is_type(self, fqn: str) -> bool:
        return fqn in self.entities

    def in_repo_package(self, dotted: str) -> bool:
        """True if `dotted` names a type the repo should declare (or generate).

        The longest prefix that is a repo package decides. A type name after it
        (`org.apache.hadoop.fs.Missing`) is the repo's, and missing; a lower-case
        sub-package after it (`org.apache.hadoop.thirdparty.protobuf.Message`) is a
        library sharing the repo's prefix, such as a shaded dependency: external.
        """
        parts = dotted.split(".")
        for i in range(len(parts) - 1, 0, -1):
            if ".".join(parts[:i]) in self.packages:
                return parts[i][:1].isupper() or i == len(parts) - 1
        return False

    def lookup(self, fqn: str) -> _Hit:
        if fqn in self.entities:
            return _Hit("resolved", (fqn,))
        return _UNRESOLVED if self.in_repo_package(fqn) else _EXTERNAL


class _FileScope:
    """What a simple type name can mean inside one file."""

    def __init__(self, f: ParsedFile, index: JavaIndex) -> None:
        self.package = f.package
        self.local: dict[str, str] = {}  # simple name -> fqn (this file's types)
        for decl in f.types:
            for fqn in (decl.fqn, *decl.nested):
                self.local.setdefault(fqn.rpartition(".")[2], fqn)
            for name in decl.locals:  # local classes / records: refer to their own file
                self.local.setdefault(name, decl.fqn)
        self.single: dict[str, str] = {}  # simple name -> imported fqn
        self.wildcards: list[str] = []  # packages or types whose members are on demand
        for imp in f.imports:
            base = imp.target.removesuffix(".*")
            if imp.is_wildcard:
                self.wildcards.append(base)
            elif imp.kind == "import" or index.is_type(base):  # static import of a member type
                self.single.setdefault(base.rpartition(".")[2], base)
        self.external_wildcard = any(
            not index.is_type(w) and w not in index.packages for w in self.wildcards
        )


class JavaResolver:
    def __init__(self, files: Sequence[ParsedFile], generated_packages: Iterable[str] = ()) -> None:
        self.files = [f for f in files if f.language == "java"]
        self.index = JavaIndex(self.files, generated_packages)
        self.supertypes: dict[str, tuple[str, ...]] = {}  # type fqn -> internal super fqns

    def resolve(self) -> list[ResolvedRef]:
        scopes = {f.path: _FileScope(f, self.index) for f in self.files}
        self._resolve_supertypes(scopes)
        out: list[ResolvedRef] = []
        for f in self.files:
            scope = scopes[f.path]
            out.extend(self._imports(f))
            for ref in f.refs:
                hit = self.resolve_name(ref.target, ref.src, scope)
                self._emit(out, f, ref.src, ref.target, "type_ref", ref.line, hit, ref.usage)
        return sorted(out, key=lambda r: r.id)

    # ------------------------------------------------------------- names

    def resolve_name(self, name: str, source_fqn: str, scope: _FileScope) -> _Hit:
        if "." in name:
            return self._qualified(name, source_fqn, scope)
        return self._simple(name, source_fqn, scope)

    def _simple(self, name: str, source_fqn: str, scope: _FileScope) -> _Hit:
        index = self.index
        if name in scope.local:
            return _Hit("resolved", (scope.local[name],))
        if name in scope.single:
            return index.lookup(scope.single[name])
        same_package = f"{scope.package}.{name}" if scope.package else name
        if index.is_type(same_package):
            return _Hit("resolved", (same_package,))
        if inherited := self._inherited_member(source_fqn, name):
            return _Hit("resolved", (inherited,))
        found = sorted(
            {f"{w}.{name}" for w in scope.wildcards if index.is_type(f"{w}.{name}")}
            | {
                member
                for w in scope.wildcards
                if (member := index.members.get(w, {}).get(name)) is not None
            }
        )
        if len(found) == 1:
            return _Hit("resolved", (found[0],))
        if len(found) > 1:
            return _Hit("ambiguous", tuple(found))
        if name in JAVA_LANG or scope.external_wildcard:
            return _EXTERNAL
        return _UNRESOLVED

    def _qualified(self, name: str, source_fqn: str, scope: _FileScope) -> _Hit:
        index = self.index
        if index.is_type(name):
            return _Hit("resolved", (name,))
        head, _, rest = name.partition(".")
        if head[:1].islower():  # a package-qualified name: `de.tum.x.Other`
            return index.lookup(name)
        outer = self._simple(head, source_fqn, scope)
        if outer.status != "resolved":
            return outer
        candidate = f"{outer.fqns[0]}.{rest}"
        if index.is_type(candidate):
            return _Hit("resolved", (candidate,))
        return _UNRESOLVED

    def _inherited_member(self, source_fqn: str, name: str) -> str | None:
        """A member type `name` declared in a (transitive) internal supertype."""
        frontier, seen = [source_fqn], {source_fqn}
        for _ in range(MAX_SUPERTYPE_DEPTH):
            nxt: list[str] = []
            for fqn in frontier:
                for sup in self.supertypes.get(fqn, ()):
                    if (member := self.index.members.get(sup, {}).get(name)) is not None:
                        return member
                    if sup not in seen:
                        seen.add(sup)
                        nxt.append(sup)
            if not nxt:
                return None
            frontier = sorted(nxt)
        return None

    def _resolve_supertypes(self, scopes: dict[str, _FileScope]) -> None:
        supers: defaultdict[str, set[str]] = defaultdict(set)
        for f in self.files:
            for ref in f.refs:
                if ref.usage in ("extends", "implements"):
                    hit = self.resolve_name(ref.target, "", scopes[f.path])
                    if hit.status == "resolved":
                        supers[ref.src].add(hit.fqns[0])
        self.supertypes = {k: tuple(sorted(v)) for k, v in supers.items()}

    # ----------------------------------------------------------- imports

    def _imports(self, f: ParsedFile) -> list[ResolvedRef]:
        source = _primary_type(f)
        if source is None:
            return []
        out: list[ResolvedRef] = []
        for imp in f.imports:
            if imp.is_wildcard and imp.kind == "import":
                continue  # an on-demand scope, not a reference
            hit = self._import_target(imp)
            self._emit(out, f, source, imp.target, imp.kind, imp.line, hit, None)
        return out

    def _import_target(self, imp: Import) -> _Hit:
        target = imp.target.removesuffix(".*")
        if imp.kind == "static_import" and not imp.is_wildcard:
            if self.index.is_type(target):  # static import of a member type
                return _Hit("resolved", (target,))
            target = target.rpartition(".")[0]  # drop the member name
        return self.index.lookup(target)

    # -------------------------------------------------------------- emit

    def _emit(
        self,
        out: list[ResolvedRef],
        f: ParsedFile,
        source_fqn: str,
        text: str,
        kind: ReferenceKind,
        line: int,
        hit: _Hit,
        usage: Usage | None,
    ) -> None:
        source = self.index.entity_of.get((f.path, source_fqn))
        if source is None:
            return
        ids = sorted({eid for fqn in hit.fqns for eid in self._entities_in(fqn, f.path)})
        status: ReferenceStatus = hit.status
        if status == "resolved" and len(ids) > 1:
            status = "ambiguous"  # the same FQN is declared in several files
        if status == "resolved" and ids == [source]:
            return  # a type referring to itself is not a dependency
        if status == "unresolved" and f.parse_errors:
            status = "parse_error"
        out.append(
            ResolvedRef(
                id=reference_id(f.path, line, kind, text, source),
                source=source,
                target=ids[0] if status == "resolved" else None,
                target_text=text,
                kind=kind,
                status=status,
                file=f.path,
                line=line,
                usage=usage,
                candidates=tuple(ids) if status == "ambiguous" else (),
            )
        )

    def _entities_in(self, fqn: str, path: str) -> list[str]:
        """Entities declaring `fqn`; a copy declared in this very file wins."""
        ids = self.index.entities.get(fqn, [])
        mine = [i for i in ids if i in self.index.in_file[path]]
        return mine or ids


def _primary_type(f: ParsedFile) -> str | None:
    """The top-level type file-level imports are attributed to (public one first)."""
    if not f.types:
        return None
    stem = f.path.rsplit("/", 1)[-1].removesuffix(".java")
    for decl in f.types:
        if decl.name == stem:
            return decl.fqn
    return f.types[0].fqn


def resolve_java(
    files: Sequence[ParsedFile], generated_packages: Iterable[str] = ()
) -> list[ResolvedRef]:
    """`generated_packages`: Java packages generated at build time (protobuf
    `java_package`); references into them stay unresolved, never external."""
    return JavaResolver(files, generated_packages).resolve()
