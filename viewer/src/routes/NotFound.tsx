import { isRouteErrorResponse, Link, useRouteError } from "react-router";
import { EmptyState } from "../components/states";

export function NotFound() {
  return (
    <EmptyState title="This page does not exist">
      <p>
        The link may be from an older version of DriftGuard.{" "}
        <Link to="/">Go to the repositories</Link>.
      </p>
    </EmptyState>
  );
}

/** Shown when a route throws while rendering. */
export function RouteError() {
  const error = useRouteError();
  const message = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : error instanceof Error
      ? error.message
      : "Unknown error";
  return (
    <main id="main" className="p-6">
      <div
        role="alert"
        className="grid gap-2 rounded-card border border-border bg-surface p-4"
      >
        <p className="font-semibold">
          Something went wrong while showing this page.
        </p>
        <p className="font-mono text-xs text-text-2">{message}</p>
        <p>
          <Link to="/">Back to the repositories</Link>
        </p>
      </div>
    </main>
  );
}
