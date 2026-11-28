import { Fragment } from "react";
import { citationLabel, sourceLink, type Citation } from "../lib/citations";
import type { Analysis } from "../types/analysis";

export function CitationLinks({
  meta,
  spans,
  onSelect,
  fallback,
  short = false,
}: {
  meta: Analysis["meta"];
  spans: Citation[];
  onSelect?: (span: Citation) => void;
  fallback?: string;
  short?: boolean;
}) {
  if (!spans.length) return null;
  return (
    <>
      {" ("}
      {spans.map((span, index) => {
        const fullLabel = citationLabel(span);
        const file = span.file.split("/").at(-1) ?? span.file;
        const label = short ? citationLabel({ ...span, file }) : fullLabel;
        const href = onSelect
          ? "#evidence-title"
          : (sourceLink(meta, span) ?? fallback);
        return (
          <Fragment key={fullLabel}>
            {index > 0 && ", "}
            {href ? (
              <a
                href={href}
                onClick={() => onSelect?.(span)}
                title={short ? fullLabel : undefined}
              >
                {label}
              </a>
            ) : (
              label
            )}
          </Fragment>
        );
      })}
      {")"}
    </>
  );
}
