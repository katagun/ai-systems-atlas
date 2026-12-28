"""Exercise the autonomous editorial gate against actual base and proposed trees."""

from __future__ import annotations

import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts import check_catalog_review as review
from scripts import ci_changes as ci
from scripts import update_directory


class CatalogReviewTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.enterContext(patch.object(ci, "ROOT", self.root))
        self.enterContext(contextlib.redirect_stdout(io.StringIO()))
        ci.git("init", "--quiet")
        (self.root / "directory").mkdir()
        for name in review.COLLECTIONS:
            self.write(name, [])
        self.project = {
            "id": "a",
            "repo": "publisher/a",
            "status": "active",
            "stars": 7,
            "license_review_status": "verified",
            "description": "Historical review.",
            "licenses": ["MIT"],
        }
        self.write("projects", [self.project])
        self.write("license-review", [])
        self.write("license-evidence", [{"project_id": "a", "items": []}])
        self.save()
        self.report = self.root / review.REPORTS / "release.json"

    def write(self, name, rows):
        group = review.COLLECTIONS.get(name, ("entries",))[0]
        (self.root / "directory" / f"{name}.json").write_text(
            json.dumps({group: rows}), encoding="utf-8"
        )

    def save(self):
        ci.git("add", ".")
        ci.git(
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.org",
            "commit",
            "--quiet",
            "--no-gpg-sign",
            "-m",
            "base",
        )

    def complete(self):
        report = json.loads(self.report.read_text())
        for row in report["decisions"]:
            row.update(
                challenge=f"Could {row['record']} be a moving alias?",
                outcome="The release notes give the checkpoint a distinct immutable ID.",
            )
        self.report.write_text(json.dumps(report))

    def test_every_collection_is_covered_and_order_does_not_matter(self):
        expected = set()
        for name, (_, key) in review.COLLECTIONS.items():
            field = "description" if key == "id" else "reason"
            row = {key: "new", field: review.DISCLOSURE}
            self.write(name, [row, self.project] if name == "projects" else [row])
            expected.add(f"{name}:new")
        self.assertEqual(set(review.decisions("HEAD")), expected)
        with self.assertRaisesRegex(ValueError, "new report"):
            review.check("HEAD")
        review.check("HEAD", "release")
        with self.assertRaisesRegex(ValueError, "missing challenge"):
            review.check("HEAD")
        self.complete()
        self.assertEqual(review.check("HEAD"), len(expected))

    def test_stale_review_renews_only_the_changed_record(self):
        rows = [{"id": key, "description": review.DISCLOSURE} for key in ["a", "b"]]
        self.write("labs", rows)
        review.check("HEAD", "release")
        self.complete()
        rows[1]["headquarters"] = "au"
        self.write("labs", rows[::-1])
        with self.assertRaisesRegex(ValueError, "stale review for labs:b"):
            review.check("HEAD")
        review.check("HEAD", "release")
        records = json.loads(self.report.read_text())["decisions"]
        self.assertTrue(records[0]["outcome"])
        self.assertFalse(records[1]["outcome"])
        self.complete()
        self.assertEqual(review.check("HEAD"), 2)
        self.write("labs", rows[1:])
        with self.assertRaisesRegex(ValueError, "does not match"):
            review.check("HEAD")

    def test_no_new_review_for_refresh_or_open_alert_but_closure_requires_one(self):
        row = self.project.copy()
        _, _, incidents = update_directory.refresh_projects(
            [row],
            {},
            lambda *_: {"archived": True, "license": {"spdx_id": "Apache-2.0"}},
            None,
            "2026-12-28",
            sleeper=lambda _: None,
        )
        self.write("projects", [row])
        self.write("license-review", incidents)
        self.assertEqual(review.check("HEAD"), 0)
        self.save()
        self.write("license-review", [])
        with self.assertRaisesRegex(ValueError, "disclosure in projects:a"):
            review.check("HEAD")
        self.write("projects", [self.project | {"description": review.DISCLOSURE}])
        self.assertEqual(set(review.decisions("HEAD")), {"projects:a"})

    def test_manual_status_edit_and_conflicting_disclosures_require_attention(self):
        for change in (
            {"status": "archived"},
            {"status": "removed", "metadata_verified_at": "2026-12-28"},
            {"description": f"Human spot-check pending. {review.DISCLOSURE}"},
        ):
            self.write("projects", [self.project | change])
            with self.assertRaisesRegex(ValueError, "disclosure in projects:a"):
                review.check("HEAD")
        old = {"repo": None, "status": "active"}
        review.apply_refresh(
            old, {"status": "archived", "metadata_verified_at": "2026-12-28"}, {}
        )
        self.assertEqual(old["status"], "active")

    def test_standalone_license_changes_and_removals_require_review(self):
        self.write("license-evidence", [{"project_id": "a", "items": ["replaced"]}])
        with self.assertRaisesRegex(ValueError, "disclosure in projects:a"):
            review.check("HEAD")
        self.write("projects", [])
        self.write("license-evidence", [])
        self.assertEqual(set(review.decisions("HEAD")), {"projects:a"})

    def test_historical_reviews_stay_intact_and_cannot_authorize_a_new_change(self):
        self.write(
            "models", [{"id": "m", "description": "Reviewed with human spot-checks."}]
        )
        with self.assertRaisesRegex(ValueError, "disclosure in models:m"):
            review.check("HEAD")
        self.write("models", [{"id": "m", "description": review.DISCLOSURE}])
        with self.assertRaisesRegex(ValueError, "batch"):
            review.check("HEAD", "../outside")
        review.check("HEAD", "release")
        self.complete()
        self.save()
        self.assertEqual(review.check("HEAD"), 0)
        self.write(
            "models", [{"id": "m", "description": review.DISCLOSURE, "score": 8}]
        )
        with self.assertRaisesRegex(ValueError, "new report"):
            review.check("HEAD", "release")
        self.report.unlink()
        with self.assertRaisesRegex(ValueError, "preserve"):
            review.check("HEAD")

    def test_duplicate_or_unfinished_entries_fail(self):
        self.write("packs", [{"id": "p", "description": review.DISCLOSURE}])
        review.check("HEAD", "release")
        report = json.loads(self.report.read_text())
        row = report["decisions"][0]
        row.update(challenge="Which host is required?", outcome="TBD")
        self.report.write_text(json.dumps(report))
        with self.assertRaisesRegex(ValueError, "missing outcome"):
            review.check("HEAD")
        report["decisions"].append(row)
        self.report.write_text(json.dumps(report))
        with self.assertRaisesRegex(ValueError, "duplicate"):
            review.check("HEAD")
