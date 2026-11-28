# Stub targets: fill in as the code lands. Names are referenced by CLAUDE.md, hooks, skills and CI.
.PHONY: setup check-fast check check-analyzer check-viewer types determinism determinism-fixtures metamorphic corpus-run bench bench-smoke sync-agents check-agents

setup:
	uv sync --project analyzer
	npm ci --prefix viewer

check-analyzer:
	cd analyzer && uv run ruff check . && uv run ruff format --check . && uv run pyright && uv run pytest -q

check-viewer:
	npm --prefix viewer run lint
	npm --prefix viewer run build
	npm --prefix viewer run test --if-present

check-fast: check-agents check-analyzer
	@if [ -f viewer/package.json ]; then npm --prefix viewer run typecheck; \
	else echo "viewer/package.json missing: viewer not scaffolded yet, skipping typecheck"; fi

check: check-analyzer check-viewer
	npm --prefix viewer run test:a11y --if-present

# Generator pinned so the committed types are byte-identical on every machine (CI diffs them).
JSON2TS := json-schema-to-typescript@16.0.0
types:
	mkdir -p viewer/src/types
	cd analyzer && uv run python -m driftguard.schema --json-schema > ../viewer/src/types/analysis.schema.json
	npx --yes $(JSON2TS) -i viewer/src/types/analysis.schema.json -o viewer/src/types/analysis.ts

determinism:
	cd analyzer && uv run driftguard determinism $(REPO) --runs 3

determinism-fixtures:
	cd analyzer && uv run driftguard determinism --all-fixtures --runs 3

metamorphic:
	cd analyzer && uv run driftguard metamorphic $(REPO)

corpus-run:
	cd analyzer && uv run driftguard corpus-run $(if $(REPO),--repo $(REPO),)

bench:
	cd analyzer && uv run driftguard bench $(REPO) --cold --warm

# fixture-medium (Anmol) is not there yet: smoke-run the pipeline on a fixture that exists.
BENCH_FIXTURE ?= clean-chain
bench-smoke:
	cd analyzer && uv run driftguard bench fixture-$(BENCH_FIXTURE) --cold --no-warm --compare ../results/bench/fixture-$(BENCH_FIXTURE).json --max-regression 0.30

sync-agents:
	python3 scripts/sync_agent_config.py

check-agents:
	python3 scripts/sync_agent_config.py --check
