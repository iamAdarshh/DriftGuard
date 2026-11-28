"""Layer roles (PLAN 3.3, D3): Spring stereotypes, n8n file naming, Angular/Vue."""

import pytest

from driftguard.model.roles import java_role, ts_role
from driftguard.model.types import ParsedFile, Role, Span, TypeDecl, TypeKind


def _decl(name: str, annotations: tuple[str, ...] = (), kind: TypeKind = "class") -> TypeDecl:
    return TypeDecl(
        name=name,
        fqn=f"p.{name}",
        kind=kind,
        span=Span(start=1, end=2),
        is_public=True,
        annotations=annotations,
        methods=(),
    )


def _file(path: str, package: str = "", *types: TypeDecl) -> ParsedFile:
    return ParsedFile(
        path=path,
        language="java" if path.endswith(".java") else "typescript",
        content_hash="0",
        package=package,
        loc=1,
        imports=(),
        types=types,
        refs=(),
    )


@pytest.mark.parametrize(
    ("decl", "package", "role"),
    [
        (_decl("ExamResource", ("RestController", "RequestMapping")), "a.exam.web", "controller"),
        (_decl("ErrorAdvice", ("ControllerAdvice",)), "a", "controller"),
        (_decl("ExamService", ("Lazy", "Service")), "a.exam.service", "service"),
        (_decl("ExamRepository", ("Repository",), "interface"), "a.exam.repository", "repository"),
        (_decl("UserRepository", (), "interface"), "a", "repository"),  # Spring Data, no annotation
        (_decl("Exam", ("Entity", "Table")), "a.exam.domain", "entity"),
        (_decl("WebConfig", ("Configuration",)), "a.config", "config"),
        (_decl("Clock", ("Component",)), "a", "component"),
        (_decl("ExamDTO", (), "record"), "a.exam", "dto"),
        (_decl("ExamSummary", (), "record"), "a.exam.dto", "dto"),  # dto package
        (_decl("ExamUtil"), "a.exam", "other"),
        # first match wins: a @Service named *DTO is a service
        (_decl("OddDTO", ("Service",)), "a.dto", "service"),
    ],
)
def test_java_roles(decl: TypeDecl, package: str, role: Role) -> None:
    assert java_role(_file("A.java", package, decl), decl) == role


@pytest.mark.parametrize(
    ("path", "decorators", "role"),
    [
        ("packages/cli/src/workflows/workflows.controller.ts", (), "controller"),
        ("packages/cli/src/services/user.service.ts", (), "service"),
        ("packages/@n8n/db/src/repositories/user.repository.ts", (), "repository"),
        ("packages/@n8n/db/src/entities/user.entity.ts", (), "entity"),
        ("packages/cli/src/push/push.handler.ts", (), "handler"),
        ("packages/cli/src/commands/start.ts", (), "command"),  # n8n CLI commands
        ("packages/cli/src/commands/db/revert.ts", (), "command"),
        ("packages/x/src/import.command.ts", (), "command"),
        ("packages/x/src/model.factory.ts", (), "factory"),
        ("packages/x/src/sub-agent-factory.ts", (), "factory"),
        ("packages/x/src/nodeFactory.ts", (), "factory"),
        ("packages/@n8n/db/src/migrations/mysql/1588-Init.ts", (), "migration"),
        ("packages/x/src/add-column.migration.ts", (), "migration"),
        ("packages/x/src/user.subscriber.ts", (), "persistence"),
        ("packages/x/src/user.dto.ts", (), "dto"),
        ("packages/x/src/global.config.ts", (), "config"),
        ("src/main/webapp/app/exam/exam.component.ts", (), "component"),
        ("src/main/webapp/app/exam/exam-x.ts", ("Component",), "component"),
        ("src/main/webapp/app/exam/exam-api.ts", ("Injectable",), "service"),
        ("packages/frontend/editor-ui/src/App.vue", (), "component"),
        ("packages/x/src/utils.ts", (), "other"),
        ("packages/x/src/factory-reset.ts", (), "other"),  # "factory" not at the end
    ],
)
def test_ts_roles(path: str, decorators: tuple[str, ...], role: Role) -> None:
    types = (_decl("X", decorators),) if decorators else ()
    assert ts_role(_file(path, "", *types)) == role
