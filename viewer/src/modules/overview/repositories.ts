import type { Analysis } from "../../types/analysis";

type AnalysisLoader = () => Promise<Analysis>;

const resultFiles = import.meta.glob<Analysis>(
  "../../../../results/*/*/analysis.json",
  { import: "default" },
);

export interface RepositoryResult {
  id: string;
  load: AnalysisLoader;
}

const snapshots = new Map<string, AnalysisLoader[]>();
for (const [filePath, load] of Object.entries(resultFiles)) {
  const id = filePath.split("/").at(-3) ?? filePath;
  snapshots.set(id, [...(snapshots.get(id) ?? []), load]);
}

export const repositories: RepositoryResult[] = [...snapshots]
  .map(([id, loaders]) => ({
    id,
    load: async () => {
      const analyses = await Promise.all(loaders.map((load) => load()));
      return analyses.sort(
        (a, b) =>
          Number(b.meta.snapshot === "head") -
            Number(a.meta.snapshot === "head") ||
          b.meta.committed_at.localeCompare(a.meta.committed_at) ||
          a.meta.sha.localeCompare(b.meta.sha),
      )[0];
    },
  }))
  .sort((a, b) => a.id.localeCompare(b.id));
