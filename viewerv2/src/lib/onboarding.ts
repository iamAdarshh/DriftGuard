import type { Repo } from "./types";

export interface Guidance {
  domainNotes: string[];
  suggestedRules: string[];
  reviewFocus: string[];
}

export interface OnboardingRun {
  id: string;
  state: "queued" | "running" | "ready" | "error";
  message?: string;
}

export interface RunResult {
  repo: Repo;
  profile: Guidance;
  message?: string;
}

interface Snapshot {
  id: string;
  sha: string;
}

export function profileKey(repo: Snapshot): string {
  return `${repo.id}:${repo.sha}`;
}

const unavailable = "The customization service is unavailable.";

async function request<T>(path: string, options: RequestInit, timeout = 15000): Promise<T> {
  const deadline = AbortSignal.timeout(timeout);
  const signal = options.signal ? AbortSignal.any([deadline, options.signal]) : deadline;
  let response;
  try {
    response = await fetch(`/api/onboarding${path}`, { ...options, signal, cache: "no-store" });
  } catch {
    throw new Error(deadline.aborted ? "The request timed out. Try again." : unavailable);
  }
  if (!response.headers.get("Content-Type")?.includes("application/json")) throw new Error(unavailable);
  if (!response.ok) {
    const error = (await response.json()) as { message?: string };
    throw new Error(error.message || unavailable);
  }
  return response.json() as Promise<T>;
}

function post(body: object, signal?: AbortSignal): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  };
}

export function draftProfile(repo: Snapshot, context: string, signal: AbortSignal) {
  return request<{ guidance: Guidance }>("/draft", post({ repo: repo.id, sha: repo.sha, context }, signal), 120000);
}

export function startProfileRun(repo: Snapshot, guidance: Guidance) {
  return request<OnboardingRun>("/runs", post({ repo: repo.id, sha: repo.sha, guidance }));
}

export function getProfileRun(id: string, signal: AbortSignal) {
  return request<OnboardingRun>(`/runs/${encodeURIComponent(id)}`, { signal });
}

export function getProfileResult(id: string, signal: AbortSignal) {
  return request<RunResult>(`/runs/${encodeURIComponent(id)}/result`, { signal });
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : unavailable;
}
