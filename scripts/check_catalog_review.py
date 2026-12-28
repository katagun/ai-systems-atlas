"""Bind ADR 058 second-pass findings to the actual catalog changes in a PR."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

try:
    from . import ci_changes as ci
    from .json_io import write_json_atomic
except ImportError:  # Direct script invocation.
    import ci_changes as ci
    from json_io import write_json_atomic

DISCLOSURE = (
    "Reviewed and double-checked by automation under ADR 058. "
    "Verify against the cited evidence."
)
REPORTS = Path("reviews/catalog")
BATCH = re.compile(r"[a-z0-9][a-z0-9-]*")
# Filename, array and stable identity. Source inventories and queues are proposals.
COLLECTIONS = {
    "projects": ("projects", "id"),
    "models": ("models", "id"),
    "labs": ("labs", "id"),
    "robots": ("robots", "id"),
    "inference-services": ("services", "id"),
    "local-runtimes": ("runtimes", "id"),
    "specifications": ("specifications", "id"),
    "packs": ("packs", "id"),
    "exclusions": ("entries", "name"),
    "model-dispositions": ("dispositions", "source_id"),
    "openrouter-model-dispositions": ("dispositions", "openrouter_id"),
}
LIVE = {"stars", "stars_verified_at"}
PROJECT_LIVE = LIVE | {
    "forks",
    "pushed_at",
    "open_issues",
    "metadata_verified_at",
    "github_detected_license",
}


def read_rows(base: str | None, name: str, group: str, key: str) -> dict:
    path = f"directory/{name}.json"
    text = (
        ci.git("show", f"{base}:{path}").stdout
        if base
        else (ci.ROOT / path).read_text(encoding="utf-8")
    )
    rows = json.loads(text)[group]
    indexed = {row[key]: row for row in rows}
    if len(indexed) != len(rows):
        raise ValueError(f"duplicate {key} in {path}")
    return indexed


def projects(base: str) -> tuple[dict, dict]:
    """Review separate license evidence and incident closure with its project."""
    before, after = (
        read_rows(ref, "projects", "projects", "id") for ref in (base, None)
    )
    for ref, rows in ((base, before), (None, after)):
        for key, entry in read_rows(
            ref, "license-evidence", "entries", "project_id"
        ).items():
            rows[key]["_evidence"] = entry
    alerts = read_rows(base, "license-review", "entries", "project_id")
    current = read_rows(None, "license-review", "entries", "project_id")
    for key, alert in alerts.items():
        if alert["status"] == "open" and current.get(key, {}).get("status") != "open":
            before[key]["_open_incident"] = alert

    for key in before.keys() & after.keys():
        apply_refresh(before[key], after[key], current.get(key, {}))
    return before, after


def apply_refresh(old: dict, new: dict, incident: dict) -> None:
    """Reproduce only update_directory's one-way safety transitions."""
    refreshed = new.get("metadata_verified_at")
    if (
        not old.get("repo")
        or not refreshed
        or refreshed == old.get("metadata_verified_at")
    ):
        return
    note = new.get("current_repo_note")
    if new["status"] == "removed" and note in {
        f"GitHub returned {code} on {refreshed}." for code in (404, 410)
    }:
        old.update(status="removed", current_repo_note=note)
        return
    if old["status"] == "active" and new["status"] == "archived":
        old["status"] = "archived"
    detected = new.get("github_detected_license")
    licenses = old.get("licenses", [])
    if (
        incident.get("status") == "open"
        and detected not in {None, "", "NOASSERTION"}
        and detected not in licenses
        and new.get("license_review_status") == "review_required"
        and note
        == f"License review required: GitHub detects {detected}; reviewed evidence records {', '.join(licenses)}."
    ):
        old.update(license_review_status="review_required", current_repo_note=note)


def decisions(base: str) -> dict[str, str]:
    changes = {}
    missing = []
    for name, (group, key) in COLLECTIONS.items():
        if name == "projects":
            before, after = projects(base)
        else:
            before, after = (read_rows(ref, name, group, key) for ref in (base, None))
        live = PROJECT_LIVE if name == "projects" else LIVE
        for identity in sorted(before.keys() | after.keys()):
            pair = [
                {k: v for k, v in rows[identity].items() if k not in live}
                if identity in rows
                else None
                for rows in (before, after)
            ]
            if pair[0] == pair[1]:
                continue
            record = f"{name}:{identity}"
            if identity in after:
                field = "reason" if key != "id" else "description"
                prose = after[identity][field]
                if DISCLOSURE not in prose or re.search(
                    r"ADR 055|human spot[- ]check", prose, re.I
                ):
                    missing.append(record)
            data = json.dumps(pair, sort_keys=True, separators=(",", ":")).encode()
            changes[record] = hashlib.sha256(data).hexdigest()
    if missing:
        raise ValueError(
            f"missing or conflicting ADR 058 disclosure in {', '.join(missing)}"
        )
    return changes


def findings(path: Path) -> dict[str, dict]:
    if path.is_symlink():
        raise ValueError(f"unexpected report symlink: {path}")
    rows = json.loads(path.read_text(encoding="utf-8"))["decisions"]
    result = {row["record"]: row for row in rows}
    if not rows or len(result) != len(rows):
        raise ValueError(f"empty or duplicate decisions in {path}")
    return result


def check(base: str, batch: str | None = None) -> int:
    sha = ci.commit(base)
    changes = decisions(sha)
    folder = ci.ROOT / REPORTS
    if folder.is_symlink() or folder.parent.is_symlink():
        raise ValueError("unexpected report directory symlink")
    historical = set(
        ci.git(
            "ls-tree", "-r", "--name-only", sha, "--", str(REPORTS)
        ).stdout.splitlines()
    )
    touched = set(
        ci.git(
            "diff", "--name-only", "--no-renames", sha, "--", str(REPORTS)
        ).stdout.splitlines()
    )
    if historical & touched:
        raise ValueError("preserve previously merged reports and start a new batch")
    files = {
        p
        for p in folder.glob("*.json")
        if str(p.relative_to(ci.ROOT)) not in historical
    }
    if any(not BATCH.fullmatch(p.stem) for p in files) or (
        batch is not None and not BATCH.fullmatch(batch)
    ):
        raise ValueError("use lowercase letters, digits and hyphens for the batch")
    if batch is not None:
        if not changes:
            raise ValueError("no editorial decisions to review")
        path = folder / f"{batch}.json"
        if str(path.relative_to(ci.ROOT)) in historical or files - {path}:
            raise ValueError("use one new report per PR, separate from merged reports")
        previous = findings(path) if path.exists() else {}
        rows = []
        for record, digest in changes.items():
            old = previous.get(record, {})
            rows.append(
                old
                if old.get("sha256") == digest
                else {
                    "record": record,
                    "sha256": digest,
                    "challenge": "",
                    "outcome": "",
                }
            )
        folder.mkdir(parents=True, exist_ok=True)
        write_json_atomic(path, {"decisions": rows})
        print(f"Complete the independent review for {len(rows)} decisions in {path}")
        return len(rows)

    if not changes and not files:
        return 0
    if len(files) != 1:
        raise ValueError(
            "expected one new report, run with --init <batch> after review"
        )
    report = findings(files.pop())
    if report.keys() != changes.keys():
        raise ValueError(
            f"review does not match changes: {sorted(report.keys() ^ changes.keys())}"
        )
    for record, digest in changes.items():
        row = report[record]
        if row["sha256"] != digest:
            raise ValueError(f"stale review for {record}, recheck the changed decision")
        for field in ("challenge", "outcome"):
            value = row.get(field)
            if not isinstance(value, str) or value.strip().lower() in {
                "",
                "todo",
                "tbd",
                "n/a",
            }:
                raise ValueError(f"missing {field} for {record}")
        if row["challenge"].strip() == row["outcome"].strip():
            raise ValueError(f"explain how the challenge was resolved for {record}")
    return len(report)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", required=True, help="target commit or branch")
    parser.add_argument("--init", metavar="BATCH", help="prepare a report for review")
    args = parser.parse_args()
    try:
        count = check(args.base, args.init)
    except (
        OSError,
        KeyError,
        ValueError,
        TypeError,
        subprocess.CalledProcessError,
    ) as exc:
        print(f"Catalog review failed: {exc}", file=sys.stderr)
        return 1
    if args.init is None:
        print(f"Verified review reports for {count} editorial decisions.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
