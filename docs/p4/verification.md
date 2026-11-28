# P4 verification and handoff

## Baseline runs on the pinned snapshots

Runs used Python 3.15.2 and no judge. The current CLI ran the graph and evidence pipeline with the empty findings hook. Each repository produced the same analysis hash and reference table in three empty-cache runs. The last run requested one worker. Performance runs reused cloned Git data and used two workers. Cold and warm refer to the parse cache.

| Repository | Language | Resolved | Unresolved | Ambiguous | External | Parse errors | Coverage | Cold / warm |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Artemis | Java | 67,836 | 106 | 0 | 93,171 | 0 | 99.844% | 13.22 s / 11.27 s |
| Artemis | TypeScript | 36,275 | 0 | 0 | 24,809 | 0 | 100% | same run |
| Keycloak | Java | 93,910 | 205 | 3 | 115,333 | 0 | 99.779% | 8.36 s / 6.56 s |
| Keycloak | TypeScript | 7,763 | 8 | 0 | 5,752 | 0 | 99.897% | same run |
| n8n | TypeScript and Vue scripts | 231,126 | 447 | 0 | 26,930 | 12 | 99.807% | 32.96 s / 30.45 s |
| Spring Petclinic | Java | 118 | 0 | 0 | 359 | 0 | 100% | 0.20 s / 0.14 s |
| Angular Components | TypeScript | 13,024 | 2 | 0 | 10,068 | 0 | 99.985% | 1.99 s / 1.38 s |
| Vite | TypeScript | 2,803 | 184 | 0 | 2,106 | 0 | 93.840% | 1.15 s / 0.81 s |

All language coverage targets passed. The first n8n warm run exceeded the 30.0 s target by 0.45 s. A retry with the same worker setting measured 32.76 s cold and 27.91 s warm. The benchmark JSON contains per-stage timings for both runs. [Pinned snapshots](../../corpus/corpus.yaml)

## Evidence audit and maintained rules

After generating the three delivery outputs, run the audit from the repository root:

```sh
mkdir -p results/p4
uv run --project analyzer python scripts/audit_evidence.py > results/p4/evidence-audit.json
```

The audit verified six spot checks and a reproducible sample of 20 resolved references per language against the pinned Git blobs. It covers the Keycloak `KeycloakSession` import and use (lines 9 and 25), an Artemis `app/...` import, n8n `@/...` and `@n8n/...` imports, and a Vue script import. In the TypeScript reference table, a multiline import points to the first line of its declaration. The audit reads through the module specifier for those imports.

The n8n snapshot’s `.code-health-baseline.json` contains **78 TypeORM boundary entries across 68 files**. The audit extracts their paths, lines, and baseline hashes. Compare those keys with Iva’s findings at the same SHA before reporting matches, precision, or recall. The Keycloak contributor docs and Maven enforcer configuration review found no applicable internal dependency rule. The operator’s duplicate-class check concerns build classpaths.

## Judge and integration gates

- **Offline judge.** A gateway implementing `Gateway` can be passed to `analyze(..., judge=...)` or injected as a `Judge` through the Typer context. `--no-judge` bypasses it. All three repo runs used the factual path. A live adapter needs the confirmed CHECK24 endpoint, model, local token-counting method, prices, and daily reset. The offline budget uses UTC and a shared SQLite database. Every team dispatch must use that database or the gateway’s own team-wide enforcement. If usage is unknown after a failed request, the ledger conservatively records the reservation.
- **Adarsh and Iva.** The detector callback currently serves analyzed source files only. Both Markdown rule documents exist in the fixtures but are unavailable through `AnalysisContext.read_blob`. Connect pinned document access and production detector registration, then assert one cycle with three witnesses and one violation per rule fixture. Use the clean-chain and conforming examples as negative cases. Add the introduced/removed cycle history fixture after those checks pass.
- **Review and viewer.** Repeat the six determinism runs after ranking freezes, verify every published finding span and cycle hop, and open both clean-chain arrows in the viewer. Current analyzer outputs contain zero published finding spans. Run the [reviewer task](reviewer.md) and [newcomer task](newcomer.md) with [results.csv](results.csv) once the ranked reports and viewer are available. The viewer workflow exercises lint and build now, and runs the test and accessibility scripts when Abdulla adds them.
- **Historical bonus.** Start the Artemis before/after case study and explicit AI provenance after all three current reports pass. At Sun 00:00, start the stretch evaluation only if the bonus is on track.
