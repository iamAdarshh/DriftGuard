"""Local browser protocol, pinned commits and isolated run output."""

import time
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from threading import Thread
from typing import TYPE_CHECKING, cast

import orjson

from driftguard import onboarding_server
from driftguard.config import Corpus, RepoConfig, Snapshots
from driftguard.judge.gateway import GatewayError
from driftguard.pipeline import FIXTURES, analyze_directory

if TYPE_CHECKING:
    from pathlib import Path

    from pytest import MonkeyPatch

    from driftguard.judge.service import Judge
    from driftguard.pipeline import Run

_PREFIX = "/api/onboarding"
_ORIGIN = "http://127.0.0.1:5174"


def _request(
    port: int, path: str, payload: object = None, *, origin: str = _ORIGIN
) -> tuple[int, dict[str, object]]:
    method = "GET" if payload is None else "POST"
    headers = {"Host": "127.0.0.1:8766", "Origin": origin, "Content-Type": "application/json"}
    connection = HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        connection.request(method, f"{_PREFIX}{path}", orjson.dumps(payload), headers)
        response = connection.getresponse()
        return response.status, cast("dict[str, object]", orjson.loads(response.read()))
    finally:
        connection.close()


def test_onboarding_uses_pinned_snapshot_and_writes_a_separate_run(
    tmp_path: Path, monkeypatch: MonkeyPatch
) -> None:
    baseline = analyze_directory(FIXTURES / "dependency-cycle", "artemis", workers=1)
    sha = baseline.analysis.meta.sha
    repo = RepoConfig(
        id="artemis",
        url="https://example.test/artemis",
        role="delivery",
        snapshots=Snapshots(head=sha),
        languages=("java",),
    )

    def offline() -> Judge:
        raise GatewayError("Test gateway unavailable.")

    def analyze(selected: RepoConfig, *, judge: Judge | None) -> Run:
        assert selected is repo
        assert judge is None
        return baseline

    monkeypatch.setattr(onboarding_server, "_judge", offline)
    monkeypatch.setattr(onboarding_server, "analyze", analyze)
    corpus = Corpus(repos=(repo,))
    draft = {"repo": repo.id, "sha": sha, "context": "Assess dependency boundaries."}
    guidance = {"domainNotes": [], "suggestedRules": [], "reviewFocus": ["Dependency boundaries"]}
    approval = {"repo": repo.id, "sha": sha, "guidance": guidance}

    with (
        onboarding_server._Onboarding(corpus, tmp_path) as service,  # pyright: ignore[reportPrivateUsage]
        ThreadingHTTPServer(
            ("127.0.0.1", 0),
            onboarding_server._handler(service),  # pyright: ignore[reportPrivateUsage]
        ) as server,
    ):
        thread = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01})
        thread.start()
        port = server.server_port
        try:
            assert _request(port, "/draft", draft, origin="https://example.test")[0] == 403
            assert _request(port, "/draft", {**draft, "repo": "../elsewhere"})[0] == 404
            assert _request(port, "/draft", {**draft, "sha": "a" * 40})[0] == 409
            assert _request(port, "/draft", draft)[0] == 503
            assert _request(port, "/runs", {**approval, "guidance": {}})[0] == 400
            code, created = _request(port, "/runs", approval)
            assert code == 202
            assert created["state"] == "queued"
            run_id = str(created["id"])
            _, status = _request(port, f"/runs/{run_id}")
            deadline = time.monotonic() + 5
            while status["state"] in ("queued", "running") and time.monotonic() < deadline:
                time.sleep(0.02)
                _, status = _request(port, f"/runs/{run_id}")
            assert status["state"] == "ready"
            assert "factual analysis" in str(status["message"])
            code, result = _request(port, f"/runs/{run_id}/result")
            assert code == 200
            assert result["profile"] == guidance
            projected = cast("dict[str, object]", result["repo"])
            assert projected["id"] == repo.id
            assert projected["sha"] == sha
            assert projected["summary"] is None
        finally:
            server.shutdown()
            thread.join(timeout=5)

    with onboarding_server._Onboarding(corpus, tmp_path) as restarted:  # pyright: ignore[reportPrivateUsage]
        assert restarted.status(run_id).state == "ready"
        assert orjson.loads(restarted.result(run_id)) == result
    artifact = tmp_path / "onboarding" / run_id / repo.id / sha
    assert (artifact / "analysis.json").is_file()
    assert (artifact / "references.json").is_file()
    assert not (tmp_path / repo.id).exists()
