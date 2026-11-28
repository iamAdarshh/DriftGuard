import { CircleAlert, Inbox, RotateCw } from "lucide-react";
import type { ReactNode } from "react";
import type { DataError } from "../lib/data";
import { cn } from "../lib/utils";
import { Button } from "./ui/button";

/* Loading, empty and error states shared by every view (DESIGN.md §6). */

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn("animate-pulse rounded-control bg-surface-2", className)}
    />
  );
}

export function Loading({ label, rows = 3 }: { label: string; rows?: number }) {
  return (
    <div role="status" aria-live="polite" className="grid gap-3">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-16" />
      ))}
    </div>
  );
}

export function ErrorState({
  title,
  error,
  retry,
}: {
  title: string;
  error: DataError;
  retry: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex items-start gap-3 rounded-card border border-border bg-surface p-4"
    >
      <CircleAlert
        aria-hidden="true"
        className="mt-0.5 size-5 shrink-0 text-erosion"
      />
      <div className="grid gap-2">
        <p className="font-semibold">{title}</p>
        <p className="text-text-2">{error.message}</p>
        <div>
          <Button onClick={retry}>
            <RotateCw aria-hidden="true" />
            Try again
          </Button>
        </div>
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-start gap-3 rounded-card border border-border bg-surface p-4">
      <Inbox
        aria-hidden="true"
        className="mt-0.5 size-5 shrink-0 text-text-2"
      />
      <div className="grid gap-2">
        <p className="font-semibold">{title}</p>
        <div className="text-text-2">{children}</div>
      </div>
    </div>
  );
}
