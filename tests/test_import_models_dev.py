from __future__ import annotations

import io
import json
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts import import_models_dev
from scripts.import_models_dev import (
    build_document,
    build_source_document,
    catalog_from_archive,
    get_bytes,
    get_json,
    normalize_catalog,
    normalize_source_catalog,
    stable_model_id,
)

COMMIT = "0123456789abcdef0123456789abcdef01234567"


def model_record(
    source_id: str,
    *,
    output: list[str] | None = None,
    record_type: str | None = None,
) -> dict:
    record = {
        "id": source_id,
        "name": source_id.rsplit("/", 1)[-1],
        "description": "Provider-independent model metadata.",
        "modalities": {"input": ["text"], "output": output or ["text"]},
        "limit": {"context": 8192, "output": 1024},
        "attachment": False,
        "tool_call": True,
    }
    if record_type is not None:
        record["type"] = record_type
    return record


def model_toml(name: str) -> str:
    return (
        f'name = "{name}"\n'
        f'description = "{name} description"\n'
        "tool_call = true\n"
        "[limit]\ncontext = 8192\noutput = 1024\n"
        '[modalities]\ninput = ["text"]\noutput = ["text"]\n'
    )


def archive_with(files: dict[str, str]) -> bytes:
    body = io.BytesIO()
    prefix = f"models.dev-{COMMIT}/"
    with tarfile.open(fileobj=body, mode="w:gz") as archive:
        for path, content in files.items():
            payload = content.encode()
            member = tarfile.TarInfo(prefix + path)
            member.size = len(payload)
            archive.addfile(member, io.BytesIO(payload))
    return body.getvalue()


class ModelsDevImportTests(unittest.TestCase):
    def test_json_fetch_rejects_hosts_that_only_contain_an_allowed_hostname(
        self,
    ) -> None:
        malicious_urls = (
            "https://api.github.com.attacker.invalid/repos/anomalyco/models.dev/commits/dev",
            "https://attacker.invalid/?next=https://api.github.com/repos/anomalyco/models.dev/commits/dev",
            "https://raw.githubusercontent.com.attacker.invalid/anomalyco/models.dev/dev/models.json",
        )

        with patch("scripts.import_models_dev.urllib.request.urlopen") as urlopen:
            for url in malicious_urls:
                with (
                    self.subTest(url=url),
                    self.assertRaisesRegex(ValueError, "allowlist"),
                ):
                    get_json(url, "secret")
            urlopen.assert_not_called()

    def test_archive_fetch_rejects_hosts_that_only_contain_the_allowed_hostname(
        self,
    ) -> None:
        malicious_url = (
            "https://codeload.github.com.attacker.invalid/"
            "anomalyco/models.dev/tar.gz/0123456789abcdef"
        )

        with patch("scripts.import_models_dev.urllib.request.urlopen") as urlopen:
            with self.assertRaisesRegex(ValueError, "allowlist"):
                get_bytes(malicious_url, "secret")
            urlopen.assert_not_called()

    def test_archive_reads_only_provider_independent_model_tomls(self) -> None:
        body = archive_with(
            {
                "models/acme/example.toml": (
                    'name = "Example"\n'
                    'description = "Example model"\n'
                    "tool_call = true\n"
                    "[limit]\ncontext = 8192\noutput = 1024\n"
                    '[modalities]\ninput = ["text"]\noutput = ["text"]\n'
                ),
                "providers/acme/models/example.toml": 'name = "Provider endpoint"\n',
                "README.md": "ignored",
            }
        )

        catalog = catalog_from_archive(body, COMMIT)

        self.assertEqual(["acme/example"], list(catalog))
        self.assertEqual("acme/example", catalog["acme/example"]["id"])

    def test_normalization_queues_generative_media_and_filters_the_rest(
        self,
    ) -> None:
        # ADR 051 widened eligibility past text output, so an image row is a
        # candidate now. A row with no modality this catalog can review stays a
        # source record instead.
        catalog = {
            "acme/chat": model_record("acme/chat"),
            "acme/image": model_record("acme/image", output=["image"]),
            "acme/video": model_record("acme/video", output=["video"]),
            "acme/audio": model_record("acme/audio", output=["audio"]),
            "acme/pdf": model_record("acme/pdf", output=["pdf"]),
        }

        candidates, eligible = normalize_catalog(
            catalog,
            observed_at="2026-09-04",
            minimum_records=1,
        )

        self.assertEqual(4, eligible)
        self.assertEqual(
            ["acme/audio", "acme/chat", "acme/image", "acme/video"],
            [item["source_id"] for item in candidates],
        )
        self.assertIsNone(candidates[0]["source_metadata"]["capabilities"]["reasoning"])
        self.assertIsNone(candidates[0]["source_metadata"]["limits"]["input"])

    def test_dispositioned_source_ids_leave_the_queue_but_count_as_eligible(
        self,
    ) -> None:
        catalog = {
            "acme/chat": model_record("acme/chat"),
            "acme/alias": model_record("acme/alias"),
        }

        candidates, eligible = normalize_catalog(
            catalog,
            observed_at="2026-09-04",
            minimum_records=1,
            dispositioned_source_ids={"acme/alias"},
        )

        self.assertEqual(2, eligible)
        self.assertEqual(["acme/chat"], [item["source_id"] for item in candidates])

    def test_mime_formats_and_structured_outputs_use_atlas_modalities(self) -> None:
        release = model_record(
            "acme/media",
            output=["video/mp4", "decision", "reranking", "audio/PCMU", "audio/pcmu"],
        )
        release["modalities"]["input"] = ["image/jpeg", "image/png", "application/pdf"]
        rows, eligible = normalize_catalog(
            {"acme/media": release}, observed_at="2026-12-02", minimum_records=1
        )
        self.assertEqual(1, eligible)
        self.assertEqual(
            {"input": ["image", "pdf"], "output": ["video", "text", "audio"]},
            rows[0]["source_metadata"]["modalities"],
        )

    def test_unsupported_mime_categories_still_fail_closed(self) -> None:
        release = model_record("acme/action", output=["application/x-robot-action"])
        with self.assertRaisesRegex(ValueError, "unknown modality"):
            normalize_catalog(
                {"acme/action": release}, observed_at="2026-12-02", minimum_records=1
            )

    def test_row_for_a_null_source_reviewed_model_is_queued_like_any_other(
        self,
    ) -> None:
        # ADR 038: run() builds published_source_ids from string source_ids only, so a
        # reviewed record with source_id null never keeps its upstream row out of the queue.
        catalog = {"acme/chat": model_record("acme/chat")}

        candidates, eligible = normalize_catalog(
            catalog,
            observed_at="2026-09-20",
            minimum_records=1,
            published_source_ids=set(),
        )

        self.assertEqual(1, eligible)
        self.assertEqual(["model-acme-chat"], [item["id"] for item in candidates])

    def test_run_queues_models_dev_row_for_a_null_source_reviewed_model(self) -> None:
        # Behavioural pin for the same ADR 038 guarantee, exercised through run()
        # end to end: a reviewed model with source_id null must not suppress its
        # models.dev row, while a reviewed model with a real source_id still does.
        real_source_models_path = import_models_dev.SOURCE_MODELS_PATH
        real_mtime = real_source_models_path.stat().st_mtime_ns

        files = {
            f"models/acme/filler-{index:03d}.toml": model_toml(f"filler-{index:03d}")
            for index in range(100)
        }
        files["models/acme/chat.toml"] = model_toml("chat")
        archive_bytes = archive_with(files)

        def fake_getter(url: str, token: str | None) -> tuple[dict, bytes]:
            return {"sha": COMMIT}, b""

        def fake_archive_getter(url: str, token: str | None) -> bytes:
            return archive_bytes

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_path = Path(tmpdir)
            models_path = tmp_path / "models.json"
            candidates_path = tmp_path / "model-candidates.json"
            dispositions_path = tmp_path / "model-dispositions.json"
            source_models_path = tmp_path / "models-dev.json"

            models_path.write_text(
                json.dumps(
                    {
                        "models": [
                            {"id": "model-acme-chat", "source_id": None},
                            {
                                "id": "model-acme-filler-000",
                                "source_id": "acme/filler-000",
                            },
                        ]
                    }
                ),
                encoding="utf-8",
            )

            with (
                patch.object(import_models_dev, "MODELS_PATH", models_path),
                patch.object(import_models_dev, "CANDIDATES_PATH", candidates_path),
                patch.object(import_models_dev, "DISPOSITIONS_PATH", dispositions_path),
                patch.object(
                    import_models_dev, "SOURCE_MODELS_PATH", source_models_path
                ),
            ):
                document = import_models_dev.run(
                    fake_getter, fake_archive_getter, observed_at="2026-09-20"
                )

        source_ids = {item["source_id"] for item in document["candidates"]}
        self.assertIn("acme/chat", source_ids)
        self.assertNotIn("acme/filler-000", source_ids)
        self.assertEqual(101, document["eligible_record_count"])

        self.assertEqual(real_mtime, real_source_models_path.stat().st_mtime_ns)

    def test_run_moves_the_reviewed_models_source_commit_to_the_new_snapshot(
        self,
    ) -> None:
        # CR-09: validation requires models.json to carry the snapshot's commit, so
        # the importer that moves the snapshot must move models.json with it, or
        # every refresh that finds a new upstream commit fails validation. Only the
        # envelope commit changes; reviewed records are never touched.
        files = {
            f"models/acme/filler-{index:03d}.toml": model_toml(f"filler-{index:03d}")
            for index in range(100)
        }
        archive_bytes = archive_with(files)
        reviewed = {"id": "model-acme-filler-000", "source_id": "acme/filler-000"}

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_path = Path(tmpdir)
            models_path = tmp_path / "models.json"
            models_path.write_text(
                json.dumps(
                    {
                        "version": "1.0",
                        "source": {"id": "models-dev", "commit": "0" * 40},
                        "models": [reviewed],
                    }
                ),
                encoding="utf-8",
            )

            with (
                patch.object(import_models_dev, "MODELS_PATH", models_path),
                patch.object(
                    import_models_dev,
                    "CANDIDATES_PATH",
                    tmp_path / "model-candidates.json",
                ),
                patch.object(
                    import_models_dev,
                    "DISPOSITIONS_PATH",
                    tmp_path / "model-dispositions.json",
                ),
                patch.object(
                    import_models_dev,
                    "SOURCE_MODELS_PATH",
                    tmp_path / "models-dev.json",
                ),
            ):
                import_models_dev.run(
                    lambda url, token: ({"sha": COMMIT}, b""),
                    lambda url, token: archive_bytes,
                    observed_at="2026-09-29",
                )

            models = json.loads(models_path.read_text(encoding="utf-8"))
            snapshot = json.loads(
                (tmp_path / "models-dev.json").read_text(encoding="utf-8")
            )

        self.assertEqual(COMMIT, snapshot["source"]["commit"])
        self.assertEqual(COMMIT, models["source"]["commit"])
        self.assertEqual("models-dev", models["source"]["id"])
        self.assertEqual([reviewed], models["models"])

    def test_source_snapshot_keeps_every_model_regardless_of_output_modality(
        self,
    ) -> None:
        catalog = {
            "acme/chat": model_record("acme/chat"),
            "acme/image": model_record("acme/image", output=["image"]),
        }

        records = normalize_source_catalog(catalog, minimum_records=1)

        self.assertEqual(
            ["acme/chat", "acme/image"], [item["source_id"] for item in records]
        )
        self.assertEqual(
            ["image"], records[1]["source_metadata"]["modalities"]["output"]
        )

    def test_embedding_type_gains_the_embedding_output_modality(self) -> None:
        catalog = {
            "acme/embed": model_record("acme/embed", record_type="embedding"),
            "acme/chat": model_record("acme/chat", record_type="chat"),
            "acme/plain": model_record("acme/plain"),
        }

        records = normalize_source_catalog(catalog, minimum_records=1)

        by_id = {item["source_id"]: item for item in records}
        self.assertEqual(
            ["text", "embedding"],
            by_id["acme/embed"]["source_metadata"]["modalities"]["output"],
        )
        self.assertEqual(
            ["text"], by_id["acme/chat"]["source_metadata"]["modalities"]["output"]
        )
        self.assertEqual(
            ["text"], by_id["acme/plain"]["source_metadata"]["modalities"]["output"]
        )

    def test_source_document_records_the_complete_commit_pinned_catalog(self) -> None:
        catalog = {
            "acme/chat": model_record("acme/chat"),
            "acme/image": model_record("acme/image", output=["image"]),
        }

        document = build_source_document(
            catalog,
            b"source archive",
            COMMIT,
            observed_at="2026-09-05",
            minimum_records=1,
        )

        self.assertEqual(2, document["source_record_count"])
        self.assertEqual(2, len(document["models"]))
        self.assertEqual(COMMIT, document["source"]["commit"])

    def test_optional_description_is_preserved_as_unknown(self) -> None:
        record = model_record("acme/chat")
        del record["description"]

        candidates, _ = normalize_catalog(
            {"acme/chat": record},
            observed_at="2026-09-04",
            minimum_records=1,
        )

        self.assertIsNone(candidates[0]["source_metadata"]["description"])

    def test_published_sources_leave_the_queue_without_editing_metadata(self) -> None:
        catalog = {"acme/chat": model_record("acme/chat")}
        existing = {
            "candidates": [
                {
                    "source_id": "acme/chat",
                    "discovered_at": "2026-08-01",
                }
            ]
        }

        candidates, eligible = normalize_catalog(
            catalog,
            observed_at="2026-09-04",
            existing=existing,
            published_source_ids={"acme/chat"},
            minimum_records=1,
        )

        self.assertEqual(1, eligible)
        self.assertEqual([], candidates)

    def test_existing_candidates_keep_their_discovery_date(self) -> None:
        catalog = {"acme/chat": model_record("acme/chat")}
        existing = {
            "candidates": [
                {
                    "source_id": "acme/chat",
                    "discovered_at": "2026-08-01",
                }
            ]
        }

        candidates, _ = normalize_catalog(
            catalog,
            observed_at="2026-09-04",
            existing=existing,
            minimum_records=1,
        )

        self.assertEqual("2026-08-01", candidates[0]["discovered_at"])
        self.assertEqual("2026-09-04", candidates[0]["last_seen_at"])

    def test_slug_collisions_fail_closed(self) -> None:
        catalog = {
            "Acme/model": model_record("Acme/model"),
            "acme-model": model_record("acme-model"),
        }

        with self.assertRaisesRegex(ValueError, "collide"):
            normalize_catalog(catalog, observed_at="2026-09-04", minimum_records=1)

    def test_large_eligible_count_shrink_fails_closed(self) -> None:
        catalog = {
            f"acme/model-{index}": model_record(f"acme/model-{index}")
            for index in range(7)
        }

        with self.assertRaisesRegex(ValueError, "shrank"):
            build_document(
                catalog,
                b"source archive",
                COMMIT,
                observed_at="2026-09-04",
                existing={"eligible_record_count": 10, "candidates": []},
                published_source_ids=set(),
                minimum_records=1,
            )

    def test_model_ids_are_stable_and_collection_scoped(self) -> None:
        self.assertEqual(
            "model-google-gemma-4-e2b-it", stable_model_id("google/gemma-4-E2B-it")
        )


if __name__ == "__main__":
    unittest.main()
