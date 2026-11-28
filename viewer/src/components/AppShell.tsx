import { Moon, Search, Sun } from "lucide-react";
import { KBarProvider, useKBar } from "kbar";
import { Link, Outlet, useMatches } from "react-router";
import { cn } from "../lib/utils";
import { CommandPalette } from "./CommandPalette";
import { useTheme } from "../lib/theme";
import { Button } from "./ui/button";

export type Crumb = { label: string; to?: string };
export type CrumbHandle = {
  crumbs: (params: Record<string, string | undefined>) => Crumb[];
};

function Wordmark() {
  return (
    <Link
      to="/"
      className="flex items-center gap-2 font-bold tracking-tight text-shell-ink no-underline"
    >
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        className="size-5.5 fill-none stroke-current stroke-2"
      >
        <rect x="3" y="3" width="18" height="18" rx="3" />
        <path d="M8 3v18M16 3v18" strokeDasharray="2 2.5" />
        <path d="M8 9h8M16 15H8" />
      </svg>
      <span className="max-sm:sr-only">DriftGuard</span>
    </Link>
  );
}

function Breadcrumbs() {
  const crumbs = useMatches().flatMap((m) => {
    const handle = m.handle as CrumbHandle | undefined;
    return handle ? handle.crumbs(m.params) : [];
  });
  if (crumbs.length === 0) return null;
  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex min-w-0 items-center gap-2 text-shell-muted">
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          return (
            <li
              key={`${c.label}-${i}`}
              // phones keep the parent and the current page on one line
              className={cn(
                "flex min-w-0 items-center gap-2 whitespace-nowrap",
                i < crumbs.length - 2 && "max-sm:hidden",
                last && "truncate",
              )}
            >
              {i > 0 && (
                <span
                  aria-hidden="true"
                  className={cn(
                    "text-shell-muted/60",
                    i === crumbs.length - 2 && "max-sm:hidden",
                  )}
                >
                  /
                </span>
              )}
              {last || !c.to ? (
                <span
                  aria-current={last ? "page" : undefined}
                  className={
                    last ? "truncate font-semibold text-shell-ink" : ""
                  }
                >
                  {c.label}
                </span>
              ) : (
                <Link
                  to={c.to}
                  className="text-shell-muted no-underline hover:text-shell-ink hover:underline"
                >
                  {c.label}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export function AppShell() {
  return (
    <KBarProvider
      options={{
        animations: { enterMs: 120, exitMs: 100 },
        disableScrollbarManagement: true,
      }}
    >
      <Shell />
      <CommandPalette />
    </KBarProvider>
  );
}

function Shell() {
  const { theme, toggle } = useTheme();
  const { query } = useKBar();
  return (
    <>
      <a
        href="#main"
        className="absolute -top-10 left-4 z-50 rounded-control bg-surface px-3 py-2 shadow-2 transition-[top] duration-(--duration-fast) focus:top-2"
      >
        Skip to main content
      </a>
      <header className="sticky top-0 z-10 flex h-14 print:hidden items-center gap-4 bg-shell px-6 text-shell-ink max-sm:px-4 dark:border-b dark:border-border [&_:focus-visible]:outline-shell-ink">
        <Wordmark />
        <Breadcrumbs />
        <span className="flex-1" />
        <Button
          variant="shell"
          className="min-w-60 justify-start max-lg:min-w-0"
          onClick={() => query.toggle()}
          aria-keyshortcuts="Meta+K Control+K"
        >
          <Search aria-hidden="true" />
          <span className="max-lg:sr-only">Jump to module, class, finding</span>
          <kbd className="ml-auto rounded border border-shell-ink/25 px-1 font-mono text-xs max-lg:hidden">
            ⌘K
          </kbd>
        </Button>
        <Button
          variant="shell"
          size="icon"
          onClick={toggle}
          aria-label={
            theme === "dark" ? "Switch to light theme" : "Switch to dark theme"
          }
        >
          {theme === "dark" ? (
            <Sun aria-hidden="true" />
          ) : (
            <Moon aria-hidden="true" />
          )}
        </Button>
      </header>
      <main
        id="main"
        tabIndex={-1}
        className="mx-auto max-w-[1680px] p-6 outline-none max-sm:p-4"
      >
        <Outlet />
      </main>
    </>
  );
}
