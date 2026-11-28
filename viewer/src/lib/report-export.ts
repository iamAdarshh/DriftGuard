import { citationLabel, sourceLink, type Citation } from "./citations";
import type { DriftFile } from "./drift-file";
import { factName, factText, findingUrl, LABELS } from "./findings";
import { DIMENSION_NAMES } from "./index-types";
import { displayName, languageName, totalLines } from "./repos";
import { judgementRows, type Answer } from "./report-judgements";
import { formatPercent } from "./utils";
import type { Analysis, Finding } from "../types/analysis";

const plain = (value: string) =>
  value.replace(/\s+/g, " ").replace(/[\\`*_{}[\]<>|&#]/g, "\\$&");
const link = (label: string, url: string) => `[${plain(label)}](<${url}>)`;

export function downloadReport(
  analysis: Analysis,
  ranked: Finding[],
  answers: Answer[] | undefined,
  drift: DriftFile | undefined,
  ledger: string[],
) {
  const { meta } = analysis;
  const snapshot = meta.snapshot === "pre_ai" ? "?snapshot=pre_ai" : "";
  const absolute = (path: string) => new URL(path, window.location.origin).href;
  const evidenceLink = (span: Citation, path: string) =>
    link(
      citationLabel(span),
      sourceLink(meta, span) ?? absolute(path + "#evidence-title"),
    );
  const judgements = judgementRows(analysis, answers);
  const groups = analysis.nodes.filter((node) => node.level === "group");
  const groupNames = new Map(groups.map(({ id, name }) => [id, name]));
  const markdown = [
    `# ${plain(displayName(meta.repo))} maintainability report`,
    "",
    `Pinned revision ${meta.sha} · ${totalLines(meta).toLocaleString("en-US")} analysed lines`,
    "",
    ...(drift
      ? [
          "## Since March 2025",
          "",
          ...drift.verdicts.map(
            ({ dimension, verdict }) =>
              `- ${DIMENSION_NAMES[dimension]} · ${verdict}`,
          ),
          "",
        ]
      : []),
    "## Fix first",
    "",
    ...ranked.flatMap((finding, index) => {
      const path = findingUrl(meta.repo, finding.id) + snapshot;
      return [
        `### ${index + 1}. ${link(finding.title, absolute(path))}`,
        "",
        LABELS[finding.label],
        "",
        ...finding.facts.map(
          (fact) =>
            `- ${plain(factName(fact.name))} · ${plain(factText(fact))}`,
        ),
        "",
        `First inspection · ${plain(finding.judgement?.first_inspection ?? finding.first_inspection)}`,
        "",
        ...finding.evidence.map((span) => `- ${evidenceLink(span, path)}`),
        "",
      ];
    }),
    ...(ranked.length ? [] : ["No ranked findings for this snapshot.", ""]),
    ...(judgements.length
      ? [
          "## LLM judgement",
          "",
          ...judgements.map((row, index) => {
            const text = row.text
              ? plain(row.text)
              : link(row.title, absolute(row.path));
            const sources = row.citations
              .map((span) => evidenceLink(span, row.path))
              .join(", ");
            const saved = row.failed && row.text ? " · Saved judgement" : "";
            return `${index + 1}. ${text}${sources ? ` (${sources})` : ""}${saved}`;
          }),
          "",
        ]
      : []),
    "## Module map",
    "",
    link(
      "Open the module map",
      absolute(`/${encodeURIComponent(meta.repo)}${snapshot}`),
    ),
    "",
    ...analysis.edges
      .filter((edge) => edge.level === "group")
      .map(
        (edge) =>
          `- ${plain(groupNames.get(edge.src) ?? edge.src)} → ${plain(groupNames.get(edge.dst) ?? edge.dst)} · ${edge.source_files} source files`,
      ),
    "",
    "## Resolver coverage",
    "",
    ...meta.coverage.map(
      (item) =>
        `- ${languageName(item.language)} · ${formatPercent(item.coverage.ratio)} resolution`,
    ),
    "",
    "## Method",
    "",
    `- Tool version ${plain(meta.tool_version)}`,
    ...Object.entries(meta.timings?.stages ?? {}).map(
      ([stage, seconds]) =>
        `- ${plain(stage)} · ${Number(seconds).toFixed(2)} s`,
    ),
    "",
    "## AI usage ledger",
    "",
    ...ledger.map((line) => `- ${plain(line)}`),
    ...(ledger.length ? [] : ["No AI usage recorded."]),
    "",
  ].join("\n");
  const url = URL.createObjectURL(
    new Blob([markdown], { type: "text/markdown;charset=utf-8" }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${meta.repo}-${meta.sha.slice(0, 7)}-report.md`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
