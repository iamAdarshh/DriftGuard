# DriftGuard, told as a story (3:00 including the live demo)

Open `story.html` (cartoon style) in one browser tab and the viewer (`http://127.0.0.1:5174/#/artemis`) in a second. Keys in the deck: **← →** move, **N** shows the script, **F** full screen. If the live demo fails, stay on slide 4 and show `backup/1-overview.png` → `2-finding-cycle.png` → `3-drift.png` → `4-report.png`.

**Who does what.** One **narrator** tells the whole story, so the voice never changes. One **driver** clicks the demo in silence while the narrator keeps talking. Everyone answers questions afterwards.

**Pace.** About 440 words in 3 minutes. Speak slowly and smile; the story is meant to sound simple. If you are behind at the demo, skip demo step 5 (the report card).

## The script, word for word

### Slide 1 · Once upon a time (0:00–0:20)
> Once upon a time there was a town called Artemis. Thousands of builders built it, brick by brick, and every line of code is one brick. Then robot helpers arrived, and everybody built much faster. In under two years the town went from 271 thousand bricks to 549 thousand. It doubled.

### Slide 2 · The mayor's question (0:20–0:35)
> So the mayor asks one question: is our town better now, or just bigger? Nobody can tell. You could ask a robot to look at the whole town at once. But it can't see it all, so it guesses. And nobody can check a guess.

### Slide 3 · The inspector (0:35–0:55)
> So we built DriftGuard, a town inspector. First it measures: every road, every building, every repair, the same way every time. Then a wise owl explains what it means. But there's one rule: the owl must point at the exact brick. No pointing, no answer.

### Slide 4 · Live demo (0:55–2:10)
Driver switches to the viewer tab on the first word.

| # | Driver clicks | Narrator says | Time |
|---|---|---|---|
| 1 | Viewer already on `#/artemis` (Overview) | "This is Artemis Town from above. Every box is a neighbourhood, the arrows are roads, and the red ones go both ways. On the left: the five things to fix first, out of 393." | 15 s |
| 2 | Hover finding **5** in the list, then click it | "Here's a loop of roads: 33 neighbourhoods, all connected in one big circle. Change one road, and everybody's trip changes." | 15 s |
| 3 | Point at **What to do** | "Our wise owl says: give these neighbourhoods fewer roads. And it says where to start: UserRepository, line 47." | 15 s |
| 4 | Click the `UserRepository.java:37-57` chip | "And here it points at the exact brick: the real line of code, at the exact version we checked." | 10 s |
| 5 | Click the **Drift** tab | "Now the before-and-after photo. Since March 2025, Artemis has more wobbly towers: places that keep getting rebuilt. The town got riskier to change." | 15 s |
| 6 | Click **Report** (skip if late) | "And this is the report card, ready to take home." | 5 s |

Driver switches back to the deck on the last word.

### Slide 5 · Three towns (2:10–2:35)
> We took two photos of three towns: one before March 2025, one today. n8n almost tripled and got messier: its first loop of roads, and three and a half times more giant buildings for its size. Artemis got more wobbly towers. Keycloak stayed steady. And change isn't always bad: n8n also made 93 things better.

### Slide 6 · Why trust it (2:35–2:55)
> Why trust the inspector? Ask it three times, get the same answer three times. Every one of its 1,916 findings points at a brick. It inspects two million bricks in 13 seconds. And the wise owl cost us two cents.

### Slide 7 · The end (2:55–3:00)
> Every town that grows fast needs an inspector. Facts first, the robot on top. Thank you!

## Story words → real words (for Q&A)

The jury will ask in technical terms. Answer in technical terms, then link back to the story if it helps.

| In the story | What it really is |
|---|---|
| Brick | One line of code (non-blank, tests and generated code excluded) |
| Town | A repository at a pinned commit |
| Neighbourhood | A module group (for example "server · programming"); 17 in Artemis |
| Road | A resolved dependency between modules (imports, type references) |
| Loop of roads | A dependency cycle (strongly connected modules) |
| Wobbly tower | A maintenance hotspot: a file changed in many commits that also has a branch-heavy method |
| Giant building | An oversized component: large and referenced from many other modules |
| "Fewer roads" | The modifiability tactic *restrict dependencies* (Bass, Clements & Kazman) |
| Measuring | Stages 1–5: git history, tree-sitter parse, dependency model, detectors, ranking. No AI, byte-identical runs |
| Wise owl | The LLM judge: one evidence packet per top finding, strict JSON, validated |
| Pointing at the brick | Every claim cites file and lines at the pinned commit; answers citing anything else are rejected |
| Two photos | The `pre_ai` snapshot (last commit before March 2025) and today's `head` |
| Robot helpers | AI coding tools. We compare before and after the cutoff; we do **not** claim to detect AI-written code |

## Likely questions (20 seconds each, then stop)

**"Isn't the story too simple?"** The story is for the problem. The tool isn't simple: resolved references at 99.8%, repo-relative percentiles, byte-identical output, and an LLM that is validated against its own citations. Happy to show any of it.

**"Why not just give all the code to an LLM?"** It can't be checked and it isn't stable. Our facts are measured the same way every time; the LLM only explains five findings, with the evidence, and can't add or re-rank anything.

**"Did the robots make it worse?"** We don't know who wrote each line, and we don't pretend to. We show what changed since March 2025, per 1,000 lines, and classify each change as better, worse or neutral.

**"Why do some explanations say 'insufficient evidence'?"** On purpose. If the code shown doesn't prove a claim, the owl has to say so and tell you what to look at, not guess.

**"How do you pick the five?"** Broken documented rules first, then the average of two percentiles within the repo: how often it changes and how much depends on it. At most two from the same neighbourhood.

**"What does it cost to run?"** Seconds for the measuring, about half a cent of LLM per repo, and every call is in the AI ledger.

Numbers and sources: see the table at the end of `README.md`. The other deck (`deck.html`) is the technical version; keep it open in a third tab in case the jury wants the details.
