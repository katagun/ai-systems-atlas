from __future__ import annotations

import contextlib
import copy
import io
import json
import os
import re
import subprocess
import tempfile
import unittest
from pathlib import Path
from typing import ClassVar
from unittest.mock import patch

from scripts import build_web_payload
from scripts.build_web_payload import (
    BOOT_FIELDS,
    BOOT_ITEM_FIELDS,
    COLLECTIONS,
    MODEL_SOURCE_CARD_METADATA,
    SEARCH_FIELDS,
    build_payloads,
    load_catalog,
    model_records,
    project_boot_items,
    unlisted_model_count,
)

ROOT = Path(__file__).resolve().parents[1]


def decode_model_payload(content: str) -> dict:
    """Run the browser's decoder on the builder's exact output."""
    script = """
        const { decodeModelPayload } = require("./web/app-core.js");
        const data = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
        process.stdout.write(JSON.stringify(decodeModelPayload(data)));
    """
    result = subprocess.run(
        ["node", "-e", script],
        cwd=ROOT,
        input=content,
        text=True,
        stdout=subprocess.PIPE,
        check=True,
    )
    return json.loads(result.stdout)


class WebPayloadTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.catalog = load_catalog(ROOT)
        cls.payloads = build_payloads(cls.catalog)
        cls.models = decode_model_payload(cls.payloads["app/models.json"])

    def boot_payload(self, collection: str) -> dict:
        if collection == "models":
            return copy.deepcopy(self.models)
        return json.loads(self.payloads[f"app/{collection}.json"])

    def test_model_packing_round_trips_ids_missing_fields_and_nulls(self) -> None:
        payload = {
            "reviewed_count": 2,
            "models": [
                {"id": "model-x-a-2", "source_id": "-X/A@2..", "name": "A"},
                {"id": "model-x-b", "source_id": "X/B", "name": "B"},
                {"id": "model-alias", "source_id": "X/C", "name": "C"},
                {"id": "model-new", "source_id": None, "name": "D", "flags": None},
                {"id": "model-x-e", "source_id": "X/é/E", "name": "E"},
            ],
        }
        packed = build_web_payload.pack_model_payload(copy.deepcopy(payload))
        first, second, *explicit = packed["models"]
        layouts = packed["model_fields"]
        self.assertEqual(first[0], second[0])
        self.assertNotIn("id", layouts[first[0]])
        for row in explicit:
            self.assertIn("id", layouts[row[0]])
        self.assertEqual(payload, decode_model_payload(json.dumps(packed)))

    def test_imported_models_only_omit_a_reversible_source_suffix(self) -> None:
        payload = {
            "models": [
                {
                    "id": "model-lab-tiny-2-1",
                    "source_id": "lab/tiny-2.1",
                    "name": "Tiny 2.1",
                },
                {
                    "id": "model-lab-tiny-2-1",
                    "source_id": "lab/tiny-2-1",
                    "name": "Tiny 2.1",
                },
                {"id": "model-lab-r", "source_id": "lab/R", "name": "R"},
                {"id": "model-alias", "source_id": "lab/x", "name": "X"},
                # The non-ASCII Kelvin sign lowercases to an ASCII k.
                {"id": "model-lab-k", "source_id": "lab/k", "name": "\u212a"},
            ],
        }
        packed = build_web_payload.pack_model_payload(copy.deepcopy(payload))
        first, *explicit = packed["models"]
        layouts = packed["model_fields"]
        self.assertIn("source_prefix", layouts[first[0]])
        self.assertNotIn("source_id", layouts[first[0]])
        for row in explicit:
            self.assertIn("source_id", layouts[row[0]])
        self.assertEqual(payload, decode_model_payload(json.dumps(packed)))

    def test_standalone_models_only_omit_an_exact_name_suffix(self) -> None:
        payload = {
            "models": [
                {"id": "model-ai-tech-ar-v-1-0", "source_id": None, "name": "V 1.0+"},
                {"id": "model-lab-m2", "source_id": None, "name": "M 2"},
                {"id": "model-lab-caf", "source_id": None, "name": "Café"},
                {"id": "model-lab-x", "source_id": None, "name": "..."},
                {"id": "model-lab-v-1", "source_id": "X/A", "name": "V 1"},
            ]
        }
        packed = build_web_payload.pack_model_payload(copy.deepcopy(payload))
        first, *explicit = packed["models"]
        fields = packed["model_fields"][first[0]]
        self.assertNotIn("id", fields)
        self.assertEqual(first[1 + fields.index("id_prefix")], "model-ai-tech-ar")
        for row in explicit:
            self.assertIn("id", packed["model_fields"][row[0]])
        self.assertEqual(payload, decode_model_payload(json.dumps(packed)))

    def test_model_tables_reuse_values_across_different_layouts(self) -> None:
        route = {"input": ["text", "image"], "output": ["text"]}
        payload = {
            "models": [
                {
                    "id": "model-first",
                    "source_id": None,
                    "description": "First card",
                    "licenses": ["MIT", "Apache-2.0"],
                    "source_metadata": {
                        "modalities": route,
                        "family": None,
                        "reported_license": "MIT",
                        "reported_open_weights": False,
                    },
                    "flags": [],
                },
                {
                    "id": "model-x-next",
                    "source_id": "X/next",
                    "source_metadata": {
                        "modalities": route,
                        "reported_license": "MIT",
                        "reported_open_weights": False,
                    },
                    "flags": None,
                },
                {
                    "id": "model-last",
                    "source_id": None,
                    "licenses": ["Apache-2.0", "MIT"],
                    "source_metadata": {},
                },
            ]
        }
        packed = build_web_payload.pack_model_payload(copy.deepcopy(payload))
        tables = packed["model_values"]
        self.assertEqual(tables["description"], ["First card"])
        self.assertEqual(tables["source_metadata.reported_license"], ["MIT"])
        self.assertEqual(tables["source_metadata.reported_open_weights"], [False])
        self.assertEqual(tables["source_metadata.modalities"], [route])
        self.assertEqual(tables["flags"], [[], None])
        self.assertEqual(len(tables["licenses"]), 2)
        self.assertEqual(payload, decode_model_payload(json.dumps(packed)))

    def test_every_published_field_lands_in_boot_or_detail(self) -> None:
        """The initial and deferred card fields together complement detail."""
        deferred = json.loads(self.payloads["app/views/model-descriptions.json"])
        for collection, name, key, kind in COLLECTIONS:
            boot = {
                item["id"]: item for item in self.boot_payload(collection)[collection]
            }
            for record in self.catalog[name][key]:
                entry = boot[record["id"]]
                if collection == "models" and record["id"] in deferred:
                    self.assertNotIn("description", entry)
                    self.assertEqual(deferred[record["id"]], record["description"])
                    entry["description"] = deferred[record["id"]]
                detail = json.loads(
                    self.payloads[f"app/detail/{kind}/{record['id']}.json"]
                )
                for field in record:
                    # A score is the one field deliberately split: boot carries
                    # the overall a card prints, detail carries every dimension.
                    # Specifications are unscored, so they never take this path.
                    if field == "score":
                        self.assertIn("overall", entry["score"])
                        self.assertEqual(record["score"], detail["score"])
                        continue
                    # A list whose items boot sees in part (ADR 042's flags): boot
                    # carries each item's keys for its status, detail the whole list.
                    keys_by_status = BOOT_ITEM_FIELDS.get(collection, {}).get(field)
                    if keys_by_status is not None:
                        self.assertEqual(
                            project_boot_items(record[field], keys_by_status),
                            entry[field],
                        )
                        self.assertEqual(record[field], detail[field])
                        continue
                    # A model's source_metadata is split the same way: boot
                    # carries the card subset, detail the complete block.
                    if collection == "models" and field == "source_metadata":
                        self.assertEqual(
                            set(MODEL_SOURCE_CARD_METADATA),
                            set(entry["source_metadata"]),
                        )
                        self.assertEqual(
                            record["source_metadata"], detail["source_metadata"]
                        )
                        continue
                    self.assertTrue(
                        (field in entry) != (field in detail),
                        f"{collection}/{record['id']}.{field} must be in exactly one of boot and detail",
                    )

    FOUND_FLAG: ClassVar[dict] = {
        "kind": "maker_risk_safeguards",
        "status": "statement_found",
        "tier_term": "Fixture Level 3",
        "domains": ["cyber"],
        "determination": "determined",
        "scope": "weights",
        "statement": "A fixture sentence standing in for a developer's verbatim words.",
        "url": "https://www.example-lab.com/system-card",
        "content_sha256": "a" * 64,
        "verified_at": "2026-09-01",
        "research_confidence": "high",
    }
    NONE_FLAG: ClassVar[dict] = {
        "kind": "maker_risk_safeguards",
        "status": "no_statement_found",
        "url": "https://www.example-lab.com/safety",
        "verified_at": "2026-09-01",
        "research_confidence": "medium",
    }

    def flagged_payloads(self, entry: dict) -> tuple[dict, dict, dict]:
        catalog = copy.deepcopy(self.catalog)
        model = catalog["models.json"]["models"][0]
        model["flags"] = [dict(entry)]
        payloads = build_payloads(catalog)
        boot = {
            item["id"]: item
            for item in decode_model_payload(payloads["app/models.json"])["models"]
        }
        detail = json.loads(payloads[f"app/detail/model/{model['id']}.json"])
        return model, boot[model["id"]], detail

    def test_boot_carries_a_found_statements_emblem_fields_and_not_its_quote(
        self,
    ) -> None:
        _, entry, detail = self.flagged_payloads(self.FOUND_FLAG)
        self.assertEqual(
            [
                {
                    "kind": "maker_risk_safeguards",
                    "status": "statement_found",
                    "tier_term": "Fixture Level 3",
                    "domains": ["cyber"],
                    "determination": "determined",
                    "scope": "weights",
                }
            ],
            entry["flags"],
        )
        self.assertEqual([self.FOUND_FLAG], detail["flags"])

    def test_boot_carries_only_kind_and_status_when_no_statement_was_found(
        self,
    ) -> None:
        _, entry, detail = self.flagged_payloads(self.NONE_FLAG)
        self.assertEqual(
            [{"kind": "maker_risk_safeguards", "status": "no_statement_found"}],
            entry["flags"],
        )
        self.assertEqual([self.NONE_FLAG], detail["flags"])

    def test_an_unknown_status_keeps_only_kind_and_status(self) -> None:
        self.assertEqual(
            [{"kind": "k", "status": "future"}],
            project_boot_items(
                [{"kind": "k", "status": "future", "tier_term": "x"}],
                BOOT_ITEM_FIELDS["models"]["flags"],
            ),
        )

    def test_imported_rows_never_carry_flags_in_boot(self) -> None:
        """Imported models.dev rows carry no Atlas conclusion, so boot gives them no flags."""
        boot = self.boot_payload("models")["models"]
        for entry in boot:
            if entry["review_status"] == "imported":
                self.assertNotIn("flags", entry, entry["id"])

    def test_flags_never_reach_search(self) -> None:
        """A flag never affects the Finder, sort, or search (ADR 042)."""
        self.assertNotIn("flags", SEARCH_FIELDS["models"])
        self.assertNotIn("flags", BOOT_FIELDS["models"])
        found = BOOT_ITEM_FIELDS["models"]["flags"]["statement_found"]
        for detail_only in (
            "statement",
            "url",
            "content_sha256",
            "unpinnable",
            "verified_at",
            "research_confidence",
        ):
            self.assertNotIn(detail_only, found)

    def test_specifications_are_unscored_so_no_field_is_split(self) -> None:
        """The score exception above must never fire for specifications."""
        for record in self.catalog["specifications.json"]["specifications"]:
            self.assertNotIn("score", record)

    def test_boot_carries_the_dates_the_page_prints(self) -> None:
        """bootstrap() derives the 'Data updated' line from these envelope keys."""
        self.assertIn("generated_at", json.loads(self.payloads["app/systems.json"]))
        for collection in (
            "inference",
            "runtimes",
            "specifications",
            "models",
            "packs",
            "labs",
            "robots",
        ):
            self.assertIn("verified_at", self.boot_payload(collection))

    def test_active_system_review_dates_exclude_inactive_and_metadata_dates(
        self,
    ) -> None:
        catalog = {
            **self.catalog,
            "projects.json": {
                **self.catalog["projects.json"],
                "projects": [
                    {
                        "id": "old",
                        "name": "Old",
                        "status": "active",
                        "verified_at": "2026-01-01",
                    },
                    {
                        "id": "new",
                        "name": "New",
                        "status": "active",
                        "verified_at": "2026-09-01",
                    },
                    {
                        "id": "missing",
                        "name": "Missing",
                        "status": "active",
                        "updated_at": "2026-09-28",
                    },
                    {
                        "id": "retired",
                        "name": "Retired",
                        "status": "archived",
                        "verified_at": "2026-09-28",
                    },
                ],
            },
        }
        payload = json.loads(build_payloads(catalog)["app/systems.json"])
        self.assertEqual(
            payload["active_review_dates"],
            {
                "first": "2026-01-01",
                "last": "2026-09-01",
                "missing": 1,
            },
        )
        catalog["projects.json"]["projects"] = []
        payload = json.loads(build_payloads(catalog)["app/systems.json"])
        self.assertEqual(
            payload["active_review_dates"], {"first": None, "last": None, "missing": 0}
        )

    def test_search_index_covers_every_record(self) -> None:
        for collection, name, key, _ in COLLECTIONS:
            index = json.loads(self.payloads[f"app/search/{collection}.json"])
            if collection in build_web_payload.SEARCH_ORDER:
                cards = self.boot_payload(collection)
                order = build_web_payload.SEARCH_ORDER[collection]
                self.assertEqual(cards[order], index[order])
                index = dict(
                    zip(
                        (row["id"] for row in cards[collection]),
                        index["runs"],
                        strict=True,
                    )
                )
            elif isinstance(index.get("runs"), dict):
                index = index["runs"]
            records = (
                model_records(self.catalog)
                if collection == "models"
                else self.catalog[name][key]
            )
            ids = {record["id"] for record in records}
            self.assertEqual(ids, set(index), collection)

    def test_models_payload_overlays_reviews_on_every_source_record(self) -> None:
        payload = self.boot_payload("models")
        source = self.catalog["models-dev.json"]
        reviewed = self.catalog["models.json"]["models"]

        self.assertEqual(
            source["source_record_count"] + payload["unlisted_reviewed_count"],
            len(payload["models"]),
        )
        self.assertEqual(len(reviewed), payload["reviewed_count"])
        self.assertEqual(
            len(reviewed),
            sum(item["review_status"] == "reviewed" for item in payload["models"]),
        )
        ids = [item["id"] for item in payload["models"]]
        self.assertEqual(len(ids), len(set(ids)))
        linked = [item["source_id"] for item in payload["models"] if item["source_id"]]
        self.assertEqual(len(linked), len(set(linked)))

    def test_compressed_model_rows_preserve_ties_in_name_order(self) -> None:
        def display_order(rows: list[dict]) -> list[str]:
            return [row["id"] for row in sorted(rows, key=lambda row: row["name"])]

        boot = self.boot_payload("models")["models"]
        self.assertEqual(
            display_order(model_records(self.catalog)), display_order(boot)
        )

    def _catalog_with(self, reviewed: list[dict], rows: list[dict]) -> dict:
        return {
            "models.json": {"models": reviewed},
            "models-dev.json": {"source": {"commit": "c" * 40}, "models": rows},
        }

    @staticmethod
    def _row(source_id: str, model_id: str) -> dict:
        return {
            "id": model_id,
            "source_id": source_id,
            "source_metadata": {"name": source_id, "description": None},
        }

    def test_null_source_record_overlays_the_row_with_its_id(self) -> None:
        catalog = self._catalog_with(
            [{"id": "model-acme-chat", "source_id": None, "name": "Chat"}],
            [self._row("acme/chat", "model-acme-chat")],
        )

        records = model_records(catalog)

        self.assertEqual(["model-acme-chat"], [item["id"] for item in records])
        self.assertEqual("reviewed", records[0]["review_status"])
        self.assertEqual(0, unlisted_model_count(catalog))

    def test_null_source_record_without_a_row_is_appended_and_counted(self) -> None:
        catalog = self._catalog_with(
            [{"id": "model-acme-chat", "source_id": None, "name": "Chat"}],
            [self._row("acme/other", "model-acme-other")],
        )

        records = model_records(catalog)

        self.assertEqual(
            [("model-acme-other", "imported"), ("model-acme-chat", "reviewed")],
            [(item["id"], item["review_status"]) for item in records],
        )
        self.assertEqual(1, unlisted_model_count(catalog))

    def test_linked_record_with_a_frozen_id_overlays_its_own_source_row(self) -> None:
        catalog = self._catalog_with(
            [{"id": "model-acme-chat", "source_id": "acme/chat-2026", "name": "Chat"}],
            [self._row("acme/chat-2026", "model-acme-chat-2026")],
        )

        records = model_records(catalog)

        self.assertEqual(
            [("model-acme-chat", "reviewed")],
            [(item["id"], item["review_status"]) for item in records],
        )

    def test_null_source_record_whose_id_matches_a_row_claimed_by_another_stays_unlisted(
        self,
    ) -> None:
        """A row already claimed by source_id cannot also satisfy an id match.

        Regression for an undercount: a null-source record's id coinciding
        with a source row does not make it matched when a different linked
        record has already claimed that row by source_id.
        """
        rows = [self._row("acme/chat-2026", "model-R-id")]
        catalog = self._catalog_with(
            [
                {"id": "model-L", "source_id": "acme/chat-2026", "name": "Linked"},
                {"id": "model-R-id", "source_id": None, "name": "Reviewed"},
            ],
            rows,
        )

        records = model_records(catalog)

        self.assertEqual(2, len(records))
        self.assertEqual(1, unlisted_model_count(catalog))
        self.assertEqual(len(rows) + unlisted_model_count(catalog), len(records))

    def test_every_imported_model_keeps_its_complete_source_metadata(self) -> None:
        records = {item["id"]: item for item in model_records(self.catalog)}
        boot = {
            item["id"]: item
            for item in self.boot_payload("models")["models"]
            if item["review_status"] == "imported"
        }
        details = json.loads(self.payloads["app/model-source-details.json"])

        self.assertEqual(set(boot), set(details))
        for record_id, entry in boot.items():
            self.assertEqual(
                records[record_id]["description"], details[record_id]["description"]
            )
            self.assertEqual(
                records[record_id]["source_metadata"],
                details[record_id]["source_metadata"],
            )
            self.assertEqual(
                {
                    "family",
                    "modalities",
                    "reported_open_weights",
                    "reported_license",
                    "release_date",
                },
                set(entry["source_metadata"]),
            )

    def test_imported_model_source_url_rides_with_its_source_details(self) -> None:
        records = {item["id"]: item for item in model_records(self.catalog)}
        boot = self.boot_payload("models")["models"]
        details = json.loads(self.payloads["app/model-source-details.json"])
        for entry in boot:
            self.assertNotIn("source_url", entry)
            if entry["review_status"] == "imported":
                self.assertEqual(
                    records[entry["id"]]["source_url"],
                    details[entry["id"]]["source_url"],
                )

    def test_reviewed_model_boot_carries_card_metadata_and_detail_the_full_block(
        self,
    ) -> None:
        records = {item["id"]: item for item in model_records(self.catalog)}
        boot = [
            item
            for item in self.boot_payload("models")["models"]
            if item["review_status"] == "reviewed"
        ]
        self.assertTrue(boot)
        for entry in boot:
            self.assertEqual(
                {"family", "modalities", "release_date"}, set(entry["source_metadata"])
            )
            detail = json.loads(self.payloads[f"app/detail/model/{entry['id']}.json"])
            self.assertEqual(
                records[entry["id"]]["source_metadata"], detail["source_metadata"]
            )

    def test_search_punctuation_round_trip(self) -> None:
        text = "one.two, one:~two; one) two.  one.~ two.~~one one.two"
        with patch.object(build_web_payload, "search_entry", return_value=text):
            index = build_web_payload.search_index("models", [{"id": "example"}])
        self.assertIn("~", index["runs"]["example"])
        script = """
        const {decodeSearchIndex} = require("./web/app-core.js");
        const data = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
        process.stdout.write(decodeSearchIndex(data).example);
        """
        self.assertEqual(
            text,
            subprocess.check_output(
                ["node", "-e", script], input=json.dumps(index).encode(), cwd=ROOT
            ).decode(),
        )

    def test_search_index_holds_lowercased_prose(self) -> None:
        """Round-trip every card through the real browser matcher, imports included."""
        inputs = []
        expected = {}
        for collection, name, key, kind in COLLECTIONS:
            records = (
                model_records(self.catalog)
                if collection == "models"
                else self.catalog[name][key]
            )
            index = json.loads(self.payloads[f"app/search/{collection}.json"])
            cards = self.boot_payload(collection)
            if collection == "models":
                # Mirror applyModelDescriptions before checking the full search text.
                deferred = json.loads(
                    self.payloads["app/views/model-descriptions.json"]
                )
                for row in cards["models"]:
                    if row["id"] in deferred:
                        row["description"] = deferred[row["id"]]
            inputs.append([kind, collection, cards, index])
            for record in records:
                expected[f"{kind}:{record['id']}"] = " ".join(
                    build_web_payload.searchable_text(record.get(field))
                    for field in SEARCH_FIELDS[collection]
                ).lower()

        script = """
        const {decodeSearchIndex, searchFields} = require("./web/app-core.js");
        const data = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
        const text = {};
        for (const [kind, collection, cards, payload] of data) {
          const index = decodeSearchIndex(payload, cards);
          for (const row of cards[collection]) text[kind + ":" + row.id] = searchFields(kind, row, {index}).text;
        }
        process.stdout.write(JSON.stringify(text));
        """
        actual = json.loads(
            subprocess.check_output(
                ["node", "-e", script], input=json.dumps(inputs).encode(), cwd=ROOT
            )
        )
        self.assertEqual(set(expected), set(actual))
        for ref, text in expected.items():
            self.assertEqual(text, actual[ref], ref)

    def test_payloads_never_carry_the_published_policy_string(self) -> None:
        self.assertNotIn("policy", json.loads(self.payloads["app/systems.json"]))

    def test_one_detail_file_per_record(self) -> None:
        detail = [path for path in self.payloads if path.startswith("app/detail/")]
        records = sum(
            len(self.catalog[name][key])
            for name, key in (
                ("projects.json", "projects"),
                ("inference-services.json", "services"),
                ("local-runtimes.json", "runtimes"),
                ("specifications.json", "specifications"),
                ("models.json", "models"),
                ("packs.json", "packs"),
                ("labs.json", "labs"),
                ("robots.json", "robots"),
            )
        )
        self.assertEqual(records, len(detail))

    def test_packs_are_unscored_and_boot_carries_only_card_fields(self) -> None:
        boot = json.loads(self.payloads["app/packs.json"])
        self.assertIn("packs", boot)
        self.assertTrue(boot["packs"], "the collection has published records")
        for entry in boot["packs"]:
            self.assertNotIn("score", entry)
            self.assertNotIn("installs", entry, "installs is detail-only prose")
            self.assertIn("pack_type", entry)

    def test_labs_boot_carries_the_join_keys_and_detail_carries_the_review(
        self,
    ) -> None:
        """The page joins a lab in the browser from boot fields alone (ADR 041)."""
        boot = json.loads(self.payloads["app/labs.json"])
        self.assertTrue(boot["labs"], "the collection has published records")
        for entry in boot["labs"]:
            self.assertNotIn("score", entry)
            for field in ("catalog_names", "systems", "lab_type", "headquarters"):
                self.assertIn(field, entry)
            for field in ("organization_note", "channels", "evidence"):
                self.assertNotIn(field, entry, f"{field} is detail-only")
        detail = json.loads(self.payloads["app/detail/lab/lab-anthropic.json"])
        self.assertIn("organization_note", detail)
        self.assertIn("channels", detail)
        self.assertEqual(
            "Responsible Scaling Policy (Version 3.4)",
            detail["safety_framework"]["title"],
        )

    def test_robots_are_unscored_and_boot_carries_only_card_fields(self) -> None:
        boot = json.loads(self.payloads["app/robots.json"])
        self.assertIn("robots", boot)
        for entry in boot["robots"]:
            self.assertNotIn("score", entry)
            self.assertNotIn("hardware", entry, "hardware is detail-only prose")
            self.assertIn("form_factor", entry)

    def test_an_empty_robots_collection_still_ships_its_boot_payload(self) -> None:
        """The robots route still needs a valid empty projection when there are no records."""
        catalog = {
            **self.catalog,
            "robots.json": {"verified_at": "2026-09-20", "robots": []},
        }
        payloads = build_payloads(catalog)
        self.assertEqual([], json.loads(payloads["app/robots.json"])["robots"])
        self.assertEqual({}, json.loads(payloads["app/search/robots.json"]))

    def test_named_models_are_searchable_by_name_only(self) -> None:
        """A dict-valued search field is flattened to its name, not a Python repr."""
        robot = {
            "id": "fixture-bot",
            "name": "Fixture Bot",
            "manufacturer": "Example Robotics",
            "url": "https://robots.example/fixture",
            "description": "A test fixture.",
            "form_factor": "humanoid",
            "availability": "reservation",
            "status": "active",
            "ai_basis": ["vendor_named_model"],
            "named_models": [
                {
                    "name": "Sample-VLA",
                    "kind": "vision_language_action",
                    "role_note": "Turns camera frames into arm motion, mentioning roleonlyword.",
                    "evidence_label": "Model announcement",
                }
            ],
            "not_verified": "The model is the maker's claim.",
            "verified_at": "2026-09-20",
        }
        catalog = {
            **self.catalog,
            "robots.json": {
                "verified_at": "2026-09-20",
                "robots": [robot],
            },
        }
        payloads = build_payloads(catalog)
        index = json.loads(payloads["app/search/robots.json"])
        self.assertIn("sample-vla", index["fixture-bot"])
        self.assertNotIn("roleonlyword", index["fixture-bot"])

    def test_trust_records_are_detail_only_and_never_searched(self) -> None:
        """A trust block is read behind a click; it never bloats boot and never makes a card match."""
        self.assertNotIn("trust", BOOT_FIELDS["inference"])
        self.assertNotIn("trust", SEARCH_FIELDS["inference"])

    def test_pack_search_index_matches_the_browser_fallback_fields(self) -> None:
        """The index and PACK_VIEW.searchFields name the same pack fields.

        The browser searches its own list until the index arrives, so a field in
        one and not the other makes a pack findable only after boot finishes.
        `not_a_system` is excluded from both: its boundary boilerplate ("owns no
        state", "install source, not a system") repeats across packs and would
        match every pack for a query like "system".
        """
        source = (ROOT / "web" / "app-core.js").read_text(encoding="utf-8")
        match = re.search(
            r"const PACK_VIEW = \{.*?searchFields: \[([^\]]*)\]", source, re.DOTALL
        )
        self.assertIsNotNone(match, "PACK_VIEW.searchFields not found in app-core.js")
        browser_fields = re.findall(r'"([^"]+)"', match.group(1))
        self.assertEqual(list(SEARCH_FIELDS["packs"]), browser_fields)
        self.assertNotIn("not_a_system", SEARCH_FIELDS["packs"])
        index = json.loads(self.payloads["app/search/packs.json"])
        for pack in self.catalog["packs.json"]["packs"]:
            self.assertNotIn(
                pack["not_a_system"].lower(), index[pack["id"]], pack["id"]
            )

    def test_build_payloads_runs_the_model_overlay_only_once(self) -> None:
        """model_records() and unlisted_model_count() each run the overlay pass on
        their own; build_payloads must run it once and reuse both results."""
        with patch(
            "scripts.build_web_payload._overlay_models",
            wraps=build_web_payload._overlay_models,
        ) as spy:
            build_web_payload.build_payloads(self.catalog)

        self.assertEqual(1, spy.call_count)

    def test_committed_output_matches_the_builder(self) -> None:
        """The same assertion --check makes, so a stale commit fails the suite too."""
        for path, content in self.payloads.items():
            self.assertEqual(
                content,
                (ROOT / "web" / path).read_text(encoding="utf-8"),
                f"web/{path} is stale; run uv run python scripts/build_web_payload.py",
            )

    def test_every_boot_payload_names_its_three_most_recently_reviewed_records(
        self,
    ) -> None:
        """Tiles show the three records reviewed last, ties broken by name (Phase 2 spec, section 3)."""
        for collection, name, key, _ in COLLECTIONS:
            payload = self.boot_payload(collection)
            records = self.catalog[name][key]
            if collection == "systems":
                records = [
                    record for record in records if record.get("status") == "active"
                ]
            by_name = sorted(records, key=lambda record: record["name"])
            newest_first = sorted(
                by_name, key=lambda record: record["verified_at"], reverse=True
            )
            self.assertEqual(
                payload["recent"],
                [record["id"] for record in newest_first[:3]],
                collection,
            )
            self.assertTrue(
                set(payload["recent"])
                <= {record["id"] for record in payload[collection]},
                collection,
            )

    def test_active_system_review_dates_ride_the_boot_envelope(self) -> None:
        """The stage orders active systems by review date, which the boot record does not carry."""
        payload = json.loads(self.payloads["app/systems.json"])
        systems = self.catalog["projects.json"]["projects"]
        expected = {
            record["id"]: record["verified_at"]
            for record in systems
            if record.get("status") == "active" and record.get("verified_at")
        }
        self.assertEqual(payload["review_dates"], expected)
        inactive = [
            record["id"]
            for record in systems
            if record.get("status") != "active" and record.get("verified_at")
        ]
        self.assertTrue(inactive, "the fixture needs an inactive dated system")
        self.assertTrue(set(inactive).isdisjoint(payload["review_dates"]))

    def test_recent_record_ids_orders_by_review_date_then_name(self) -> None:
        records = [
            {"id": "b", "name": "Beta", "verified_at": "2026-09-01"},
            {"id": "a", "name": "Alpha", "verified_at": "2026-09-01"},
            {"id": "c", "name": "Gamma", "verified_at": "2026-09-20"},
            {"id": "d", "name": "Delta", "verified_at": "2026-08-01"},
            {"id": "e", "name": "Epsilon"},
        ]
        self.assertEqual(build_web_payload.recent_record_ids(records), ["c", "a", "b"])
        self.assertEqual(build_web_payload.recent_record_ids(records, limit=1), ["c"])
        self.assertEqual(build_web_payload.recent_record_ids([]), [])


class WebPayloadCheckGateTests(unittest.TestCase):
    """CR-15. `--check` is the merge gate, and nothing tested that it can fail.

    `test_committed_output_matches_the_builder` covers the positive direction: a stale
    commit fails the suite. These cover the negative direction, which is the one that
    matters for the gate itself — a regression that made `--check` return 0
    unconditionally would pass every other test in this file.
    """

    def _run_check(self, payloads: dict[str, str], mutate) -> int:
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            (root / "web").mkdir()
            mutate(root / "web")
            with (
                patch.object(build_web_payload, "ROOT", root),
                patch.object(build_web_payload, "load_catalog", return_value={}),
                patch.object(
                    build_web_payload, "build_payloads", return_value=payloads
                ),
            ):
                return build_web_payload.main(["--check"])

    def test_check_passes_when_every_payload_is_fresh(self) -> None:
        def fresh(web: Path) -> None:
            (web / "app").mkdir()
            (web / "app" / "systems.json").write_text("fresh", encoding="utf-8")

        self.assertEqual(0, self._run_check({"app/systems.json": "fresh"}, fresh))

    def test_check_fails_when_a_payload_is_stale(self) -> None:
        def stale(web: Path) -> None:
            (web / "app").mkdir()
            (web / "app" / "systems.json").write_text("stale", encoding="utf-8")

        self.assertEqual(1, self._run_check({"app/systems.json": "fresh"}, stale))

    def test_check_fails_when_a_payload_is_missing(self) -> None:
        def missing(web: Path) -> None:
            (web / "app").mkdir()

        self.assertEqual(1, self._run_check({"app/systems.json": "fresh"}, missing))

    def test_check_fails_when_web_holds_a_file_the_builder_does_not_produce(
        self,
    ) -> None:
        """A hand-edited or orphaned payload must not pass as fresh."""

        def orphan(web: Path) -> None:
            (web / "app").mkdir()
            (web / "app" / "systems.json").write_text("fresh", encoding="utf-8")
            (web / "app" / "leftover.json").write_text("{}", encoding="utf-8")

        self.assertEqual(1, self._run_check({"app/systems.json": "fresh"}, orphan))

    def test_boot_payload_list_matches_what_the_page_awaits(self) -> None:
        """Match the landing script, including its optional preview marks."""
        from scripts.build_web_payload import BOOT_PAYLOADS

        source = (ROOT / "web" / "home.js").read_text(encoding="utf-8")
        for path in BOOT_PAYLOADS:
            self.assertIn(f'loadJSON("{path}")', source)
        self.assertEqual(
            set(BOOT_PAYLOADS), {"app/views/home.json", "app/views/home-marks.json"}
        )

    def test_check_rejects_over_budget_homepage(self) -> None:
        def oversized(web: Path) -> None:
            (web / "app/views").mkdir(parents=True)
            (web / "app/views/home.json").write_bytes(os.urandom(64 * 1024))

        self.assertEqual(1, self._run_check({}, oversized))

    def test_counts_reports_every_boot_payload_and_its_budget(self) -> None:
        """`--counts` is the budget's measurement, so it must be complete and honest.

        The report is informational. The freshness check enforces the limit.
        """
        with tempfile.TemporaryDirectory() as tmp:
            web = Path(tmp)
            for name, body in (
                ("app/views/home.json", b'{"systems": []}'),
                ("app/views/home-marks.json", b"{}"),
            ):
                target = web / name
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(body)
            counts = build_web_payload.boot_payload_counts(web)
            self.assertEqual(
                ["app/views/home.json", "app/views/home-marks.json"],
                [c[0] for c in counts],
            )
            self.assertEqual(
                sorted(counts, key=lambda entry: entry[1], reverse=True), counts
            )
            report = build_web_payload.render_boot_counts(counts)
            self.assertIn("blocking boot payload:", report)
            self.assertIn(f"{build_web_payload.BOOT_BUDGET_KB} KB", report)
            self.assertIn("within", report)
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(0, build_web_payload.main(["--counts"]))

    def test_counts_over_budget_says_over(self) -> None:
        """A payload over the budget must not be described as within it."""
        with tempfile.TemporaryDirectory() as tmp:
            web = Path(tmp)
            target = web / "app/views/home-marks.json"
            target.parent.mkdir(parents=True, exist_ok=True)
            # 96 KB of incompressible noise, so the reading cannot be shrunk away
            # by gzip. A repeating byte pattern would compress to almost nothing
            # and the assertion would pass or fail for the wrong reason.
            target.write_bytes(os.urandom(96 * 1024))
            report = build_web_payload.render_boot_counts(
                build_web_payload.boot_payload_counts(web)
            )
            self.assertIn("over", report)
            self.assertNotIn("within", report)


if __name__ == "__main__":
    unittest.main()
