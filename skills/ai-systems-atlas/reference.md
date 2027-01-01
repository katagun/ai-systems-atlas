# AI Systems Atlas — data reference

Loaded on demand from [SKILL.md](SKILL.md) when a query needs a field the summary there doesn't name.

## Envelopes

- `projects.json`: `{generated_at, verified_at, policy, projects: [...]}`
- `specifications.json`: `{version, verified_at, specifications: [...]}`
- `inference-services.json`: `{version, verified_at, services: [...], generated_at}`
- `local-runtimes.json`: `{version, verified_at, runtimes: [...]}`
- `packs.json`: `{version, verified_at, packs: [...]}`
- `labs.json`: `{version, verified_at, updated_at, labs: [...]}`
- `robots.json`: `{version, verified_at, robots: [...]}`
- `models.json`: `{version, verified_at, source: {...}, models: [...]}`
- `models-dev.json`: `{version, updated_at, source_record_count, source: {...}, models: [...]}`
- `taxonomy.json`: `{version, principle, <enum and score-profile groups, listed below>}`
- `license-evidence.json`: `{verified_at, generated_at, policy, entries: [...]}`
- `exclusions.json`: `{generated_at, entries: [...]}`

## `projects.json` record fields

`id, system_family, score_profile, name, repo, url, description, primary_role, secondary_roles, agent_relation, provider_relationship, model_backends, architectures, retrieval_modes, capture_modes, memory_lifecycle, canonical_data, deployment, agent_interfaces, execution_boundaries, agent_capabilities, local_first, human_editable, provenance, status, superseded_by, stars, stars_verified_at, historical_stars, current_repo_note, score, strengths, weaknesses, why_it_matters, research_confidence, verified_at, pushed_at, forks, open_issues, metadata_verified_at, github_detected_license, licenses, source_model, license_review_status`

`score` holds the profile's weighted dimensions plus `overall`. See [docs/DATA_MODEL.md](../../docs/DATA_MODEL.md) for full field semantics, source/license classification rules, and lifecycle transitions.

## `license-evidence.json` and `exclusions.json` record fields

Each license evidence entry carries `project_id`, `repo`, and `items`. Join `project_id` to `projects[].id`. Items carry `license_id`, `scope`, `kind`, and `url`. `git_blob` items add `path`, `blob_sha`, and `immutable_url`. `web_terms` items carry `verified_at`. See the [license evidence schema](../../docs/DATA_MODEL.md#license-evidence).

Each exclusion entry carries `name`, `repo`, `reason`, `useful_lesson`, `excluded_at`, and `verified_at`, plus an optional `url`. `excluded_at` records the first decision. `verified_at` records its latest review.

## `specifications.json` record fields

`id, name, short_name, specification_type, scope, status, current_version, stewards, repo, url, description, standardizes, does_not_standardize, licenses, license_note, related_specifications, evidence, license_evidence, verified_at, stars, stars_verified_at`

Never scored. `specification_type` is one of `protocol`, `metadata_schema`, `instruction_convention`, `capability_format`, `package_format`. See [docs/SPECIFICATIONS.md](../../docs/SPECIFICATIONS.md).

## `packs.json` record fields

`id, name, short_name, steward, repo, url, description, pack_type, hosts, packaging_formats, install_mechanism, installs, distribution_machinery, not_a_system, status, licenses, license_note, license_evidence, related_packs, related_systems, evidence, verified_at, stars, stars_verified_at`

Packs are unscored. Repository stars are descriptive. `pack_type` comes from `pack_types`, and `hosts` and `install_mechanism` use the `pack_hosts` and `pack_install_mechanisms` groups. `packaging_formats` names `specifications.json` records. `installs` describes what the pack places in the host. Marketplace records describe the distribution mechanism. See [docs/PACKS.md](../../docs/PACKS.md).

## `labs.json` record fields

`id, name, url, description, lab_type, admission_basis, headquarters, research_locations, parent_organization, organization_note, display_order, catalog_names, systems, channels, safety_framework, evidence, verified_at`

Labs are unscored. Each must have a reviewed model, system, robot or inference service. Use the first applicable link in that order for `admission_basis`. `lab_type`, `admission_basis`, `headquarters`, and optional `research_locations` use the published taxonomy. Each channel is `{kind, url}`. `display_order` controls which organization marks are previewed on Elements. To join lab records, match `catalog_names` to model `developer`, service `operator`, runtime `maintainer`, specification `stewards`, pack `steward`, or robot `manufacturer`. `systems` can list IDs of reviewed systems and robots. For imported model discovery, match the namespace before `/` in `source_id` to a namespace from one of the lab's reviewed models. See [docs/LABS.md](../../docs/LABS.md).

## `robots.json` record fields

`id, name, manufacturer, url, first_party_domains, description, form_factor, availability, availability_note, ai_basis, named_models, research_confidence, hardware, developer_access, terms, terms_note, terms_evidence, not_verified, status, evidence, verified_at`, plus the optional `short_name, variants, repo, superseded_by, related_systems, related_models, related_robots`.

Never scored and never priced: a robot record carries no `score`, `score_profile`, `system_family`, `primary_role`, `stars`, `stars_verified_at`, `price`, `price_usd`, or `benchmarks`. `form_factor` uses `robot_form_factors`, `availability` uses `robot_availability`, `status` uses `project_statuses`, and `research_confidence` uses `research_confidence_levels`.

`ai_basis` uses `robot_ai_bases` and holds one or both of `vendor_named_model` and `open_model_interface`. `named_models` lists what the maker's own documentation names — each entry is `{name, kind, role_note, evidence_label}`, with `kind` from `robot_model_kinds` — and it is non-empty exactly when `ai_basis` contains `vendor_named_model`. A named model is the maker's claim, not an Atlas finding, and is not verified; `not_verified` says so on every record. `developer_access` states in the maker's terms what a documented interface lets a model control.

`hardware` is four prose fields, `{compute, sensors, actuation, power}`, each of which may read `"Not published."`; no hardware number is lifted into a structured field, so nothing about a robot can be sorted or ranked. `terms` uses `robot_terms_kinds`, where `none_published` appears alone, and each `terms_evidence` item is `{terms_kind, scope, kind, url, verified_at}` with `kind` always `web_terms` and an optional `unpinnable: true`. Every `evidence` item carries a `role` from `product_page`, `technical_documentation`, `named_model`, `model_interface`, `supporting`, and may also carry `unpinnable: true`. Every evidence URL and the record `url` falls under an entry in `first_party_domains`. `superseded_by` names another robot and is present exactly when `status` is `superseded`. See [docs/ROBOTS.md](../../docs/ROBOTS.md).

## `inference-services.json` record fields

`id, name, operator, service_type, url, description, service_boundary, delivery_modes, model_sources, api_styles, regional_controls, retention_controls, routing, customization, strengths, tradeoffs, score_profile, score, terms, evidence, verified_at`

`trust` is optional and unscored: `{verified_at, properties: {response_integrity, upstream_disclosure, credential_handling, cache_isolation, vulnerability_disclosure, independent_audit}, findings: [...]}`. Each property is `{status, note, url, scope, verified_at}` with `status` from the `trust_property_statuses` taxonomy group. Each finding is `{claim, published_at, source, operator_response, resolved}` with a `third_party` pinned source. Absent means the service has not been examined; an empty `findings` list is not evidence of safety. See [docs/adr/029-trust-records-are-unscored-and-never-first-hand.md](../../docs/adr/029-trust-records-are-unscored-and-never-first-hand.md).

`score_profile` is always `inference_service`; its eight dimensions are defined in [docs/INFERENCE_SERVICES.md](../../docs/INFERENCE_SERVICES.md). The profile never scores model quality, price, or throughput.

## `local-runtimes.json` record fields

`id, name, maintainer, runtime_type, repo, url, description, runtime_boundary, accelerators, model_formats, serving_modes, api_styles, deployment_surfaces, model_management, hardware_requirements, operational_controls, strengths, tradeoffs, licenses, source_model, license_note, license_evidence, score_profile, score, evidence, verified_at, stars, stars_verified_at`

`score_profile` is always `local_runtime`; its eight dimensions are defined in [docs/LOCAL_RUNTIMES.md](../../docs/LOCAL_RUNTIMES.md). The profile never scores throughput, latency, or hardware cost.

## `models.json` record fields

`id, source_id, name, developer, url, description, model_type, distribution_modes, source_metadata, licenses, source_model, license_review_status, license_note, license_evidence, access_boundary, strengths, tradeoffs, score_profile, score, evidence, metadata_verified_at, verified_at, flags`

`source_id: null` marks `source_metadata` authored by Atlas from developer documentation. A non-null `source_id` identifies attributed discovery facts from the pinned models.dev snapshot. Use the reviewed record's `model_type`, `distribution_modes`, `source_model`, `licenses`, and evidence for Atlas conclusions. `score_profile` is always `model_access`. See [docs/MODELS.md](../../docs/MODELS.md).

`license_review_status: declared` means at least one material license rests on a publisher declaration. Its `web_terms` evidence carries `declaration_only: true`. Models, local runtimes, and specifications can cite a pinned Hugging Face license file with inline `hub_blob` evidence. See the [evidence fields](../../docs/DATA_MODEL.md#model-record).

`flags` is optional and never scored. Each entry records a developer's own risk-threshold statement about this release, never an Atlas rating: `{kind: "maker_risk_safeguards", status: "statement_found", tier_term, domains, determination, scope, statement, url, content_sha256 | unpinnable, verified_at, research_confidence}`, or `{kind, status: "no_statement_found", url, verified_at, research_confidence}` when the developer's system card, model page, and framework page name no threshold for it. `tier_term` and `statement` are the developer's own words; `domains`, `determination`, and `scope` come from the `flag_domains`, `flag_determinations`, and `flag_scopes` taxonomy groups. An absent field means the release has not been examined, and `no_statement_found` is not evidence of safety. See [docs/adr/042-reviewed-flags-record-a-makers-risk-statement.md](../../docs/adr/042-reviewed-flags-record-a-makers-risk-statement.md).

## `models-dev.json` source fields

Each source row contains `id, source_id, source_metadata`. `source_metadata` contains `name, description, family, release_date, last_updated, knowledge_cutoff, modalities, capabilities, limits, reported_open_weights, reported_license, links, weights`. These are models.dev-attributed source claims, not Atlas conclusions. They carry no Atlas model type, distribution mode, license classification, evidence, score, or `verified_at`; use `models.json` when the question requires reviewed terms or comparison.

## `taxonomy.json` top-level groups

Fetch `taxonomy.json` before filtering. Its lists provide the current IDs and display names, and definitions where available. `score_profiles` defines the system-family rubrics. `inference_service_score_profile`, `local_runtime_score_profile`, and `model_score_profile` define the collection-specific rubrics. Each profile provides its dimensions and weights.

## CSV exports

Use `analysis/records.csv` as the identity table. Join `material_licenses`, `score_dimensions`, and `evidence` on `(collection, record_id)`. Join `model_distributions` by `record_id` within `collection = models`. The child tables represent individual values or evidence items. Count records in `records.csv`, using `record_kind = reviewed` to select Atlas reviews. See `analysis/data_dictionary.csv` for column definitions and `analysis/manifest.json` for file hashes and source provenance.
