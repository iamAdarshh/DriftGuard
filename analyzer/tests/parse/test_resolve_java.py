"""Java resolver (D1): every Must case, ambiguity, external vs unresolved."""

from typing import TYPE_CHECKING

import msgspec
import pytest

from driftguard.parse.java import parse_java
from driftguard.parse.resolve.common import coverage
from driftguard.parse.resolve.java import resolve_java

if TYPE_CHECKING:
    from driftguard.model.types import ResolvedRef

SPI = "server-spi/src/main/java/org/keycloak/models"
SESSION = "org.keycloak.models.KeycloakSession"
STRINGS = "org.keycloak.util.Strings"


def _cls(package: str, name: str, body: str = "") -> bytes:
    return f"package {package};\npublic class {name} {{{body}}}\n".encode()


SVC = "services/src/main/java/org/keycloak/vault"

REPO: dict[str, bytes] = {
    f"{SPI}/KeycloakSession.java": b"""package org.keycloak.models;
public interface KeycloakSession {
    interface Listener {}
}
""",
    f"{SPI}/Realm.java": _cls("org.keycloak.models", "Realm"),
    "server-spi/src/main/java/org/keycloak/util/Strings.java": b"""package org.keycloak.util;
public final class Strings { public static boolean isBlank(String s) { return s == null; } }
""",
    "common/src/main/java/org/keycloak/common/Tool.java": _cls("org.keycloak.common", "Tool"),
    "common/src/main/java/org/keycloak/other/Tool.java": _cls("org.keycloak.other", "Tool"),
    f"{SVC}/BaseFactory.java": b"""package org.keycloak.vault;
public abstract class BaseFactory {
    public static class Config {}
}
""",
    f"{SVC}/Helper.java": b"package org.keycloak.vault;\nclass Helper {}\n",
    f"{SVC}/FilesKeystoreVaultProviderFactory.java": b"""package org.keycloak.vault;

import org.keycloak.models.KeycloakSession;
import org.keycloak.models.KeycloakSession.Listener;
import org.keycloak.models.Generated_;
import java.util.List;
import java.util.*;
import static org.keycloak.util.Strings.isBlank;
import org.keycloak.common.*;

public class FilesKeystoreVaultProviderFactory extends BaseFactory {
    KeycloakSession session;
    Listener listener;
    Helper helper;
    Config config;
    Tool tool;
    String text;
    List<Map<String, Mystery>> nested;
    KeycloakSession.Listener qualified;
    org.keycloak.models.Realm realm;
    Inner inner;
    static class Inner {}
}
""",
    "ambiguous/src/main/java/org/keycloak/amb/UsesTool.java": b"""package org.keycloak.amb;
import org.keycloak.common.*;
import org.keycloak.other.*;
class UsesTool { Tool tool; Unknown unknown; }
""",
    "core/src/main/java/org/keycloak/dup/Twin.java": _cls("org.keycloak.dup", "Twin"),
    "quarkus/src/main/java/org/keycloak/dup/Twin.java": _cls("org.keycloak.dup", "Twin"),
    "services/src/main/java/org/keycloak/dup/UsesTwin.java": _cls(
        "org.keycloak.dup", "UsesTwin", " Twin twin; "
    ),
    "services/src/main/java/org/keycloak/local/UsesLocal.java": b"""package org.keycloak.local;
class UsesLocal {
    void f() {
        record Pair(int a) {}
        Pair p = new Pair(1);
    }
}
""",
    "services/src/main/java/org/keycloak/broken/Broken.java": b"""package org.keycloak.broken;
class Broken { Missing m; void f( { }
""",
}


def _resolve() -> list[ResolvedRef]:
    return resolve_java([parse_java(path, src) for path, src in sorted(REPO.items())])


def _from(source_fqn: str) -> dict[tuple[str, str], ResolvedRef]:
    return {(r.kind, r.target_text): r for r in _resolve() if r.source == f"class:{source_fqn}"}


FACTORY = "org.keycloak.vault.FilesKeystoreVaultProviderFactory"


def test_keycloak_spot_check_import_and_use() -> None:
    refs = _from(FACTORY)
    imp = refs[("import", "org.keycloak.models.KeycloakSession")]
    use = refs[("type_ref", "KeycloakSession")]
    assert (imp.status, imp.target, imp.line) == (
        "resolved",
        "class:org.keycloak.models.KeycloakSession",
        3,
    )
    assert (use.status, use.target, use.line) == (
        "resolved",
        "class:org.keycloak.models.KeycloakSession",
        12,
    )


@pytest.mark.parametrize(
    ("kind", "text", "status", "target"),
    [
        # imports
        (
            "import",
            "org.keycloak.models.KeycloakSession.Listener",
            "resolved",
            "org.keycloak.models.KeycloakSession",
        ),
        ("import", "org.keycloak.models.Generated_", "unresolved", None),  # repo package, no type
        ("import", "java.util.List", "external", None),
        (
            "static_import",
            "org.keycloak.util.Strings.isBlank",
            "resolved",
            "org.keycloak.util.Strings",
        ),
        # type names in code
        (
            "type_ref",
            "Listener",
            "resolved",
            "org.keycloak.models.KeycloakSession",
        ),  # nested via import
        ("type_ref", "Helper", "resolved", "org.keycloak.vault.Helper"),  # same package
        ("type_ref", "Config", "resolved", "org.keycloak.vault.BaseFactory"),  # inherited member
        ("type_ref", "Tool", "resolved", "org.keycloak.common.Tool"),  # wildcard import
        ("type_ref", "String", "external", None),  # java.lang
        ("type_ref", "List", "external", None),  # single import, JDK
        ("type_ref", "Map", "external", None),  # external wildcard java.util.*
        ("type_ref", "Mystery", "external", None),  # must come from java.util.*
        ("type_ref", "KeycloakSession.Listener", "resolved", SESSION),
        ("type_ref", "org.keycloak.models.Realm", "resolved", "org.keycloak.models.Realm"),
        ("extends", "BaseFactory", "resolved", "org.keycloak.vault.BaseFactory"),
    ],
)
def test_factory_references(kind: str, text: str, status: str, target: str | None) -> None:
    refs = _from(FACTORY)
    key = ("type_ref", text) if kind in ("type_ref", "extends") else (kind, text)
    ref = refs[key]
    if kind == "extends":
        assert ref.usage == "extends"
    assert ref.status == status
    assert ref.target == (f"class:{target}" if target else None)


def test_wildcard_scope_is_not_a_reference_itself() -> None:
    texts = {text for _, text in _from(FACTORY)}
    assert "java.util.*" not in texts
    assert "org.keycloak.common.*" not in texts


def test_reference_to_own_nested_type_is_dropped() -> None:
    assert ("type_ref", "Inner") not in _from(FACTORY)


def test_two_wildcard_hits_stay_ambiguous() -> None:
    refs = _from("org.keycloak.amb.UsesTool")
    tool = refs[("type_ref", "Tool")]
    assert (tool.status, tool.target) == ("ambiguous", None)
    assert tool.candidates == ("class:org.keycloak.common.Tool", "class:org.keycloak.other.Tool")
    # no external wildcard in this file: an unknown name is unresolved, not external
    assert refs[("type_ref", "Unknown")].status == "unresolved"


def test_same_fqn_in_two_modules_is_ambiguous_never_picked() -> None:
    twin = _from("org.keycloak.dup.UsesTwin")[("type_ref", "Twin")]
    assert twin.status == "ambiguous"
    assert twin.candidates == (
        "class:org.keycloak.dup.Twin@core/src/main/java/org/keycloak/dup/Twin.java",
        "class:org.keycloak.dup.Twin@quarkus/src/main/java/org/keycloak/dup/Twin.java",
    )


def test_unresolved_in_a_file_with_syntax_errors_is_parse_error() -> None:
    missing = _from("org.keycloak.broken.Broken")[("type_ref", "Missing")]
    assert missing.status == "parse_error"


def test_ids_unique_sorted_and_deterministic() -> None:
    refs = _resolve()
    ids = [r.id for r in refs]
    assert ids == sorted(set(ids))
    assert msgspec.msgpack.encode(_resolve()) == msgspec.msgpack.encode(refs)


def test_input_order_does_not_matter() -> None:
    files = [parse_java(path, src) for path, src in sorted(REPO.items())]
    assert resolve_java(list(reversed(files))) == resolve_java(files)


def test_coverage_excludes_external() -> None:
    cov = coverage(_resolve())
    internal = cov.resolved + cov.ambiguous + cov.unresolved
    assert cov.external > 0
    assert cov.ratio == round(cov.resolved / internal, 6)


def test_local_types_resolve_to_their_own_file_and_are_dropped() -> None:
    assert _from("org.keycloak.local.UsesLocal") == {}


SHADED = "hadoop-common/src/main/java/org/apache/hadoop/ipc/Client.java"
HADOOP: dict[str, bytes] = {
    SHADED: b"""package org.apache.hadoop.ipc;
import org.apache.hadoop.thirdparty.protobuf.ServiceException;
import org.apache.hadoop.ipc.Missing;
import org.apache.hadoop.ipc.protobuf.RpcProtos.RpcRequestProto;
public class Client {
    ServiceException e;
    RpcRequestProto r;
}
""",
}


def _hadoop_refs(generated: tuple[str, ...]) -> dict[str, ResolvedRef]:
    files = [parse_java(p, s) for p, s in sorted(HADOOP.items())]
    return {r.target_text: r for r in resolve_java(files, generated) if r.kind == "import"}


def test_shaded_library_under_the_repo_prefix_is_external() -> None:
    # `org.apache.hadoop` is a repo package prefix, but `thirdparty` is not a repo
    # sub-package: a shaded dependency, not a missing repo type.
    refs = _hadoop_refs(())
    assert refs["org.apache.hadoop.thirdparty.protobuf.ServiceException"].status == "external"
    assert refs["org.apache.hadoop.ipc.Missing"].status == "unresolved"  # repo package, no type


def test_protobuf_generated_packages_stay_unresolved() -> None:
    proto = "org.apache.hadoop.ipc.protobuf.RpcProtos.RpcRequestProto"
    assert _hadoop_refs(())[proto].status == "external"  # looks like a library on its own
    generated = ("org.apache.hadoop.ipc.protobuf",)  # from a .proto `java_package`
    assert _hadoop_refs(generated)[proto].status == "unresolved"  # generated: never external
