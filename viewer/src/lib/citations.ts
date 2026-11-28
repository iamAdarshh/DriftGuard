import type { Analysis, Finding } from "../types/analysis";

export type Citation = Finding["evidence"][number];

export function citationLabel(span: Citation): string {
  return span.start_line === span.end_line
    ? `${span.file}, line ${span.start_line}`
    : `${span.file}, lines ${span.start_line}–${span.end_line}`;
}

export function sourceLink(
  meta: Analysis["meta"],
  span: Citation,
): string | null {
  if (!meta.url.startsWith("https://")) return null;
  const path = span.file.split("/").map(encodeURIComponent).join("/");
  return `${meta.url}/blob/${meta.sha}/${path}#L${span.start_line}-L${span.end_line}`;
}

export function judgementCitations(finding: {
  evidence: readonly Citation[];
  judgement?: Pick<NonNullable<Finding["judgement"]>, "evidence_ids"> | null;
}): Citation[] {
  return [...new Set(finding.judgement?.evidence_ids ?? [])].flatMap((id) => {
    const match = /^span:(.+):(\d+)-(\d+)$/.exec(id);
    if (!match) return [];
    const [, file, start, end] = match;
    const start_line = Number(start);
    const end_line = Number(end);
    if (
      !Number.isSafeInteger(start_line) ||
      !Number.isSafeInteger(end_line) ||
      start_line < 1 ||
      end_line < start_line ||
      !finding.evidence.some(
        (span) =>
          span.file === file &&
          span.start_line <= end_line &&
          span.end_line >= start_line,
      )
    )
      return [];
    return [{ file, start_line, end_line }];
  });
}
