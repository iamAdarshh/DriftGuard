# DriftGuard pitch: 3 minutes + 2 minutes Q&A

Open `deck.html` in a browser. Keys: **← →** move, **N** shows speaker notes, **F** full screen. Backup screenshots of every demo screen are in `backup/` (taken from the real viewer, 1440×900).

## Run of show (3:00)

| Time | Slide | Who | Point |
|---|---|---|---|
| 0:00–0:15 | 1 · Hook | Adarsh | Their question, our answer |
| 0:15–0:45 | 2 · How it works | Adarsh | Facts first, LLM on top, validated |
| 0:45–2:00 | 3 · Live demo | Abdulla | Artemis: map → finding → code → drift → report |
| 2:00–2:30 | 4 · Bonus | Iva | Before vs. after March 2025 |
| 2:30–2:55 | 5 · Proof | Adarsh | The five criteria, with numbers |
| 2:55–3:00 | 6 · Close | Adarsh | One line, then questions |

Anmol: answers judge, cost and corpus questions in Q&A, and drives the laptop if the demo needs a reset.

## Speaker notes (word for word, about 400 words)

**1 · Hook (Adarsh, 15 s).** CHECK24 asked one question: is the project better than before? Today nobody can tell. DriftGuard answers it for any repository, with evidence a reviewer can check. We ran it on Artemis, Keycloak and n8n: three million lines.

**2 · How it works (Adarsh, 30 s).** Five deterministic stages build the facts: one pass over git history, a tree-sitter parse, a dependency model that resolves 99.8% of references and never guesses the rest, then four detectors ranked by change activity and structural exposure. Only then does the LLM come in. It gets one evidence packet per top finding and must return strict JSON. A validator throws out any answer that cites code it wasn't given, skips a measured number, or uses a remedy outside the textbook tactics catalogue. The LLM can never add, remove or reorder a finding.

**3 · Demo (Abdulla, 75 s).** See the demo script below.

**4 · Bonus (Iva, 30 s).** Better or worse after AI? We compare the last commit before March 2025 with today, per thousand lines, so growth alone isn't punished. n8n grew 2.6 times and got worse on both dimensions: its first module cycle, and 3.5 times the rate of oversized components. Artemis: structure unchanged, change risk worse. Keycloak: no meaningful change. And drift isn't automatically bad: every change is classified, and n8n also has 93 improvements.

**5 · Proof (Adarsh, 25 s).** Against your five criteria. Actionability: five findings, not 393 warnings. Traceability: every one of 1,916 findings links to a node, file, lines and the pinned commit. Robustness: three runs, byte-identical, on every repo. Efficiency: a cold run does n8n's two million lines in 13 seconds, and the LLM bill for all six snapshots was two cents.

**6 · Close (Adarsh, 5 s).** DriftGuard: facts first, the LLM on top. Thank you.

## Demo script (Abdulla, 75 s)

Before the pitch: viewer open at `http://127.0.0.1:5174/#/artemis`, browser zoom 100%, light theme, a second tab on the deck. Close everything else.

| # | Do | Say | Time |
|---|---|---|---|
| 1 | Show `#/artemis` (Overview) | "Artemis, 549,000 lines, as 17 module groups: client on top, server below. Red arrows are cycles. On the left, the five things to fix first, out of 393 findings." | 15 s |
| 2 | Hover finding 5 in the list, then click it | "Hover shows where a finding sits on the map. This one is a cycle through 33 server modules." | 10 s |
| 3 | Point at **What to do** and **First step** | "The analyzer measured it. The LLM judged it: restrict these dependencies, starting at UserRepository line 47." | 15 s |
| 4 | Click the `UserRepository.java:37-57` citation chip | "Every claim cites lines at the pinned commit. This is the actual import that closes the loop." | 10 s |
| 5 | Click the **Drift** tab | "Since March 2025: change risk got worse. Each card opens the exact changes behind it." | 15 s |
| 6 | Click **Report** | "And the same story as a one-page report, ready to share." | 10 s |

If anything fails: switch back to the deck and narrate slide 3 using `backup/1-overview.png` → `backup/2-finding-cycle.png` → `backup/3-drift.png` → `backup/4-report.png`. Don't debug live.

## Q&A prep (2 minutes; answer in 20 seconds, then stop)

**"Why not just give all the code to an LLM?"**
It can't be checked and it isn't stable. Our facts are deterministic: same repo, same bytes, three runs out of three. The LLM only interprets five findings it's handed, with the evidence, and every answer is validated. It can't invent or re-rank findings.

**"How do you know the findings are right?"**
Each one carries its evidence: file, lines, commit and an evidence label (rule violated, structural observation, or maintenance hypothesis). We say "hypothesis" when it is one. We have fixture repos with expected results for every detector, run in CI.

**"Why are some judgements 'insufficient evidence'?"**
On purpose. If the excerpts don't prove, say, that a class mixes responsibilities, the judge must say so and tell you what to inspect, instead of guessing. Better an honest "check this" than a confident wrong fix.

**"Is drift actually caused by AI?"**
We don't claim to detect AI-written code. We compare before and after the March 2025 cutoff, normalised per thousand lines, and classify each change as erosion, improvement or neutral. The cause is for the team to judge; we show where it happened.

**"What does it cost, and how fast is it?"**
The deterministic analysis runs in seconds: 13 s cold for n8n's 1.97M lines, against a 6-minute budget. The LLM is 6 calls per repo, about half a cent, cached, and every call is listed in the AI ledger with tokens and cost.

**"Does it work on our repos?"**
Java and TypeScript today, via tree-sitter. A new repo is one entry in `corpus.yaml`: URL, pinned commit, optional module groups and documented rules. Rules like n8n's "no TypeORM outside the database layer" become a project-rule detector.

**"How did you pick the five?"**
Documented rule breaches first. Then the average of two percentiles within the repo: change activity and structural exposure. At most two from the same module group and two of the same type, so the Top 5 isn't five versions of one problem. Ties go to a stable id.

**"What would you do next?"**
Give the judge more structure: the finding's neighbourhood in the graph and its before/after drift numbers, so suggestions get more specific. All still cited and validated.

## Numbers used (all from `results/`, 2026-11-29)

| | Artemis | Keycloak | n8n |
|---|---|---|---|
| Lines (pre-AI → today) | 271k → 549k | 416k → 522k | 755k → 1.97M |
| Findings today | 393 | 290 | 686 |
| Reference resolution | 99.8% Java, 100% TS | 99.8% Java, 99.9% TS | 99.8% TS |
| Structure since Mar 2025 | unchanged | unchanged | worse |
| Change risk since Mar 2025 | worse | unchanged | worse |
| Erosions · improvements | 143 · 81 | 120 · 89 | 79 · 93 |
| Identical runs | 3/3 | 3/3 | 3/3 |
| Cold run (bench) | 13.1 s | – | 13.0 s |

LLM: 36 calls, $0.023 in total for the six snapshots. All 1,916 findings carry nodes, file, line range and an evidence label.
