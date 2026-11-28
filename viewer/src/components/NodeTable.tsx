import { ArrowDown, ArrowUp } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import type { Node } from "../types/analysis";

type Key =
  | "name"
  | "lines"
  | "classes"
  | "methods"
  | "commits"
  | "authors"
  | "max_branches";
const COLUMNS: [Key, string][] = [
  ["name", "Name"],
  ["lines", "Lines"],
  ["classes", "Classes"],
  ["commits", "Commits"],
  ["authors", "Authors"],
  ["max_branches", "Max branches"],
];

const value = (n: Node, k: Key) => (k === "name" ? n.name : n.metrics[k]);

/** Sortable table of nodes; every name links to its explore page. */
export function NodeTable({
  nodes,
  href,
  caption,
}: {
  nodes: Node[];
  href: (n: Node) => string;
  caption: string;
}) {
  const [sort, setSort] = useState<{ key: Key; desc: boolean }>({
    key: "lines",
    desc: true,
  });
  const rows = useMemo(() => {
    const dir = sort.desc ? -1 : 1;
    return [...nodes].sort((a, b) => {
      const x = value(a, sort.key);
      const y = value(b, sort.key);
      const cmp =
        typeof x === "string"
          ? x.localeCompare(y as string)
          : x - (y as number);
      return cmp * dir || a.id.localeCompare(b.id);
    });
  }, [nodes, sort]);

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="sticky top-0 bg-surface">
          <tr>
            {COLUMNS.map(([key, label]) => {
              const active = sort.key === key;
              const Icon = sort.desc ? ArrowDown : ArrowUp;
              const numeric = key !== "name";
              return (
                <th
                  key={key}
                  scope="col"
                  aria-sort={
                    active ? (sort.desc ? "descending" : "ascending") : "none"
                  }
                  className={`px-4 py-2 text-xs font-medium whitespace-nowrap text-text-2 ${numeric ? "text-right" : "text-left"}`}
                >
                  <button
                    type="button"
                    onClick={() =>
                      setSort({ key, desc: active ? !sort.desc : numeric })
                    }
                    className="inline-flex cursor-pointer items-center gap-1 hover:text-text"
                  >
                    {label}
                    {active && <Icon aria-hidden="true" className="size-3.5" />}
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((n) => (
            <tr
              key={n.id}
              className="border-t border-border hover:bg-surface-2"
            >
              <td className="px-4 py-2">
                <Link to={href(n)} className="break-all">
                  {n.name}
                </Link>
              </td>
              {COLUMNS.slice(1).map(([key]) => (
                <td
                  key={key}
                  className="px-4 py-2 text-right font-mono text-xs"
                >
                  {n.metrics[key as Exclude<Key, "name">].toLocaleString(
                    "en-US",
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && (
        <p className="px-4 py-3 text-text-2">Nothing here.</p>
      )}
    </div>
  );
}
