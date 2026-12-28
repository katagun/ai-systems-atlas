---
name: ai-systems-atlas
description: Find, compare, or cite reviewed systems, models, inference services, runtimes, specifications, agent packs, labs, and robots in the AI Systems Atlas. Use for Atlas classifications, scores, and evidence or for attributed models.dev discovery metadata.
---

# AI Systems Atlas

Use reviewed Atlas records for conclusions, their evidence for individual claims, and `verified_at` for the review date. Under [ADR 058](../../docs/adr/058-autonomous-catalog-review.md), automation reviews each record and checks its conclusions again against the evidence. Read the disclosure on the record to identify the process used for that review. Older disclosures describe earlier reviews. The separate models.dev snapshot supplies attributed discovery metadata.

## Fetch the right file for the question

| Question | Fetch |
|---|---|
| Agent, memory, or assistant systems | `projects.json` |
| Protocols, metadata schemas, instruction conventions (AGENTS.md, CLAUDE.md, Agent Skills, ...), capability or package formats | `specifications.json` |
| Managed inference APIs and hosting platforms | `inference-services.json` |
| Self-hosted inference runtimes (Ollama, vLLM, LM Studio, ...) | `local-runtimes.json` |
| Skills bundles, plugins, process kits, vault bundles, and plugin marketplaces a host agent installs (unscored); scored systems that install as packs are in `projects.json` with `deployment` containing `host_pack` | `packs.json` |
| AI robots — humanoids, quadrupeds, arms, mobile manipulators — whose makers name a learned model or document a way to run your own (unscored; a named model is the maker's claim) | `robots.json` |
| Every provider-independent record present in models.dev | `models-dev.json` |
| Atlas-reviewed model releases, including generative media, embedding, reranking, and judgment models | `models.json` |
| Unscored organizations admitted through a reviewed release, system, robot, or first-party frontier-model announcement | `labs.json` |
| Enum meanings, license identifiers, score-profile definitions | `taxonomy.json` |
| Scoped license evidence for systems, keyed by `project_id` | `license-evidence.json` |
| Why something was reviewed and not included | `exclusions.json` |

Fetch the public JSON at `https://peacefulcoexistance.com/<file>` without an account or API key. For tabular queries, start with [records.csv](https://peacefulcoexistance.com/analysis/records.csv) and its [data dictionary](https://peacefulcoexistance.com/analysis/data_dictionary.csv).

## Vocabulary you need to filter correctly

- `system_family`: one of `memory_system`, `agent_system`, `assistant_system`. A project's `primary_role` is only meaningful within its own family.
- `score_profile`: compare `score.overall` only within the same profile. Models use `model_access` to evaluate access and deployability. Specifications, packs, labs, robots, and imported models.dev rows are unscored.
- `status`: `active`, `archived`, `superseded`, or `removed`. Default to `active` unless the user asks about history; a `superseded` record's `superseded_by` names its successor, whose record still exists.
- Licenses and source model never gate inclusion here — a project can be proprietary and still be reviewed. Don't infer permissiveness, quality, or popularity from a record's mere presence in the catalog.

## Full schema

See [reference.md](reference.md) in this skill for the field-by-field shape of every published file. Load it only when you need a field this summary doesn't name.
