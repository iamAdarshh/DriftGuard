import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { PROMPT_LABELS } from "../lib/prompts";
import { judgementRows, type Answer } from "../lib/report-judgements";
import type { Analysis } from "../types/analysis";
import { CitationLinks } from "./CitationLinks";
import { Button } from "./ui/button";

const modes = ["issue", "issue-fix"] as const;
type Mode = (typeof modes)[number];
type Batch = "loading" | Answer[];
type Selection = { repo: string; sha: string; finding_id: string; mode: Mode };

async function getAnswer(
  selection: Selection,
  generate: boolean,
  signal?: AbortSignal,
): Promise<Answer> {
  const url = `/api/explain?${new URLSearchParams(selection)}`;
  const read = async (response: Response): Promise<Answer> => {
    const content = response.headers.get("Content-Type");
    return content?.includes("application/json")
      ? ((await response.json()) as Answer)
      : { state: "unavailable" };
  };
  try {
    let result = await read(
      await (generate
        ? fetch("/api/explain", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(selection),
          })
        : fetch(url, { signal })),
    );
    while (result.state === "pending" && !signal?.aborted) {
      await new Promise((resolve) => window.setTimeout(resolve, 750));
      result = await read(await fetch(url, { signal }));
    }
    return result;
  } catch {
    return { state: "unavailable" };
  }
}

export function ReportJudgements({
  analysis,
  onAnswers,
}: {
  analysis: Analysis;
  onAnswers?: (answers: Answer[] | undefined) => void;
}) {
  const [params, setParams] = useSearchParams();
  const mode = modes.find((item) => item === params.get("judgement"));
  const [batches, setBatches] = useState<Partial<Record<Mode, Batch>>>({});
  const batch = mode ? batches[mode] : undefined;
  const loading = batch === "loading";
  const { repo, sha } = analysis.meta;
  const ranked = useMemo(
    () => analysis.ranking.slice(0, 5),
    [analysis.ranking],
  );
  const rows = judgementRows(
    analysis,
    Array.isArray(batch) ? batch : undefined,
  );
  const failed = rows.filter((row) => row.failed).length;
  const usingSaved = rows.filter((row) => row.failed && row.text).length;

  useEffect(() => {
    if (!mode || batch || ranked.length === 0) return;
    const controller = new AbortController();
    void Promise.all(
      ranked.map((finding_id) =>
        getAnswer({ repo, sha, finding_id, mode }, false, controller.signal),
      ),
    ).then((answers) => {
      if (
        !controller.signal.aborted &&
        answers.some((answer) => answer.state === "ready")
      ) {
        setBatches((current) => ({
          ...current,
          [mode]: current[mode] ?? answers,
        }));
      }
    });
    return () => controller.abort();
  }, [batch, mode, ranked, repo, sha]);

  useEffect(() => {
    onAnswers?.(Array.isArray(batch) ? batch : undefined);
  }, [batch, onAnswers]);

  function generate(next: Mode) {
    setParams(
      (previous) => {
        const nextParams = new URLSearchParams(previous);
        nextParams.set("judgement", next);
        return nextParams;
      },
      { preventScrollReset: true },
    );
    const saved = batches[next];
    if (
      saved === "loading" ||
      saved?.every((answer) => answer.state === "ready")
    )
      return;
    setBatches((current) => ({ ...current, [next]: "loading" }));
    void Promise.all(
      ranked.map((finding_id) =>
        getAnswer({ repo, sha, finding_id, mode: next }, true),
      ),
    ).then((answers) =>
      setBatches((current) => ({ ...current, [next]: answers })),
    );
  }

  if (!rows.length) return null;

  return (
    <section
      aria-labelledby="report-judgements"
      className="min-w-0 rounded-card border border-border bg-surface print:break-inside-avoid"
    >
      <h2
        id="report-judgements"
        className="border-b border-border px-4 py-3 text-base font-semibold"
      >
        LLM judgement
      </h2>
      <ol
        aria-label="Judgements in finding rank order"
        className="list-decimal space-y-2 py-3 pl-9 pr-4 text-sm marker:text-text-2"
      >
        {rows.map((row) => (
          <li key={row.id} className="pl-1 wrap-anywhere">
            {row.text ?? <Link to={row.path}>{row.title}</Link>}
            <CitationLinks
              meta={analysis.meta}
              spans={row.citations}
              fallback={row.path + "#evidence-title"}
              short
            />
            {row.failed && (
              <span className="text-text-2">
                {row.text ? " · Saved judgement" : " · Judgement unavailable"}
              </span>
            )}
            {!row.text && !row.failed && !loading && (
              <span className="text-text-2"> · No saved judgement</span>
            )}
          </li>
        ))}
      </ol>
      <div className="grid gap-2 border-t border-border px-4 py-3 print:hidden">
        <div
          className="flex flex-wrap gap-2"
          role="group"
          aria-label="Generate judgement"
        >
          {modes.map((item) => (
            <Button
              key={item}
              type="button"
              disabled={batches[item] === "loading"}
              aria-pressed={mode === item}
              variant={mode === item ? "primary" : "default"}
              onClick={() => generate(item)}
            >
              Generate judgement · {PROMPT_LABELS[item]}
            </Button>
          ))}
        </div>
        <div role="status" className="text-sm text-text-2">
          {loading
            ? "Generating judgements…"
            : failed > usingSaved
              ? `No judgement available for ${failed - usingSaved} of ${rows.length} findings. Source links are still available.`
              : usingSaved > 0
                ? `Using saved judgements for ${usingSaved} of ${rows.length} findings.`
                : mode &&
                  Array.isArray(batch) &&
                  `Showing ${PROMPT_LABELS[mode].toLowerCase()}.`}
        </div>
      </div>
    </section>
  );
}
