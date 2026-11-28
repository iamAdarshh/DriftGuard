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

export const repositories: RepositoryResult[] = Object.entries(resultFiles)
  .map(([filePath, load]) => ({
    id: filePath.split("/").at(-3) ?? filePath,
    load,
  }))
  .sort((a, b) => a.id.localeCompare(b.id));
