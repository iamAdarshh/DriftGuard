import type { SnapshotSummary } from "./index-types";

/** One analysed repository: its current snapshot plus any others (pre_ai). */
export type RepoSummary = {
  repo: string;
  name: string;
  current: SnapshotSummary;
  others: SnapshotSummary[];
  hasPreAi: boolean;
};

const DISPLAY_NAMES: Record<string, string> = {
  artemis: "Artemis",
  keycloak: "Keycloak",
  n8n: "n8n",
  hadoop: "Hadoop",
};

const LANGUAGE_NAMES: Record<string, string> = {
  java: "Java",
  typescript: "TypeScript",
  javascript: "JavaScript",
  vue: "Vue",
};

export const displayName = (repo: string) => DISPLAY_NAMES[repo] ?? repo;
export const languageName = (language: string) =>
  LANGUAGE_NAMES[language] ?? language;

export const totalLines = (s: Pick<SnapshotSummary, "languages">) =>
  s.languages.reduce((sum, l) => sum + l.lines, 0);

/** "Java + TypeScript", largest language first. */
export function languageLabel(s: Pick<SnapshotSummary, "languages">): string {
  return [...s.languages]
    .sort((a, b) => b.lines - a.lines || a.language.localeCompare(b.language))
    .map((l) => languageName(l.language))
    .join(" + ");
}

/**
 * Group snapshots by repository. The current snapshot is `head`; without one,
 * the most recently committed. Repos are sorted by name, so the list is stable.
 */
export function summariseRepos(snapshots: SnapshotSummary[]): RepoSummary[] {
  const byRepo = new Map<string, SnapshotSummary[]>();
  for (const s of snapshots)
    byRepo.set(s.repo, [...(byRepo.get(s.repo) ?? []), s]);
  return [...byRepo.entries()]
    .map(([repo, list]) => {
      const sorted = [...list].sort(
        (a, b) =>
          b.committed_at.localeCompare(a.committed_at) ||
          a.sha.localeCompare(b.sha),
      );
      const current = sorted.find((s) => s.snapshot === "head") ?? sorted[0];
      return {
        repo,
        name: displayName(repo),
        current,
        others: sorted.filter((s) => s !== current),
        hasPreAi: list.some((s) => s.snapshot === "pre_ai"),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}
