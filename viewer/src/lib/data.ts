/**
 * Data access: `/data/index.json` and `/data/<repo>/<sha>/analysis.json`.
 * Each resource is fetched once per page load and shared between components.
 */
import { useCallback, useEffect, useState } from "react";
import type { Analysis, ReferenceTable } from "../types/analysis";
import type { SnapshotMatch } from "./drift";
import type { DriftFile } from "./drift-file";
import type { ResultsIndex } from "./index-types";

export class DataError extends Error {
  readonly status: number | null;
  constructor(message: string, status: number | null) {
    super(message);
    this.name = "DataError";
    this.status = status;
  }
}

const cache = new Map<string, Promise<unknown>>();

/** Tests only: forget every loaded resource. */
export function clearDataCache(): void {
  cache.clear();
}

async function getJson<T>(url: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url);
  } catch {
    throw new DataError("The data server could not be reached.", null);
  }
  if (!response.ok) {
    throw new DataError(
      response.status === 404
        ? "This result does not exist."
        : `The data server answered ${response.status}.`,
      response.status,
    );
  }
  return (await response.json()) as T;
}

function load<T>(url: string, fresh = false): Promise<T> {
  if (fresh) cache.delete(url);
  let hit = cache.get(url) as Promise<T> | undefined;
  if (!hit) {
    hit = getJson<T>(url);
    hit.catch(() => cache.delete(url)); // failed loads are retried, not cached
    cache.set(url, hit);
  }
  return hit;
}

export const indexUrl = "/data/index.json";
export const analysisUrl = (repo: string, sha: string) =>
  `/data/${encodeURIComponent(repo)}/${encodeURIComponent(sha)}/analysis.json`;

export type Resource<T> =
  | { status: "loading" }
  | { status: "error"; error: DataError; retry: () => void }
  | { status: "ready"; data: T };

/** Load a JSON resource; `retry` refetches after an error. */
export function useResource<T>(url: string | null): Resource<T> {
  const [state, setState] = useState<{
    url: string | null;
    result: Resource<T>;
  }>({
    url,
    result: { status: "loading" },
  });
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    if (url === null) return;
    let live = true;
    load<T>(url, attempt > 0).then(
      (data) => live && setState({ url, result: { status: "ready", data } }),
      (error: unknown) =>
        live &&
        setState({
          url,
          result: {
            status: "error",
            error:
              error instanceof DataError
                ? error
                : new DataError(String(error), null),
            retry,
          },
        }),
    );
    return () => {
      live = false;
    };
  }, [url, attempt, retry]);

  return state.url === url ? state.result : { status: "loading" };
}

export const useIndex = () => useResource<ResultsIndex>(indexUrl);
export const useAnalysis = (repo: string, sha: string | null) =>
  useResource<Analysis>(sha === null ? null : analysisUrl(repo, sha));

export const useCycleReferences = (repo: string, sha: string | null) =>
  useResource<ReferenceTable>(
    sha === null
      ? null
      : `/data/${encodeURIComponent(repo)}/${encodeURIComponent(sha)}/cycle-evidence.json`,
  );

export const matchUrl = (repo: string, sha: string, oldSha: string) =>
  `/data/${encodeURIComponent(repo)}/${encodeURIComponent(sha)}/match-${encodeURIComponent(oldSha)}.json`;
export const useMatch = (
  repo: string,
  sha: string | null,
  oldSha: string | null,
) =>
  useResource<SnapshotMatch>(
    sha === null || oldSha === null ? null : matchUrl(repo, sha, oldSha),
  );

export const driftUrl = (repo: string, sha: string, oldSha: string) =>
  `/data/${encodeURIComponent(repo)}/${encodeURIComponent(sha)}/drift-${encodeURIComponent(oldSha)}.json`;
export const useDriftFile = (
  repo: string,
  sha: string | null,
  oldSha: string | null,
) =>
  useResource<DriftFile>(
    sha === null || oldSha === null ? null : driftUrl(repo, sha, oldSha),
  );

export type SourceExcerpt = { start: number; total: number; lines: string[] };
export const sourceUrl = (
  repo: string,
  sha: string,
  file: string,
  from: number,
  to: number,
) =>
  `/data/${encodeURIComponent(repo)}/${encodeURIComponent(sha)}/source?path=${encodeURIComponent(file)}&from=${from}&to=${to}`;
export const useSource = (
  repo: string,
  sha: string,
  file: string | null,
  from: number,
  to: number,
) =>
  useResource<SourceExcerpt>(
    file === null ? null : sourceUrl(repo, sha, file, from, to),
  );
