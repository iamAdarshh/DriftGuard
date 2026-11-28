import { useEffect, useMemo, useRef, useState } from "react";
import { Command, Search } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router";

function pageActions(base: string, snapshot: string) { return [
  {
    label: "Go to overview",
    detail: "Open the repository overview",
    href: `${base}${snapshot}`,
  },
  {
    label: "View repository graph",
    detail: "Jump to the module map",
    href: `${base}${snapshot}#repository-graph`,
  },
  {
    label: "View code health",
    detail: "Jump to verdicts and stability",
    href: `${base}${snapshot}#code-health`,
  },
  { label: "Read report", detail: "Findings, evidence and AI ledger", href: `${base}/report${snapshot}` },
  { label: "View drift", detail: "Changes since March 2025", href: `${base}/drift` },
] as const; }

function CommandPalette({ repoId }: { repoId?: string }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const base = repoId ? `/${encodeURIComponent(repoId)}` : "/overview";
  const snapshot = params.get("snapshot") === "pre_ai" ? "?snapshot=pre_ai" : "";
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const matches = useMemo(
    () =>
      pageActions(base, snapshot).filter((action) =>
        `${action.label} ${action.detail}`
          .toLowerCase()
          .includes(query.toLowerCase()),
      ),
    [query, base, snapshot],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((value) => !value);
      } else if (event.key === "Escape") {
        setOpen(false);
        setQuery("");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  const run = (href: string) => {
    setOpen(false);
    navigate(href);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setQuery("");
          setOpen(true);
        }}
        aria-label="Open command palette"
        className="ml-auto mb-5 inline-flex items-center gap-2 rounded-lg border border-[#d8dce5] bg-white px-3 py-2 text-sm font-medium text-[#5f6679] hover:bg-[#f7f6fb] focus-visible:outline-2 focus-visible:outline-[#7052e8]"
      >
        <Search size={16} aria-hidden="true" /> Search{" "}
        <kbd className="rounded border px-1.5 py-0.5 text-xs">⌘K</kbd>
      </button>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 px-4 pt-[15vh]"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setOpen(false);
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label="Command palette"
            className="w-full max-w-xl overflow-hidden rounded-xl border border-[#e4e6ec] bg-white shadow-2xl"
          >
            <div className="flex items-center gap-3 border-b px-4">
              <Command
                size={18}
                className="text-[#777e91]"
                aria-hidden="true"
              />
              <input
                ref={inputRef}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setActive(0);
                }}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    setActive((index) =>
                      Math.min(index + 1, matches.length - 1),
                    );
                  }
                  if (event.key === "ArrowUp") {
                    event.preventDefault();
                    setActive((index) => Math.max(index - 1, 0));
                  }
                  if (event.key === "Enter" && matches[active])
                    run(matches[active].href);
                }}
                placeholder="Search pages and actions…"
                aria-label="Search commands"
                className="h-14 flex-1 bg-transparent text-base outline-none placeholder:text-[#9299aa]"
              />
              <kbd className="rounded border px-1.5 py-0.5 text-xs text-[#777e91]">
                ESC
              </kbd>
            </div>
            <div className="p-2" aria-live="polite">
              <p className="px-2 py-1 text-xs font-semibold uppercase tracking-wide text-[#9299aa]">
                Navigation
              </p>
              {matches.length ? (
                matches.map((action, index) => (
                  <button
                    key={action.label}
                    type="button"
                    onClick={() => run(action.href)}
                    onMouseEnter={() => setActive(index)}
                    className={`flex w-full flex-col rounded-lg px-3 py-2 text-left ${active === index ? "bg-[#f1edfb] text-[#34266d]" : "text-[#42485b]"}`}
                  >
                    <span className="font-medium">{action.label}</span>
                    <span className="text-sm text-[#858da0]">
                      {action.detail}
                    </span>
                  </button>
                ))
              ) : (
                <p className="px-3 py-6 text-sm text-[#777e91]">
                  No matching commands. Try “overview” or “graph”.
                </p>
              )}
            </div>
          </section>
        </div>
      )}
    </>
  );
}

export default CommandPalette;
