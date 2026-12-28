# Contributing

AI Systems Atlas accepts focused corrections, new evidence, candidate suggestions, and implementation improvements. Keep each pull request focused and distinguish reviewed conclusions from imported metadata. Participation is governed by [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md).

## Choose the right path

- Systems, classifications, prose, or scores: read [`docs/CURATION.md`](docs/CURATION.md) and [`docs/TAXONOMY.md`](docs/TAXONOMY.md).
- Protocols, conventions, or formats: read [`docs/SPECIFICATIONS.md`](docs/SPECIFICATIONS.md).
- JSON fields or timestamps: read [`docs/DATA_MODEL.md`](docs/DATA_MODEL.md).
- Automation or GitHub workflows: read [`docs/OPERATIONS.md`](docs/OPERATIONS.md); for review and routine procedures, [`docs/RUNBOOKS.md`](docs/RUNBOOKS.md).
- Browser behavior or styles: read [`docs/WEB.md`](docs/WEB.md).

Suggest an unreviewed project through the issue form rather than adding it directly to the published catalog. A catalog addition needs authoritative operational evidence, reviewed license or terms scope, a taxonomy-backed classification, and complete required fields. Assistant reviews evaluate the product rather than a transient underlying-model benchmark. Vendor-specific instruction conventions must be labeled as such.

## Verify the change

For catalog reviews, follow [ADR 058](docs/adr/058-autonomous-catalog-review.md). Automation checks each decision twice. On the second pass, revisit the primary sources and try to disprove the proposed classification, scope, and claims. Correct errors and repeat the checks. Leave unresolved items pending and continue with the rest of the batch without asking the owner to verify it. Disclose automated review on each record and document the checks and outcomes in the pull request.

Run the commands in [`AGENTS.md`](AGENTS.md). Install commit and push hooks once per checkout with `pre-commit install`; `pre-commit run --all-files` runs the fast local checks and a full-history secret scan. `pre-commit run --all-files --hook-stage pre-push` adds the full Python coverage suite and local browser tests. GitHub CI scopes lint and Python regression tests to affected changes and never runs browser tests; see [`docs/OPERATIONS.md`](docs/OPERATIONS.md#pre-commit). After changing a published `directory/*.json` file, run `uv run python scripts/regenerate.py` before validation. Commit generated `web/` copies with their canonical directory files. Never report checks as passing unless you ran them.

Pull requests must pass the required `verify` job, including dependency review for lockfile changes. Suspected vulnerabilities follow [`SECURITY.md`](SECURITY.md), not public issues.

## Licensing your contribution

Contributions to the software are accepted under [Apache-2.0](LICENSE); contributions to the curated catalog under [CC BY 4.0](LICENSE-DATA). Contribute only evidence and prose you are free to license this way. Quote source documents sparingly and cite them; do not paste licence or terms text wholesale into a record.
