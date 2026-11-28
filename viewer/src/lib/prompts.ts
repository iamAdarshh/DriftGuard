export const PROMPT_LABELS = {
  explain: "Explain this",
  inspect: "What should I check first?",
  fix: "Suggest a fix",
  issue: "Issue",
  "issue-fix": "Issue and suggested fix",
} as const;

export type Mode = keyof typeof PROMPT_LABELS;
