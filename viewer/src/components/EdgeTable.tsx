import { ArrowDown, ArrowUp, X } from "lucide-react";
import { useMemo, useState } from "react";
import type { Edge, Node } from "../types/analysis";
import { Button } from "./ui/button";

type SortKey = "src" | "dst" | "source_files" | "references";

/** The map's list twin (DESIGN.md §7): every arrow, sortable, same selection. */
export function EdgeTable({
  edges,
  byId,
  selected,
  onClear,
  issueEdges,
}: {
  edges: Edge[];
  byId: Map<string, Node>;
  selected: string | null;
  onClear: () => void;
  issueEdges?: ReadonlySet<string>;
}) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({
    key: "source_files",
    desc: true,
  });
  const name = (id: string) => byId.get(id)?.name ?? id;
  const rows = useMemo(() => {
    const list = selected
      ? edges.filter((e) => e.src === selected || e.dst === selected)
      : edges;
    const dir = sort.desc ? -1 : 1;
    return [...list].sort((a, b) => {
      const k = sort.key;
      const cmp =
        k === "src" || k === "dst"
          ? (byId.get(a[k])?.name ?? a[k]).localeCompare(
              byId.get(b[k])?.name ?? b[k],
            )
          : a[k] - b[k];
      return cmp * dir || a.id.localeCompare(b.id);
    });
  }, [edges, selected, sort, byId]);

  const header = (key: SortKey, label: string, numeric = false) => {
    const active = sort.key === key;
    const Icon = sort.desc ? ArrowDown : ArrowUp;
    return (
      <th
        scope="col"
        aria-sort={active ? (sort.desc ? "descending" : "ascending") : "none"}
        className={`px-4 py-2 text-xs font-medium whitespace-nowrap text-text-2 ${numeric ? "text-right" : "text-left"}`}
      >
        <button
          type="button"
          onClick={() => setSort({ key, desc: active ? !sort.desc : numeric })}
          className="inline-flex cursor-pointer items-center gap-1 hover:text-text"
        >
          {label}
          {active && <Icon aria-hidden="true" className="size-3.5" />}
        </button>
      </th>
    );
  };

  return (
    <div>
      {selected && (
        <div className="flex items-center gap-3 border-b border-border px-4 py-2 text-xs text-text-2">
          <span>
            Showing the {rows.length} arrows of{" "}
            <span className="font-semibold text-text">{name(selected)}</span>
          </span>
          <Button
            variant="ghost"
            className="ml-auto min-h-6 px-2 text-xs"
            onClick={onClear}
          >
            <X aria-hidden="true" />
            Show all
          </Button>
        </div>
      )}
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">
          Dependencies between module groups
        </caption>
        <thead className="sticky top-0 bg-surface">
          <tr>
            {header("src", "From")}
            {header("dst", "Uses")}
            {header("source_files", "Source files", true)}
            {header("references", "References", true)}
          </tr>
        </thead>
        <tbody>
          {rows.map((e) => (
            <tr
              key={e.id}
              className="border-t border-border hover:bg-surface-2"
            >
              <td className="px-4 py-2">
                {name(e.src)}
                {issueEdges?.has(e.id) && (
                  <span className="ml-2 text-xs font-semibold text-erosion">
                    Selected issue
                  </span>
                )}
              </td>
              <td className="px-4 py-2">{name(e.dst)}</td>
              <td className="px-4 py-2 text-right font-mono text-xs">
                {e.source_files.toLocaleString("en-US")}
              </td>
              <td className="px-4 py-2 text-right font-mono text-xs">
                {e.references.toLocaleString("en-US")}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && (
        <p className="px-4 py-3 text-text-2">
          This group has no dependencies on other groups.
        </p>
      )}
    </div>
  );
}
