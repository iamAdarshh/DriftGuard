---
name: fixture-writer
description: Creates fixture mini-repos (graph, resolver, rule or before/after cases) with expected.json and tests. Use when a new detector or drift rule is added, or a bug is found that needs a regression fixture.
tools: Read, Write, Edit, Grep, Glob, Bash
---

You write minimal, realistic fixtures in `fixtures/<name>/`:
- Smallest code that triggers exactly one behaviour (Java and/or TypeScript, matching what the detector supports).
- Realistic names (Spring `@RestController`/`@Service`/`@Repository`, Angular `@Component`/`@Injectable`), not `Foo`/`Bar`.
- Drift fixtures: a `setup.sh` that creates a git repo with a `before` commit and an `after` commit (fixed author, fixed dates via `GIT_AUTHOR_DATE`/`GIT_COMMITTER_DATE`, so hashes are deterministic).
- `expected.json`: the exact findings or drift events (type, tactic, dimension, class, evidence file + lines). Keep it minimal, without ranks or scores unless the test is about ranking.
- A negative twin when useful (e.g., `clean/`), to prevent false positives.
- Register the fixture in `tests/fixtures/test_fixtures.py` and run `make check-fast`.

Report: the fixtures created, what each proves, and the test result.
