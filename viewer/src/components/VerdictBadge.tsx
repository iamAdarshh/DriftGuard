import { CircleAlert, CircleCheck, CircleMinus } from "lucide-react";
import { DIMENSION_NAMES, type SnapshotVerdict } from "../lib/index-types";
import { cn } from "../lib/utils";

/* Drift verdict per dimension (D6), never colour alone: icon + label (DESIGN.md §7). */

const LOOK = {
  better: {
    label: "Better",
    icon: CircleCheck,
    tone: "bg-healthy-soft text-healthy",
  },
  worse: {
    label: "Worse",
    icon: CircleAlert,
    tone: "bg-erosion-soft text-erosion",
  },
  mixed: {
    label: "Mixed",
    icon: CircleMinus,
    tone: "bg-neutral-soft text-neutral",
  },
  unchanged: {
    label: "Unchanged",
    icon: CircleMinus,
    tone: "bg-neutral-soft text-neutral",
  },
} as const;

export function VerdictBadge({
  verdict,
  className,
}: {
  verdict: SnapshotVerdict["verdict"];
  className?: string;
}) {
  const { label, icon: Icon, tone } = LOOK[verdict];
  return (
    <span
      className={cn(
        "inline-flex h-5.5 items-center gap-1 rounded px-2 text-xs font-semibold whitespace-nowrap",
        tone,
        className,
      )}
    >
      <Icon aria-hidden="true" className="size-3.5" />
      {label}
    </span>
  );
}

/** "Structure [Unchanged]  Change risk [Worse]" */
export function VerdictPair({ verdicts }: { verdicts: SnapshotVerdict[] }) {
  return (
    <span className="grid gap-1">
      {verdicts.map((v) => (
        <span
          key={v.dimension}
          className="flex items-center justify-between gap-3"
        >
          <span className="text-sm">{DIMENSION_NAMES[v.dimension]}</span>
          <VerdictBadge verdict={v.verdict} />
        </span>
      ))}
    </span>
  );
}
