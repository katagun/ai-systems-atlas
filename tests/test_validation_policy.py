from __future__ import annotations

import json
import tempfile
import unittest
import urllib.parse
from pathlib import Path
from typing import ClassVar

from scripts.validate_directory import (
    CATALOG_DOCUMENTS,
    MODELS_DEV_REPO,
    PUBLISHED_DATA,
    index_lab_joins,
    publisher_site,
    validate,
    validate_lab_joins,
    weighted_overall,
)

ROOT = Path(__file__).resolve().parents[1]


class ValidationPolicyTests(unittest.TestCase):
    # validate() reads exactly these files. Copying the whole tree instead meant
    # 295 files and 271 directories per test, almost all of them share pages the
    # validator never opens, for a suite that mutates one JSON document at a time.
    _catalog: ClassVar[dict[str, bytes]] = {}

    @classmethod
    def setUpClass(cls) -> None:
        cls._catalog = {
            f"directory/{name}": (ROOT / "directory" / name).read_bytes()
            for name in CATALOG_DOCUMENTS
        }
        cls._catalog.update(
            {
                f"web/{name}": (ROOT / "web" / name).read_bytes()
                for name in PUBLISHED_DATA
            }
        )

    def temporary_catalog(self) -> tuple[tempfile.TemporaryDirectory, Path]:
        temporary = tempfile.TemporaryDirectory()
        root = Path(temporary.name)
        (root / "directory").mkdir()
        (root / "web").mkdir()
        for relative, payload in self._catalog.items():
            (root / relative).write_bytes(payload)
        return temporary, root

    def write_json(self, path: Path, value: dict) -> None:
        # Both copies use the same encoding. Avoid reindenting the entire
        # model catalog for each single-field mutation.
        path.write_text(json.dumps(value, ensure_ascii=False) + "\n", encoding="utf-8")

    def test_publisher_site_keeps_shared_host_owners_separate(self) -> None:
        for owner in ("alpha", "beta", "alpha"):
            url = f"https://huggingface.co/{owner}/model"
            self.assertEqual(publisher_site(url), f"huggingface.co/{owner}")
        for invalid in ([], {}, None, "http://huggingface.co/alpha/model"):
            self.assertIsNone(publisher_site(invalid))

    SAMPLE_RUNTIME: ClassVar[dict] = {
        "id": "sample-runtime",
        "name": "Sample Runtime",
        "maintainer": "Sample Maintainer",
        "runtime_type": "server_engine",
        "repo": "sample/runtime",
        "url": "https://example.com/docs",
        "description": "A synthetic runtime used to exercise local-runtime validation.",
        "runtime_boundary": "Represents the runtime, not any managed service built on it.",
        "accelerators": ["cpu", "cuda"],
        "model_formats": ["safetensors"],
        "serving_modes": ["continuous_batching"],
        "api_styles": ["openai_compatible"],
        "deployment_surfaces": ["container"],
        "model_management": "Models are loaded from a configured local path.",
        "hardware_requirements": "Documented accelerator memory guidance only.",
        "operational_controls": "Configuration flags govern concurrency and resource limits.",
        "strengths": ["Documented batching behaviour."],
        "tradeoffs": ["No graphical interface."],
        "licenses": ["Apache-2.0"],
        "source_model": "open_source",
        "license_note": "Repository-wide Apache-2.0 license.",
        "license_evidence": [
            {
                "license_id": "Apache-2.0",
                "scope": "Repository-wide license file",
                "kind": "git_blob",
                "path": "LICENSE",
                "url": "https://github.com/sample/runtime/blob/main/LICENSE",
                "blob_sha": "0123456789abcdef0123456789abcdef01234567",
                "immutable_url": (
                    "https://api.github.com/repos/sample/runtime/git/blobs/"
                    "0123456789abcdef0123456789abcdef01234567"
                ),
            }
        ],
        "score_profile": "local_runtime",
        "score": {
            "hardware_accelerator_coverage": 5.0,
            "model_format_support": 5.0,
            "serving_concurrency": 5.0,
            "api_interoperability": 5.0,
            "deployment_operations": 5.0,
            "model_lifecycle_management": 5.0,
            "observability_control": 5.0,
            "documentation_transparency": 5.0,
            "overall": 5.0,
        },
        "evidence": [
            {
                "kind": "web",
                "label": "Documentation",
                "url": "https://example.com/docs",
                "verified_at": "2026-08-29",
            }
        ],
        "verified_at": "2026-08-29",
    }

    SAMPLE_TRUST: ClassVar[dict] = {
        "verified_at": "2026-09-03",
        "properties": {
            name: {
                "status": "undocumented",
                "note": "No first-party statement was found in the API documentation.",
                "url": "https://example.com/docs",
                "scope": "Public API documentation for the named service",
                "verified_at": "2026-09-02",
            }
            for name in (
                "response_integrity",
                "upstream_disclosure",
                "credential_handling",
                "cache_isolation",
                "vulnerability_disclosure",
                "independent_audit",
            )
        },
        "findings": [
            {
                "claim": "Routing through the gateway with shared credentials may pool prompt caches across customers.",
                "published_at": "2026-05-28",
                "source": {
                    "label": "CacheProbe, arXiv 2605.30613v1",
                    "url": "https://arxiv.org/abs/2605.30613v1",
                    "kind": "third_party",
                    "content_sha256": "0" * 64,
                    "fetched_at": "2026-09-01",
                },
                "operator_response": None,
                "resolved": None,
            }
        ],
    }

    def catalog_with_trust(self, mutate) -> list[str]:
        """Validate the real catalog with the first service carrying a mutated SAMPLE_TRUST."""
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        path = root / "directory" / "inference-services.json"
        services = json.loads(path.read_text(encoding="utf-8"))
        trust = json.loads(json.dumps(self.SAMPLE_TRUST))
        mutate(trust)
        services["services"][0]["trust"] = trust
        # Pin the collection's own review date so this fixture can never drift against
        # whatever the live catalog's verified_at happens to be.
        services["verified_at"] = max(services["verified_at"], "2026-09-03")
        self.write_json(path, services)
        self.write_json(root / "web" / "inference-services.json", services)
        return validate(root)

    def test_a_valid_trust_record_passes_validation(self) -> None:
        self.assertEqual([], self.catalog_with_trust(lambda trust: None))

    def test_trust_rejects_a_field_outside_its_schema(self) -> None:
        errors = self.catalog_with_trust(lambda trust: trust.update({"score": 7}))
        self.assertTrue(
            any(
                "trust fields differ from schema" in error and "score" in error
                for error in errors
            ),
            errors,
        )

    def test_trust_properties_must_be_exactly_the_six(self) -> None:
        errors = self.catalog_with_trust(
            lambda trust: trust["properties"].pop("cache_isolation")
        )
        self.assertTrue(
            any("trust properties must be exactly" in error for error in errors), errors
        )

    def test_trust_status_must_come_from_the_taxonomy(self) -> None:
        errors = self.catalog_with_trust(
            lambda trust: trust["properties"]["cache_isolation"].update(
                {"status": "safe"}
            )
        )
        self.assertTrue(
            any("unknown trust status 'safe'" in error for error in errors), errors
        )

    def test_trust_property_requires_note_scope_and_public_https_url(self) -> None:
        def mutate(trust: dict) -> None:
            trust["properties"]["independent_audit"].update(
                {"note": "", "scope": " ", "url": "https://"}
            )

        errors = self.catalog_with_trust(mutate)
        for needle in (
            "note must be a non-empty string",
            "scope must be a non-empty string",
            "url must be an HTTPS URL on a public DNS host",
        ):
            self.assertTrue(
                any(
                    "trust independent_audit" in error and needle in error
                    for error in errors
                ),
                errors,
            )

    def test_trust_finding_source_must_be_a_pinned_third_party_page(self) -> None:
        def mutate(trust: dict) -> None:
            trust["findings"][0]["source"].update(
                {"kind": "web", "content_sha256": "abc"}
            )

        errors = self.catalog_with_trust(mutate)
        self.assertTrue(
            any("source kind must be third_party" in error for error in errors), errors
        )
        self.assertTrue(
            any("source requires a content_sha256" in error for error in errors), errors
        )

    def test_trust_dates_cannot_postdate_the_review(self) -> None:
        def mutate(trust: dict) -> None:
            trust["properties"]["response_integrity"]["verified_at"] = "2026-09-04"
            trust["findings"][0]["source"]["fetched_at"] = "2026-09-04"
            trust["findings"][0]["published_at"] = "2026-09-05"

        errors = self.catalog_with_trust(mutate)
        self.assertTrue(
            any(
                "trust response_integrity: verified_at must not be after the trust verified_at"
                in error
                for error in errors
            ),
            errors,
        )
        self.assertTrue(
            any(
                "source fetched_at must not be after the trust verified_at" in error
                for error in errors
            ),
            errors,
        )
        self.assertTrue(
            any(
                "published_at must not be after the source fetched_at" in error
                for error in errors
            ),
            errors,
        )

    def test_trust_review_cannot_postdate_the_collection(self) -> None:
        errors = self.catalog_with_trust(
            lambda trust: trust.update({"verified_at": "2099-01-01"})
        )
        self.assertTrue(
            any(
                "trust verified_at must not be after the collection verified_at"
                in error
                for error in errors
            ),
            errors,
        )

    def test_trust_operator_response_is_null_or_complete(self) -> None:
        def mutate(trust: dict) -> None:
            trust["findings"][0]["operator_response"] = {
                "url": "https://example.com/statement"
            }

        errors = self.catalog_with_trust(mutate)
        self.assertTrue(
            any(
                "operator_response must be null or have exactly" in error
                for error in errors
            ),
            errors,
        )

    def test_trust_response_dates_cannot_postdate_the_review(self) -> None:
        def mutate(trust: dict) -> None:
            trust["findings"][0]["operator_response"] = {
                "url": "https://example.com/statement",
                "verified_at": "2026-09-04",
                "summary": "s",
            }

        errors = self.catalog_with_trust(mutate)
        self.assertTrue(
            any(
                "operator_response verified_at must not be after the trust verified_at"
                in error
                for error in errors
            ),
            errors,
        )

    def test_trust_closure_carries_a_dated_first_party_source(self) -> None:
        def mutate(trust: dict) -> None:
            trust["findings"][0]["resolved"] = {
                "url": "https://example.com/fix",
                "verified_at": "2026-09-02",
                "summary": "Caches are now scoped per API key.",
            }

        self.assertEqual([], self.catalog_with_trust(mutate))

    # ADR 042: a reviewed flag records a developer's own risk-threshold statement.
    # The fixture points the first reviewed model at a lab site it cites, so the
    # first-party rule has something to check against.
    FLAG_SITE_URL: ClassVar[str] = "https://www.example-lab.com/models/alpha"
    FLAG_HF_URL: ClassVar[str] = "https://huggingface.co/example-lab/alpha"
    SAMPLE_FLAG_FOUND: ClassVar[dict] = {
        "kind": "maker_risk_safeguards",
        "status": "statement_found",
        "tier_term": "Fixture Level 3",
        "domains": ["cyber", "bio_chem"],
        "determination": "precautionary",
        "scope": "weights",
        "statement": "A fixture sentence standing in for a developer's verbatim words.",
        "url": "https://www.example-lab.com/safety/system-card",
        "content_sha256": "a" * 64,
        "verified_at": "2026-09-01",
        "research_confidence": "high",
    }
    SAMPLE_FLAG_NONE: ClassVar[dict] = {
        "kind": "maker_risk_safeguards",
        "status": "no_statement_found",
        "url": "https://www.example-lab.com/safety",
        "verified_at": "2026-09-01",
        "research_confidence": "medium",
    }

    def catalog_with_flags(
        self, flags, mutate_taxonomy=None, *, cited=(), second_flags=None
    ) -> list[str]:
        """Validate the real catalog with the first reviewed model carrying `flags`.

        `cited` adds further evidence URLs to that model; `second_flags` gives the
        second reviewed model flags too, citing the same fixture lab site.
        """
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        path = root / "directory" / "models.json"
        document = json.loads(path.read_text(encoding="utf-8"))
        assignments = [(document["models"][0], flags)]
        if second_flags is not None:
            assignments.append((document["models"][1], second_flags))
        for model, model_flags in assignments:
            for url in (self.FLAG_HF_URL, self.FLAG_SITE_URL, *cited):
                model["evidence"].append(
                    {
                        "kind": "web",
                        "label": "Fixture page",
                        "url": url,
                        "verified_at": model["verified_at"],
                    }
                )
            model["verified_at"] = max(model["verified_at"], "2026-09-01")
            model["flags"] = json.loads(json.dumps(model_flags))
        self.write_json(path, document)
        self.write_json(root / "web" / "models.json", document)
        if mutate_taxonomy is not None:
            taxonomy_path = root / "directory" / "taxonomy.json"
            taxonomy = json.loads(taxonomy_path.read_text(encoding="utf-8"))
            mutate_taxonomy(taxonomy)
            self.write_json(taxonomy_path, taxonomy)
            self.write_json(root / "web" / "taxonomy.json", taxonomy)
        return validate(root)

    def flag_errors(self, flags, mutate_taxonomy=None, **options) -> list[str]:
        return [
            error
            for error in self.catalog_with_flags(flags, mutate_taxonomy, **options)
            if "flag" in error
        ]

    def found(self, **changes) -> dict:
        entry = json.loads(json.dumps(self.SAMPLE_FLAG_FOUND))
        entry.update(changes)
        return entry

    def test_each_valid_flag_shape_passes_validation(self) -> None:
        unpinnable = self.found(unpinnable=True)
        del unpinnable["content_sha256"]
        for flags in ([self.found()], [unpinnable], [dict(self.SAMPLE_FLAG_NONE)]):
            with self.subTest(status=flags[0]["status"]):
                self.assertEqual([], self.catalog_with_flags(flags))

    def test_flag_shapes_are_exact(self) -> None:
        both = self.found(unpinnable=True)
        extra_none = dict(self.SAMPLE_FLAG_NONE, tier_term="Fixture Level 3")
        for label, entry in (
            ("extra field", self.found(note="Atlas prose")),
            ("hash and unpinnable", both),
            ("none with a found field", extra_none),
        ):
            with self.subTest(label):
                errors = self.flag_errors([entry])
                self.assertTrue(
                    any("fields differ from the" in error for error in errors), errors
                )

    def test_unpinnable_must_be_true(self) -> None:
        entry = self.found(unpinnable=False)
        del entry["content_sha256"]
        self.assertTrue(
            any("unpinnable must be true" in e for e in self.flag_errors([entry]))
        )

    def test_flag_values_come_from_the_taxonomy(self) -> None:
        for field, value, needle in (
            ("status", "clean", "unknown flag status 'clean'"),
            ("domains", ["weapons"], "unknown domains ['weapons']"),
            ("domains", [], "domains must be a non-empty list"),
            ("determination", "likely", "unknown determination 'likely'"),
            ("scope", "family", "unknown scope 'family'"),
            ("research_confidence", "certain", "unknown research_confidence"),
            ("content_sha256", "abc", "content_sha256 must be"),
            ("tier_term", " ", "tier_term must be a non-empty string"),
            ("kind", "atlas_risk_rating", "unknown flag kind 'atlas_risk_rating'"),
        ):
            with self.subTest(field=field):
                errors = self.flag_errors([self.found(**{field: value})])
                self.assertTrue(any(needle in e for e in errors), errors)

    def test_flag_url_must_be_on_a_site_the_record_cites(self) -> None:
        for url, accepted in (
            ("https://assets.example-lab.com/card.pdf", True),
            ("https://huggingface.co/example-lab/alpha/blob/main/README.md", True),
            ("https://huggingface.co/other-org/alpha", False),
            ("https://example.org/review-of-alpha", False),
            ("https://github.com/anomalyco/models.dev/blob/x/models/a.toml", False),
            ("http://www.example-lab.com/safety", False),
        ):
            with self.subTest(url=url):
                errors = self.flag_errors([self.found(url=url)])
                self.assertEqual(
                    accepted,
                    not any("first-party page" in e for e in errors),
                    errors,
                )

    def test_flag_url_is_never_on_a_host_that_is_not_first_party(self) -> None:
        for url in (
            "https://openrouter.ai/example-lab/alpha",
            "https://opensource.org/license/mit",
            "https://www.apache.org/licenses/LICENSE-2.0",
            "https://spdx.org/licenses/MIT.html",
            "https://creativecommons.org/licenses/by/4.0/",
            "https://choosealicense.com/licenses/mit/",
            "https://www.gnu.org/licenses/gpl-3.0.html",
            "https://arxiv.org/abs/2601.00001",
        ):
            with self.subTest(url=url):
                errors = self.flag_errors([self.found(url=url)], cited=(url,))
                self.assertTrue(any("first-party page" in e for e in errors), errors)

    def test_a_github_io_flag_site_is_its_own_subdomain(self) -> None:
        cited = ("https://example-lab.github.io/alpha/",)
        for url, accepted in (
            ("https://example-lab.github.io/alpha/system-card", True),
            ("https://other-org.github.io/alpha/system-card", False),
        ):
            with self.subTest(url=url):
                errors = self.flag_errors([self.found(url=url)], cited=cited)
                self.assertEqual(
                    accepted, not any("first-party page" in e for e in errors), errors
                )

    def test_a_shared_flag_page_is_either_pinned_or_unpinnable(self) -> None:
        unpinnable = self.found(unpinnable=True)
        del unpinnable["content_sha256"]
        errors = self.flag_errors([self.found()], second_flags=[unpinnable])
        mixed = [e for e in errors if "both pinned and unpinnable" in e]
        self.assertEqual(1, len(mixed), errors)
        models = json.loads(
            (ROOT / "directory" / "models.json").read_text(encoding="utf-8")
        )["models"]
        for model in models[:2]:
            self.assertIn(model["id"], mixed[0])

        self.assertEqual(
            [], self.flag_errors([self.found()], second_flags=[self.found()])
        )

    def test_flag_statuses_must_be_exactly_the_two_examined_states(self) -> None:
        def one_status(taxonomy: dict) -> None:
            taxonomy["flag_statuses"] = taxonomy["flag_statuses"][:1]

        errors = self.catalog_with_flags([], one_status)
        self.assertTrue(
            any(
                "flag_statuses must be exactly ['no_statement_found', "
                "'statement_found']" in e
                for e in errors
            ),
            errors,
        )

    def test_a_flag_may_postdate_its_record(self) -> None:
        # A backfilled flag is reviewed after the record; its date stands alone.
        errors = self.flag_errors([self.found(verified_at="2099-01-01")])
        self.assertFalse(any("verified_at" in e for e in errors), errors)

    def test_one_entry_per_kind_and_a_non_empty_list(self) -> None:
        self.assertTrue(
            any(
                "maker_risk_safeguards appears more than once" in e
                for e in self.flag_errors([self.found(), dict(self.SAMPLE_FLAG_NONE)])
            )
        )
        self.assertTrue(
            any("flags must be a non-empty list" in e for e in self.flag_errors([]))
        )

    def test_a_kind_appears_only_in_its_allowed_collections(self) -> None:
        def packs_only(taxonomy: dict) -> None:
            taxonomy["flag_kinds"][0]["collections"] = ["packs"]

        errors = self.flag_errors([self.found()], packs_only)
        self.assertTrue(
            any("is not allowed on reviewed models" in e for e in errors), errors
        )

    def test_flag_kinds_name_known_collections(self) -> None:
        def unknown(taxonomy: dict) -> None:
            taxonomy["flag_kinds"][0]["collections"] = ["robots"]

        errors = self.catalog_with_flags([], unknown)
        self.assertTrue(
            any("names unknown collections ['robots']" in e for e in errors), errors
        )

    def test_imported_models_dev_rows_never_carry_flags(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        path = root / "directory" / "models-dev.json"
        document = json.loads(path.read_text(encoding="utf-8"))
        document["models"][0]["flags"] = [dict(self.SAMPLE_FLAG_NONE)]
        self.write_json(path, document)
        self.write_json(root / "web" / "models-dev.json", document)
        errors = validate(root)
        self.assertTrue(
            any("never carries a flag" in error for error in errors), errors
        )

    def catalog_with_runtime(self, mutate=None) -> list[str]:
        """Validate a temporary catalog holding one synthetic local runtime."""
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        runtimes_path = root / "directory" / "local-runtimes.json"
        document = json.loads(runtimes_path.read_text(encoding="utf-8"))
        runtime = json.loads(json.dumps(self.SAMPLE_RUNTIME))
        document["runtimes"] = [runtime]
        if mutate is not None:
            mutate(runtime, root)
        self.write_json(runtimes_path, document)
        self.write_json(root / "web" / "local-runtimes.json", document)
        return validate(root)

    def test_valid_local_runtime_passes_validation(self) -> None:
        errors = self.catalog_with_runtime()
        self.assertFalse(
            [error for error in errors if "sample-runtime" in error], errors
        )

    def test_local_runtime_overall_must_match_weighted_score(self) -> None:
        def mutate(runtime, root):
            runtime["score"]["overall"] = 9.99

        errors = self.catalog_with_runtime(mutate)
        self.assertTrue(
            any("does not match weighted" in error for error in errors), errors
        )

    def test_weighted_overall_sums_exactly_on_every_python(self) -> None:
        # The gemini-apps assistant score: its weighted parts total exactly 8.915.
        # Summed left to right in floats, as sum() does before Python 3.12, they
        # land just below that and round to 8.91 against the stored 8.92.
        weights = {
            "task_reliability": 0.19,
            "context_continuity": 0.14,
            "tools_integrations": 0.13,
            "human_control": 0.13,
            "data_governance": 0.13,
            "interoperability": 0.1,
            "usability_access": 0.08,
            "maturity": 0.1,
        }
        score = {
            "task_reliability": 9.0,
            "context_continuity": 9.0,
            "tools_integrations": 9.5,
            "human_control": 8.7,
            "data_governance": 8.1,
            "interoperability": 8.4,
            "usability_access": 9.2,
            "maturity": 9.5,
        }
        self.assertEqual(8.92, weighted_overall(score, weights))

    def test_local_runtime_rejects_unknown_accelerator(self) -> None:
        def mutate(runtime, root):
            runtime["accelerators"] = ["quantum"]

        errors = self.catalog_with_runtime(mutate)
        self.assertTrue(
            any("unknown accelerators" in error for error in errors), errors
        )

    def test_local_runtime_license_evidence_must_cover_every_license(self) -> None:
        def mutate(runtime, root):
            runtime["licenses"] = ["Apache-2.0", "MIT"]

        errors = self.catalog_with_runtime(mutate)
        self.assertTrue(
            any(
                "license evidence does not match licenses" in error for error in errors
            ),
            errors,
        )

    def test_local_runtime_rejects_mismatched_immutable_license_url(self) -> None:
        def mutate(runtime, root):
            runtime["license_evidence"][0]["immutable_url"] = (
                "https://api.github.com/repos/sample/runtime/git/blobs/"
                "ffffffffffffffffffffffffffffffffffffffff"
            )

        errors = self.catalog_with_runtime(mutate)
        self.assertTrue(
            any(
                "immutable license URL must address the blob SHA" in error
                for error in errors
            ),
            errors,
        )

    def test_local_runtime_accepts_descriptive_star_metadata(self) -> None:
        def mutate(runtime, root):
            runtime["stars"] = 42
            runtime["stars_verified_at"] = "2026-08-30"

        errors = self.catalog_with_runtime(mutate)
        self.assertFalse(
            [error for error in errors if "sample-runtime" in error], errors
        )

    def test_local_runtime_rejects_negative_stars(self) -> None:
        def mutate(runtime, root):
            runtime["stars"] = -1
            runtime["stars_verified_at"] = "2026-08-30"

        errors = self.catalog_with_runtime(mutate)
        self.assertTrue(
            any(
                "stars must be a non-negative integer or null" in error
                for error in errors
            ),
            errors,
        )

    def test_local_runtime_populated_stars_require_stars_verified_at(self) -> None:
        def mutate(runtime, root):
            runtime["stars"] = 42

        errors = self.catalog_with_runtime(mutate)
        self.assertTrue(
            any(
                "populated stars require stars_verified_at" in error for error in errors
            ),
            errors,
        )

    def test_local_runtime_still_rejects_unknown_fields(self) -> None:
        def mutate(runtime, root):
            runtime["throughput_tokens_per_second"] = 500

        errors = self.catalog_with_runtime(mutate)
        self.assertTrue(
            any("fields differ from schema" in error for error in errors), errors
        )

    def test_ids_must_be_unique_across_collections(self) -> None:
        def mutate(runtime, root):
            services_path = root / "directory" / "inference-services.json"
            services = json.loads(services_path.read_text(encoding="utf-8"))
            runtime["id"] = services["services"][0]["id"]

        errors = self.catalog_with_runtime(mutate)
        self.assertTrue(
            any("appears in more than one collection" in error for error in errors),
            errors,
        )

    def test_local_runtimes_must_be_published_to_web(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        document = json.loads(
            (root / "directory" / "local-runtimes.json").read_text(encoding="utf-8")
        )
        document["verified_at"] = "2026-01-01"
        self.write_json(root / "directory" / "local-runtimes.json", document)

        errors = validate(root)

        self.assertTrue(
            any(
                "web/local-runtimes.json is not synchronized" in error
                for error in errors
            ),
            errors,
        )

    SAMPLE_PACK: ClassVar[dict] = {
        "id": "sample-pack",
        "name": "Sample Pack",
        "steward": "Sample Steward",
        "repo": "sample/pack",
        "url": "https://github.com/sample/pack",
        "description": "A synthetic skills bundle used to exercise pack validation.",
        "pack_type": "skills_bundle",
        "hosts": ["claude_code", "codex"],
        "packaging_formats": ["agent-skills"],
        "install_mechanism": "skills_cli",
        "installs": "Three SKILL.md skill directories under skills/, each with one reference document.",
        "not_a_system": "Ships no program that runs at runtime and keeps no state it reads back; the host reads its documents as context.",
        "status": "active",
        "licenses": ["MIT"],
        "license_note": "Repository-wide MIT license.",
        "license_evidence": [
            {
                "license_id": "MIT",
                "scope": "Repository-wide license file",
                "kind": "git_blob",
                "path": "LICENSE",
                "url": "https://github.com/sample/pack/blob/main/LICENSE",
                "blob_sha": "0123456789abcdef0123456789abcdef01234567",
                "immutable_url": (
                    "https://api.github.com/repos/sample/pack/git/blobs/"
                    "0123456789abcdef0123456789abcdef01234567"
                ),
            }
        ],
        "evidence": [
            {
                "kind": "git_blob",
                "label": "Top-level skill manifest",
                "path": "skills/sample/SKILL.md",
                "url": "https://github.com/sample/pack/blob/main/skills/sample/SKILL.md",
                "blob_sha": "89abcdef0123456789abcdef0123456789abcdef",
                "immutable_url": (
                    "https://api.github.com/repos/sample/pack/git/blobs/"
                    "89abcdef0123456789abcdef0123456789abcdef"
                ),
            }
        ],
        "verified_at": "2026-09-16",
    }

    def catalog_with_pack(self, mutate=None) -> list[str]:
        """Validate a temporary catalog holding one synthetic agent pack."""
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        packs_path = root / "directory" / "packs.json"
        document = json.loads(packs_path.read_text(encoding="utf-8"))
        pack = json.loads(json.dumps(self.SAMPLE_PACK))
        document["packs"] = [pack]
        if mutate is not None:
            mutate(pack, root)
        self.write_json(packs_path, document)
        self.write_json(root / "web" / "packs.json", document)
        return validate(root)

    def test_valid_pack_passes_validation(self) -> None:
        errors = self.catalog_with_pack()
        self.assertFalse([error for error in errors if "sample-pack" in error], errors)

    def test_pack_rejects_every_scoring_field(self) -> None:
        for field, value in (
            ("score", {"overall": 5}),
            ("score_profile", "agent_system"),
            ("system_family", "agent_system"),
            ("primary_role", "coding_agent_workflow"),
        ):
            with self.subTest(field=field):

                def mutate(pack, root, field=field, value=value):
                    pack[field] = value

                errors = self.catalog_with_pack(mutate)
                self.assertTrue(
                    any(f"{field} is never recorded on a pack" in e for e in errors),
                    errors,
                )

    def test_pack_stars_are_descriptive_live_metadata(self) -> None:
        def mutate_valid(pack, root):
            pack["stars"] = 10
            pack["stars_verified_at"] = "2026-09-24"

        errors = self.catalog_with_pack(mutate_valid)
        self.assertFalse([error for error in errors if "sample-pack" in error], errors)

        def mutate_unstamped(pack, root):
            pack["stars"] = 10
            pack.pop("stars_verified_at", None)

        errors = self.catalog_with_pack(mutate_unstamped)
        self.assertTrue(
            any("populated stars require stars_verified_at" in e for e in errors),
            errors,
        )

    def test_pack_rejects_unknown_type_host_and_install_mechanism(self) -> None:
        for field, value, message in (
            ("pack_type", "plugin_marketplace", "unknown pack type"),
            ("hosts", ["emacs"], "unknown hosts"),
            ("install_mechanism", "pip", "unknown install mechanism"),
            ("status", "beta", "unknown status"),
        ):
            with self.subTest(field=field):

                def mutate(pack, root, field=field, value=value):
                    pack[field] = value

                errors = self.catalog_with_pack(mutate)
                self.assertTrue(any(message in e for e in errors), errors)

    def test_pack_packaging_formats_must_name_specification_records(self) -> None:
        def mutate(pack, root):
            pack["packaging_formats"] = ["not-a-spec"]

        errors = self.catalog_with_pack(mutate)
        self.assertTrue(any("unknown packaging_formats" in e for e in errors), errors)

    def test_pack_license_evidence_must_cover_every_license(self) -> None:
        def mutate(pack, root):
            pack["licenses"] = ["MIT", "Apache-2.0"]

        errors = self.catalog_with_pack(mutate)
        self.assertTrue(
            any("license evidence does not match licenses" in e for e in errors), errors
        )

    def test_pack_installs_and_not_a_system_are_required_prose(self) -> None:
        for field in ("installs", "not_a_system"):
            with self.subTest(field=field):

                def mutate(pack, root, field=field):
                    pack[field] = ""

                errors = self.catalog_with_pack(mutate)
                self.assertTrue(
                    any(f"{field} must be a non-empty string" in e for e in errors),
                    errors,
                )

    def test_pack_repo_cannot_also_be_a_published_system(self) -> None:
        def mutate(pack, root):
            projects = json.loads(
                (root / "directory" / "projects.json").read_text(encoding="utf-8")
            )
            pack["repo"] = next(
                p["repo"] for p in projects["projects"] if p.get("repo")
            )

        errors = self.catalog_with_pack(mutate)
        self.assertTrue(
            any("cannot be both a system and a pack" in e for e in errors), errors
        )

    def test_pack_repo_cannot_also_be_excluded(self) -> None:
        def mutate(pack, root):
            exclusions = json.loads(
                (root / "directory" / "exclusions.json").read_text(encoding="utf-8")
            )
            pack["repo"] = exclusions["entries"][0]["repo"]

        errors = self.catalog_with_pack(mutate)
        self.assertTrue(
            any("cannot be both included and excluded" in e for e in errors), errors
        )

    def test_pack_ids_must_be_unique_across_collections(self) -> None:
        def mutate(pack, root):
            specs = json.loads(
                (root / "directory" / "specifications.json").read_text(encoding="utf-8")
            )
            pack["id"] = specs["specifications"][0]["id"]

        errors = self.catalog_with_pack(mutate)
        self.assertTrue(
            any("appears in more than one collection" in e for e in errors), errors
        )

    def test_pack_repo_cannot_also_be_a_candidate(self) -> None:
        def mutate(pack, root):
            candidates = json.loads(
                (root / "directory" / "candidates.json").read_text(encoding="utf-8")
            )
            pack["repo"] = candidates["candidates"][0]["repo"]

        errors = self.catalog_with_pack(mutate)
        self.assertTrue(
            any("cannot be both candidates and packs" in e for e in errors), errors
        )

    def test_two_packs_cannot_share_a_repo(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        packs_path = root / "directory" / "packs.json"
        document = json.loads(packs_path.read_text(encoding="utf-8"))
        first = json.loads(json.dumps(self.SAMPLE_PACK))
        second = json.loads(json.dumps(self.SAMPLE_PACK))
        second["id"] = "sample-pack-two"
        document["packs"] = [first, second]
        self.write_json(packs_path, document)
        self.write_json(root / "web" / "packs.json", document)
        errors = validate(root)
        self.assertTrue(any("duplicate pack repository" in e for e in errors), errors)

    def test_packs_must_be_published_to_web(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        document = json.loads(
            (root / "directory" / "packs.json").read_text(encoding="utf-8")
        )
        document["verified_at"] = "2026-01-01"
        self.write_json(root / "directory" / "packs.json", document)
        errors = validate(root)
        self.assertTrue(
            any("web/packs.json is not synchronized" in error for error in errors),
            errors,
        )

    SAMPLE_LAB: ClassVar[dict] = {
        "id": "lab-sample",
        "name": "Sample Lab",
        "url": "https://example.com/",
        "description": "A synthetic lab used to exercise lab validation.",
        "lab_type": "ai_company",
        "headquarters": "us",
        "admission_basis": "reviewed_release",
        "display_order": 30,
        "organization_note": "One name covers the synthetic lab's models and API.",
        "catalog_names": ["Anthropic"],
        "systems": [],
        "channels": [
            {"kind": "news", "url": "https://example.com/news"},
            {"kind": "hugging_face", "url": "https://huggingface.co/sample-lab"},
        ],
        "safety_framework": {
            "title": "Sample Scaling Policy",
            "url": "https://example.com/policy",
            "verified_at": "2026-09-20",
        },
        "evidence": [
            {
                "kind": "web",
                "label": "Terms naming the synthetic lab's legal entity",
                "url": "https://example.com/terms",
                "verified_at": "2026-09-20",
            }
        ],
        "verified_at": "2026-09-24",
    }

    def catalog_with_labs(self, labs: list[dict], mutate_root=None) -> list[str]:
        """Validate a temporary catalog whose labs.json holds exactly these labs."""
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        if mutate_root is not None:
            mutate_root(root)
        labs_path = root / "directory" / "labs.json"
        document = json.loads(labs_path.read_text(encoding="utf-8"))
        document["labs"] = labs
        self.write_json(labs_path, document)
        self.write_json(root / "web" / "labs.json", document)
        return validate(root)

    def catalog_with_lab(self, mutate=None, mutate_root=None) -> list[str]:
        """Validate a temporary catalog holding one synthetic lab."""
        lab = json.loads(json.dumps(self.SAMPLE_LAB))
        if mutate is not None:
            mutate(lab)
        return self.catalog_with_labs([lab], mutate_root)

    def lab_errors(self, errors: list[str]) -> list[str]:
        return [error for error in errors if error.startswith("lab ")]

    def test_valid_lab_passes_validation(self) -> None:
        self.assertEqual(self.lab_errors(self.catalog_with_lab()), [])

    def test_lab_rejects_every_scoring_popularity_and_license_field(self) -> None:
        for field, value in (
            ("score", {"overall": 5}),
            ("score_profile", "model_access"),
            ("stars", 10),
            ("stars_verified_at", "2026-09-24"),
            ("system_family", "agent_system"),
            ("primary_role", "coding_agent_workflow"),
            ("licenses", ["MIT"]),
            ("source_model", "open_source"),
        ):
            with self.subTest(field=field):

                def mutate(lab, field=field, value=value):
                    lab[field] = value

                errors = self.catalog_with_lab(mutate)
                self.assertTrue(
                    any(f"{field} is never recorded on a lab" in e for e in errors),
                    errors,
                )

    def test_lab_fields_must_match_the_schema(self) -> None:
        def mutate(lab):
            del lab["organization_note"]
            lab["funding"] = "undisclosed"

        errors = self.catalog_with_lab(mutate)
        self.assertTrue(
            any(
                "missing=['organization_note'], extra=['funding']" in e for e in errors
            ),
            errors,
        )

    def test_lab_id_must_carry_the_lab_prefix(self) -> None:
        def mutate(lab):
            lab["id"] = "sample-lab"

        errors = self.catalog_with_lab(mutate)
        self.assertTrue(
            any("id must be a slug starting with lab-" in e for e in errors), errors
        )

    def test_lab_rejects_unknown_type_and_headquarters(self) -> None:
        for field, value, message in (
            ("lab_type", "startup", "unknown lab type"),
            ("headquarters", "atlantis", "unknown headquarters country"),
        ):
            with self.subTest(field=field):

                def mutate(lab, field=field, value=value):
                    lab[field] = value

                errors = self.catalog_with_lab(mutate)
                self.assertTrue(any(message in e for e in errors), errors)

    def test_lab_prose_and_parent_must_not_be_empty(self) -> None:
        for field, message in (
            ("organization_note", "organization_note must be a non-empty string"),
            ("parent_organization", "parent_organization must be a non-empty string"),
        ):
            with self.subTest(field=field):

                def mutate(lab, field=field):
                    lab[field] = " "

                errors = self.catalog_with_lab(mutate)
                self.assertTrue(any(message in e for e in errors), errors)

    def test_lab_catalog_names_must_name_catalog_records(self) -> None:
        def mutate(lab):
            lab["catalog_names"].append("Nobody The Catalog Names")

        errors = self.catalog_with_lab(mutate)
        self.assertTrue(
            any(
                "catalog name 'Nobody The Catalog Names' names no catalog record" in e
                for e in errors
            ),
            errors,
        )

    def test_lab_admission_basis_must_be_known_and_must_match_the_join(self) -> None:
        def service_despite_model(lab):
            lab["admission_basis"] = "reviewed_service"

        def as_unreviewed(lab):
            lab["admission_basis"] = "reviewed_release"
            lab["catalog_names"] = []

        errors = self.lab_errors(self.catalog_with_lab(service_despite_model))
        self.assertTrue(
            any("has a reviewed model release" in e for e in errors), errors
        )

        errors = self.lab_errors(self.catalog_with_lab(as_unreviewed))
        self.assertTrue(
            any("no qualifying reviewed release" in e for e in errors), errors
        )

    def test_lab_rejects_an_unknown_admission_basis(self) -> None:
        def mutate(lab):
            lab["admission_basis"] = "vibes"

        errors = self.lab_errors(self.catalog_with_lab(mutate))
        self.assertTrue(any("unknown admission basis" in e for e in errors), errors)

    def test_announcement_alone_cannot_admit_a_lab(self) -> None:
        def mutate(lab):
            lab["admission_basis"] = "frontier_announcement"
            lab["catalog_names"] = []

        errors = self.lab_errors(self.catalog_with_lab(mutate))
        self.assertTrue(any("unknown admission basis" in e for e in errors), errors)
        self.assertTrue(
            any("no qualifying reviewed release" in e for e in errors), errors
        )

    def test_lab_display_order_is_a_gapped_preview_precedence(self) -> None:
        """ADR 049: preview precedence is a positive multiple of ten.

        A free integer would let the field drift into an implied ranking with
        more precision than a three-slot preview has, and a missing one would
        leave a lab unordered wherever it is previewed.
        """

        self.assertEqual(self.lab_errors(self.catalog_with_lab(lambda lab: None)), [])

        for bad in ("10", 15, 0, -10, None, True):
            with self.subTest(display_order=bad):
                errors = self.lab_errors(
                    self.catalog_with_lab(
                        lambda lab, value=bad: lab.update(display_order=value)
                    )
                )
                self.assertTrue(
                    any("display_order" in error for error in errors), errors
                )

    def test_a_robot_maker_may_be_admitted_on_the_robot_it_makes(self) -> None:
        """ADR 053: a hardware maker joins on a reviewed robot.

        The Boston Dynamics shape: a `manufacturer` catalog name that reaches a
        robot record, no developer name, and no reviewed system.
        """

        def maker(mutate=None):
            def build(lab):
                lab["admission_basis"] = "reviewed_robot"
                lab["catalog_names"] = ["Boston Dynamics"]
                lab["systems"] = ["spot"]
                if mutate is not None:
                    mutate(lab)

            return build

        self.assertEqual(self.lab_errors(self.catalog_with_lab(maker())), [])

        errors = self.lab_errors(
            self.catalog_with_lab(
                maker(lambda lab: lab.update(catalog_names=["DeepInfra"]))
            )
        )
        self.assertTrue(any("manufacturer of spot" in e for e in errors), errors)

        # A maker needs a reviewed robot and must use any stronger basis.
        for stronger, lab in (
            ("reviewed_release", {"catalog_names": ["Anthropic"]}),
            ("reviewed_system", {"systems": ["aider"]}),
            (
                "missing robot",
                {"catalog_names": ["Boston Dynamics"], "systems": []},
            ),
        ):
            with self.subTest(basis=stronger):
                errors = self.lab_errors(
                    self.catalog_with_lab(
                        maker(lambda lab, patch=lab: lab.update(patch))
                    )
                )
                self.assertTrue(
                    any("admission basis" in error for error in errors), errors
                )

        # A robot id the catalog does not hold is not a join either.
        errors = self.lab_errors(
            self.catalog_with_lab(maker(lambda lab: lab.update(systems=["atlas"])))
        )
        self.assertTrue(any("systems" in error for error in errors), errors)

    def test_lab_research_locations_are_reviewed_and_separate_from_the_headquarters(
        self,
    ) -> None:
        """ADR 052: where the work happens is its own reviewed fact.

        It is optional, because absent means the catalog has not reviewed it, and
        it never restates the headquarters, which has its own field and rule.
        """

        def with_locations(value):
            def mutate(lab):
                if value is None:
                    lab.pop("research_locations", None)
                else:
                    lab["research_locations"] = value

            return mutate

        self.assertEqual(
            self.lab_errors(self.catalog_with_lab(with_locations(["kz"]))), []
        )
        self.assertEqual(self.lab_errors(self.catalog_with_lab(with_locations([]))), [])
        self.assertEqual(
            self.lab_errors(self.catalog_with_lab(with_locations(None))), []
        )

        for bad in (
            "kz",
            ["kz", "kz"],
            ["us"],
            ["none_listed"],
            ["zz"],
            ["kz", "in", "fr", "ch"],
        ):
            with self.subTest(research_locations=bad):
                errors = self.lab_errors(self.catalog_with_lab(with_locations(bad)))
                self.assertTrue(
                    any("research_location" in error for error in errors), errors
                )

    def test_lab_may_be_admitted_on_a_system_it_developed(self) -> None:
        """ADR 048: a research group joins from a system, not a release.

        The Stanford shape: no catalog name, because a system record names no
        organization, and one reviewed system in `systems`.
        """

        def mutate(lab):
            lab["admission_basis"] = "reviewed_system"
            lab["catalog_names"] = []
            lab["systems"] = ["dspy"]

        self.assertEqual(self.lab_errors(self.catalog_with_lab(mutate)), [])

    def test_system_based_lab_needs_a_system_and_no_release(self) -> None:
        def no_system(lab):
            lab["admission_basis"] = "reviewed_system"
            lab["catalog_names"] = []
            lab["systems"] = []

        errors = self.lab_errors(self.catalog_with_lab(no_system))
        self.assertTrue(
            any("no qualifying reviewed release" in e for e in errors), errors
        )

        def service_despite_a_system(lab):
            lab["admission_basis"] = "reviewed_service"
            lab["catalog_names"] = ["DeepInfra"]
            lab["systems"] = ["dspy"]

        errors = self.lab_errors(self.catalog_with_lab(service_despite_a_system))
        self.assertTrue(any("has a reviewed system" in e for e in errors), errors)

        def system_based_despite_a_release(lab):
            # Keeps the sample's Anthropic name, so the reviewed release is still
            # reachable and the basis is the thing that is wrong.
            lab["admission_basis"] = "reviewed_system"
            lab["systems"] = ["dspy"]

        errors = self.lab_errors(self.catalog_with_lab(system_based_despite_a_release))
        self.assertTrue(
            any("has a reviewed model release" in e for e in errors), errors
        )

    def test_unreviewed_release_lab_is_told_which_weaker_basis_fits(self) -> None:
        """A lab with no release is named the basis it can actually use."""

        def as_unreleased_system_based(lab):
            lab["admission_basis"] = "reviewed_release"
            lab["catalog_names"] = []
            lab["systems"] = ["dspy"]

        errors = self.lab_errors(self.catalog_with_lab(as_unreleased_system_based))
        self.assertTrue(any("must be reviewed_system" in e for e in errors), errors)

        def without_any_release(lab):
            lab["admission_basis"] = "reviewed_release"
            lab["catalog_names"] = []
            lab["systems"] = []

        errors = self.lab_errors(self.catalog_with_lab(without_any_release))
        self.assertTrue(
            any("no qualifying reviewed release" in e for e in errors), errors
        )

    def test_lab_service_basis_requires_an_exact_operator_and_no_stronger_link(
        self,
    ) -> None:
        documents = {
            name: json.loads((ROOT / "directory" / name).read_text(encoding="utf-8"))
            for name in ("models.json", "inference-services.json")
        }
        developers = {m["developer"] for m in documents["models.json"]["models"]}
        operator = next(
            service["operator"]
            for service in documents["inference-services.json"]["services"]
            if service["operator"] not in developers
        )

        def as_operator(lab):
            lab["catalog_names"] = [operator]
            lab["admission_basis"] = "reviewed_service"

        self.assertEqual(self.lab_errors(self.catalog_with_lab(as_operator)), [])

        def wrong_basis(lab):
            lab["catalog_names"] = [operator]

        errors = self.lab_errors(self.catalog_with_lab(wrong_basis))
        self.assertTrue(any("must be reviewed_service" in e for e in errors), errors)

        def robot_maker(lab):
            as_operator(lab)
            lab["catalog_names"].append("Boston Dynamics")
            lab["systems"] = ["spot"]

        errors = self.lab_errors(self.catalog_with_lab(robot_maker))
        self.assertTrue(any("must be reviewed_robot" in e for e in errors), errors)

        def without_service(lab):
            lab["admission_basis"] = "reviewed_service"
            lab["catalog_names"] = ["Boston Dynamics"]

        errors = self.lab_errors(self.catalog_with_lab(without_service))
        self.assertTrue(
            any("no qualifying reviewed release" in e for e in errors), errors
        )
        self.assertFalse(any("names no catalog record" in e for e in errors), errors)

    def test_lab_systems_must_name_published_systems(self) -> None:
        def mutate(lab):
            lab["systems"] = ["not-a-published-system"]

        errors = self.catalog_with_lab(mutate)
        self.assertTrue(
            any("unknown systems ['not-a-published-system']" in e for e in errors),
            errors,
        )

    def test_lab_github_and_hugging_face_channels_name_an_organization(self) -> None:
        for kind, url in (
            ("github", "https://github.com/anthropics/claude-code"),
            ("github", "https://github.com/anthropics/"),
            ("hugging_face", "https://huggingface.co/sample-lab/model"),
        ):
            with self.subTest(url=url):

                def mutate(lab, kind=kind, url=url):
                    lab["channels"].append({"kind": kind, "url": url})

                errors = self.catalog_with_lab(mutate)
                self.assertTrue(
                    any(
                        f"a {kind} channel must be an organization URL" in e
                        for e in errors
                    ),
                    errors,
                )

    def test_lab_channels_need_a_known_kind_and_a_unique_url(self) -> None:
        def unknown_kind(lab):
            lab["channels"].append({"kind": "social", "url": "https://example.com/x"})

        def duplicate(lab):
            lab["channels"].append(dict(lab["channels"][0]))

        for mutate, message in (
            (unknown_kind, "unknown channel kind 'social'"),
            (duplicate, "channel URLs must be unique"),
        ):
            with self.subTest(message=message):
                errors = self.catalog_with_lab(mutate)
                self.assertTrue(any(message in e for e in errors), errors)

    def test_lab_safety_framework_is_optional_but_complete_and_dated(self) -> None:
        def absent(lab):
            del lab["safety_framework"]

        self.assertEqual(self.lab_errors(self.catalog_with_lab(absent)), [])

        def incomplete(lab):
            del lab["safety_framework"]["title"]

        def future(lab):
            lab["safety_framework"]["verified_at"] = "2026-09-25"

        for mutate, message in (
            (incomplete, "safety_framework must have exactly"),
            (future, "safety_framework verified_at must not be after"),
        ):
            with self.subTest(message=message):
                errors = self.catalog_with_lab(mutate)
                self.assertTrue(any(message in e for e in errors), errors)

    def test_lab_must_list_every_system_in_its_github_organizations(self) -> None:
        def mutate(lab):
            lab["channels"].append(
                {"kind": "github", "url": "https://github.com/anthropics"}
            )

        errors = self.catalog_with_lab(mutate)
        self.assertTrue(
            any(
                "system claude-code is published from the lab's GitHub organization "
                "anthropics but is not listed in systems" in e
                for e in errors
            ),
            errors,
        )

        def listed(lab):
            mutate(lab)
            lab["systems"] = ["claude-agent-sdk", "claude-code"]

        self.assertEqual(self.lab_errors(self.catalog_with_lab(listed)), [])

    def test_lab_cannot_leave_a_models_dev_namespace_split(self) -> None:
        def rename_one_developer(root):
            for folder in ("directory", "web"):
                path = root / folder / "models.json"
                document = json.loads(path.read_text(encoding="utf-8"))
                model = next(
                    m
                    for m in document["models"]
                    if m["developer"] == "Anthropic"
                    and str(m.get("source_id")).startswith("anthropic/")
                )
                model["developer"] = "Anthropic PBC"
                self.write_json(path, document)

        errors = self.catalog_with_lab(mutate_root=rename_one_developer)
        self.assertTrue(
            any(
                "models.dev namespace anthropic is split" in e
                and "'Anthropic PBC'" in e
                for e in errors
            ),
            errors,
        )

    def test_lab_aliases_check_each_shared_namespace_once(self) -> None:
        joins = index_lab_joins(
            {
                "models": [
                    {"id": "a", "source_id": "first/a", "developer": "Lab"},
                    {"id": "b", "source_id": "first/b", "developer": "Alias"},
                    {"id": "c", "source_id": "first/c", "developer": "Other"},
                    {"id": "d", "source_id": "second/d", "developer": "Alias"},
                    {"id": "e", "source_id": "second/e", "developer": "Other"},
                    {"id": "f", "source_id": None, "developer": "Lab"},
                    {"id": "g", "source_id": "third/g", "developer": "Other"},
                ],
                "projects": [
                    {"id": "listed", "repo": "Owner/a"},
                    {"id": "missing", "repo": "OWNER/b"},
                ],
            }
        )
        errors: list[str] = []
        validate_lab_joins(
            "lab", {"Lab", "Alias"}, {"listed"}, {"owner"}, joins, errors
        )
        self.assertEqual(3, len(errors), errors)
        self.assertTrue(any("namespace first is split: c " in e for e in errors))
        self.assertTrue(any("namespace second is split: e " in e for e in errors))
        self.assertTrue(any("system missing is published" in e for e in errors))

    def test_two_labs_cannot_claim_the_same_name_system_or_organization(
        self,
    ) -> None:
        first = json.loads(json.dumps(self.SAMPLE_LAB))
        first["systems"] = ["claude-code", "claude-agent-sdk"]
        first["channels"].append(
            {"kind": "github", "url": "https://github.com/anthropics"}
        )
        second = json.loads(json.dumps(first))
        second["id"] = "lab-sample-two"
        errors = self.catalog_with_labs([first, second])
        for message in (
            "catalog name 'Anthropic' already belongs to lab-sample",
            "system 'claude-code' already belongs to lab-sample",
            "GitHub organization 'anthropics' already belongs to lab-sample",
        ):
            with self.subTest(message=message):
                self.assertTrue(any(message in e for e in errors), errors)

    def test_labs_must_be_published_to_web(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        document = json.loads(
            (root / "directory" / "labs.json").read_text(encoding="utf-8")
        )
        document["verified_at"] = "2026-01-01"
        self.write_json(root / "directory" / "labs.json", document)
        errors = validate(root)
        self.assertTrue(
            any("web/labs.json is not synchronized" in error for error in errors),
            errors,
        )

    SAMPLE_ROBOT: ClassVar[dict] = {
        "id": "sample-robot",
        "name": "Sample Robot",
        "manufacturer": "Example Robotics",
        "url": "https://robots.example/sample",
        "first_party_domains": ["robots.example", "github.com/example-robotics"],
        "description": "A humanoid whose maker documents a vision-language-action model.",
        "form_factor": "humanoid",
        "availability": "reservation",
        "availability_note": "Reservations open in two regions.",
        "ai_basis": ["vendor_named_model"],
        "named_models": [
            {
                "name": "Sample-VLA",
                "kind": "vision_language_action",
                "role_note": "The vendor says it turns camera frames and a spoken request into arm and hand motion.",
                "evidence_label": "Model announcement",
            }
        ],
        "research_confidence": "medium",
        "hardware": {
            "compute": "Not published.",
            "sensors": "Two head cameras and a depth sensor, per the spec sheet.",
            "actuation": "Electric actuators in both arms and hands.",
            "power": "Not published.",
        },
        "developer_access": "The vendor documents no SDK.",
        "terms": ["terms_of_sale"],
        "terms_note": "Terms of sale cover the purchase and name no software licence.",
        "terms_evidence": [
            {
                "terms_kind": "terms_of_sale",
                "scope": "Purchase terms",
                "kind": "web_terms",
                "url": "https://robots.example/terms",
                "verified_at": "2026-09-20",
            }
        ],
        "not_verified": "The model named here is the maker's own claim and is not verified by the Atlas; every source is a web page the maker can change.",
        "status": "active",
        "evidence": [
            {
                "kind": "web",
                "role": "product_page",
                "label": "Product page",
                "url": "https://robots.example/sample",
                "verified_at": "2026-09-20",
            },
            {
                "kind": "web",
                "role": "technical_documentation",
                "label": "Spec sheet",
                "url": "https://docs.robots.example/sample/specs",
                "verified_at": "2026-09-20",
            },
            {
                "kind": "web",
                "role": "named_model",
                "label": "Model announcement",
                "url": "https://robots.example/news/sample-vla",
                "verified_at": "2026-09-20",
            },
        ],
        "verified_at": "2026-09-20",
    }

    def catalog_with_robot(self, mutate=None, extra_robots=None) -> list[str]:
        """Validate a temporary catalog holding one synthetic robot.

        ``extra_robots`` lets a test add further robot records (e.g. to exercise
        a duplicate repo or url across two robots) without duplicating the whole
        fixture; ``mutate`` still only ever edits the first (primary) robot.
        """
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        robots_path = root / "directory" / "robots.json"
        document = json.loads(robots_path.read_text(encoding="utf-8"))
        robot = json.loads(json.dumps(self.SAMPLE_ROBOT))
        document["robots"] = [robot, *(extra_robots or [])]
        if mutate is not None:
            mutate(robot, root)
        self.write_json(robots_path, document)
        self.write_json(root / "web" / "robots.json", document)
        return validate(root)

    def test_the_committed_robots_collection_validates(self) -> None:
        self.assertEqual([], validate(ROOT))

    def test_robot_taxonomy_groups_exist(self) -> None:
        taxonomy = json.loads(
            (ROOT / "directory" / "taxonomy.json").read_text(encoding="utf-8")
        )
        self.assertEqual(
            ["humanoid", "quadruped", "arm", "mobile_manipulator", "other"],
            [item["id"] for item in taxonomy["robot_form_factors"]],
        )
        self.assertEqual(
            [
                "orderable",
                "reservation",
                "enterprise_sales",
                "research_only",
                "announced",
            ],
            [item["id"] for item in taxonomy["robot_availability"]],
        )
        self.assertEqual(
            [
                "vision_language_action",
                "language_or_vision_language",
                "reinforcement_learning_policy",
                "other_learned",
            ],
            [item["id"] for item in taxonomy["robot_model_kinds"]],
        )
        self.assertEqual(
            [
                "terms_of_sale",
                "sdk_license",
                "software_terms",
                "warranty_only",
                "none_published",
            ],
            [item["id"] for item in taxonomy["robot_terms_kinds"]],
        )
        self.assertEqual(
            ["vendor_named_model", "open_model_interface"],
            [item["id"] for item in taxonomy["robot_ai_bases"]],
        )

    def test_valid_robot_passes_validation(self) -> None:
        errors = self.catalog_with_robot()
        self.assertFalse([e for e in errors if "sample-robot" in e], errors)

    def test_robot_rejects_every_scoring_price_and_popularity_field(self) -> None:
        for field, value in (
            ("score", {"overall": 5}),
            ("score_profile", "agent_system"),
            ("system_family", "agent_system"),
            ("primary_role", "coding_agent"),
            ("stars", 10),
            ("stars_verified_at", "2026-09-20"),
            ("price", "$20,000"),
            ("price_usd", 20000),
            ("benchmarks", {"lift_kg": 20}),
        ):
            with self.subTest(field=field):

                def mutate(robot, root, field=field, value=value):
                    robot[field] = value

                errors = self.catalog_with_robot(mutate)
                self.assertTrue(
                    any(f"{field} is never recorded on a robot" in e for e in errors),
                    errors,
                )

    def test_robot_rejects_unknown_and_missing_fields(self) -> None:
        def add_unknown(robot, root):
            robot["payload_kg"] = 3

        def drop_required(robot, root):
            del robot["not_verified"]

        for mutate, needle in (
            (add_unknown, "extra=['payload_kg']"),
            (drop_required, "missing=['not_verified']"),
        ):
            with self.subTest(needle=needle):
                errors = self.catalog_with_robot(mutate)
                self.assertTrue(any(needle in e for e in errors), errors)

    def test_robot_enums_come_from_the_taxonomy(self) -> None:
        for field, needle in (
            ("form_factor", "unknown form factor"),
            ("availability", "unknown availability"),
            ("status", "unknown status"),
            ("research_confidence", "unknown research confidence"),
        ):
            with self.subTest(field=field):

                def mutate(robot, root, field=field):
                    robot[field] = "not-a-value"

                errors = self.catalog_with_robot(mutate)
                self.assertTrue(any(needle in e for e in errors), errors)

    def test_robot_superseded_status_names_a_successor_robot(self) -> None:
        def missing(robot, root):
            robot["status"] = "superseded"

        def stray(robot, root):
            robot["superseded_by"] = "sample-robot-2"

        def itself(robot, root):
            robot["status"] = "superseded"
            robot["superseded_by"] = "sample-robot"

        def unknown(robot, root):
            robot["status"] = "superseded"
            robot["superseded_by"] = "no-such-robot"

        for mutate, needle in (
            (missing, "superseded status requires superseded_by"),
            (stray, "superseded_by requires the superseded status"),
            (itself, "a robot cannot supersede itself"),
            (unknown, "superseded_by must name a robot record"),
        ):
            with self.subTest(needle=needle):
                errors = self.catalog_with_robot(mutate)
                self.assertTrue(any(needle in e for e in errors), errors)

    def test_robot_ai_basis_agrees_with_named_models(self) -> None:
        def named_without_basis(robot, root):
            robot["ai_basis"] = ["open_model_interface"]

        def basis_without_named(robot, root):
            robot["named_models"] = []

        def unknown_basis(robot, root):
            robot["ai_basis"] = ["autonomy"]

        def no_basis(robot, root):
            robot["ai_basis"] = []

        for mutate, needle in (
            (
                named_without_basis,
                "vendor_named_model must be in ai_basis exactly when "
                "named_models is non-empty",
            ),
            (
                basis_without_named,
                "vendor_named_model must be in ai_basis exactly when "
                "named_models is non-empty",
            ),
            (unknown_basis, "unknown ai_basis"),
            (no_basis, "ai_basis must be a non-empty list"),
        ):
            with self.subTest(mutate=mutate.__name__):
                errors = self.catalog_with_robot(mutate)
                self.assertTrue(any(needle in e for e in errors), errors)

    def test_robot_named_model_has_a_closed_shape_and_a_known_kind(self) -> None:
        def extra_key(robot, root):
            robot["named_models"][0]["parameters"] = "7B"

        def bad_kind(robot, root):
            robot["named_models"][0]["kind"] = "planner"

        for mutate, needle in (
            (extra_key, "named_models entries must carry exactly"),
            (bad_kind, "unknown named model kind"),
        ):
            with self.subTest(needle=needle):
                errors = self.catalog_with_robot(mutate)
                self.assertTrue(any(needle in e for e in errors), errors)

    def test_robot_hardware_is_four_prose_fields(self) -> None:
        def numeric(robot, root):
            robot["hardware"]["payload_kg"] = 3

        def empty(robot, root):
            robot["hardware"]["compute"] = " "

        for mutate, needle in (
            (numeric, "hardware must carry exactly"),
            (empty, "hardware.compute must be a non-empty string"),
        ):
            with self.subTest(needle=needle):
                errors = self.catalog_with_robot(mutate)
                self.assertTrue(any(needle in e for e in errors), errors)

    def test_robot_evidence_must_cover_the_roles_its_basis_requires(self) -> None:
        def no_product_page(robot, root):
            robot["evidence"] = [
                i for i in robot["evidence"] if i["role"] != "product_page"
            ]

        def interface_without_source(robot, root):
            robot["ai_basis"] = ["vendor_named_model", "open_model_interface"]

        for mutate, needle in (
            (no_product_page, "evidence lacks required roles ['product_page']"),
            (
                interface_without_source,
                "evidence lacks required roles ['model_interface']",
            ),
        ):
            with self.subTest(mutate=mutate.__name__):
                errors = self.catalog_with_robot(mutate)
                self.assertTrue(any(needle in e for e in errors), errors)

    def test_robot_may_rest_on_an_open_model_interface_alone(self) -> None:
        def mutate(robot, root):
            robot["ai_basis"] = ["open_model_interface"]
            robot["named_models"] = []
            robot["evidence"] = [
                item for item in robot["evidence"] if item["role"] == "product_page"
            ] + [
                {
                    "kind": "web",
                    "role": "model_interface",
                    "label": "Policy SDK guide",
                    "url": "https://docs.robots.example/sdk/policy",
                    "verified_at": "2026-09-20",
                }
            ]

        errors = self.catalog_with_robot(mutate)
        self.assertFalse([e for e in errors if "sample-robot" in e], errors)

    def test_robot_unpinnable_is_true_and_only_on_web_evidence(self) -> None:
        def ok(robot, root):
            robot["evidence"][2]["unpinnable"] = True

        def falsy(robot, root):
            robot["evidence"][2]["unpinnable"] = False

        def on_git_blob(robot, root):
            robot["repo"] = "example-robotics/sample-sdk"
            robot["evidence"].append(
                {
                    "kind": "git_blob",
                    "role": "supporting",
                    "label": "SDK README",
                    "path": "README.md",
                    "url": "https://github.com/example-robotics/sample-sdk/blob/main/README.md",
                    "blob_sha": "a" * 40,
                    "immutable_url": "https://api.github.com/repos/example-robotics/sample-sdk/git/blobs/"
                    + "a" * 40,
                    "unpinnable": True,
                }
            )

        self.assertFalse(
            [e for e in self.catalog_with_robot(ok) if "sample-robot" in e]
        )
        self.assertTrue(
            any(
                "unpinnable must be true when present" in e
                for e in self.catalog_with_robot(falsy)
            )
        )
        self.assertTrue(
            any(
                "unpinnable must be true when present" in e
                for e in self.catalog_with_robot(on_git_blob)
            )
        )

    def test_robot_evidence_role_is_required_and_closed(self) -> None:
        def missing(robot, root):
            del robot["evidence"][0]["role"]

        def unknown(robot, root):
            robot["evidence"][0]["role"] = "press"

        for mutate in (missing, unknown):
            with self.subTest(mutate=mutate.__name__):
                errors = self.catalog_with_robot(mutate)
                self.assertTrue(
                    any("unknown evidence role" in e for e in errors), errors
                )

    def test_robot_named_model_label_must_resolve_to_a_named_model_source(self) -> None:
        def dangling(robot, root):
            robot["named_models"][0]["evidence_label"] = "No such source"

        def wrong_role(robot, root):
            robot["named_models"][0]["evidence_label"] = "Product page"

        for mutate in (dangling, wrong_role):
            with self.subTest(mutate=mutate.__name__):
                errors = self.catalog_with_robot(mutate)
                self.assertTrue(
                    any("does not name a named_model source" in e for e in errors),
                    errors,
                )

    def test_robot_urls_must_be_first_party(self) -> None:
        def press(robot, root):
            robot["evidence"][2]["url"] = "https://news.example.org/sample-vla"

        def lookalike(robot, root):
            robot["evidence"][2]["url"] = "https://evilrobots.example/sample-vla"

        def foreign_terms(robot, root):
            robot["terms_evidence"][0]["url"] = "https://retailer.example.org/terms"

        for mutate in (press, lookalike, foreign_terms):
            with self.subTest(mutate=mutate.__name__):
                errors = self.catalog_with_robot(mutate)
                self.assertTrue(any("is not first-party" in e for e in errors), errors)

    def test_robot_first_party_domains_accept_subdomains_and_github_orgs(self) -> None:
        def mutate(robot, root):
            robot["repo"] = "example-robotics/sample-sdk"
            robot["evidence"].append(
                {
                    "kind": "git_blob",
                    "role": "supporting",
                    "label": "SDK README",
                    "path": "README.md",
                    "url": "https://github.com/example-robotics/sample-sdk/blob/main/README.md",
                    "blob_sha": "a" * 40,
                    "immutable_url": "https://api.github.com/repos/example-robotics/sample-sdk/git/blobs/"
                    + "a" * 40,
                }
            )

        errors = self.catalog_with_robot(mutate)
        self.assertFalse([e for e in errors if "sample-robot" in e], errors)

    def test_robot_first_party_domains_are_bare_hosts_or_github_orgs(self) -> None:
        for value in (
            "https://robots.example",
            "robots.example/path",
            "",
        ):
            with self.subTest(value=value):

                def mutate(robot, root, value=value):
                    robot["first_party_domains"] = [value]

                errors = self.catalog_with_robot(mutate)
                self.assertTrue(
                    any("first_party_domains entries must be" in e for e in errors),
                    errors,
                )

    def test_robot_product_page_anchors_the_first_party_list(self) -> None:
        def mutate(robot, root):
            robot["first_party_domains"] = [
                "docs.robots.example",
                "github.com/example-robotics",
            ]

        errors = self.catalog_with_robot(mutate)
        self.assertTrue(
            any(
                "url 'https://robots.example/sample' is not first-party" in e
                for e in errors
            ),
            errors,
        )

    def test_robot_first_party_domains_refuse_multi_tenant_hosts(self) -> None:
        for value in (
            "github.io",
            "huggingface.co",
            "youtube.com",
            "medium.com",
            "notion.site",
            "raw.githubusercontent.com",
            "www.youtube.com",
            "hf.co",
            "github.com",
        ):
            with self.subTest(value=value):

                def mutate(robot, root, value=value):
                    robot["first_party_domains"].append(value)

                errors = self.catalog_with_robot(mutate)
                self.assertTrue(any("is a shared host" in e for e in errors), errors)

    def test_robot_first_party_domains_refuse_shared_host_subdomains(self) -> None:
        # A maker's own vendor.github.io page is not a valid bare first-party
        # entry either, because it still ends in the shared github.io host: cite
        # the maker's org via github.com/<org> instead (docs/ROBOTS.md step 1).
        def mutate(robot, root):
            robot["first_party_domains"].append("vendor.github.io")

        errors = self.catalog_with_robot(mutate)
        self.assertTrue(any("is a shared host" in e for e in errors), errors)

    def test_robot_first_party_domains_refuse_public_suffixes(self) -> None:
        # co.uk and com.au are public suffixes, not a maker's own registrable
        # domain: nobody's site is "co.uk" itself, so a bare entry equal to one
        # is refused with a distinct message from the shared-host one above.
        for value in ("co.uk", "com.au"):
            with self.subTest(value=value):

                def mutate(robot, root, value=value):
                    robot["first_party_domains"].append(value)

                errors = self.catalog_with_robot(mutate)
                self.assertTrue(any("is a public suffix" in e for e in errors), errors)

    def test_robot_first_party_domains_accept_domain_under_public_suffix(
        self,
    ) -> None:
        # Unlike a shared host, a public suffix is not itself a platform any
        # tenant can register onto: engineeredarts.co.uk is the maker's own
        # registrable domain and must validate cleanly.
        def mutate(robot, root):
            robot["url"] = "https://engineeredarts.co.uk/sample"
            robot["first_party_domains"] = ["engineeredarts.co.uk"]
            robot["evidence"][0]["url"] = "https://engineeredarts.co.uk/sample"
            robot["evidence"][1]["url"] = (
                "https://docs.engineeredarts.co.uk/sample/specs"
            )
            robot["evidence"][2]["url"] = "https://engineeredarts.co.uk/news/sample-vla"
            robot["terms_evidence"][0]["url"] = "https://engineeredarts.co.uk/terms"

        errors = self.catalog_with_robot(mutate)
        self.assertFalse([e for e in errors if "sample-robot" in e], errors)

    def test_robot_none_published_stands_alone_and_permits_no_terms_evidence(
        self,
    ) -> None:
        def alone(robot, root):
            robot["terms"] = ["none_published"]
            robot["terms_evidence"] = []

        def mixed(robot, root):
            robot["terms"] = ["none_published", "terms_of_sale"]

        def uncovered(robot, root):
            robot["terms"] = ["terms_of_sale", "sdk_license"]

        self.assertFalse(
            [e for e in self.catalog_with_robot(alone) if "sample-robot" in e]
        )
        self.assertTrue(
            any(
                "none_published must appear alone" in e
                for e in self.catalog_with_robot(mixed)
            )
        )
        self.assertTrue(
            any(
                "terms evidence does not match terms" in e
                for e in self.catalog_with_robot(uncovered)
            )
        )

    def test_robot_terms_evidence_unpinnable_must_be_true_when_present(self) -> None:
        def falsy(robot, root):
            robot["terms_evidence"][0]["unpinnable"] = False

        errors = self.catalog_with_robot(falsy)
        self.assertTrue(
            any(
                "terms evidence unpinnable must be true when present" in e
                for e in errors
            ),
            errors,
        )

    def test_robot_urls_accept_a_trailing_dot_fqdn(self) -> None:
        def mutate(robot, root):
            robot["evidence"][2]["url"] = "https://robots.example./news/sample-vla"

        errors = self.catalog_with_robot(mutate)
        self.assertFalse([e for e in errors if "sample-robot" in e], errors)

    def test_robot_non_string_terms_kind_is_an_error_not_a_crash(self) -> None:
        def mutate(robot, root):
            robot["terms_evidence"][0]["terms_kind"] = ["terms_of_sale"]

        errors = self.catalog_with_robot(mutate)
        self.assertTrue(
            any("terms evidence terms_kind must be a string" in e for e in errors),
            errors,
        )

    def test_robot_non_string_evidence_role_is_an_error_not_a_crash(self) -> None:
        def mutate(robot, root):
            robot["evidence"][0]["role"] = ["product_page"]

        errors = self.catalog_with_robot(mutate)
        self.assertTrue(any("unknown evidence role" in e for e in errors), errors)

    def test_robot_non_string_evidence_label_is_an_error_not_a_crash(self) -> None:
        def mutate(robot, root):
            robot["evidence"][2]["label"] = {"en": "Model announcement"}

        errors = self.catalog_with_robot(mutate)
        self.assertTrue(
            any("does not name a named_model source" in e for e in errors), errors
        )

    def test_robot_non_string_named_model_evidence_label_is_an_error_not_a_crash(
        self,
    ) -> None:
        def mutate(robot, root):
            robot["named_models"][0]["evidence_label"] = ["Model announcement"]

        errors = self.catalog_with_robot(mutate)
        self.assertTrue(
            any(
                "named_models.evidence_label must be a non-empty string" in e
                for e in errors
            ),
            errors,
        )

    def test_robot_non_string_form_factor_is_an_error_not_a_crash(self) -> None:
        def mutate(robot, root):
            robot["form_factor"] = ["humanoid"]

        errors = self.catalog_with_robot(mutate)
        self.assertTrue(any("unknown form factor" in e for e in errors), errors)

    def test_robot_non_string_availability_is_an_error_not_a_crash(self) -> None:
        def mutate(robot, root):
            robot["availability"] = {"value": "orderable"}

        errors = self.catalog_with_robot(mutate)
        self.assertTrue(any("unknown availability" in e for e in errors), errors)

    def test_robot_non_string_status_is_an_error_not_a_crash(self) -> None:
        def mutate(robot, root):
            robot["status"] = ["active"]

        errors = self.catalog_with_robot(mutate)
        self.assertTrue(any("unknown status" in e for e in errors), errors)

    def test_robot_non_string_research_confidence_is_an_error_not_a_crash(
        self,
    ) -> None:
        def mutate(robot, root):
            robot["research_confidence"] = ["medium"]

        errors = self.catalog_with_robot(mutate)
        self.assertTrue(any("unknown research confidence" in e for e in errors), errors)

    def test_robot_non_string_named_model_kind_is_an_error_not_a_crash(self) -> None:
        def mutate(robot, root):
            robot["named_models"][0]["kind"] = ["vision_language_action"]

        errors = self.catalog_with_robot(mutate)
        self.assertTrue(any("unknown named model kind" in e for e in errors), errors)

    def test_robot_nested_list_in_ai_basis_is_an_error_not_a_crash(self) -> None:
        def mutate(robot, root):
            robot["ai_basis"] = ["vendor_named_model", ["open_model_interface"]]

        errors = self.catalog_with_robot(mutate)
        self.assertTrue(
            any("ai_basis must contain only strings" in e for e in errors), errors
        )

    def test_robot_nested_list_in_terms_is_an_error_not_a_crash(self) -> None:
        def mutate(robot, root):
            robot["terms"] = ["terms_of_sale", ["sdk_license"]]

        errors = self.catalog_with_robot(mutate)
        self.assertTrue(
            any("terms must contain only strings" in e for e in errors), errors
        )

    def test_robot_malformed_url_is_not_first_party_not_a_crash(self) -> None:
        def mutate(robot, root):
            robot["evidence"][0]["url"] = "https://[bad"

        errors = self.catalog_with_robot(mutate)
        self.assertTrue(any("is not first-party" in e for e in errors), errors)

    def test_robot_out_of_range_port_is_not_first_party(self) -> None:
        def mutate(robot, root):
            robot["url"] = "https://robots.example:99999/sample"

        errors = self.catalog_with_robot(mutate)
        self.assertTrue(any("is not first-party" in e for e in errors), errors)

    def test_robot_ids_must_be_unique_across_collections(self) -> None:
        def mutate(robot, root):
            specs = json.loads(
                (root / "directory" / "specifications.json").read_text(encoding="utf-8")
            )
            robot["id"] = specs["specifications"][0]["id"]

        errors = self.catalog_with_robot(mutate)
        self.assertTrue(
            any("appears in more than one collection" in e for e in errors), errors
        )

    def test_robot_related_ids_must_exist(self) -> None:
        for field in ("related_systems", "related_models", "related_robots"):
            with self.subTest(field=field):

                def mutate(robot, root, field=field):
                    robot[field] = ["no-such-record"]

                errors = self.catalog_with_robot(mutate)
                self.assertTrue(any(f"unknown {field}" in e for e in errors), errors)

    def test_robot_cannot_relate_to_itself(self) -> None:
        def mutate(robot, root):
            robot["related_robots"] = ["sample-robot"]

        errors = self.catalog_with_robot(mutate)
        self.assertTrue(any("cannot relate to itself" in e for e in errors), errors)

    def test_robot_url_cannot_duplicate_a_system_url(self) -> None:
        def mutate(robot, root):
            projects = json.loads(
                (root / "directory" / "projects.json").read_text(encoding="utf-8")
            )
            repoless = next(p for p in projects["projects"] if p.get("repo") is None)
            robot["url"] = repoless["url"]
            robot["first_party_domains"] = [
                urllib.parse.urlsplit(repoless["url"]).hostname
            ]

        errors = self.catalog_with_robot(mutate)
        self.assertTrue(any("is already a system record" in e for e in errors), errors)

    def test_robot_repo_cannot_also_be_a_published_system(self) -> None:
        def mutate(robot, root):
            projects = json.loads(
                (root / "directory" / "projects.json").read_text(encoding="utf-8")
            )
            robot["repo"] = next(
                p["repo"] for p in projects["projects"] if p.get("repo")
            )

        errors = self.catalog_with_robot(mutate)
        self.assertTrue(
            any("cannot be both a system and a robot" in e for e in errors), errors
        )

    def test_robot_repo_cannot_also_be_a_pack(self) -> None:
        def mutate(robot, root):
            packs = json.loads(
                (root / "directory" / "packs.json").read_text(encoding="utf-8")
            )
            robot["repo"] = packs["packs"][0]["repo"]

        errors = self.catalog_with_robot(mutate)
        self.assertTrue(
            any("cannot be both a pack and a robot" in e for e in errors), errors
        )

    def test_robot_repo_cannot_also_be_a_candidate(self) -> None:
        def mutate(robot, root):
            candidates = json.loads(
                (root / "directory" / "candidates.json").read_text(encoding="utf-8")
            )
            robot["repo"] = candidates["candidates"][0]["repo"]

        errors = self.catalog_with_robot(mutate)
        self.assertTrue(
            any("cannot be both candidates and robots" in e for e in errors), errors
        )

    def test_robot_repo_cannot_also_be_excluded(self) -> None:
        def mutate(robot, root):
            exclusions = json.loads(
                (root / "directory" / "exclusions.json").read_text(encoding="utf-8")
            )
            robot["repo"] = exclusions["entries"][0]["repo"]

        errors = self.catalog_with_robot(mutate)
        self.assertTrue(
            any("cannot be both included and excluded" in e for e in errors), errors
        )

    def test_two_robots_cannot_share_a_repo(self) -> None:
        second = json.loads(json.dumps(self.SAMPLE_ROBOT))
        second["id"] = "sample-robot-two"
        second["url"] = "https://robots.example/sample-two"

        def mutate(robot, root):
            robot["repo"] = "example-robotics/sdk"
            second["repo"] = "example-robotics/sdk"

        errors = self.catalog_with_robot(mutate, extra_robots=[second])
        self.assertTrue(any("duplicate robot repository" in e for e in errors), errors)

    def test_two_robots_cannot_share_a_url(self) -> None:
        second = json.loads(json.dumps(self.SAMPLE_ROBOT))
        second["id"] = "sample-robot-two"

        errors = self.catalog_with_robot(extra_robots=[second])
        self.assertTrue(any("duplicate robot url" in e for e in errors), errors)

    def test_robot_superseded_by_list_is_an_error_not_a_crash(self) -> None:
        def mutate(robot, root):
            robot["status"] = "superseded"
            robot["superseded_by"] = ["sample-robot-2"]

        errors = self.catalog_with_robot(mutate)
        self.assertTrue(
            any("superseded_by must name a robot record" in e for e in errors), errors
        )

    def test_robot_related_robots_dict_entry_is_an_error_not_a_crash(self) -> None:
        def mutate(robot, root):
            robot["related_robots"] = [{"id": "sample-robot-2"}]

        errors = self.catalog_with_robot(mutate)
        self.assertTrue(
            any("related_robots must contain only strings" in e for e in errors),
            errors,
        )

    def catalog_with_malformed_record(
        self, document: str, key: str, entry: object
    ) -> list[str]:
        """Validate a temporary catalog whose collection holds a non-object entry."""
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        path = root / "directory" / document
        value = json.loads(path.read_text(encoding="utf-8"))
        value[key].append(entry)
        self.write_json(path, value)
        self.write_json(root / "web" / document, value)
        return validate(root)

    def test_a_non_object_project_is_reported_rather_than_crashing_the_run(
        self,
    ) -> None:
        """A malformed entry must not deny the operator every other error in the catalog."""
        errors = self.catalog_with_malformed_record(
            "projects.json", "projects", "not a project"
        )
        self.assertTrue(
            any("every project must be an object" in error for error in errors), errors
        )

    def test_a_non_object_record_never_crashes_any_collection(self) -> None:
        for document, key, message in (
            ("projects.json", "projects", "every project must be an object"),
            (
                "specifications.json",
                "specifications",
                "every specification must be an object",
            ),
            ("inference-services.json", "services", "every service must be an object"),
            ("local-runtimes.json", "runtimes", "every runtime must be an object"),
            ("models.json", "models", "every model must be an object"),
            ("packs.json", "packs", "every pack must be an object"),
            ("robots.json", "robots", "every robot must be an object"),
        ):
            with self.subTest(document=document):
                errors = self.catalog_with_malformed_record(
                    document, key, ["not", "a", "record"]
                )
                self.assertTrue(any(message in error for error in errors), errors)

    def test_model_candidates_must_not_be_published(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        (root / "web" / "model-candidates.json").write_text("{}\n", encoding="utf-8")

        errors = validate(root)

        self.assertTrue(
            any(
                "provisional model candidates must not be published" in error
                for error in errors
            ),
            errors,
        )

    def test_model_dispositions_must_not_be_published(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        (root / "web" / "model-dispositions.json").write_text("{}\n", encoding="utf-8")

        errors = validate(root)

        self.assertTrue(
            any(
                "model hold and exclusion decisions must not be published" in error
                for error in errors
            ),
            errors,
        )

    def test_model_dispositions_reject_unknown_source_ids(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        path = root / "directory" / "model-dispositions.json"
        document = json.loads(path.read_text(encoding="utf-8"))
        document["dispositions"].append(
            {
                "source_id": "acme/ghost",
                "disposition": "held",
                "reason": "No such upstream record.",
                "decided_at": "2026-09-11",
            }
        )
        self.write_json(path, document)

        errors = validate(root)

        self.assertTrue(
            any(
                "acme/ghost" in error
                and "missing from the complete models.dev source snapshot" in error
                for error in errors
            ),
            errors,
        )

    def test_model_dispositions_reject_reviewed_source_ids(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        path = root / "directory" / "model-dispositions.json"
        document = json.loads(path.read_text(encoding="utf-8"))
        document["dispositions"].append(
            {
                "source_id": "openai/gpt-4.1",
                "disposition": "held",
                "reason": "Already reviewed; the disposition must be lifted, not duplicated.",
                "decided_at": "2026-09-11",
            }
        )
        self.write_json(path, document)

        errors = validate(root)

        self.assertTrue(
            any(
                "openai/gpt-4.1" in error
                and "already exists in the reviewed collection" in error
                for error in errors
            ),
            errors,
        )

    def test_model_queue_must_not_contain_dispositioned_ids(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        queue = json.loads(
            (root / "directory" / "model-candidates.json").read_text(encoding="utf-8")
        )
        path = root / "directory" / "model-dispositions.json"
        document = json.loads(path.read_text(encoding="utf-8"))
        decided = {item["source_id"] for item in document["dispositions"]}
        source_id = next(
            item["source_id"]
            for item in queue["candidates"]
            if item["source_id"] not in decided
        )
        document["dispositions"].append(
            {
                "source_id": source_id,
                "disposition": "held",
                "reason": "Still queued; the importer must filter it first.",
                "decided_at": "2026-09-11",
            }
        )
        self.write_json(path, document)

        errors = validate(root)

        self.assertTrue(
            any(
                source_id in error and "must not remain queued" in error
                for error in errors
            ),
            errors,
        )

    def test_model_eligible_count_covers_dispositioned_ids(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        path = root / "directory" / "model-dispositions.json"
        document = json.loads(path.read_text(encoding="utf-8"))
        document["dispositions"] = document["dispositions"][:-1]
        self.write_json(path, document)

        errors = validate(root)

        self.assertTrue(
            any(
                "eligible count must equal queued plus reviewed plus dispositioned"
                in error
                for error in errors
            ),
            errors,
        )

    def catalog_with_superseded(self, mutate=None) -> list[str]:
        """Validate a temporary catalog whose first project is marked superseded."""
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        projects_path = root / "directory" / "projects.json"
        projects = json.loads(projects_path.read_text(encoding="utf-8"))
        project = projects["projects"][0]
        successor = next(
            item for item in projects["projects"] if item["id"] != project["id"]
        )
        project["status"] = "superseded"
        project["superseded_by"] = successor["id"]
        if mutate is not None:
            mutate(project, projects)
        self.write_json(projects_path, projects)
        self.write_json(root / "web" / "projects.json", projects)
        return validate(root)

    def test_superseded_project_is_valid_with_a_resolvable_successor(self) -> None:
        errors = self.catalog_with_superseded()
        self.assertFalse([error for error in errors if "superseded" in error], errors)

    def test_superseded_project_requires_a_successor(self) -> None:
        errors = self.catalog_with_superseded(
            lambda project, _: project.pop("superseded_by")
        )
        self.assertTrue(
            any("requires superseded_by" in error for error in errors), errors
        )

    def test_superseded_by_must_reference_an_existing_project(self) -> None:
        errors = self.catalog_with_superseded(
            lambda project, _: project.update({"superseded_by": "no-such-project"})
        )
        self.assertTrue(
            any("unknown superseded_by" in error for error in errors), errors
        )

    def test_superseded_by_cannot_reference_itself(self) -> None:
        errors = self.catalog_with_superseded(
            lambda project, _: project.update({"superseded_by": project["id"]})
        )
        self.assertTrue(
            any("cannot supersede itself" in error for error in errors), errors
        )

    def test_active_project_cannot_declare_a_successor(self) -> None:
        errors = self.catalog_with_superseded(
            lambda project, _: project.update({"status": "active"})
        )
        self.assertTrue(
            any(
                "superseded_by requires the superseded status" in error
                for error in errors
            ),
            errors,
        )

    def test_restricted_license_is_valid_when_source_model_and_evidence_agree(
        self,
    ) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        projects_path = root / "directory" / "projects.json"
        evidence_path = root / "directory" / "license-evidence.json"
        projects = json.loads(projects_path.read_text(encoding="utf-8"))
        evidence = json.loads(evidence_path.read_text(encoding="utf-8"))
        project = projects["projects"][0]
        project["licenses"] = ["LicenseRef-Commercial"]
        project["source_model"] = "source_available"
        project_evidence = next(
            entry
            for entry in evidence["entries"]
            if entry["project_id"] == project["id"]
        )
        project_evidence["items"] = [
            {
                "license_id": "LicenseRef-Commercial",
                "scope": "operational product terms",
                "kind": "web_terms",
                "url": "https://example.com/terms",
                "verified_at": "2026-08-25",
            }
        ]
        self.write_json(projects_path, projects)
        self.write_json(root / "web" / "projects.json", projects)
        self.write_json(evidence_path, evidence)
        self.write_json(root / "web" / "license-evidence.json", evidence)

        errors = validate(root)

        self.assertFalse(
            any(project["repo"] in error and "license" in error for error in errors),
            errors,
        )

    def test_proprietary_non_github_system_is_valid_with_terms_evidence(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        projects_path = root / "directory" / "projects.json"
        evidence_path = root / "directory" / "license-evidence.json"
        projects = json.loads(projects_path.read_text(encoding="utf-8"))
        evidence = json.loads(evidence_path.read_text(encoding="utf-8"))
        project = projects["projects"][0]
        project.update(
            {
                "repo": None,
                "url": "https://example.com/product",
                "licenses": ["LicenseRef-Proprietary"],
                "source_model": "proprietary",
                "stars": None,
                "stars_verified_at": None,
                "pushed_at": None,
                "forks": None,
                "open_issues": None,
                "metadata_verified_at": None,
                "github_detected_license": None,
            }
        )
        project_evidence = next(
            entry
            for entry in evidence["entries"]
            if entry["project_id"] == project["id"]
        )
        project_evidence.update(
            {
                "repo": None,
                "items": [
                    {
                        "license_id": "LicenseRef-Proprietary",
                        "scope": "operational product",
                        "kind": "web_terms",
                        "url": "https://example.com/terms",
                        "verified_at": "2026-08-25",
                    }
                ],
            }
        )
        self.write_json(projects_path, projects)
        self.write_json(root / "web" / "projects.json", projects)
        self.write_json(evidence_path, evidence)
        self.write_json(root / "web" / "license-evidence.json", evidence)

        errors = validate(root)

        self.assertFalse(any(project["id"] in error for error in errors), errors)

    def test_license_evidence_must_cover_every_project_license(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        evidence_path = root / "directory" / "license-evidence.json"
        evidence = json.loads(evidence_path.read_text(encoding="utf-8"))
        project_id = json.loads(
            (root / "directory" / "projects.json").read_text(encoding="utf-8")
        )["projects"][0]["id"]
        next(
            entry for entry in evidence["entries"] if entry["project_id"] == project_id
        )["items"] = []
        self.write_json(evidence_path, evidence)
        self.write_json(root / "web" / "license-evidence.json", evidence)

        errors = validate(root)

        self.assertTrue(
            any(
                "evidence licenses do not match project licenses" in error
                for error in errors
            ),
            errors,
        )

    def test_source_model_must_match_license_kinds(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        projects_path = root / "directory" / "projects.json"
        projects = json.loads(projects_path.read_text(encoding="utf-8"))
        projects["projects"][0]["source_model"] = "proprietary"
        self.write_json(projects_path, projects)
        self.write_json(root / "web" / "projects.json", projects)

        errors = validate(root)

        self.assertTrue(
            any(
                "source model and license kinds are inconsistent" in error
                for error in errors
            ),
            errors,
        )

    def test_unknown_retrieval_mode_is_rejected(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        projects_path = root / "directory" / "projects.json"
        projects = json.loads(projects_path.read_text(encoding="utf-8"))
        projects["projects"][0]["retrieval_modes"].append("magic_lookup")
        self.write_json(projects_path, projects)
        self.write_json(root / "web" / "projects.json", projects)

        errors = validate(root)

        self.assertTrue(
            any("unknown retrieval_modes" in error for error in errors), errors
        )

    def test_unknown_provider_relationship_is_rejected(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        projects_path = root / "directory" / "projects.json"
        projects = json.loads(projects_path.read_text(encoding="utf-8"))
        projects["projects"][0]["provider_relationship"] = "mostly_anthropic"
        projects["projects"][0]["model_backends"] = ["anthropic"]
        self.write_json(projects_path, projects)
        self.write_json(root / "web" / "projects.json", projects)

        errors = validate(root)

        self.assertTrue(
            any("unknown provider relationship" in error for error in errors), errors
        )

    def test_provider_traits_must_be_reviewed_together(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        projects_path = root / "directory" / "projects.json"
        projects = json.loads(projects_path.read_text(encoding="utf-8"))
        projects["projects"][0]["provider_relationship"] = "provider_native"
        self.write_json(projects_path, projects)
        self.write_json(root / "web" / "projects.json", projects)

        errors = validate(root)

        self.assertTrue(
            any(
                "provider traits must be supplied together" in error for error in errors
            ),
            errors,
        )

    def test_provider_native_requires_one_backend(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        projects_path = root / "directory" / "projects.json"
        projects = json.loads(projects_path.read_text(encoding="utf-8"))
        projects["projects"][0]["provider_relationship"] = "provider_native"
        projects["projects"][0]["model_backends"] = ["anthropic", "openai"]
        self.write_json(projects_path, projects)
        self.write_json(root / "web" / "projects.json", projects)

        errors = validate(root)

        self.assertTrue(
            any(
                "provider_native requires exactly one model backend" in error
                for error in errors
            ),
            errors,
        )

    def test_every_family_requires_exactly_one_score_profile(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        taxonomy_path = root / "directory" / "taxonomy.json"
        taxonomy = json.loads(taxonomy_path.read_text(encoding="utf-8"))
        duplicate = dict(
            next(
                item
                for item in taxonomy["score_profiles"]
                if item["family"] == "assistant_system"
            )
        )
        duplicate["id"] = "assistant_duplicate"
        taxonomy["score_profiles"].append(duplicate)
        self.write_json(taxonomy_path, taxonomy)
        self.write_json(root / "web" / "taxonomy.json", taxonomy)

        errors = validate(root)

        self.assertTrue(
            any("requires exactly one score profile" in error for error in errors),
            errors,
        )

    def test_secondary_roles_cannot_cross_family_boundaries(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        projects_path = root / "directory" / "projects.json"
        projects = json.loads(projects_path.read_text(encoding="utf-8"))
        projects["projects"][0]["secondary_roles"] = ["general_ai_assistant"]
        self.write_json(projects_path, projects)
        self.write_json(root / "web" / "projects.json", projects)

        errors = validate(root)

        self.assertTrue(
            any("secondary roles must belong" in error for error in errors), errors
        )

    def test_discovery_sources_require_https_and_lowercase_hosts(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        sources_path = root / "directory" / "discovery-sources.json"
        sources = json.loads(sources_path.read_text(encoding="utf-8"))
        sources["sources"][0]["feed_url"] = "http://example.com/feed.xml"
        sources["sources"][0]["item_hosts"] = ["Example.COM"]
        self.write_json(sources_path, sources)

        errors = validate(root)

        self.assertTrue(
            any("feed_url must be an HTTPS URL" in error for error in errors), errors
        )
        self.assertTrue(
            any(
                "item_hosts must be a non-empty unique list" in error
                for error in errors
            ),
            errors,
        )

    def test_discovery_sources_require_public_coherent_hosts(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        sources_path = root / "directory" / "discovery-sources.json"
        sources = json.loads(sources_path.read_text(encoding="utf-8"))
        sources["sources"][0]["item_hosts"] = ["localhost"]
        self.write_json(sources_path, sources)

        errors = validate(root)

        self.assertTrue(
            any("lowercase public DNS hosts" in error for error in errors), errors
        )

        sources["sources"][0]["item_hosts"] = ["example.com"]
        self.write_json(sources_path, sources)
        errors = validate(root)

        self.assertTrue(
            any("host must appear in item_hosts" in error for error in errors), errors
        )

    def test_candidate_url_identity_normalizes_slashes_and_tracking_parameters(
        self,
    ) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        candidates_path = root / "directory" / "candidates.json"
        candidates = json.loads(candidates_path.read_text(encoding="utf-8"))
        original = next(
            item for item in candidates["candidates"] if item["repo"] is None
        )
        duplicate = dict(original)
        duplicate["url"] = original["url"].rstrip("/") + "/?utm_source=test"
        candidates["candidates"].append(duplicate)
        self.write_json(candidates_path, candidates)

        errors = validate(root)

        self.assertTrue(
            any("duplicate candidate identity" in error for error in errors), errors
        )

    def catalog_with_candidate(self, mutate=None) -> list[str]:
        """Validate a temporary catalog whose queue holds one synthetic candidate."""
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        path = root / "directory" / "candidates.json"
        document = json.loads(path.read_text(encoding="utf-8"))
        candidate = {
            "repo": "sample/candidate",
            "name": "candidate",
            "url": "https://github.com/sample/candidate",
            "description": "A synthetic candidate used to exercise queue validation.",
            "proposed_system_family": "agent_system",
            "proposed_primary_role": "coding_agent",
            "classification_confidence": 0.8,
            "github_detected_license": "MIT",
            "stars": 100,
            "topics": ["agent"],
            "status": "provisional",
            "discovered_at": "2026-09-04",
            "review_required": [
                "licensing",
                "classification",
                "traits",
                "editorial_score",
            ],
        }
        document["candidates"] = [candidate]
        if mutate is not None:
            mutate(candidate)
        self.write_json(path, document)
        return validate(root)

    def test_a_candidate_without_a_triage_block_is_valid(self) -> None:
        errors = self.catalog_with_candidate()
        self.assertFalse(
            [error for error in errors if "sample/candidate" in error], errors
        )

    def test_a_candidate_rejects_a_field_outside_the_schema(self) -> None:
        errors = self.catalog_with_candidate(
            lambda candidate: candidate.update({"surprise": 1})
        )
        self.assertTrue(
            any("fields do not match candidate schema" in error for error in errors),
            errors,
        )

    TRIAGE: ClassVar[dict] = {
        "verdict": "review_ready",
        "rule": "CURATION.md § Inclusion gate — operational product is identifiable",
        "finding": "The README documents a tool-using loop over a local index.",
        "evidence": [
            {
                "label": "README",
                "url": "https://github.com/sample/candidate/blob/main/README.md",
                "kind": "web",
                "content_sha256": "a" * 64,
                "fetched_at": "2026-09-04",
            }
        ],
        "proposed_at": "2026-09-04",
        "proposer": "candidate-triage",
    }

    def candidate_with_triage(self, mutate=None) -> list[str]:
        def apply(candidate):
            candidate["triage"] = json.loads(json.dumps(self.TRIAGE))
            if mutate is not None:
                mutate(candidate["triage"], candidate)

        return self.catalog_with_candidate(apply)

    def test_a_valid_triage_block_passes(self) -> None:
        errors = self.candidate_with_triage()
        self.assertFalse(
            [error for error in errors if "sample/candidate" in error], errors
        )

    def test_triage_rejects_an_unknown_verdict(self) -> None:
        errors = self.candidate_with_triage(
            lambda triage, _: triage.update({"verdict": "publish"})
        )
        self.assertTrue(
            any("unknown triage verdict" in error for error in errors), errors
        )

    def test_triage_rejects_a_field_outside_its_schema(self) -> None:
        errors = self.candidate_with_triage(
            lambda triage, _: triage.update({"score": 9})
        )
        self.assertTrue(
            any("triage fields differ from schema" in error for error in errors), errors
        )

    def test_held_by_is_required_for_a_held_verdict(self) -> None:
        errors = self.candidate_with_triage(
            lambda triage, _: triage.update({"verdict": "held"})
        )
        self.assertTrue(any("held_by is required" in error for error in errors), errors)

    def test_held_by_is_forbidden_on_any_other_verdict(self) -> None:
        errors = self.candidate_with_triage(
            lambda triage, _: triage.update({"held_by": "BACKLOG.md — skill packs"})
        )
        self.assertTrue(any("held_by is required" in error for error in errors), errors)

    def test_triage_evidence_requires_an_https_url(self) -> None:
        errors = self.candidate_with_triage(
            lambda triage, _: triage["evidence"][0].update(
                {"url": "http://example.com"}
            )
        )
        self.assertTrue(
            any("evidence requires an authoritative HTTPS URL" in e for e in errors),
            errors,
        )

    def test_triage_evidence_requires_a_content_hash(self) -> None:
        errors = self.candidate_with_triage(
            lambda triage, _: triage["evidence"][0].update({"content_sha256": "nope"})
        )
        self.assertTrue(
            any("evidence requires a content_sha256" in e for e in errors), errors
        )

    def test_triage_evidence_must_not_be_empty(self) -> None:
        errors = self.candidate_with_triage(
            lambda triage, _: triage.update({"evidence": []})
        )
        self.assertTrue(
            any("triage evidence must be a non-empty list" in e for e in errors), errors
        )

    def test_git_blob_evidence_must_address_the_recorded_sha(self) -> None:
        def mutate(triage, _candidate):
            triage["evidence"][0] = {
                "label": "LICENSE",
                "url": "https://github.com/sample/candidate/blob/main/LICENSE",
                "kind": "git_blob",
                "blob_sha": "0" * 40,
                "immutable_url": "https://api.github.com/repos/sample/candidate/git/blobs/"
                + "1" * 40,
                "content_sha256": "a" * 64,
                "fetched_at": "2026-09-04",
            }

        errors = self.candidate_with_triage(mutate)
        self.assertTrue(
            any(
                "immutable evidence URL must address the blob SHA" in e for e in errors
            ),
            errors,
        )

    def test_valid_git_blob_evidence_passes(self) -> None:
        def mutate(triage, _candidate):
            triage["evidence"][0] = {
                "label": "LICENSE",
                "url": "https://github.com/sample/candidate/blob/main/LICENSE",
                "kind": "git_blob",
                "blob_sha": "0" * 40,
                "immutable_url": "https://api.github.com/repos/sample/candidate/git/blobs/"
                + "0" * 40,
                "content_sha256": "a" * 64,
                "fetched_at": "2026-09-04",
            }

        errors = self.candidate_with_triage(mutate)
        self.assertFalse([e for e in errors if "sample/candidate" in e], errors)

    def test_evidence_carrying_the_bundle_content_field_is_rejected(self) -> None:
        """The harness records `content` to quote from; it is context, never a citation field."""
        errors = self.candidate_with_triage(
            lambda triage, _: triage["evidence"][0].update(
                {"content": "The MIT License"}
            )
        )
        self.assertTrue(
            any("evidence fields differ from schema" in e for e in errors), errors
        )

    def test_evidence_missing_a_required_field_is_rejected(self) -> None:
        def mutate(triage, _candidate):
            del triage["evidence"][0]["fetched_at"]

        errors = self.candidate_with_triage(mutate)
        self.assertTrue(
            any("evidence fields differ from schema" in e for e in errors), errors
        )

    def test_a_finding_may_not_name_a_taxonomy_role(self) -> None:
        errors = self.candidate_with_triage(
            lambda triage, _: triage.update(
                {"finding": "This is clearly a coding_agent."}
            )
        )
        self.assertTrue(
            any("finding must not classify" in error for error in errors), errors
        )

    def test_a_finding_may_not_name_a_taxonomy_role_in_any_case(self) -> None:
        errors = self.candidate_with_triage(
            lambda triage, _: triage.update(
                {"finding": "This is clearly a Coding_Agent."}
            )
        )
        self.assertTrue(
            any("finding must not classify" in error for error in errors), errors
        )

    def test_a_finding_may_quote_prose_that_resembles_a_role(self) -> None:
        errors = self.candidate_with_triage(
            lambda triage, _: triage.update(
                {"finding": 'The README calls it a "coding agent".'}
            )
        )
        self.assertFalse(
            [error for error in errors if "sample/candidate" in error], errors
        )

    def test_a_finding_must_be_a_non_empty_string(self) -> None:
        errors = self.candidate_with_triage(
            lambda triage, _: triage.update({"finding": "  "})
        )
        self.assertTrue(
            any("triage requires a finding" in error for error in errors), errors
        )

    def test_family_and_role_may_be_null_while_a_decision_holds_the_record(
        self,
    ) -> None:
        def mutate(triage, candidate):
            triage["verdict"] = "held"
            triage["held_by"] = "BACKLOG.md — labs whose models you serve yourself"
            candidate["proposed_system_family"] = None
            candidate["proposed_primary_role"] = None

        errors = self.candidate_with_triage(mutate)
        self.assertFalse(
            [error for error in errors if "sample/candidate" in error], errors
        )

    def test_family_and_role_may_not_be_null_without_a_holding_decision(self) -> None:
        def mutate(candidate):
            candidate["proposed_system_family"] = None
            candidate["proposed_primary_role"] = None

        errors = self.catalog_with_candidate(mutate)
        self.assertTrue(any("may only be null" in error for error in errors), errors)

    def test_unknown_specification_type_is_rejected(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        path = root / "directory" / "specifications.json"
        specifications = json.loads(path.read_text(encoding="utf-8"))
        specifications["specifications"][0]["specification_type"] = "marketing_label"
        self.write_json(path, specifications)
        self.write_json(root / "web" / "specifications.json", specifications)

        errors = validate(root)

        self.assertTrue(
            any("unknown specification type" in error for error in errors), errors
        )

    def test_specification_score_is_rejected(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        path = root / "directory" / "specifications.json"
        specifications = json.loads(path.read_text(encoding="utf-8"))
        specifications["specifications"][0]["score"] = {"overall": 10}
        self.write_json(path, specifications)
        self.write_json(root / "web" / "specifications.json", specifications)

        errors = validate(root)

        self.assertTrue(
            any(
                "fields differ from schema" in error and "score" in error
                for error in errors
            ),
            errors,
        )

    def test_unknown_inference_service_type_is_rejected(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        path = root / "directory" / "inference-services.json"
        services = json.loads(path.read_text(encoding="utf-8"))
        services["services"][0]["service_type"] = "provider_company"
        self.write_json(path, services)
        self.write_json(root / "web" / "inference-services.json", services)

        errors = validate(root)

        self.assertTrue(
            any("unknown inference service type" in error for error in errors), errors
        )

    def test_invalid_inference_service_score_is_rejected(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        path = root / "directory" / "inference-services.json"
        services = json.loads(path.read_text(encoding="utf-8"))
        services["services"][0]["score"]["operational_maturity"] = 11
        self.write_json(path, services)
        self.write_json(root / "web" / "inference-services.json", services)

        errors = validate(root)

        self.assertTrue(
            any(
                "score dimensions must be numbers between 0 and 10" in error
                for error in errors
            ),
            errors,
        )

    def test_inference_service_requires_dated_terms_and_evidence(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        path = root / "directory" / "inference-services.json"
        services = json.loads(path.read_text(encoding="utf-8"))
        services["services"][0]["terms"]["verified_at"] = None
        services["services"][0]["evidence"] = []
        self.write_json(path, services)
        self.write_json(root / "web" / "inference-services.json", services)

        errors = validate(root)

        self.assertTrue(
            any("terms require verified_at" in error for error in errors), errors
        )
        self.assertTrue(
            any("evidence must be a non-empty list" in error for error in errors),
            errors,
        )

    def test_an_exclusion_rejects_a_field_outside_the_schema(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        path = root / "directory" / "exclusions.json"
        document = json.loads(path.read_text(encoding="utf-8"))
        document["entries"][0]["unexpected"] = "value"
        path.write_text(json.dumps(document), encoding="utf-8")

        errors = validate(root)

        self.assertTrue(
            any("fields do not match exclusion schema" in error for error in errors),
            errors,
        )

    def test_an_exclusion_accepts_an_optional_https_url(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        path = root / "directory" / "exclusions.json"
        document = json.loads(path.read_text(encoding="utf-8"))
        document["entries"][0]["url"] = "https://vendor.example/launch"
        serialized = json.dumps(document)
        path.write_text(serialized, encoding="utf-8")
        (root / "web" / "exclusions.json").write_text(serialized, encoding="utf-8")

        errors = validate(root)

        self.assertEqual([error for error in errors if "exclusion" in error], [])

    def test_an_exclusion_requires_both_review_dates(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        path = root / "directory" / "exclusions.json"
        document = json.loads(path.read_text(encoding="utf-8"))
        del document["entries"][0]["excluded_at"]
        document["entries"][1]["verified_at"] = "yesterday"
        path.write_text(json.dumps(document), encoding="utf-8")

        errors = validate(root)

        self.assertTrue(
            any("fields do not match exclusion schema" in error for error in errors),
            errors,
        )
        self.assertTrue(
            any("verified_at must be an ISO date" in error for error in errors), errors
        )

    def test_an_exclusion_is_verified_no_earlier_than_it_was_excluded(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        path = root / "directory" / "exclusions.json"
        document = json.loads(path.read_text(encoding="utf-8"))
        document["entries"][0]["excluded_at"] = "2026-09-10"
        document["entries"][0]["verified_at"] = "2026-09-09"
        path.write_text(json.dumps(document), encoding="utf-8")

        errors = validate(root)

        self.assertTrue(
            any(
                "verified_at must not precede excluded_at" in error for error in errors
            ),
            errors,
        )

    def signals_document(self, **extra: str) -> dict:
        signal = {
            "story_id": "49616354",
            "story_url": "https://news.ycombinator.com/item?id=49616354",
            "title": "Mercury 2.5",
            "url": "https://vendor.example/launch",
            "points": 231,
            "num_comments": 88,
            "submitted_at": "2026-09-08T20:14:52Z",
            "page_status": "readable",
            "content_sha256": "b" * 64,
            "fetched_at": "2026-09-09T08:00:00Z",
            "status": "provisional",
            "discovered_at": "2026-09-09",
        }
        signal.update(extra)
        return {
            "version": "1.0",
            "updated_at": "2026-09-09T08:00:00Z",
            "source": {
                "endpoint": "https://hn.algolia.com/api/v1/search_by_date",
                "window_start": "2026-09-07T00:00:00Z",
                "window_end": "2026-09-08T00:00:00Z",
                "points_floor": 10,
                "story_count": 1042,
                "eligible_count": 1,
                "truncated": False,
                "suppressed": 0,
            },
            "signals": [signal],
        }

    def test_hn_signals_must_not_be_published(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        (root / "web" / "hn-signals.json").write_text("{}", encoding="utf-8")
        errors = validate(root)
        self.assertTrue(
            any(
                "hn-signals.json" in error and "must not be published" in error
                for error in errors
            ),
            errors,
        )

    def test_a_signal_rejects_a_field_outside_the_schema(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        path = root / "directory" / "hn-signals.json"
        path.write_text(
            json.dumps(self.signals_document(extra="value")), encoding="utf-8"
        )
        errors = validate(root)
        self.assertTrue(
            any("fields do not match signal schema" in error for error in errors),
            errors,
        )

    def test_a_signal_finding_may_not_name_a_taxonomy_id(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        document = self.signals_document()
        document["signals"][0]["assessment"] = {
            "verdict": "worth_review",
            "rule": "docs/CURATION.md inclusion gate",
            "finding": "The page describes a coding_agent for developers.",
            "evidence": [
                {
                    "label": "vendor page",
                    "url": "https://vendor.example/launch",
                    "kind": "web",
                    "content_sha256": "a" * 64,
                    "fetched_at": "2026-09-09T08:00:00Z",
                }
            ],
            "proposed_at": "2026-09-09",
            "proposer": "hn-signals",
        }
        (root / "directory" / "hn-signals.json").write_text(
            json.dumps(document), encoding="utf-8"
        )
        errors = validate(root)
        # Scoped: the candidate-triage validator emits "must not classify" too, so a bare
        # substring match passes on an error from an entirely different queue.
        self.assertTrue(
            any(
                "signal 49616354" in error and "finding must not classify" in error
                for error in errors
            ),
            errors,
        )

    def test_an_unreadable_page_may_only_carry_the_unreadable_verdict(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        document = self.signals_document()
        document["signals"][0]["page_status"] = "unreadable"
        document["signals"][0]["content_sha256"] = None
        document["signals"][0]["assessment"] = {
            "verdict": "worth_review",
            "rule": "docs/CURATION.md inclusion gate",
            "finding": "Looks interesting from the title.",
            "evidence": [],
            "proposed_at": "2026-09-09",
            "proposer": "hn-signals",
        }
        (root / "directory" / "hn-signals.json").write_text(
            json.dumps(document), encoding="utf-8"
        )
        errors = validate(root)
        self.assertTrue(any("unreadable page" in error for error in errors), errors)

    def test_signal_assessment_evidence_must_be_a_list(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        document = self.signals_document()
        document["signals"][0]["assessment"] = {
            "verdict": "worth_review",
            "rule": "docs/CURATION.md inclusion gate",
            "finding": "Ships a new assistant with agentic workflows for developers.",
            "evidence": "https://vendor.example/launch",
            "proposed_at": "2026-09-09",
            "proposer": "hn-signals",
        }
        (root / "directory" / "hn-signals.json").write_text(
            json.dumps(document), encoding="utf-8"
        )
        errors = validate(root)
        self.assertTrue(
            any(
                "signal 49616354" in error
                and "assessment evidence must be a list" in error
                for error in errors
            ),
            errors,
        )

    def test_signal_evidence_item_missing_content_sha256_is_rejected(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        document = self.signals_document()
        document["signals"][0]["assessment"] = {
            "verdict": "worth_review",
            "rule": "docs/CURATION.md inclusion gate",
            "finding": "Ships a new assistant with agentic workflows for developers.",
            "evidence": [
                {
                    "label": "vendor page",
                    "url": "https://vendor.example/launch",
                    "kind": "web",
                    "fetched_at": "2026-09-09T08:00:00Z",
                }
            ],
            "proposed_at": "2026-09-09",
            "proposer": "hn-signals",
        }
        (root / "directory" / "hn-signals.json").write_text(
            json.dumps(document), encoding="utf-8"
        )
        errors = validate(root)
        self.assertTrue(
            any(
                "signal 49616354" in error
                and "evidence fields differ from schema" in error
                for error in errors
            ),
            errors,
        )

    def test_signal_evidence_may_not_cite_a_page_the_signal_never_pinned(self) -> None:
        """The routine reads one page. A citation to any other is unreproducible.

        Shape checks alone pass an invented HTTPS URL beside an invented 64-hex digest,
        and nothing else in the pipeline inspects an assessment: verify_signal_pages
        walks the sweep's signals, never the model's citations.
        """
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        document = self.signals_document()
        document["signals"][0]["assessment"] = {
            "verdict": "worth_review",
            "rule": "docs/CURATION.md inclusion gate",
            "finding": "Ships a new assistant with agentic workflows for developers.",
            "evidence": [
                {
                    "label": "vendor page",
                    "url": "https://totally-unrelated.example/nope",
                    "kind": "web",
                    "content_sha256": "a" * 64,
                    "fetched_at": "2026-09-09T08:00:00Z",
                }
            ],
            "proposed_at": "2026-09-09",
            "proposer": "hn-signals",
        }
        (root / "directory" / "hn-signals.json").write_text(
            json.dumps(document), encoding="utf-8"
        )
        errors = validate(root)
        self.assertTrue(
            any(
                "signal 49616354" in error
                and "evidence must cite the signal's own pinned page" in error
                for error in errors
            ),
            errors,
        )

    def test_signal_evidence_carrying_the_signals_own_digest_validates(self) -> None:
        """The other half of the rule: the one citation the routine may write passes."""
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        document = self.signals_document()
        signal = document["signals"][0]
        signal["assessment"] = {
            "verdict": "worth_review",
            "rule": "docs/CURATION.md inclusion gate",
            "finding": "Ships a new assistant with agentic workflows for developers.",
            "evidence": [
                {
                    "label": "vendor page",
                    "url": signal["url"],
                    "kind": "web",
                    "content_sha256": signal["content_sha256"],
                    "fetched_at": signal["fetched_at"],
                }
            ],
            "proposed_at": "2026-09-09",
            "proposer": "hn-signals",
        }
        (root / "directory" / "hn-signals.json").write_text(
            json.dumps(document), encoding="utf-8"
        )
        errors = validate(root)
        self.assertEqual([error for error in errors if "signal 49616354" in error], [])

    def test_signal_evidence_digest_must_match_even_when_the_url_matches(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        document = self.signals_document()
        signal = document["signals"][0]
        signal["assessment"] = {
            "verdict": "worth_review",
            "rule": "docs/CURATION.md inclusion gate",
            "finding": "Ships a new assistant with agentic workflows for developers.",
            "evidence": [
                {
                    "label": "vendor page",
                    "url": signal["url"],
                    "kind": "web",
                    "content_sha256": "a" * 64,
                    "fetched_at": signal["fetched_at"],
                }
            ],
            "proposed_at": "2026-09-09",
            "proposer": "hn-signals",
        }
        (root / "directory" / "hn-signals.json").write_text(
            json.dumps(document), encoding="utf-8"
        )
        errors = validate(root)
        self.assertTrue(
            any(
                "evidence must cite the signal's own pinned page" in error
                for error in errors
            ),
            errors,
        )

    def test_a_reviewer_may_record_their_own_disposition_as_the_proposer(self) -> None:
        """A human overriding a verdict edits the block in place; recording that edit as
        `hn-signals` would make a human's disposition indistinguishable from an
        unattended proposal, in the one queue whose purpose is holding that line."""
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        document = self.signals_document()
        signal = document["signals"][0]
        signal["assessment"] = {
            "verdict": "out_of_scope",
            "rule": "docs/CURATION.md inclusion gate",
            "finding": "Reviewed by hand: the page is a hiring post, not a launch.",
            "evidence": [
                {
                    "label": "vendor page",
                    "url": signal["url"],
                    "kind": "web",
                    "content_sha256": signal["content_sha256"],
                    "fetched_at": signal["fetched_at"],
                }
            ],
            "proposed_at": "2026-09-09",
            "proposer": "human",
        }
        (root / "directory" / "hn-signals.json").write_text(
            json.dumps(document), encoding="utf-8"
        )
        errors = validate(root)
        self.assertEqual([error for error in errors if "signal 49616354" in error], [])

    def test_an_unknown_proposer_is_still_rejected(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        document = self.signals_document()
        signal = document["signals"][0]
        signal["assessment"] = {
            "verdict": "out_of_scope",
            "rule": "docs/CURATION.md inclusion gate",
            "finding": "The page is a hiring post, not a launch.",
            "evidence": [
                {
                    "label": "vendor page",
                    "url": signal["url"],
                    "kind": "web",
                    "content_sha256": signal["content_sha256"],
                    "fetched_at": signal["fetched_at"],
                }
            ],
            "proposed_at": "2026-09-09",
            "proposer": "some-other-routine",
        }
        (root / "directory" / "hn-signals.json").write_text(
            json.dumps(document), encoding="utf-8"
        )
        errors = validate(root)
        self.assertTrue(
            any(
                "assessment proposer must be hn-signals or human" in error
                for error in errors
            ),
            errors,
        )

    def signals_with_assessment(self, root: Path, **fields) -> list[str]:
        """Validate a catalog whose one signal carries an assessment built from `fields`."""
        document = self.signals_document()
        signal = document["signals"][0]
        signal["assessment"] = {
            "verdict": "worth_review",
            "rule": "docs/CURATION.md inclusion gate",
            "finding": "Ships a new assistant with agentic workflows for developers.",
            "evidence": [
                {
                    "label": "vendor page",
                    "url": signal["url"],
                    "kind": "web",
                    "content_sha256": signal["content_sha256"],
                    "fetched_at": signal["fetched_at"],
                }
            ],
            "proposed_at": "2026-09-09",
            "proposer": "hn-signals",
        }
        signal["assessment"].update(fields)
        (root / "directory" / "hn-signals.json").write_text(
            json.dumps(document), encoding="utf-8"
        )
        return validate(root)

    def test_a_kebab_case_taxonomy_id_does_not_evade_the_finding_check(self) -> None:
        """`coding-agent` is the identifier with its separator swapped, not prose."""
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        errors = self.signals_with_assessment(
            root,
            finding="The page positions this as a coding-agent for large repositories.",
        )
        self.assertTrue(
            any(
                "signal 49616354" in error and "finding must not classify" in error
                for error in errors
            ),
            errors,
        )

    def test_prose_that_merely_resembles_a_role_still_passes(self) -> None:
        """docs/routines/candidate-triage.md: quoting prose that resembles a role is
        fine; writing the identifier is not. The separator normalisation must not
        collapse whitespace, or this documented case would be rejected."""
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        errors = self.signals_with_assessment(
            root,
            finding="The page describes a coding agent that edits files in a repository.",
        )
        self.assertEqual([error for error in errors if "signal 49616354" in error], [])

    def test_an_evidence_label_may_not_name_a_taxonomy_id(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        document = self.signals_document()
        signal = document["signals"][0]
        signal["assessment"] = {
            "verdict": "worth_review",
            "rule": "docs/CURATION.md inclusion gate",
            "finding": "Ships a new assistant with agentic workflows for developers.",
            "evidence": [
                {
                    "label": "coding_agent launch page",
                    "url": signal["url"],
                    "kind": "web",
                    "content_sha256": signal["content_sha256"],
                    "fetched_at": signal["fetched_at"],
                }
            ],
            "proposed_at": "2026-09-09",
            "proposer": "hn-signals",
        }
        (root / "directory" / "hn-signals.json").write_text(
            json.dumps(document), encoding="utf-8"
        )
        errors = validate(root)
        self.assertTrue(
            any(
                "signal 49616354" in error
                and "evidence label must not classify" in error
                for error in errors
            ),
            errors,
        )

    def test_a_triage_finding_may_not_evade_the_check_with_kebab_case(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        path = root / "directory" / "candidates.json"
        document = json.loads(path.read_text(encoding="utf-8"))
        candidate = next(item for item in document["candidates"] if "triage" in item)
        candidate["triage"]["finding"] = "The README calls it a coding-agent for teams."
        path.write_text(json.dumps(document), encoding="utf-8")
        errors = validate(root)
        self.assertTrue(
            any("finding must not classify" in error for error in errors), errors
        )

    def test_a_signal_url_carrying_a_control_character_is_rejected(self) -> None:
        """urlsplit strips tabs and newlines, so the host still parses clean."""
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        document = self.signals_document(
            url="https://vendor.example/launch\n::error::spoofed"
        )
        (root / "directory" / "hn-signals.json").write_text(
            json.dumps(document), encoding="utf-8"
        )
        errors = validate(root)
        self.assertTrue(
            any(
                "signal 49616354" in error
                and "must not contain control characters" in error
                for error in errors
            ),
            errors,
        )

    def test_signal_timestamps_must_be_iso_8601(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        document = self.signals_document(
            submitted_at="yesterday", fetched_at="2026-13-45T99:00Z"
        )
        (root / "directory" / "hn-signals.json").write_text(
            json.dumps(document), encoding="utf-8"
        )
        errors = validate(root)
        joined = "\n".join(errors)
        self.assertIn(
            "signal 49616354: submitted_at must be an ISO 8601 timestamp", joined
        )
        self.assertIn(
            "signal 49616354: fetched_at must be an ISO 8601 timestamp", joined
        )

    def test_worth_review_verdict_requires_at_least_one_evidence_item(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        document = self.signals_document()
        document["signals"][0]["assessment"] = {
            "verdict": "worth_review",
            "rule": "docs/CURATION.md inclusion gate",
            "finding": "Ships a new assistant with agentic workflows for developers.",
            "evidence": [],
            "proposed_at": "2026-09-09",
            "proposer": "hn-signals",
        }
        (root / "directory" / "hn-signals.json").write_text(
            json.dumps(document), encoding="utf-8"
        )
        errors = validate(root)
        self.assertTrue(
            any(
                "signal 49616354" in error
                and "evidence must cite at least one source" in error
                for error in errors
            ),
            errors,
        )

    def test_signal_story_id_must_be_a_string_not_an_int(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        document = self.signals_document()
        document["signals"][0]["story_id"] = 49616354
        (root / "directory" / "hn-signals.json").write_text(
            json.dumps(document), encoding="utf-8"
        )
        errors = validate(root)
        self.assertTrue(
            any(
                "signal 49616354" in error
                and "story_id must be a numeric string" in error
                for error in errors
            ),
            errors,
        )

    def test_signal_duplicate_story_id_across_signals_is_rejected(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        document = self.signals_document()
        duplicate = json.loads(json.dumps(document["signals"][0]))
        duplicate["url"] = "https://vendor.example/other"
        document["signals"].append(duplicate)
        (root / "directory" / "hn-signals.json").write_text(
            json.dumps(document), encoding="utf-8"
        )
        errors = validate(root)
        self.assertTrue(
            any(
                "signal 49616354" in error and "duplicate signal identity" in error
                for error in errors
            ),
            errors,
        )

    def test_signal_provenance_fields_reject_invalid_types(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        document = self.signals_document(
            points="not-a-number",
            num_comments=-50,
            title=12345,
            story_url="javascript:alert(1)",
            submitted_at="",
            fetched_at="",
        )
        (root / "directory" / "hn-signals.json").write_text(
            json.dumps(document), encoding="utf-8"
        )
        errors = validate(root)
        joined = "\n".join(errors)
        self.assertIn("signal 49616354: points must be a non-negative integer", joined)
        self.assertIn(
            "signal 49616354: num_comments must be a non-negative integer", joined
        )
        self.assertIn("signal 49616354: title must be a non-empty string", joined)
        self.assertIn(
            "signal 49616354: story_url must be an HTTPS URL on a public DNS host",
            joined,
        )
        self.assertIn(
            "signal 49616354: submitted_at must be a non-empty string", joined
        )
        self.assertIn("signal 49616354: fetched_at must be a non-empty string", joined)

    def test_signal_points_rejects_boolean_value(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        document = self.signals_document(points=True)
        (root / "directory" / "hn-signals.json").write_text(
            json.dumps(document), encoding="utf-8"
        )
        errors = validate(root)
        self.assertTrue(
            any(
                "signal 49616354" in error
                and "points must be a non-negative integer" in error
                for error in errors
            ),
            errors,
        )

    def test_signal_rule_may_not_name_a_taxonomy_id(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        document = self.signals_document()
        document["signals"][0]["assessment"] = {
            "verdict": "worth_review",
            "rule": "docs/CURATION.md coding_agent inclusion gate",
            "finding": "Ships a new assistant with agentic workflows for developers.",
            "evidence": [
                {
                    "label": "vendor page",
                    "url": "https://vendor.example/launch",
                    "kind": "web",
                    "content_sha256": "a" * 64,
                    "fetched_at": "2026-09-09T08:00:00Z",
                }
            ],
            "proposed_at": "2026-09-09",
            "proposer": "hn-signals",
        }
        (root / "directory" / "hn-signals.json").write_text(
            json.dumps(document), encoding="utf-8"
        )
        errors = validate(root)
        self.assertTrue(
            any(
                "signal 49616354" in error and "rule must not classify" in error
                for error in errors
            ),
            errors,
        )

    def test_the_seeded_empty_hn_signals_envelope_still_validates(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        errors = validate(root)
        self.assertEqual([error for error in errors if "hn-signals.json" in error], [])

    def test_signal_envelope_missing_truncated_is_rejected(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        document = self.signals_document()
        del document["source"]["truncated"]
        (root / "directory" / "hn-signals.json").write_text(
            json.dumps(document), encoding="utf-8"
        )
        errors = validate(root)
        self.assertTrue(
            any(
                "hn-signals.json: source envelope does not match the sweep schema"
                in error
                for error in errors
            ),
            errors,
        )

    def test_signal_envelope_truncated_rejects_an_int(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        document = self.signals_document()
        document["source"]["truncated"] = 1
        (root / "directory" / "hn-signals.json").write_text(
            json.dumps(document), encoding="utf-8"
        )
        errors = validate(root)
        self.assertTrue(
            any(
                "hn-signals.json: source envelope truncated must be a boolean" in error
                for error in errors
            ),
            errors,
        )

    def test_signal_envelope_truncated_accepts_a_real_bool(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        document = self.signals_document()
        document["source"]["truncated"] = True
        (root / "directory" / "hn-signals.json").write_text(
            json.dumps(document), encoding="utf-8"
        )
        errors = validate(root)
        self.assertEqual([error for error in errors if "hn-signals.json" in error], [])

    def test_signal_envelope_missing_suppressed_is_rejected(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        document = self.signals_document()
        del document["source"]["suppressed"]
        (root / "directory" / "hn-signals.json").write_text(
            json.dumps(document), encoding="utf-8"
        )
        errors = validate(root)
        self.assertTrue(
            any(
                "hn-signals.json: source envelope does not match the sweep schema"
                in error
                for error in errors
            ),
            errors,
        )

    def test_signal_envelope_suppressed_rejects_a_non_integer(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        document = self.signals_document()
        document["source"]["suppressed"] = "0"
        (root / "directory" / "hn-signals.json").write_text(
            json.dumps(document), encoding="utf-8"
        )
        errors = validate(root)
        self.assertTrue(
            any(
                "hn-signals.json: source envelope suppressed must be a non-negative integer"
                in error
                for error in errors
            ),
            errors,
        )

    def test_signal_envelope_suppressed_rejects_a_bool(self) -> None:
        """bool is a subclass of int; `suppressed: true` must not pass as 1."""
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        document = self.signals_document()
        document["source"]["suppressed"] = True
        (root / "directory" / "hn-signals.json").write_text(
            json.dumps(document), encoding="utf-8"
        )
        errors = validate(root)
        self.assertTrue(
            any(
                "hn-signals.json: source envelope suppressed must be a non-negative integer"
                in error
                for error in errors
            ),
            errors,
        )

    def test_signal_envelope_suppressed_accepts_a_non_negative_int(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        document = self.signals_document()
        document["source"]["suppressed"] = 3
        (root / "directory" / "hn-signals.json").write_text(
            json.dumps(document), encoding="utf-8"
        )
        errors = validate(root)
        self.assertEqual([error for error in errors if "hn-signals.json" in error], [])

    def _with_null_source_models(self, mutate) -> list[str]:
        """Turn the first reviewed model into a null-source record, apply mutate, validate.

        ADR 038: a null-source record may not cite models.dev evidence (F2), so any
        model `mutate` leaves with `source_id: None` has its models.dev evidence
        entries stripped here, once, instead of in every caller.
        """
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        path = root / "directory" / "models.json"
        document = json.loads(path.read_text(encoding="utf-8"))
        mutate(document["models"])
        for model in document["models"]:
            if isinstance(model, dict) and model.get("source_id") is None:
                model["evidence"] = [
                    item
                    for item in model.get("evidence", [])
                    if not str(item.get("url", "")).startswith(MODELS_DEV_REPO)
                ]
        self.write_json(path, document)
        self.write_json(root / "web" / "models.json", document)
        return validate(root)

    def test_null_source_id_is_accepted_for_a_slug_id_with_text_output(self) -> None:
        def mutate(models: list[dict]) -> None:
            models[0]["source_id"] = None

        errors = self._with_null_source_models(mutate)

        # The detached upstream row now needs a queue entry or disposition, so the
        # eligible-count error is expected; nothing may complain about the model.
        self.assertFalse(
            [error for error in errors if error.startswith("model ")], errors
        )

    def test_two_null_source_records_do_not_collide(self) -> None:
        def mutate(models: list[dict]) -> None:
            models[0]["source_id"] = None
            models[1]["source_id"] = None

        errors = self._with_null_source_models(mutate)

        self.assertFalse(
            [error for error in errors if "duplicate models.dev source_id" in error],
            errors,
        )

    def test_null_source_id_requires_a_stable_slug_id(self) -> None:
        def mutate(models: list[dict]) -> None:
            models[0]["source_id"] = None
            models[0]["id"] = "model-Not_A_Slug"

        errors = self._with_null_source_models(mutate)

        self.assertTrue(
            any(
                "without a models.dev source_id needs a stable slug id" in e
                for e in errors
            ),
            errors,
        )

    def test_null_source_record_type_must_match_its_output_modalities(self) -> None:
        # ADR 051: the blanket "must produce text" rule is gone, so a null-source
        # record is free to describe a release that outputs images. What it is not
        # free to do is claim a type its own modalities contradict, which is the
        # rule that replaced the text requirement.
        def mutate(models: list[dict]) -> None:
            models[0]["source_id"] = None
            models[0]["source_metadata"]["modalities"]["output"] = ["image"]

        errors = self._with_null_source_models(mutate)

        self.assertTrue(
            any(
                "multimodal_language_model must record text as an output modality" in e
                for e in errors
            ),
            errors,
        )

    def test_null_source_image_release_is_accepted_under_its_own_type(self) -> None:
        def mutate(models: list[dict]) -> None:
            models[0]["source_id"] = None
            models[0]["model_type"] = "image_generation_model"
            models[0]["source_metadata"]["modalities"]["output"] = ["image"]

        errors = self._with_null_source_models(mutate)

        # The detached upstream row now needs a queue entry or disposition, so the
        # eligible-count error is expected; nothing may complain about the model.
        self.assertFalse(
            [error for error in errors if error.startswith("model ")], errors
        )

    def test_hub_blob_license_rejects_a_branch_url(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        path = root / "directory" / "models.json"
        document = json.loads(path.read_text(encoding="utf-8"))
        model = next(
            item
            for item in document["models"]
            if item["id"] == "model-alibaba-qwen3-embedding-8b"
        )
        evidence = model["license_evidence"][0]
        evidence["immutable_url"] = evidence["immutable_url"].replace(
            evidence["revision"], "main"
        )
        self.write_json(path, document)
        self.write_json(root / "web" / "models.json", document)

        errors = validate(root)

        self.assertTrue(
            any(
                "hub_blob immutable URL must address the pinned file" in e
                for e in errors
            ),
            errors,
        )

    def test_declared_and_verified_components_can_share_a_license(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        path = root / "directory" / "models.json"
        document = json.loads(path.read_text(encoding="utf-8"))
        model = next(
            item
            for item in document["models"]
            if item["id"] == "model-xiaomi-mimo-v2-6-flash"
        )
        # The bundled code's MIT text does not establish the weight license.
        model["license_evidence"].append(
            {
                "license_id": "MIT",
                "kind": "web_terms",
                "scope": "Bundled inference code",
                "url": "https://example.org/code/LICENSE",
                "verified_at": model["verified_at"],
            }
        )
        self.write_json(path, document)
        self.write_json(root / "web" / "models.json", document)

        self.assertEqual([], validate(root))

    def test_model_declaration_alone_cannot_verify_a_license(self) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        path = root / "directory" / "models.json"
        document = json.loads(path.read_text(encoding="utf-8"))
        model = next(
            item
            for item in document["models"]
            if item["id"] == "model-xiaomi-mimo-v2-6-flash"
        )
        model["license_review_status"] = "verified"
        self.write_json(path, document)
        self.write_json(root / "web" / "models.json", document)

        errors = validate(root)

        self.assertTrue(
            any(
                "a declaration alone cannot verify a material license" in e
                for e in errors
            ),
            errors,
        )

    def test_null_source_record_cannot_cite_models_dev_evidence(self) -> None:
        """ADR 038: a null-source record contains no models.dev data, so no surface
        may attribute it to models.dev, including a leftover evidence entry left
        behind by a hand repair (unlink to null, upstream deletion)."""

        def mutate(models: list[dict]) -> None:
            models[0]["source_id"] = None
            # _with_null_source_models would otherwise strip this for us; keep it
            # here on purpose, to exercise the validator's own rejection of it.
            models[0]["evidence"] = [
                *models[0]["evidence"],
                {
                    "kind": "web",
                    "label": "Pinned models.dev source metadata",
                    "url": f"{MODELS_DEV_REPO}/blob/{'0' * 40}/models/acme/other.toml",
                    "verified_at": "2026-09-16",
                },
            ]

        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        path = root / "directory" / "models.json"
        document = json.loads(path.read_text(encoding="utf-8"))
        mutate(document["models"])
        self.write_json(path, document)
        self.write_json(root / "web" / "models.json", document)

        errors = validate(root)

        self.assertTrue(
            any(
                "a model without a models.dev source_id cannot cite models.dev "
                "evidence" in e
                for e in errors
            ),
            errors,
        )

    def test_empty_string_source_id_is_still_rejected(self) -> None:
        def mutate(models: list[dict]) -> None:
            models[0]["source_id"] = ""

        errors = self._with_null_source_models(mutate)

        self.assertTrue(
            any("invalid models.dev source_id" in e for e in errors), errors
        )

    def test_validator_and_importer_derive_the_same_stable_id(self) -> None:
        from scripts.import_models_dev import stable_model_id as importer_id
        from scripts.validate_directory import stable_model_id as validator_id

        for source_id in ("anthropic/claude-mythos-5-1", "Acme/Big_Model.v2", "x/y--z"):
            self.assertEqual(importer_id(source_id), validator_id(source_id))

    def test_reviewed_source_id_must_exist_in_the_snapshot(self) -> None:
        def mutate(models: list[dict]) -> None:
            models[0]["source_id"] = "acme/not-upstream"

        errors = self._with_null_source_models(mutate)

        self.assertTrue(
            any(
                "acme/not-upstream" in e
                and "missing from the complete models.dev source snapshot" in e
                for e in errors
            ),
            errors,
        )

    def test_snapshot_row_id_must_not_collide_with_a_differently_linked_record(
        self,
    ) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        models_path = root / "directory" / "models.json"
        document = json.loads(models_path.read_text(encoding="utf-8"))
        source = json.loads(
            (root / "directory" / "models-dev.json").read_text(encoding="utf-8")
        )
        linked = [
            model for model in document["models"] if model["source_id"] is not None
        ]
        first, second = linked[0], linked[1]
        # A wrong-guess link: the record keeps its frozen id but points at another row.
        first_row_id = first["id"]
        first["source_id"], second["source_id"] = (
            second["source_id"],
            first["source_id"],
        )
        self.write_json(models_path, document)
        self.write_json(root / "web" / "models.json", document)

        errors = validate(root)

        self.assertTrue(
            any(
                first_row_id in e and "collides with models.dev row" in e
                for e in errors
            ),
            errors,
        )
        self.assertTrue(source["models"])  # fixture sanity

    def test_null_source_record_whose_id_matches_a_row_claimed_by_another_is_rejected(
        self,
    ) -> None:
        """Two reviews cannot both stand behind one models.dev row (ADR 038)."""
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        models_path = root / "directory" / "models.json"
        document = json.loads(models_path.read_text(encoding="utf-8"))
        first = next(model for model in document["models"] if model["source_id"])
        second = next(model for model in document["models"] if model is not first)
        # first stays linked to its own row by source_id, but freezes its id so
        # the row's original id is free; a null-source copy then claims that id.
        claimed_row_id = first["id"]
        first["id"] = claimed_row_id + "-frozen"
        duplicate = dict(second)
        duplicate["id"] = claimed_row_id
        duplicate["source_id"] = None
        duplicate["evidence"] = [
            item
            for item in duplicate["evidence"]
            if not item["url"].startswith(MODELS_DEV_REPO)
        ]
        document["models"].append(duplicate)
        self.write_json(models_path, document)
        self.write_json(root / "web" / "models.json", document)

        errors = validate(root)

        self.assertTrue(
            any(
                f"id matches models.dev row {first['source_id']}" in e
                and f"which {first['id']} is already linked to" in e
                for e in errors
            ),
            errors,
        )

    def test_null_source_record_whose_id_matches_an_unclaimed_row_is_not_rejected(
        self,
    ) -> None:
        """A null-source id that merely coincides with an unclaimed row is the
        normal link-pending state (ADR 038), not a collision."""

        def mutate(models: list[dict]) -> None:
            next(model for model in models if model["source_id"])["source_id"] = None

        errors = self._with_null_source_models(mutate)

        self.assertFalse(
            [error for error in errors if "already linked to (ADR 038)" in error],
            errors,
        )

    def test_queued_row_for_a_null_source_record_is_reported_not_rejected(self) -> None:
        from scripts.validate_directory import model_link_pending

        models = [{"id": "model-acme-chat", "source_id": None}]
        candidates = [
            {"id": "model-acme-chat", "source_id": "acme/chat"},
            {"id": "model-acme-other", "source_id": "acme/other"},
        ]

        self.assertEqual(
            [("model-acme-chat", "acme/chat")], model_link_pending(models, candidates)
        )

    # OpenRouter cross-check (ADR 039): unpublished leads, gated on a terms review.

    OPENROUTER_LEAD: ClassVar[dict] = {
        "openrouter_id": "nousresearch/hermes-4-405b",
        "canonical_slug": "nousresearch/hermes-4-405b",
        "name": "Nous: Hermes 4 405B",
        "hugging_face_id": "NousResearch/Hermes-4-405B",
        "listed_at": "2025-08-26",
        "discovered_at": "2026-09-17",
        "last_seen_at": "2026-09-24",
    }

    def openrouter_errors(
        self,
        *,
        leads: list[dict] | None = None,
        dispositions: list[dict] | None = None,
        terms_reviewed_at: object = "2026-09-23",
        fetched: bool = True,
        **overrides: object,
    ) -> list[str]:
        """Validate a catalog whose OpenRouter files hold the given state; return
        only the errors that name OpenRouter, so unrelated catalog state cannot mask
        or fake a result."""
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        leads_document = {
            "version": "1.0",
            "updated_at": "2026-09-24",
            "source": {
                "name": "OpenRouter",
                "url": "https://openrouter.ai/api/v1/models",
                "terms_url": "https://openrouter.ai/terms",
                "fetched_at": "2026-09-24" if fetched else None,
                "sha256": "a" * 64 if fetched else None,
            },
            "listed_count": 446 if fetched else None,
            "eligible_count": 430 if fetched else None,
            "leads": [dict(self.OPENROUTER_LEAD)] if leads is None else leads,
        }
        for key, value in overrides.items():
            if key in leads_document["source"]:
                leads_document["source"][key] = value
            else:
                leads_document[key] = value
        self.write_json(
            root / "directory" / "openrouter-model-leads.json", leads_document
        )
        self.write_json(
            root / "directory" / "openrouter-model-dispositions.json",
            {
                "version": "1.0",
                "updated_at": "2026-09-23",
                "terms_reviewed_at": terms_reviewed_at,
                "dispositions": dispositions or [],
            },
        )
        return [error for error in validate(root) if "openrouter" in error.lower()]

    def test_the_openrouter_envelopes_are_checked(self) -> None:
        cases = {
            "another endpoint": (
                {"url": "https://openrouter.ai/api/v1/models?output_modalities=all"},
                "must identify OpenRouter's public model list",
            ),
            "another source": ({"name": "models.dev"}, "must identify OpenRouter"),
            "version": ({"version": "2.0"}, "unsupported version"),
            "updated date": ({"updated_at": "today"}, "updated_at must be"),
            "leads shape": ({"leads": {}}, "leads must be a list"),
            "extra field": ({"description": "copied"}, "document fields differ"),
            "fetch date": ({"fetched_at": "2026-9-24"}, "fetched_at must be"),
        }
        for label, (overrides, message) in cases.items():
            with self.subTest(label):
                errors = self.openrouter_errors(**overrides)

                self.assertTrue(any(message in error for error in errors), errors)

    def test_a_reviewed_openrouter_import_is_valid(self) -> None:
        self.assertEqual([], self.openrouter_errors())
        self.assertEqual(
            [], self.openrouter_errors(leads=[], fetched=False, terms_reviewed_at=None)
        )

    def test_openrouter_files_must_not_be_published(self) -> None:
        for name, message in (
            ("openrouter-model-leads.json", "leads must not be published"),
            ("openrouter-model-dispositions.json", "decisions must not be published"),
        ):
            with self.subTest(name):
                temporary, root = self.temporary_catalog()
                self.addCleanup(temporary.cleanup)
                (root / "web" / name).write_text("{}\n", encoding="utf-8")

                errors = validate(root)

                self.assertTrue(any(message in error for error in errors), errors)

    def test_an_openrouter_import_requires_a_recorded_terms_review(self) -> None:
        errors = self.openrouter_errors(terms_reviewed_at=None)

        self.assertTrue(
            any("an import requires terms_reviewed_at" in error for error in errors),
            errors,
        )

    def test_openrouter_leads_require_a_recorded_fetch(self) -> None:
        errors = self.openrouter_errors(fetched=False)

        self.assertTrue(
            any("leads require a recorded fetch" in error for error in errors), errors
        )

    def test_a_partial_openrouter_fetch_record_is_rejected(self) -> None:
        errors = self.openrouter_errors(sha256=None, eligible_count=None)

        self.assertTrue(any("sha256 is invalid" in error for error in errors), errors)
        self.assertTrue(
            any("must be non-negative integers" in error for error in errors), errors
        )

    def test_openrouter_leads_hold_identifiers_only(self) -> None:
        for extra in ("description", "pricing", "benchmarks", "context_length"):
            with self.subTest(extra):
                lead = dict(self.OPENROUTER_LEAD, **{extra: "copied"})

                errors = self.openrouter_errors(leads=[lead])

                self.assertTrue(
                    any("fields differ from schema" in error for error in errors),
                    errors,
                )

    def test_openrouter_lead_fields_are_checked(self) -> None:
        cases = {
            "variant suffix": ({"openrouter_id": "acme/chat:free"}, "openrouter_id"),
            "canonical slug": ({"canonical_slug": "acme chat"}, "canonical_slug"),
            "control character": ({"name": "Chat\nline"}, "single-line"),
            "hugging face id": ({"hugging_face_id": "acme"}, "hugging_face_id"),
            "listed date": ({"listed_at": "2025"}, "listed_at"),
            "discovery order": ({"discovered_at": "2026-09-25"}, "must not follow"),
            "unseen in the fetch": (
                {"discovered_at": "2026-09-20", "last_seen_at": "2026-09-23"},
                "recorded fetch date",
            ),
        }
        for label, (changes, message) in cases.items():
            with self.subTest(label):
                errors = self.openrouter_errors(
                    leads=[dict(self.OPENROUTER_LEAD, **changes)]
                )

                self.assertTrue(any(message in error for error in errors), errors)

    def test_openrouter_leads_are_sorted_unique_and_counted(self) -> None:
        second = dict(self.OPENROUTER_LEAD, openrouter_id="acme/chat")
        errors = self.openrouter_errors(leads=[dict(self.OPENROUTER_LEAD), second])
        self.assertTrue(any("must be sorted" in error for error in errors), errors)

        errors = self.openrouter_errors(
            leads=[dict(self.OPENROUTER_LEAD), dict(self.OPENROUTER_LEAD)]
        )
        self.assertTrue(any("unique route" in error for error in errors), errors)

        errors = self.openrouter_errors(eligible_count=0)
        self.assertTrue(
            any("leads <= eligible_count <= listed_count" in e for e in errors), errors
        )

    def test_the_openrouter_dispositions_envelope_and_source_block_are_checked(
        self,
    ) -> None:
        temporary, root = self.temporary_catalog()
        self.addCleanup(temporary.cleanup)
        self.write_json(
            root / "directory" / "openrouter-model-dispositions.json",
            {"version": "2.0", "updated_at": "soon", "dispositions": {}},
        )
        leads_path = root / "directory" / "openrouter-model-leads.json"
        leads = json.loads(leads_path.read_text(encoding="utf-8"))
        leads["source"]["license"] = "unknown"
        self.write_json(leads_path, leads)

        errors = validate(root)

        for message in (
            "openrouter-model-dispositions.json: document fields differ from schema",
            "openrouter-model-dispositions.json: unsupported version",
            "openrouter-model-dispositions.json: updated_at must be an ISO date",
            "openrouter-model-dispositions.json: dispositions must be a list",
            "openrouter-model-leads.json: source fields differ from schema",
        ):
            with self.subTest(message):
                self.assertIn(message, errors)

    def test_non_object_openrouter_entries_are_reported_rather_than_crashing(
        self,
    ) -> None:
        errors = self.openrouter_errors(
            leads=["acme/chat"], dispositions=[["acme/chat"]]
        )

        self.assertTrue(
            any("OpenRouter lead unknown: fields differ" in e for e in errors), errors
        )
        self.assertTrue(
            any("OpenRouter disposition unknown: fields differ" in e for e in errors),
            errors,
        )

    def test_dispositioned_openrouter_routes_must_not_remain_leads(self) -> None:
        errors = self.openrouter_errors(
            dispositions=[
                {
                    "openrouter_id": self.OPENROUTER_LEAD["openrouter_id"],
                    "disposition": "held",
                    "reason": "Awaiting a first-party model card.",
                    "decided_at": "2026-09-24",
                }
            ]
        )

        self.assertTrue(
            any("must not remain leads" in error for error in errors), errors
        )

    def test_openrouter_dispositions_are_checked(self) -> None:
        valid = {
            "openrouter_id": "acme/chat",
            "disposition": "excluded",
            "reason": "models.dev lists this release as acme/chat-2026.",
            "decided_at": "2026-09-24",
        }
        self.assertEqual([], self.openrouter_errors(dispositions=[valid]))
        cases = {
            "variant suffix": ({"openrouter_id": "acme/chat:free"}, "openrouter_id"),
            "disposition": ({"disposition": "ignored"}, "held or excluded"),
            "reason": ({"reason": " "}, "reason must be"),
            "decided date": ({"decided_at": "soon"}, "decided_at"),
            "extra field": ({"source_id": "acme/chat"}, "fields differ from schema"),
        }
        for label, (changes, message) in cases.items():
            with self.subTest(label):
                errors = self.openrouter_errors(dispositions=[dict(valid, **changes)])

                self.assertTrue(any(message in error for error in errors), errors)
        errors = self.openrouter_errors(dispositions=[valid, dict(valid)])
        self.assertTrue(any("unique route" in error for error in errors), errors)
        errors = self.openrouter_errors(terms_reviewed_at="yesterday")
        self.assertTrue(
            any("terms_reviewed_at must be an ISO date" in e for e in errors), errors
        )


if __name__ == "__main__":
    unittest.main()
