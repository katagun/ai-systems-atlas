from __future__ import annotations

import contextlib
import io
import tempfile
import unittest
from datetime import UTC, datetime
from pathlib import Path
from unittest import mock

from scripts import weekly_refresh
from scripts.json_io import load_document, write_json_atomic


class WeeklyRefreshTests(unittest.TestCase):
    def setUp(self) -> None:
        self.state = (
            Path(self.enterContext(tempfile.TemporaryDirectory())) / "status.json"
        )

    def test_due_uses_mountain_time_with_one_day_of_grace(self) -> None:
        # 07:17 MDT is 13:17 UTC.
        self.assertEqual(
            "2026-07-19T07:17:00-06:00",
            weekly_refresh.latest_due(
                datetime(2026, 7, 27, 13, 16, tzinfo=UTC)
            ).isoformat(),
        )
        self.assertEqual(
            "2026-07-26T07:17:00-06:00",
            weekly_refresh.latest_due(
                datetime(2026, 7, 27, 13, 17, tzinfo=UTC)
            ).isoformat(),
        )

    def test_a_previous_success_does_not_hide_a_missed_week(self) -> None:
        success = {"finished_at": "2026-11-22T15:00:00+00:00", "exit_code": 0}
        write_json_atomic(self.state, {"last_success": success, "latest": success})
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            code = weekly_refresh.show_status(
                self.state, datetime(2026, 12, 2, tzinfo=UTC)
            )
        self.assertEqual(1, code)
        self.assertIn(
            "Missed weekly refresh due 2026-11-29T07:17:00-07:00", output.getvalue()
        )

    def test_failed_run_preserves_the_last_success(self) -> None:
        with (
            mock.patch.object(weekly_refresh, "refresh_checkout", side_effect=[0, 1]),
            mock.patch.object(weekly_refresh, "git", return_value="123abc"),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            self.assertEqual(
                0, weekly_refresh.scheduled_run(self.state.parent, self.state)
            )
            self.assertEqual(
                1, weekly_refresh.scheduled_run(self.state.parent, self.state)
            )
        state = load_document(self.state)
        self.assertEqual("123abc", state["last_success"]["revision"])
        self.assertEqual(0, state["last_success"]["exit_code"])
        self.assertEqual(1, state["latest"]["exit_code"])
