# Specification curation

Use this guide for protocols, metadata schemas, instruction conventions, capability formats, and plugin package formats. Operational systems follow [`CURATION.md`](CURATION.md); the two collections share license and evidence rigor but not schema or scores.

## Inclusion boundary

Add an artifact to `directory/specifications.json` when it defines a reusable contract at a meaningful boundary between agents, tools, clients, users, repositories, or extension packages. Require:

1. an authoritative specification or product document;
2. a distinct interoperability question not already answered by another record;
3. enough normative detail for an independent implementation or, for a vendor convention, precise documented behavior;
4. reviewed license evidence, including `LicenseRef-Unclear` when no standalone format license can be established; and
5. a concise statement of what the artifact does and does not standardize.

Do not add a general transport, serialization format, or API description language solely because an agent uses it. Do not list a product feature with no reusable contract. Vendor-specific conventions may be included when users must understand them, but label them `vendor_specific` rather than implying open governance.

A skills bundle, plugin, or marketplace is an instance of a format, not a format; it belongs in the Agent packs collection ([`PACKS.md`](PACKS.md)).

For instruction conventions, curate the current primary format rather than every compatibility filename. Record legacy paths in the current convention when the same steward and product still interpret them. Keep similarly named products separate when discovery, precedence, or activation semantics differ. Examples include `.cursor/rules/*.mdc` as Cursor's current format and legacy Windsurf paths as compatibility behavior under Devin Desktop Rules.

## Classification order

Choose one artifact type:

- `protocol`: machine-readable interaction between independent components;
- `metadata_schema`: a versioned vocabulary for describing discoverable identity, capability, domain, locator, or module metadata;
- `instruction_convention`: a named file and discovery convention for project guidance;
- `capability_format`: a reusable capability bundle with instructions and optional resources;
- `package_format`: a larger distributable extension bundle.

Then choose the single integration scope that best answers “what boundary does this contract connect?” Finally assign status: `published`, `evolving`, `vendor_specific`, or `superseded`. Status describes the artifact's publication posture, not popularity or implementation quality.

## Evidence workflow

1. Read the current authoritative specification or product documentation.
2. Pin the reviewed Git blob for normative text when a public repository exists; also retain the current official web URL.
3. Inspect license files and path-specific terms. Record every material code or content license with scope.
4. Write `standardizes` and `does_not_standardize` before adding relationships; this prevents adjacent protocols from being collapsed into one category.
5. Relate records only when the relationship aids navigation. A relationship is not a compatibility claim.
6. [Double-check](RUNBOOKS.md#autonomous-editorial-review) the contract boundary, scoped terms and relationships against the normative text. Regenerate the catalog and run validation, all tests and the specification browser checks in [`WEB.md`](WEB.md).

Specifications are never scored, sorted by popularity, or assigned a system family. Star counts are descriptive live metadata on cards for records with a repository, refreshed from GitHub alongside systems and runtimes; they never enter a score, and the scope has no stars sort: it is alphabetical while browsing, and a search orders its results by match ([ADR 040](adr/040-search-orders-by-match-never-by-score.md)). See [ADR 008](adr/008-specifications-are-unscored-artifacts.md).

## Current coverage

The catalog covers tool and context integration, agent interaction, user interfaces, editor clients, web-page tools, identity and discovery, agent transactions, capability and plugin packaging, plus a bounded set of repository-instruction conventions. OASF is classified as a metadata schema rather than a wire protocol. WebMCP is an evolving Community Group Report, not labeled a W3C Standard. AP2, UCP, and Commerce ACP remain separate because authorization evidence, cross-platform commerce, and agent-to-seller checkout answer different integration questions. The two ACP records use distinct display names: ACP for Agent Client Protocol and Commerce ACP for Agentic Commerce Protocol. Agent Plugins and Claude Code Plugins are both plugin package formats and both remain: Agent Plugins is a portable contract whose version 1 component types are only skills and MCP servers, leaving commands, agents, and hooks to namespaced client extensions, while Claude Code Plugins defines those components itself and adds marketplace distribution. Claude Code does not appear among the portable format's documented compatible clients, so the two records answer different integration questions rather than describing one format twice.

Instruction-convention coverage includes AGENTS.md, CLAUDE.md, GitHub Copilot repository instructions, GEMINI.md, Cline, Cursor, Continue, Roo Code, and Devin Desktop rules. This is representative coverage, not a claim that every agent-specific settings file is reusable. Remaining high-value research gaps include cross-protocol authentication and authorization profiles, workflow-state exchange beyond task messaging, and protocol conformance or implementation evidence. Use [`COVERAGE.md`](COVERAGE.md) and [`BACKLOG.md`](../BACKLOG.md) for the next bounded pass.
