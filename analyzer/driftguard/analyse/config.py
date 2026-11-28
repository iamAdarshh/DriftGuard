"""Frozen, repository-relative detector eligibility cutoffs."""

# Top decile, using the midrank convention in ranking.percentile_ranks.
OVERSIZED_MIN_PERCENTILE = 0.9
HOTSPOT_MIN_PERCENTILE = 0.9

# Small, fixed set of pinned repository documents used as rule witnesses.
RULE_DOCUMENT_PATHS = frozenset(
    {
        "AGENTS.md",
        "CLAUDE.md",
        "documentation/docs/developer/guidelines/server-development.mdx",
        "documentation/docs/developer/guidelines/caching.mdx",
        "docs/server-guidelines.md",
    }
)
