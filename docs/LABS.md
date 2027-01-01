# Lab curation

Use this guide for organizations behind reviewed models, systems, robots and inference services. A lab record says what the organization is, where it is headquartered, how the catalog's other records name it, which systems it builds, where it publishes, and whether it publishes a frontier-safety framework. Everything else about the lab is joined from the collections that already record it. See [ADR 059](adr/059-labs-require-a-reviewed-release.md) for eligibility. The record fields are in [`DATA_MODEL.md`](DATA_MODEL.md#lab-record).

## Inclusion gate

Every lab needs at least one released model, product or service that the Atlas has reviewed. Confirm the organization made or operates it from first-party evidence. Review the release under its own collection rules before adding the lab. Record the first applicable `admission_basis` from this ordered list.

1. `reviewed_release` requires a `catalog_names` entry matching the `developer` of a reviewed model in `models.json`, including eligible [generative media](MODELS.md#eligibility).
2. `reviewed_system` requires an ID in `systems` for a product the organization developed in `projects.json` ([ADR 048](adr/048-a-research-group-may-be-admitted-on-a-system-it-developed.md)). Establish the maker from the system evidence or the organization's own pages. `catalog_names` may be empty.
3. `reviewed_robot` requires an ID in `systems` for a robot it makes in `robots.json` ([ADR 053](adr/053-a-robots-maker-joins-labs-on-the-robot-it-makes.md)). Record its manufacturer name. Robot policies outside [Models](MODELS.md) stay on the robot.
4. `reviewed_service` requires a `catalog_names` entry matching the `operator` in `inference-services.json`. Verify the operator runs the reviewed service. Serving another developer's weights conveys no credit for that model.

A company, institute, university or team within one can qualify. Individuals are outside Labs. Plans, research papers, funding and partnerships alone are insufficient. Size, popularity, nationality, license and frontier status have no bearing on admission. If the last qualifying link disappears, hold the organization until another release qualifies.

A lab record never replaces a release record, and it never carries a conclusion that belongs to one. Licence, source model, distribution, and access score stay on each release ([ADR 025](adr/025-model-releases-are-independent-curated-records.md)).

## Naming: `catalog_names` and `systems`

`catalog_names` lists the exact strings the catalog's other records use for the organization: model `developer`, service `operator`, runtime `maintainer`, specification `stewards`, pack `steward`, and robot `manufacturer` values. Copy each string exactly, including legal-entity suffixes and non-Latin script. Include:

- the organization's own name as the catalog spells it;
- the units that develop its models (`Google DeepMind`, `Qwen`, `Cohere Labs`, `ByteDance Seed`);
- the units and entities that operate its model services (`Google Cloud`, `Alibaba Cloud`, a regional entity such as `Jingsheng Hengxing Technology Pte. Ltd. (Z.ai)`).

Leave out a separately branded subsidiary with its own product line, such as GitHub, unless it develops or serves the lab's models. Every name must match at least one record, and no name may belong to two labs. If a models.dev namespace holds releases under two developer strings, the lab must name both, because validation refuses a split namespace.

`systems` lists the ids of the systems the organization builds and ships, because a system record names no organization. It spans two collections: a `projects.json` id and a `robots.json` id are both systems the catalog curates ([ADR 048](adr/048-a-research-group-may-be-admitted-on-a-system-it-developed.md), [ADR 053](adr/053-a-robots-maker-joins-labs-on-the-robot-it-makes.md)). List one only when its own reviewed record, its URL, or its repository establishes the organization as its maker. A system built on the lab's models by someone else is not the lab's, and neither is a robot built by a contract manufacturer. Validation requires every published system whose repository sits in one of the lab's `github` channel organizations to be listed, and it resolves every id in `systems` against both collections.

## Classification

- `lab_type`: `ai_company` when the organization's principal business is AI models, systems or inference services; `technology_company` when AI models are one line of a broader business (search, cloud, social media, devices, chips, commerce, software); `public_research` for a government-funded, academic, or nonprofit research organization. Judge the organization the record names, not its parent.
- `headquarters`: the country where the organization says it is headquartered or based, from its own pages or its regulatory filings; a national programme is based in the country that runs it. A self-description such as "a Chinese company" or "an American research lab" says where it is based. When it says neither but its terms, policies, or filings give one principal address for it, such as a principal place of business, a registered office, or its notice address, use that country. When a holding company is incorporated elsewhere, record where the organization says it is headquartered and put the incorporation in `organization_note`. When none of these gives one country (its pages list several offices, only regional headquarters, or no location at all), record `none_listed`, shown as "No headquarters listed", and name its governing legal entities and any regional headquarters in `organization_note`. Never pick one of several offices, and never use an offshore holding company's registration, a court or governing-law clause, where staff work, or where the founders are. Add a country to the taxonomy's `countries` group only in the change whose record needs it, in order of its name with `none_listed` last, since the Labs filter lists the group in that order.
- `research_locations` (optional, [ADR 052](adr/052-a-lab-records-where-its-work-happens-separately-from-its-headquarters.md)): an ordered, distinct list of at most three `countries` ids saying where the organization says its own research, engineering, or creative work happens, when that is not where it is headquartered. Record it from the organization's own pages — a careers board, an about page, an office or locations page — and cite the page that states it. It never overrides `headquarters`, never implies a legal entity, an office, or a registration, and never takes an entry that is already the headquarters, since that country has its own field and its own circle. Absent means this catalog has not reviewed it, which is different from a reviewed empty list, and nothing derives it from a founder's nationality, an address, or a hiring page nobody cited. An organization with more sites than the cap keeps the full list in `organization_note`.
- `parent_organization`: present only when first-party evidence names a parent, such as a holding company or a controlling entity. Omit it otherwise; never infer one from investment.
- `organization_note`: say how the catalog names relate, which unit develops the models, which operates the services, and what the parent is. Write it for this organization. A sentence that would fit any lab is not a review.

## Channels

`channels` lists the pages a reader watches to track the lab, each `{kind, url}`:

- `model_catalog`: the organization's own page listing its current models, usually in its API or product documentation;
- `release_notes`: its own changelog for its models or model API;
- `news`: its own news, blog, or research index where releases are announced;
- `github`: a GitHub organization it publishes code from, as `https://github.com/<org>`;
- `hugging_face`: a Hugging Face organization it publishes weights from, as `https://huggingface.co/<org>`.

Record only first-party pages and official organizations. An official GitHub or Hugging Face organization is one the lab links from its own pages, or one that already hosts a reviewed record of the lab's in this catalog. List organizations that publish the lab's AI work; a company-wide organization with thousands of unrelated repositories adds nothing a reader can watch, unless a reviewed record of the lab's, such as a system or a runtime, lives there.

## Safety framework

Record `safety_framework` when the organization publishes a frontier-safety, responsible-scaling, preparedness, or risk-management framework on its own pages or official document host. Use the title the organization gives it, the URL of the current version, and the date you read it. The field says that the organization publishes the framework. It never says whether the organization follows it, how strong it is, or how one framework compares with another. Omit the field when none is found. Its absence is not a finding that none exists, and the page says so.

## Evidence workflow

1. Check the [inclusion gate](#inclusion-gate) in order. Verify the released work, copy the exact developer, manufacturer or operator names and record the applicable system or robot IDs.
2. Collect the other names from `inference-services.json`, `local-runtimes.json`, `specifications.json`, `packs.json`, and `robots.json`, and the systems from `projects.json` and `robots.json`, following the naming rules above.
3. Read the organization's own terms, privacy policy, imprint, or about page for its legal entity and headquarters, and its about or investor pages for its type and any parent. Cite each as dated `web` evidence, and open each page yourself with [`scripts/read_page.mjs`](OPERATIONS.md#reading-a-cited-page-directly): a search-engine extract is a lead, not a read, and a filing or annual report must be the named company's own document. The governing-terms page an inference-service record already cites is often the right source.
4. Read each channel page and the safety framework before recording it.
5. Describe the organization in one sentence and explain its structure in `organization_note`. Complete the [second pass](RUNBOOKS.md#autonomous-editorial-review) on the admission basis, entity, type, names, locations and joins. Defer a lab with insufficient evidence while keeping independently verified releases eligible.
6. Run `uv run python scripts/regenerate.py`, validation, all tests and the Labs browser checks in [`WEB.md`](WEB.md).

Labs are never scored, ranked, or sorted by anything but name. Funding, valuation, revenue, headcount, compute, leadership, benchmarks, and news are not fields.

## Preview precedence: `display_order`

A lab carries a required `display_order`, a positive multiple of ten that is distinct across the collection. It decides which organizations an Elements role tile draws its three marks from, in the order the tile shows them, and nothing else. The [Elements](WEB.md#content-hierarchy) previews are the one place an organization is shown rather than listed, and three slots cannot show the whole collection.

The field is a display precedence, not a judgment about the organization. It never reaches a score, a comparison, a collection sort, or a statement about an organization's importance, quality, size, or standing, and the Labs collection stays alphabetical whatever it says. Assign it from the marks a reader is most likely to recognize in this catalog's frontier work, and expect to argue about it: a precedence is an editorial claim, and a reviewer who disagrees should change the number in the same change that admits the lab.

Never derive it from market capitalization, revenue, funding, headcount, or popularity. No lab publishes those figures about itself, they move without a review, and a number a reader could trace to a funding round would say something about the organization that nothing else in the record supports. Gaps of ten exist so a lab can be inserted between two others without renumbering the collection, and a tie is impossible because the values are distinct; the name is the tiebreak the page uses only as a last resort. See [ADR 049](adr/049-elements-previews-organization-marks-in-a-reviewed-order.md).

## Current coverage

The [generated catalog counts](COVERAGE.md#catalog-counts-generated) track published labs and the reviewed releases they cover. The [Labs coverage notes](COVERAGE.md#labs) explain recent additions.

A research unit can qualify independently of its parent. For example, [NBK AI Center](https://github.com/NBK-AI-Center) publishes the Iris speech and translation models under its own name. Atlas records the center as the developer and the National Bank of Kazakhstan as its parent. The [Kyrgyz AI Research Institute](https://www.kyrgyzai.org/) identifies The Cramer Project as part of its own team, so the original AkylAI speech recognizer belongs to the institute’s record.
