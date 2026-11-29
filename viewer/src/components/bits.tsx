import { Check, CircleCheck, Copy, MessageSquareText, Minus, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { copyLink } from "../lib/route";
import { DIM, verdictOf } from "../lib/format";
import type { Dimension, Group, Repo, VerdictWord } from "../lib/types";

export function Verdict({ v, dim, bare }: { v: VerdictWord; dim: Dimension; bare?: boolean }) {
  const Icon = v === "worse" ? TriangleAlert : v === "better" ? CircleCheck : Minus;
  return (
    <span className={`verdict ${v}`}>
      <Icon size={14} aria-hidden="true" />
      {bare ? (
        <>
          <span className="sr-only">{DIM[dim]}: </span>
          {v[0].toUpperCase() + v.slice(1)}
        </>
      ) : (
        `${DIM[dim]}: ${v}`
      )}
    </span>
  );
}

/** Both drift verdicts side by side, as v1 shows them. */
export function VerdictPair({ r }: { r: Repo }) {
  return (
    <span className="vpair">
      <Verdict v={verdictOf(r, "structure")} dim="structure" />
      <Verdict v={verdictOf(r, "change_risk")} dim="change_risk" />
    </span>
  );
}

/** Where LLM output will land. Labelled, never mistaken for a measurement. */
export function Placeholder({ title, body, lines = 3 }: { title: string; body: string; lines?: number }) {
  return (
    <div className="ph" role="note">
      <div className="ph-h">
        <MessageSquareText size={15} aria-hidden="true" />
        {title}
      </div>
      <p>{body}</p>
      <div className="bars" aria-hidden="true">
        {Array.from({ length: lines }, (_, i) => (
          <i key={i} style={{ width: `${[92, 78, 60, 85][i % 4]}%` }} />
        ))}
      </div>
    </div>
  );
}

export function Unit({ g, small }: { g: Group; small?: boolean }) {
  return (
    <span className={`unit ${small ? "sm" : ""}`} style={{ background: g.tint }} aria-hidden="true">
      {g.code}
    </span>
  );
}

/** Copy link, with the result shown on the button itself for a moment; the toast announces it too. */
export function CopyLinkButton() {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1600);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <button className={`btn copy-btn ${done ? "done" : ""}`} onClick={() => void copyLink().then(setDone)}>
      {done ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      {done ? "Copied" : "Copy link"}
    </button>
  );
}
