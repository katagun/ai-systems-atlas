# ADR 058: Autonomous catalog review

**Status** Accepted 2026-12-28 at the owner's direction. Supersedes [ADR 055](055-automation-authors-reviewed-records-with-disclosure.md) for new reviews.

## Decision

Automation owns the entire editorial workflow for all Atlas collections, including evidence, inclusion, rejection, classifications, licenses, scores, trust, safety statements, incident resolution and dates. It performs a second review of **every decision**. No owner sample, sign-off or request for routine feedback is required. This applies to direct edits and promotions alike. Prior disclosures stay with historical reviews until the record receives a new review.

Discovery, source imports, signal assessment and triage still produce metadata or proposals within their existing write limits. A separate review decides what the catalog publishes. Keep the collection gates, permissions for fetching evidence, authoritative source requirements, two-fetch checks, immutable pins and test thresholds. The existing rules for terms, model declarations and preservation of open incidents still apply.

## Review procedure

1. Establish scope, developer identity and release boundaries from the publisher. Check existing records, aliases and exclusions. Apply the full collection runbook. Keep attributed inventory facts separate from editorial conclusions.
2. Start a fresh pass from primary evidence. Reopen the sources and try to disprove the proposed decision. Check the strongest plausible alternative, including a duplicate, mismatched artifact, missing terms, contradictory dates or unsupported capabilities. Recompute applicable scores and verify joins, flags and disclosure. A separate reviewer can do this, or the original automation can return to the evidence independently.
3. Correct errors, repeat the affected checks and record the result. If evidence remains insufficient, keep the candidate pending or record a supported hold with the missing evidence and a condition for reconsideration. Preserve unresolved incidents, reviewed classifications and dates. Continue other work without asking the owner to arbitrate.
4. For every new or re-reviewed record, include this sentence in `description`, or in `reason` for exclusions and dispositions. Replace a superseded disclosure only after completing the new review.

   > Reviewed and double-checked by automation under ADR 058. Verify against the cited evidence.

5. Create and verify the report below. Run regeneration, local checks and applicable browser checks per [AGENTS.md](../../AGENTS.md). In the PR, link the report and summarize material corrections, remaining holds and checks actually run. Resolve test failures. Merge only after CI passes on the reviewed head and repository requirements are met.

## Review reports

Run these commands from the repository root against the current base branch. Use one new report per PR with a unique name of lowercase letters, digits and hyphens.

```sh
uv run python scripts/check_catalog_review.py --base origin/main --init 2026-12-28-models
# Complete the challenge and outcome for each decision.
uv run python scripts/check_catalog_review.py --base origin/main
```

Commit the new `reviews/catalog/<batch>.json` alongside the changes. Each row binds a record identifier and a digest of its before and after values to two findings. In `challenge`, state the strongest concrete objection. In `outcome`, identify the evidence that resolves it and any correction or remaining uncertainty. Keep the notes specific to the decision. Do not include secrets, private deliberation or copies of source pages. After changes, rerun `--init` on the same batch. It preserves unchanged findings and clears obsolete ones for a fresh pass. Prior merged reports are historical and remain unchanged.

The PR check compares the proposed tree against its actual base. It covers additions, changes and removals in the eight reviewed collections, exclusions and model dispositions. It includes a project's separate license evidence and closure of a license incident. Scheduled metadata, new alerts and proposal queues do not require editorial reports. Reports remain outside the published data. CI verifies coverage, disclosure and freshness. The reviewer remains responsible for checking the substance of each finding against evidence.
