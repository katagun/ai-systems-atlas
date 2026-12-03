#!/usr/bin/env python3
"""Run the scheduled refresh in its dedicated checkout and record its outcome."""

from __future__ import annotations

import argparse
import fcntl
import subprocess
import sys
from datetime import UTC, datetime, time, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

try:
    from .json_io import DirectoryDataError, load_document, write_json_atomic
    from .run_directory_refresh import REFRESH_BRANCH, ROOT
except ImportError:
    from json_io import DirectoryDataError, load_document, write_json_atomic
    from run_directory_refresh import REFRESH_BRANCH, ROOT

STATE_DIR = Path.home() / "Library/Application Support/AI Systems Atlas/weekly-refresh"
REFRESH_ZONE = ZoneInfo("America/Denver")
SCHEDULED_TIME = time(7, 17)
GRACE = timedelta(days=1)


def latest_due(now: datetime) -> datetime:
    """Most recent Sunday at 07:17 Mountain whose grace period has elapsed."""
    local = now.astimezone(REFRESH_ZONE)
    sunday = local.date() - timedelta(days=(local.weekday() + 1) % 7)
    due = datetime.combine(sunday, SCHEDULED_TIME, REFRESH_ZONE)
    return due - timedelta(weeks=1) if local < due + GRACE else due


def show_status(state_file: Path, now: datetime) -> int:
    try:
        state = load_document(state_file, default={})
        latest = state.get("latest") or {}
        success = state.get("last_success") or {}
        succeeded_at = (
            datetime.fromisoformat(success["finished_at"]) if success else None
        )
        print(
            f"Last successful refresh: {succeeded_at.astimezone(REFRESH_ZONE).isoformat() if succeeded_at else 'none recorded'}"
        )
        due = latest_due(now)
        if latest.get("exit_code") not in (0, None):
            print(
                f"Latest attempt failed at {latest['finished_at']} (exit {latest['exit_code']})."
            )
        elif latest and "finished_at" not in latest:
            print(
                f"Latest attempt started at {latest['started_at']} and has no completion recorded."
            )
        if succeeded_at is None or succeeded_at < due:
            print(f"Missed weekly refresh due {due.isoformat()}.")
            return 1
        return int(latest.get("exit_code") not in (0, None))
    except (DirectoryDataError, AttributeError, KeyError, TypeError, ValueError) as exc:
        print(f"Weekly refresh status could not be read: {exc}", file=sys.stderr)
        return 2


def git(checkout: Path, *args: str) -> str:
    return subprocess.check_output(["git", *args], cwd=checkout, text=True).strip()


def refresh_checkout(checkout: Path, *, verify_candidate: bool = False) -> int:
    branch = git(checkout, "branch", "--show-current")
    if branch not in ("", REFRESH_BRANCH) or git(checkout, "status", "--porcelain"):
        print(
            "Refusing refresh: use a clean, dedicated refresh worktree.",
            file=sys.stderr,
        )
        return 1
    command = [
        "uv",
        "run",
        "python",
        "-u",
        str(ROOT / "scripts/run_directory_refresh.py"),
        "--checkout",
        str(checkout),
    ]
    if verify_candidate:
        command.append("--verify-candidate")
    else:
        git(checkout, "fetch", "--quiet", "--prune", "origin")
        git(checkout, "checkout", "--quiet", "--detach", "origin/main")
        subprocess.run(
            ["npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund"],
            cwd=checkout,
            check=True,
        )
    return subprocess.run(command, cwd=checkout, check=False).returncode


def scheduled_run(
    checkout: Path, state_file: Path, *, verify_candidate: bool = False
) -> int:
    state_file.parent.mkdir(parents=True, exist_ok=True)
    with state_file.with_suffix(".lock").open("a", encoding="utf-8") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print("Weekly refresh already running.", file=sys.stderr)
            return 1
        state = load_document(state_file, default={})
        attempt = {"started_at": datetime.now(UTC).isoformat()}
        if verify_candidate:
            attempt["mode"] = "candidate_verification"
        state["latest"] = attempt
        write_json_atomic(state_file, state)
        print(f"Weekly refresh started at {attempt['started_at']}.", flush=True)
        try:
            code = refresh_checkout(checkout, verify_candidate=verify_candidate)
            if code == 0:
                attempt["revision"] = git(checkout, "rev-parse", "HEAD")
        except (OSError, subprocess.CalledProcessError) as exc:
            print(f"Weekly refresh could not complete: {exc}", file=sys.stderr)
            code = 1
        attempt.update(finished_at=datetime.now(UTC).isoformat(), exit_code=code)
        if code == 0:
            state["last_success"] = attempt
        write_json_atomic(state_file, state)
        print(f"Weekly refresh finished at {attempt['finished_at']} (exit {code}).")
        return code


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--state-dir", type=Path, default=STATE_DIR)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--checkout", type=Path, help="run in this dedicated worktree")
    action.add_argument(
        "--verify-candidate",
        type=Path,
        metavar="CHECKOUT",
        help="verify the generated refresh candidate and record the result",
    )
    action.add_argument(
        "--status", action="store_true", help="report failed or missed runs"
    )
    args = parser.parse_args()
    state_file = args.state_dir / "status.json"
    if args.status:
        return show_status(state_file, datetime.now(UTC))
    if args.verify_candidate:
        return scheduled_run(
            args.verify_candidate.resolve(), state_file, verify_candidate=True
        )
    return scheduled_run(args.checkout.resolve(), state_file)


if __name__ == "__main__":
    raise SystemExit(main())
