# Directory curation policy

## Scope

The scored catalog covers reviewed operational memory, agent, and assistant systems. A system must be materially relevant to one role in `directory/taxonomy.json`; its source model and licenses describe the system but do not decide inclusion. Protocols, conventions, and packaging formats belong in the separate unscored specification collection described in [`SPECIFICATIONS.md`](SPECIFICATIONS.md). Provider-independent language-model releases belong in the separate Models collection described in [`MODELS.md`](MODELS.md); they never receive a system family or role. The organizations that develop reviewed releases belong in the unscored Labs collection described in [`LABS.md`](LABS.md). Reaching a physical actuator, or being hardware, does not put a system outside the Atlas: [ADR 036](adr/036-the-agent-to-physical-world-boundary-is-in-scope.md) puts AI robots in scope, and [ADR 037](adr/037-robots-are-unscored-records-of-what-a-vendor-documents.md) gives them their own unscored collection, described in [`ROBOTS.md`](ROBOTS.md); a robot never enters `directory/projects.json`; software that controls one is reviewed as a system under [ADR 045](adr/045-robot-software-classifies-by-the-outcome-it-owns.md), and the action-policy model decision in `BACKLOG.md` is still open.

## Inclusion gate

An entry belongs in `directory/projects.json` only when:

1. its operational product or implementation is identifiable from authoritative sources;
2. its family and role are materially relevant;
3. enough implementation or product evidence exists to assess its claimed behavior;
4. authoritative license or terms sources establish a reviewed `source_model` and complete `licenses` list; and
5. its record identifies evidence, research confidence, and verification date.

README badges and GitHub's detected SPDX value help locate evidence but do not replace reviewing license files, component maps, package manifests, or commercial terms. Record every material license from the taxonomy and classify the overall source model. Mixed-open-license, mixed-source, open-core, source-available, proprietary, and unclear systems remain eligible when they pass the operational scope gate. Use `open_core` only when the reusable open code is the operational core; use `mixed_source` when an open wrapper or component depends on a closed operational core or runtime.

An immutable blob proves the reviewed file's content, not repository-wide scope. Evidence therefore records the component or path it covers. Non-Git terms evidence is inherently mutable and must be labeled accordingly.

`directory/exclusions.json` is reserved for systems that fail a family or role boundary, duplicates, non-operational research inputs, packs that fail the Agent packs boundary in [`PACKS.md`](PACKS.md), and robots that fail the Robots boundary in [`ROBOTS.md`](ROBOTS.md). A repository appears in at most one of `projects.json`, `packs.json`, `robots.json`, and `exclusions.json`. Relevant systems awaiting full review belong in `directory/candidates.json`, never exclusions solely because of licensing. Every exclusion records `excluded_at`, the date the decision was made, and `verified_at`, the date a reviewer last re-checked the reason against current sources; a re-review that keeps the exclusion bumps `verified_at` and amends the reason where the facts moved, and one that lifts it moves the record to the candidate queue in the same change.

## Scope boundaries

Vertical agents qualify when they own an iterative, tool-using workflow with domain-specific failure and recovery behavior. For text-to-SQL and data analysis, require query planning or refinement, execution, result validation or repair, and an explanation or analysis surface. Bare models, prompt templates, benchmarks, and datasets remain research inputs rather than operational agent systems.

Frameworks qualify when building or running tool-using agents is a primary outcome. A general LLM application library or optimizer that can support an agent is provisional until that behavior is shown to be material. Client SDKs do not make an observability service or plain API client an agent system; classify the operational product represented by the reviewed evidence, not the brand attached to the SDK.

A provider-native SDK or harness qualifies only when agent execution—not model API access—is its primary outcome. The runtime may be open or proprietary; that difference belongs in `source_model`, evidence, weaknesses, and data-sovereignty scoring. Record provider coupling only from reviewed official support: missing provider traits mean “not reviewed,” never “provider agnostic.” Plain inference clients, provider adapters, and tracing clients remain outside the scored catalog.

A pack that a host agent runs — a skills bundle, a plugin, a prompt-and-process kit, a vault bundle — qualifies only when it owns state or does enforced work. It owns state when it maintains a durable artifact it reads back to change its own later behavior, wherever that file lives; it does enforced work when it acts at runtime as the host would not, denying or rewriting what the host is about to do, or carrying out work itself through code it ships rather than instructing the host to do it. The evidence is a file in the repository — the indexer, the store and its schema, the hook or policy that returns a denial, the script that does the work — never a claim in the README. Recording what a host did is observation rather than enforcement, and a pack that both watches and intervenes is reviewed for what it enforces. Instruction documents a host reads as prompt text stay outside the scored catalog and are reviewed for the unscored Agent packs collection under [`PACKS.md`](PACKS.md) and [ADR 032](adr/032-agent-packs-are-unscored-records-of-what-a-host-installs.md); the packaging formats themselves stay in Specifications. See [ADR 031](adr/031-skill-packs-earn-records-by-owned-state-or-enforced-work.md). A pack-shaped repository that passes the prongs is a scored system and carries the deployment mode `host_pack` so the Agent packs scope can list it inline; see [ADR 034](adr/034-installing-into-a-host-is-a-deployment-mode-not-a-collection.md).

A meta-harness runs or supervises other vendors' agent harnesses as interchangeable workers, and it qualifies as a `multi_agent_orchestrator` on the same test as any orchestrator: it must own work beyond the sessions it launches. The evidence is a persisted entity other than a session — a task, run, order, message, budget, or policy — that it writes and reads back to decide what the workers do next, found in the schema or source rather than the README. A surface that owns terminals, or that infers worker state by matching another product's screen text, is a session supervisor and fails the role boundary however many vendors' agents it can start; see the `claude-squad`, `herdr`, and T3 Code exclusions. The wrapped harnesses keep their own licences and terms, so record them in `weaknesses` and in the data-sovereignty reading, never as the meta-harness's own `licenses`.

A system whose claimed outcome is scientific discovery qualifies on the operational outcome it owns, not on the significance of the findings it claims. Sourced investigation is a research agent whether the sources are papers or executed analyses; the mechanism belongs in capabilities and execution boundaries. A published paper's reference code is a non-operational research input when no release, package, or maintained run path makes it adoptable, regardless of where the paper appeared. And a discovery reported only by the system's own vendor is evidence about the vendor's claim, not about the system's reliability: record it in `weaknesses` and in `research_confidence` rather than scoring it. See [ADR 023](adr/023-autonomous-science-systems-are-not-a-role.md).

A system whose documented behaviour reaches a physical robot qualifies on the operational outcome it owns, not on the reach. A framework or builder whose documented outcome is an agent application that acts on a robot is `agent_framework_sdk`; the reach is `robot_control` in `agent_capabilities`, set from the system's own run-path documentation and never from a motion API alone. A simulator, a benchmark, or a training framework whose README documents no decision loop fails inclusion-gate condition 2 on the coverage batch 39 lines, and a package that exists to run or fine-tune its own named policy checkpoints waits on the action-policy model decision rather than on this scope. See [ADR 045](adr/045-robot-software-classifies-by-the-outcome-it-owns.md).

Assistants qualify when a maintained end-user product owns a broad conversational workspace, durable context, connected information, model choice, or governed work assistance. Score the documented product boundary, not an underlying model benchmark or its most agentic optional feature. Keep branded products separate when their operational outcomes differ: an assistant, coding agent, SDK, and provider API from one vendor are not duplicate records. Split consumer and enterprise assistants when their governing terms, tenant data, administration, or integration boundaries materially differ. Thin prompt wrappers and raw API playgrounds remain outside the scored catalog.

An identifiable language-model release can qualify for Atlas review independently of its source model or distribution mode. Its reviewed record represents the model artifact, not its developer as a company, managed API, inference host, local runtime, downstream fine-tune, quantization, or application. models.dev metadata supplies the complete attributed source catalog and review candidates only; authoritative first-party evidence and human review own the Atlas boundary, licenses, source-model conclusion, prose, and score. See [`MODELS.md`](MODELS.md), [ADR 025](adr/025-model-releases-are-independent-curated-records.md), and [ADR 027](adr/027-complete-models-dev-source-catalog-is-published.md).

For model releases, a publisher's claim alone supports a `declared` license status. Verification requires the authoritative text governing the scoped artifacts. Cite a Hugging Face license file with `hub_blob` under [ADR 057](adr/057-the-atlas-is-the-reviewed-layer-over-the-inventories.md).

## Classification

Choose `system_family` from the project's primary outcome:

- choose `memory_system` when preserving, organizing, retrieving, or reasoning over durable knowledge is primary;
- choose `agent_system` when planning and acting through tools is primary;
- choose `assistant_system` when broad interactive help in an end-user conversational workspace is primary.

Then assign one primary role belonging to that family. Record independent traits for source model, licenses, architecture, retrieval, capture, lifecycle, deployment, local-first behavior, editability, and provenance. Agent entries additionally require interfaces, execution boundaries, and capabilities.

## Superseded predecessors

When a maintainer publicly designates a named successor that the Atlas already publishes, set `status` to `superseded` and `superseded_by` to the successor's project id. The record keeps its family, role, traits, licenses, evidence, and score; supersession reports availability for a new choice, not review quality.

Use it only for a published maintainer declaration with a represented successor. Editorial judgment that a system has fallen behind belongs in weaknesses and the maturity dimension. A rename or rebrand stays one record with a note. See [ADR 016](adr/016-superseded-predecessors-keep-their-record.md).

Set `status` to `archived` when a system is no longer an operational choice a reader could adopt. That is an editorial conclusion, not a mirror of a hosting platform's flag: a maintainer who publicly declares the work stopped archives the record whether or not the repository carries the flag, and a maintainer who names no successor archives the record too, because supersession requires both a declaration and a represented successor. Sustained silence without a declaration is not enough on its own; that judgment belongs in weaknesses and the maturity dimension. The metadata refresh may promote an active record to archived when the platform reports it, and never overwrites an editorial status in either direction.

## Editorial scores

Scores run from 0 to 10. The overall is the profile's weighted sum rounded to two decimals.

### Memory profile

- second-brain fit: 22%;
- data sovereignty: 18%;
- interoperability: 16%;
- memory intelligence: 18%;
- operational simplicity: 12%;
- maturity: 14%.

### Agent profile

- task reliability: 20%;
- tool use: 14%;
- autonomy: 10%;
- human control: 15%;
- observability and recovery: 12%;
- data sovereignty: 10%;
- interoperability: 9%;
- maturity: 10%.

### Assistant profile

- task reliability: 19%;
- context continuity: 14%;
- tools and integrations: 13%;
- human control: 13%;
- data governance: 13%;
- interoperability: 10%;
- usability and access: 8%;
- maturity: 10%.

The three system-family profiles are not comparable. Dedicated inference-service, local-runtime, and model-access profiles are also incomparable with them and with each other. Do not produce a cross-profile leaderboard or reuse a project's old score when moving it between families. Stars, forks, activity, and archival status are live signals; they never overwrite editorial scores.

## Human and automated fields

Human review owns classification, traits, editorial prose, scores, confidence, license evidence, source model, and `verified_at`. Automation owns live GitHub values plus `metadata_verified_at` and field-specific timestamps such as `stars_verified_at`.

A GitHub-detected license mismatch is a review trigger, not a new license conclusion. Automation marks `license_review_status` as `review_required` and opens a durable incident without hiding the project or changing its reviewed licenses or source model. A human resolves the evidence and classification.

The evidence-link checker likewise treats a changed mutable terms page as a review trigger,
not as a new license or product-terms conclusion. Its operational cache may record HTTP
validators and normalized content hashes, but it never changes evidence, editorial fields,
or `verified_at`. A human reviews the changed page and advances every affected evidence
date; only newer dates for all records sharing the URL authorize a new cached baseline.

A candidate's `triage` block is likewise evidence, not a conclusion: accepting a proposed verdict remains a human act. See [ADR 024](adr/024-candidate-triage-proposals-are-unaccepted-evidence.md).

## Review workflow

1. Review authoritative license or terms sources, understand their component scope, and pin Git blobs when available.
2. Review official documentation and enough implementation or product behavior to establish the claimed outcome.
3. Choose family, then primary role, then orthogonal traits.
4. Score only against the matching family profile.
5. Record strengths, weaknesses, why the project matters, confidence, and verification date.
6. Remove or resolve any corresponding candidate or license-review record.
7. Run `uv run python scripts/sync_web_data.py`, `uv run python scripts/build_web_payload.py`,
   `uv run python scripts/build_share_pages.py`, and `node scripts/build_asset_version.mjs`.
8. Run validation and tests with `uv`, then exercise the static UI.

Automated system discovery writes durable candidates with proposed family and role only. Automated model ingestion writes provider-independent metadata to the public `models-dev.json` source snapshot and the separate review queue without a proposed Atlas license, source model, boundary, or score. Source rows and candidates have no editorial score or editorial verification date. Discovery never auto-promotes entries and cannot complete editorial or license review.

Automated attention-source discovery writes durable signals with provenance only — never a proposed family, role, or confidence — and a signal is never a candidate; promotion follows the review workflow above. See [ADR 028](adr/028-attention-sources-are-pointers-not-claims.md).

See `docs/RUNBOOKS.md` for candidate promotion and license-review resolution runbooks. See [ADR 007](adr/007-licenses-are-classification-not-inclusion.md) for the inclusion decision.
