#!/usr/bin/env python3
"""Validate the canonical directory, review queues, and published data copies."""

from __future__ import annotations

import json
import math
import re
import sys
import urllib.parse
from datetime import date, datetime
from functools import lru_cache
from pathlib import Path
from typing import Any, NamedTuple

try:
    from . import catalog
    from . import import_openrouter as openrouter
    from .discovery_sources import (
        canonical_url_key,
        https_url_host,
        validate_discovery_sources,
    )
    from .lab_relations import organization_names, source_namespace
except ImportError:  # Direct script execution places scripts/ on sys.path.
    import catalog
    import import_openrouter as openrouter
    from discovery_sources import (
        canonical_url_key,
        https_url_host,
        validate_discovery_sources,
    )
    from lab_relations import organization_names, source_namespace

ROOT = Path(__file__).resolve().parents[1]
DIRECTORY = ROOT / "directory"
# Every published file, every unpublished queue, and the collection table are
# defined once in scripts/catalog.py (CR-16). They used to be restated here and
# in sync_web_data.py, with no test keeping the two PUBLISHED_DATA tuples equal, and
# the collection table restated in four more modules.
CATALOG_DOCUMENTS = catalog.CATALOG_DOCUMENTS
MODELS_DEV_REPO = catalog.MODELS_DEV_REPO
PUBLISHED_DATA = catalog.PUBLISHED_DATA
ID_PATTERN = re.compile(r"[a-z0-9][a-z0-9-]*")
REPO_PATTERN = re.compile(r"[^/\s]+/[^/\s]+")
SHA_PATTERN = re.compile(r"[0-9a-f]{40}")
CONTENT_SHA_PATTERN = re.compile(r"[0-9a-f]{64}")
HUB_REPO_PATTERN = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]*/[A-Za-z0-9][A-Za-z0-9_.-]*")
HUB_PATH_PATTERN = re.compile(r"[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*")
STORY_ID_PATTERN = re.compile(r"[0-9]+")
# C0 and C1 control characters. urlsplit strips tabs and newlines before parsing, so a
# URL carrying them can validate as a clean host and still inject a line into any log
# or annotation stream that later prints it.
CONTROL_CHARACTER_PATTERN = re.compile(r"[\x00-\x1f\x7f-\x9f]")
# Everything but letters, digits and whitespace: the separators a taxonomy id could be
# rewritten with. Whitespace is excluded deliberately — see taxonomy_ids_named.
IDENTIFIER_SEPARATORS = re.compile(r"[^0-9a-z\s]")
EVIDENCE_REQUIRED = {"label", "url", "kind", "content_sha256", "fetched_at"}
BLOB_EVIDENCE_REQUIRED = {"blob_sha", "immutable_url"}
EXCLUSION_REQUIRED = {
    "name",
    "reason",
    "repo",
    "useful_lesson",
    "excluded_at",
    "verified_at",
}
EXCLUSION_OPTIONAL = {"url"}
SIGNAL_REQUIRED = {
    "story_id",
    "story_url",
    "title",
    "url",
    "points",
    "num_comments",
    "submitted_at",
    "page_status",
    "content_sha256",
    "fetched_at",
    "status",
    "discovered_at",
}
SIGNAL_OPTIONAL = {"assessment"}
ASSESSMENT_REQUIRED = {
    "verdict",
    "rule",
    "finding",
    "evidence",
    "proposed_at",
    "proposer",
}
ASSESSMENT_VERDICTS = {"worth_review", "out_of_scope", "unreadable"}
# A reviewer who disagrees with a verdict edits the block in place rather than
# deleting it, so the queue must be able to say whose disposition a block records.
ASSESSMENT_PROPOSERS = {"hn-signals", "human"}
PAGE_STATUSES = {"readable", "unreadable", "failed"}
SIGNAL_ENVELOPE_REQUIRED = {
    "endpoint",
    "window_start",
    "window_end",
    "points_floor",
    "story_count",
    "eligible_count",
    "truncated",
    "suppressed",
}

TAXONOMY_GROUPS = (
    "system_families",
    "primary_roles",
    "agent_relations",
    "provider_relationships",
    "model_backends",
    "inference_service_types",
    "inference_delivery_modes",
    "inference_model_sources",
    "inference_api_styles",
    "trust_property_statuses",
    "local_runtime_types",
    "runtime_accelerators",
    "runtime_model_formats",
    "runtime_serving_modes",
    "runtime_deployment_surfaces",
    "model_types",
    "model_modalities",
    "model_distribution_modes",
    "flag_kinds",
    "flag_statuses",
    "flag_domains",
    "flag_determinations",
    "flag_scopes",
    "specification_types",
    "specification_scopes",
    "specification_statuses",
    "pack_types",
    "pack_hosts",
    "pack_install_mechanisms",
    "lab_types",
    "lab_admission_bases",
    "lab_channel_kinds",
    "countries",
    "robot_form_factors",
    "robot_ai_bases",
    "robot_availability",
    "robot_model_kinds",
    "robot_terms_kinds",
    "architectures",
    "retrieval_modes",
    "capture_modes",
    "memory_lifecycle",
    "agent_interfaces",
    "execution_boundaries",
    "agent_capabilities",
    "deployment_modes",
    "project_statuses",
    "provenance_levels",
    "research_confidence_levels",
    "licenses",
    "source_models",
    "license_review_statuses",
    "score_profiles",
)

PROJECT_REQUIRED = {
    "id",
    "system_family",
    "score_profile",
    "name",
    "repo",
    "url",
    "description",
    "primary_role",
    "secondary_roles",
    "agent_relation",
    "architectures",
    "retrieval_modes",
    "capture_modes",
    "memory_lifecycle",
    "canonical_data",
    "deployment",
    "local_first",
    "human_editable",
    "provenance",
    "licenses",
    "source_model",
    "license_review_status",
    "status",
    "stars",
    "stars_verified_at",
    "historical_stars",
    "current_repo_note",
    "score",
    "strengths",
    "weaknesses",
    "why_it_matters",
    "research_confidence",
    "verified_at",
}
PROJECT_OPTIONAL = {
    "agent_interfaces",
    "execution_boundaries",
    "agent_capabilities",
    "pushed_at",
    "forks",
    "open_issues",
    "metadata_verified_at",
    "github_detected_license",
    "provider_relationship",
    "model_backends",
    "superseded_by",
}

SPECIFICATION_REQUIRED = {
    "id",
    "name",
    "short_name",
    "specification_type",
    "scope",
    "status",
    "current_version",
    "stewards",
    "repo",
    "url",
    "description",
    "standardizes",
    "does_not_standardize",
    "licenses",
    "license_note",
    "related_specifications",
    "evidence",
    "license_evidence",
    "verified_at",
}

SPECIFICATION_OPTIONAL = {"stars", "stars_verified_at"}

PACK_REQUIRED = {
    "id",
    "name",
    "steward",
    "repo",
    "url",
    "description",
    "pack_type",
    "hosts",
    "packaging_formats",
    "install_mechanism",
    "installs",
    "not_a_system",
    "status",
    "licenses",
    "license_note",
    "license_evidence",
    "evidence",
    "verified_at",
}
PACK_OPTIONAL = {
    "short_name",
    "distribution_machinery",
    "related_packs",
    "related_systems",
    "stars",
    "stars_verified_at",
}
# A pack is recorded for what it installs, never ranked or scored (ADR 032).
# Stars are descriptive live metadata, like local runtimes: shown, never sorted.
PACK_FORBIDDEN = {
    "score",
    "score_profile",
    "system_family",
    "primary_role",
}

LAB_REQUIRED = {
    "id",
    "name",
    "url",
    "description",
    "lab_type",
    "headquarters",
    "organization_note",
    "catalog_names",
    "systems",
    "channels",
    "admission_basis",
    "display_order",
    "evidence",
    "verified_at",
}
LAB_OPTIONAL = {"parent_organization", "safety_framework", "research_locations"}
# A lab is recorded, never ranked, and a licence belongs to a release, not to the
# organization that made it (ADR 041, ADR 025). display_order is a preview
# precedence, not a ranking: it never reaches a score, a sort in a collection, or
# a claim about the organization (ADR 049).
LAB_FORBIDDEN = {
    "score",
    "score_profile",
    "stars",
    "stars_verified_at",
    "system_family",
    "primary_role",
    "licenses",
    "source_model",
}
LAB_ID_PATTERN = re.compile(r"lab-[a-z0-9][a-z0-9-]*")
# A preview precedence is a positive multiple of ten, so a reviewer can insert a
# lab between two others without renumbering the collection, and the number never
# pretends to a precision the ordering does not have (ADR 049).
LAB_DISPLAY_ORDER_STEP = 10
# Where a lab says its own work happens is reviewed editorial data, distinct from
# the headquarters (ADR 052). It is capped because it is both a review budget and
# a display one: a card's flag row has room for the headquarters and three more,
# and an organization with more sites than that keeps the full list in its
# organization_note rather than in a row of flags a reader cannot use.
LAB_RESEARCH_LOCATIONS_MAX = 3
LAB_CHANNEL_REQUIRED = {"kind", "url"}
LAB_SAFETY_FRAMEWORK_REQUIRED = {"title", "url", "verified_at"}
# A channel of these kinds names an organization, not a page inside one, so the
# GitHub cross-check can read the organization straight off the URL.
LAB_CHANNEL_URL_PATTERNS = {
    "github": re.compile(
        r"https://github\.com/([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)"
    ),
    "hugging_face": re.compile(r"https://huggingface\.co/([A-Za-z0-9][A-Za-z0-9._-]*)"),
}

ROBOT_REQUIRED = {
    "id",
    "name",
    "manufacturer",
    "url",
    "first_party_domains",
    "description",
    "form_factor",
    "availability",
    "availability_note",
    "ai_basis",
    "named_models",
    "research_confidence",
    "hardware",
    "developer_access",
    "terms",
    "terms_note",
    "terms_evidence",
    "not_verified",
    "status",
    "evidence",
    "verified_at",
}
ROBOT_OPTIONAL = {
    "short_name",
    "variants",
    "repo",
    "superseded_by",
    "related_systems",
    "related_models",
    "related_robots",
}
# A robot is recorded for what its maker documents, never scored, priced, or ranked (ADR 037).
ROBOT_FORBIDDEN = {
    "score",
    "score_profile",
    "system_family",
    "primary_role",
    "stars",
    "stars_verified_at",
    "price",
    "price_usd",
    "benchmarks",
}
ROBOT_HARDWARE_FIELDS = ("compute", "sensors", "actuation", "power")
ROBOT_NAMED_MODEL_FIELDS = {"name", "kind", "role_note", "evidence_label"}

LOCAL_RUNTIME_REQUIRED = {
    "id",
    "name",
    "maintainer",
    "runtime_type",
    "repo",
    "url",
    "description",
    "runtime_boundary",
    "accelerators",
    "model_formats",
    "serving_modes",
    "api_styles",
    "deployment_surfaces",
    "model_management",
    "hardware_requirements",
    "operational_controls",
    "strengths",
    "tradeoffs",
    "licenses",
    "source_model",
    "license_note",
    "license_evidence",
    "score_profile",
    "score",
    "evidence",
    "verified_at",
}
LOCAL_RUNTIME_OPTIONAL = {"stars", "stars_verified_at"}

INFERENCE_SERVICE_REQUIRED = {
    "id",
    "name",
    "operator",
    "service_type",
    "url",
    "description",
    "service_boundary",
    "delivery_modes",
    "model_sources",
    "api_styles",
    "regional_controls",
    "retention_controls",
    "routing",
    "customization",
    "strengths",
    "tradeoffs",
    "score_profile",
    "score",
    "terms",
    "evidence",
    "verified_at",
}
INFERENCE_SERVICE_OPTIONAL = {"trust"}
TRUST_REQUIRED = {"verified_at", "properties", "findings"}
TRUST_PROPERTIES = (
    "response_integrity",
    "upstream_disclosure",
    "credential_handling",
    "cache_isolation",
    "vulnerability_disclosure",
    "independent_audit",
)
TRUST_PROPERTY_REQUIRED = {"status", "note", "url", "scope", "verified_at"}
TRUST_FINDING_REQUIRED = {
    "claim",
    "published_at",
    "source",
    "operator_response",
    "resolved",
}
TRUST_RESPONSE_REQUIRED = {"url", "verified_at", "summary"}

CANDIDATE_REQUIRED = {
    "repo",
    "name",
    "url",
    "description",
    "proposed_system_family",
    "proposed_primary_role",
    "classification_confidence",
    "github_detected_license",
    "stars",
    "topics",
    "status",
    "discovered_at",
    "review_required",
}
CANDIDATE_OPTIONAL = {"triage"}

TRIAGE_REQUIRED = {"verdict", "rule", "finding", "evidence", "proposed_at", "proposer"}
TRIAGE_OPTIONAL = {"held_by"}
TRIAGE_VERDICTS = {"out_of_scope", "held", "review_ready"}

MODEL_REQUIRED = {
    "id",
    "source_id",
    "name",
    "developer",
    "url",
    "description",
    "model_type",
    "distribution_modes",
    "source_metadata",
    "licenses",
    "source_model",
    "license_review_status",
    "license_note",
    "license_evidence",
    "access_boundary",
    "strengths",
    "tradeoffs",
    "score_profile",
    "score",
    "evidence",
    "metadata_verified_at",
    "verified_at",
}
MODEL_SOURCE_METADATA_REQUIRED = {
    "name",
    "description",
    "family",
    "release_date",
    "last_updated",
    "knowledge_cutoff",
    "modalities",
    "capabilities",
    "limits",
    "reported_open_weights",
    "reported_license",
    "links",
    "weights",
}
MODEL_CAPABILITIES = {
    "attachment",
    "reasoning",
    "tool_call",
    "structured_output",
    "temperature",
}
MODEL_LIMITS = {"context", "input", "output"}
MODEL_REVIEW_REQUIRED = {
    "official_identity",
    "model_boundary",
    "license_evidence",
    "source_model",
    "model_access_score",
}
MODEL_OPTIONAL = {"flags"}

# ADR 042: a reviewed flag records one kind of first-party statement, in the
# steward's own words. Each status has exactly one shape; a found statement on a
# page that cannot be pinned carries "unpinnable": true in place of the hash.
MAKER_RISK_FLAG = "maker_risk_safeguards"
FLAG_FOUND_FIELDS = frozenset(
    {
        "kind",
        "status",
        "tier_term",
        "domains",
        "determination",
        "scope",
        "statement",
        "url",
        "content_sha256",
        "verified_at",
        "research_confidence",
    }
)
FLAG_FOUND_UNPINNABLE_FIELDS = (FLAG_FOUND_FIELDS - {"content_sha256"}) | {"unpinnable"}
FLAG_NONE_FIELDS = frozenset(
    {"kind", "status", "url", "verified_at", "research_confidence"}
)
FLAG_SHAPES = {
    "statement_found": (FLAG_FOUND_FIELDS, FLAG_FOUND_UNPINNABLE_FIELDS),
    "no_statement_found": (FLAG_NONE_FIELDS,),
}
# Collection names a flag kind may list. Only models accept a `flags` field today;
# a kind for another collection needs its own ADR and its own schema change.
FLAG_COLLECTION_NAMES = frozenset(
    {
        "projects",
        "specifications",
        "inference-services",
        "local-runtimes",
        "models",
        "packs",
    }
)
# Hosts shared by many publishers: a site there is the host plus its first path
# segment (the owner), so huggingface.co/other-org is not huggingface.co/acme.
SHARED_PUBLISHER_HOSTS = frozenset(
    {
        "github.com",
        "raw.githubusercontent.com",
        "huggingface.co",
        "storage.googleapis.com",
    }
)
# Hosts whose subdomains belong to different publishers: a site there is the full
# subdomain, so other-org.github.io is not acme.github.io.
SUBDOMAIN_PUBLISHER_HOSTS = frozenset({"github.io"})
# Second-level labels under a two-letter country code (example.co.uk, example.com.cn).
SECOND_LEVEL_LABELS = frozenset({"ac", "co", "com", "edu", "gov", "net", "org"})
# ADR 042 requires a "first-party URL" for a flag: a page the developer publishes.
# These sites never are, even when a record cites them: the models.dev repository
# (attributed source metadata), OpenRouter (unpublished leads), licence hosts, and
# arXiv (papers, which ADR 029 treats as third-party findings).
NON_FIRST_PARTY_FLAG_SITES = frozenset(
    {
        "github.com/anomalyco",
        "openrouter.ai",
        "opensource.org",
        "apache.org",
        "spdx.org",
        "creativecommons.org",
        "choosealicense.com",
        "gnu.org",
        "arxiv.org",
    }
)

# ADR 051: a type states what the release is for, so the record's own output
# modalities have to agree with it. The two language types keep the text
# requirement their definitions always had, and the three generative-media types
# name the modality they exist to produce. An action-emitting policy has no type
# here on purpose, so no row can satisfy this table by emitting robot actions.
MODEL_TYPE_OUTPUT_MODALITY = {
    "language_model": "text",
    "multimodal_language_model": "text",
    "image_generation_model": "image",
    "video_generation_model": "video",
    "audio_generation_model": "audio",
    "embedding_model": "embedding",
    "rerank_model": "text",
    "judgment_model": "text",
}


def load_document(directory: Path, name: str) -> dict[str, Any]:
    return json.loads((directory / name).read_text(encoding="utf-8"))


def load(name: str) -> dict[str, Any]:
    return load_document(DIRECTORY, name)


def is_number(value: object) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def valid_date(value: object) -> bool:
    if not isinstance(value, str):
        return False
    try:
        return date.fromisoformat(value).isoformat() == value
    except ValueError:
        return False


def valid_timestamp(value: object) -> bool:
    """An ISO 8601 instant, as the sweep and the attention source both write them.

    Decision 13 of the attention-source design requires ISO dates; a non-empty-string
    check accepts "yesterday" and "N/A" as provenance.
    """
    if not isinstance(value, str) or not value.strip():
        return False
    try:
        datetime.fromisoformat(value)
    except ValueError:
        return False
    return True


def taxonomy_ids_named(text: str, classifying: set[str]) -> list[str]:
    """Taxonomy ids written into free text, seeing through punctuation but not prose.

    `coding-agent` is `coding_agent` with its separator swapped, and a substring match
    over the raw text misses it, so punctuation is normalised to `_` first. Whitespace
    deliberately is not: `docs/routines/candidate-triage.md` states that quoting page
    prose resembling a role or family is fine and only writing the identifier is not, so
    "describes a coding agent" must keep passing. Collapsing its spaces would reject the
    sentence the routine is told to write.
    """
    haystack = IDENTIFIER_SEPARATORS.sub("_", text.lower())
    return sorted(name for name in classifying if name in haystack)


def valid_partial_date(value: object) -> bool:
    if value is None:
        return True
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}(?:-\d{2})?", value):
        return False
    if len(value) == 7:
        return 1 <= int(value[5:7]) <= 12
    return valid_date(value)


def ids_for(taxonomy: dict[str, Any], group: str, errors: list[str]) -> set[str]:
    items = taxonomy.get(group)
    if not isinstance(items, list):
        errors.append(f"taxonomy: {group} must be a list")
        return set()
    ids: list[str] = []
    for index, item in enumerate(items):
        if not isinstance(item, dict) or not isinstance(item.get("id"), str):
            errors.append(f"taxonomy: {group}[{index}] requires a string id")
            continue
        ids.append(item["id"])
    duplicates = sorted({item for item in ids if ids.count(item) > 1})
    if duplicates:
        errors.append(f"taxonomy: {group} has duplicate ids {duplicates}")
    return set(ids)


def validate_string_list(
    project: dict[str, Any],
    field: str,
    allowed: set[str] | None,
    prefix: str,
    errors: list[str],
    *,
    allow_empty: bool = False,
) -> None:
    values = project.get(field)
    if not isinstance(values, list) or (not values and not allow_empty):
        errors.append(
            f"{prefix}: {field} must be {'a' if allow_empty else 'a non-empty'} list"
        )
        return
    if any(not isinstance(value, str) for value in values):
        errors.append(f"{prefix}: {field} must contain only strings")
        return
    if len(values) != len(set(values)):
        errors.append(f"{prefix}: {field} contains duplicates")
    if allowed is not None and (unknown := set(values) - allowed):
        errors.append(f"{prefix}: unknown {field} {sorted(unknown)}")


def validate_collection_envelope(
    data: dict[str, Any],
    name: str,
    version: str,
    key: str,
    errors: list[str],
) -> list[Any]:
    """Validate a published collection's version, date, and record identifiers."""
    if data.get("version") != version:
        errors.append(f"{name}: unsupported version")
    if not valid_date(data.get("verified_at")):
        errors.append(f"{name}: verified_at must be an ISO date")
    records = data.get(key)
    if not isinstance(records, list):
        errors.append(f"{name}: {key} must be a list")
        return []
    identifiers = {
        item.get("id")
        for item in records
        if isinstance(item, dict) and isinstance(item.get("id"), str)
    }
    if len(identifiers) != len(records):
        errors.append(f"{name}: ids must be present and unique")
    return records


def validate_score_profile(
    taxonomy: dict[str, Any],
    key: str,
    profile_id: str,
    label: str,
    errors: list[str],
) -> dict[str, float]:
    """Validate a dedicated collection score profile and return its weights."""
    profile = taxonomy.get(key)
    weights: dict[str, float] = {}
    if not isinstance(profile, dict):
        errors.append(f"taxonomy: {key} must be an object")
        return weights
    if profile.get("id") != profile_id:
        errors.append(f"taxonomy: {label} score profile requires id {profile_id!r}")
    if not isinstance(profile.get("name"), str) or not profile["name"].strip():
        errors.append(f"taxonomy: {label} score profile requires a name")
    dimensions = profile.get("dimensions")
    if not isinstance(dimensions, list) or not dimensions:
        errors.append(f"taxonomy: {label} score profile requires dimensions")
        return weights
    for item in dimensions:
        if not isinstance(item, dict) or not isinstance(item.get("id"), str):
            errors.append(f"taxonomy: {label} score dimensions require string ids")
            continue
        weight = item.get("weight")
        if not is_number(weight) or weight <= 0:
            errors.append(
                f"taxonomy: {label} score dimensions require positive weights"
            )
            continue
        if item["id"] in weights:
            errors.append(f"taxonomy: {label} score profile has duplicate dimensions")
        weights[item["id"]] = weight
        if (
            not isinstance(item.get("definition"), str)
            or not item["definition"].strip()
        ):
            errors.append(f"taxonomy: {label} score dimensions require definitions")
    if weights and abs(sum(weights.values()) - 1.0) > 1e-9:
        errors.append(f"taxonomy: {label} score profile weights do not total 1")
    return weights


def weighted_overall(score: dict[str, Any], dimensions: dict[str, float]) -> float:
    """The weighted dimension sum, rounded to two places.

    math.fsum sums exactly, so every Python version agrees. Plain sum() changed its
    float algorithm in 3.12, and 3.11 can round a sum such as 8.915 down to 8.91.
    """
    return round(
        math.fsum(score[key] * weight for key, weight in dimensions.items()), 2
    )


def validate_record_score(
    record: dict[str, Any],
    dimensions: dict[str, float],
    profile_id: str,
    label: str,
    prefix: str,
    errors: list[str],
) -> None:
    """Validate a record's score against its dedicated profile."""
    if record.get("score_profile") != profile_id:
        errors.append(f"{prefix}: score_profile must be {profile_id!r}")
    score = record.get("score")
    if not isinstance(score, dict) or set(score) != set(dimensions) | {"overall"}:
        errors.append(f"{prefix}: score keys must exactly match the {label} profile")
    elif any(
        not is_number(score[key]) or not 0 <= score[key] <= 10 for key in dimensions
    ):
        errors.append(f"{prefix}: score dimensions must be numbers between 0 and 10")
    elif not is_number(score["overall"]):
        errors.append(f"{prefix}: score overall must be numeric")
    else:
        calculated = weighted_overall(score, dimensions)
        if score["overall"] != calculated:
            errors.append(
                f"{prefix}: overall {score['overall']} does not match weighted {calculated}"
            )


class Taxonomy(NamedTuple):
    """The enum, role, and score-profile vocabulary every collection validates against."""

    enum_ids: dict[str, set[str]]
    families: set[str]
    roles: dict[str, Any]
    profiles: dict[str, Any]
    license_kinds: dict[str, Any]
    inference_dimensions: dict[str, float]
    runtime_dimensions: dict[str, float]
    model_dimensions: dict[str, float]
    flag_collections: dict[str, set[str]]


class ProjectIndex(NamedTuple):
    """Identifiers the later collections and queues check themselves against."""

    projects: list[dict[str, Any]]
    ids: set[str]
    repos: set[str]
    url_keys: set[str]


def validate_flag_kinds(
    taxonomy: dict[str, Any], enum_ids: dict[str, set[str]], errors: list[str]
) -> dict[str, set[str]]:
    """Each flag kind names the collections it may appear in (ADR 042)."""
    if enum_ids["flag_statuses"] != set(FLAG_SHAPES):
        errors.append(f"taxonomy: flag_statuses must be exactly {sorted(FLAG_SHAPES)}")
    items = taxonomy.get("flag_kinds")
    allowed: dict[str, set[str]] = {}
    for item in items if isinstance(items, list) else []:
        if not isinstance(item, dict) or not isinstance(item.get("id"), str):
            continue
        collections = item.get("collections")
        if (
            not isinstance(collections, list)
            or not collections
            or not all(isinstance(name, str) for name in collections)
        ):
            errors.append(
                f"taxonomy: flag kind {item['id']!r} requires a non-empty collections list"
            )
            continue
        if unknown := set(collections) - FLAG_COLLECTION_NAMES:
            errors.append(
                f"taxonomy: flag kind {item['id']!r} names unknown collections {sorted(unknown)}"
            )
        allowed[item["id"]] = set(collections)
    return allowed


def validate_taxonomy(taxonomy: dict[str, Any], errors: list[str]) -> Taxonomy:
    """Validate the shared vocabulary, then hand it to every collection validator."""
    enum_ids = {group: ids_for(taxonomy, group, errors) for group in TAXONOMY_GROUPS}
    families = enum_ids["system_families"]
    roles = {
        item["id"]: item.get("family")
        for item in taxonomy.get("primary_roles", [])
        if isinstance(item, dict) and isinstance(item.get("id"), str)
    }
    for role, family in roles.items():
        if family not in families:
            errors.append(f"taxonomy: role {role!r} has unknown family {family!r}")

    profiles = {
        item["id"]: item
        for item in taxonomy.get("score_profiles", [])
        if isinstance(item, dict) and isinstance(item.get("id"), str)
    }
    profiles_by_family: dict[str, list[str]] = {family: [] for family in families}
    license_kinds = {
        item["id"]: item.get("kind")
        for item in taxonomy.get("licenses", [])
        if isinstance(item, dict) and isinstance(item.get("id"), str)
    }
    known_license_kinds = {
        "open_source",
        "open_content",
        "restricted",
        "proprietary",
        "unclear",
    }
    for license_id, kind in license_kinds.items():
        if kind not in known_license_kinds:
            errors.append(f"taxonomy: license {license_id!r} has unknown kind {kind!r}")
    for profile_id, profile in profiles.items():
        profile_family = profile.get("family")
        if profile_family not in families:
            errors.append(f"taxonomy: score profile {profile_id!r} has unknown family")
        else:
            profiles_by_family[profile_family].append(profile_id)
        dimensions = profile.get("dimensions")
        if not isinstance(dimensions, list) or not dimensions:
            errors.append(f"taxonomy: score profile {profile_id!r} requires dimensions")
            continue
        dimension_ids = [
            item.get("id") for item in dimensions if isinstance(item, dict)
        ]
        if len(dimension_ids) != len(set(dimension_ids)):
            errors.append(
                f"taxonomy: score profile {profile_id!r} has duplicate dimensions"
            )
        weights = [item.get("weight") for item in dimensions if isinstance(item, dict)]
        if len(weights) != len(dimensions) or any(
            not is_number(weight) or weight <= 0 for weight in weights
        ):
            errors.append(f"taxonomy: score profile {profile_id!r} has invalid weights")
        elif abs(sum(weights) - 1.0) > 1e-9:
            errors.append(
                f"taxonomy: score profile {profile_id!r} weights do not total 1"
            )
    for family, family_profiles in profiles_by_family.items():
        if len(family_profiles) != 1:
            errors.append(
                f"taxonomy: family {family!r} requires exactly one score profile; "
                f"found {sorted(family_profiles)}"
            )

    inference_score_dimensions = validate_score_profile(
        taxonomy,
        "inference_service_score_profile",
        "inference_service",
        "inference service",
        errors,
    )
    local_runtime_score_dimensions = validate_score_profile(
        taxonomy,
        "local_runtime_score_profile",
        "local_runtime",
        "local runtime",
        errors,
    )
    model_score_dimensions = validate_score_profile(
        taxonomy,
        "model_score_profile",
        "model_access",
        "model",
        errors,
    )
    flag_collections = validate_flag_kinds(taxonomy, enum_ids, errors)
    return Taxonomy(
        enum_ids=enum_ids,
        families=families,
        roles=roles,
        profiles=profiles,
        license_kinds=license_kinds,
        inference_dimensions=inference_score_dimensions,
        runtime_dimensions=local_runtime_score_dimensions,
        model_dimensions=model_score_dimensions,
        flag_collections=flag_collections,
    )


def validate_project_identity(
    project: dict[str, Any],
    prefix: str,
    ids: set[str],
    repos: set[str],
    project_url_keys: set[str],
    errors: list[str],
) -> Any:
    """Validate a project's schema, identifier, repository, and URL; return its repo."""
    missing = PROJECT_REQUIRED - set(project)
    unknown_fields = set(project) - PROJECT_REQUIRED - PROJECT_OPTIONAL
    if missing:
        errors.append(f"{prefix}: missing required fields {sorted(missing)}")
    if unknown_fields:
        errors.append(f"{prefix}: unknown fields {sorted(unknown_fields)}")

    project_id = project.get("id")
    if not isinstance(project_id, str) or not ID_PATTERN.fullmatch(project_id):
        errors.append(f"{prefix}: invalid id")
    elif project_id in ids:
        errors.append(f"{prefix}: duplicate id")
    else:
        ids.add(project_id)

    repo = project.get("repo")
    repo_key = repo.lower() if isinstance(repo, str) else ""
    if repo is not None:
        if not isinstance(repo, str) or not REPO_PATTERN.fullmatch(repo):
            errors.append(f"{prefix}: invalid GitHub repository")
        elif repo_key in repos:
            errors.append(f"{prefix}: duplicate repository")
        else:
            repos.add(repo_key)
        if project.get("url") != f"https://github.com/{repo}":
            errors.append(f"{prefix}: url must be the canonical GitHub repository URL")
    elif not isinstance(project.get("url"), str) or not project["url"].startswith(
        "https://"
    ):
        errors.append(
            f"{prefix}: non-GitHub systems require an authoritative HTTPS URL"
        )
    if isinstance(project.get("url"), str):
        project_url_keys.add(canonical_url_key(project["url"]))
    return repo


def validate_project_classification(
    project: dict[str, Any], prefix: str, tax: Taxonomy, errors: list[str]
) -> None:
    """Validate a project's family, role, score, traits, and license classification."""
    enum_ids, families, roles, profiles, license_kinds = (
        tax.enum_ids,
        tax.families,
        tax.roles,
        tax.profiles,
        tax.license_kinds,
    )
    for field in ("name", "description", "canonical_data", "why_it_matters"):
        if not isinstance(project.get(field), str) or not project[field].strip():
            errors.append(f"{prefix}: {field} must be a non-empty string")
    for field in ("local_first", "human_editable"):
        if not isinstance(project.get(field), bool):
            errors.append(f"{prefix}: {field} must be boolean")

    family = project.get("system_family")
    if family not in families:
        errors.append(f"{prefix}: unknown system family {family!r}")
    role = project.get("primary_role")
    if role not in roles:
        errors.append(f"{prefix}: unknown role {role!r}")
    elif roles[role] != family:
        errors.append(
            f"{prefix}: role {role!r} belongs to {roles[role]!r}, not {family!r}"
        )
    validate_string_list(
        project, "secondary_roles", set(roles), prefix, errors, allow_empty=True
    )
    if role in project.get("secondary_roles", []):
        errors.append(
            f"{prefix}: primary role must not be repeated as a secondary role"
        )
    incompatible_secondary_roles = sorted(
        secondary_role
        for secondary_role in project.get("secondary_roles", [])
        if roles.get(secondary_role) != family
    )
    if incompatible_secondary_roles:
        errors.append(
            f"{prefix}: secondary roles must belong to {family!r}: "
            f"{incompatible_secondary_roles}"
        )

    profile_id = project.get("score_profile")
    profile = profiles.get(profile_id)
    if not profile:
        errors.append(f"{prefix}: unknown score profile {profile_id!r}")
    elif profile.get("family") != family:
        errors.append(
            f"{prefix}: score profile {profile_id!r} does not match {family!r}"
        )
    else:
        dimensions = {item["id"]: item["weight"] for item in profile["dimensions"]}
        score = project.get("score")
        if not isinstance(score, dict) or set(score) != set(dimensions) | {"overall"}:
            errors.append(
                f"{prefix}: score keys must exactly match profile {profile_id!r}"
            )
        elif any(
            not is_number(score[key]) or not 0 <= score[key] <= 10 for key in dimensions
        ):
            errors.append(
                f"{prefix}: score dimensions must be numbers between 0 and 10"
            )
        elif not is_number(score["overall"]):
            errors.append(f"{prefix}: score overall must be numeric")
        else:
            calculated = weighted_overall(score, dimensions)
            if score["overall"] != calculated:
                errors.append(
                    f"{prefix}: overall {score['overall']} does not match weighted {calculated}"
                )

    for field, group in (
        ("architectures", "architectures"),
        ("retrieval_modes", "retrieval_modes"),
        ("capture_modes", "capture_modes"),
        ("memory_lifecycle", "memory_lifecycle"),
        ("deployment", "deployment_modes"),
    ):
        validate_string_list(project, field, enum_ids[group], prefix, errors)
    if project.get("agent_relation") not in enum_ids["agent_relations"]:
        errors.append(f"{prefix}: unknown agent relation")
    has_provider_relationship = "provider_relationship" in project
    has_model_backends = "model_backends" in project
    if has_provider_relationship != has_model_backends:
        errors.append(f"{prefix}: provider traits must be supplied together")
    elif has_provider_relationship:
        relationship = project.get("provider_relationship")
        if relationship not in enum_ids["provider_relationships"]:
            errors.append(f"{prefix}: unknown provider relationship")
        validate_string_list(
            project, "model_backends", enum_ids["model_backends"], prefix, errors
        )
        if (
            relationship == "provider_native"
            and len(project.get("model_backends", [])) != 1
        ):
            errors.append(
                f"{prefix}: provider_native requires exactly one model backend"
            )
    if project.get("provenance") not in enum_ids["provenance_levels"]:
        errors.append(f"{prefix}: unknown provenance level")
    if project.get("research_confidence") not in enum_ids["research_confidence_levels"]:
        errors.append(f"{prefix}: unknown research confidence")
    if project.get("status") not in enum_ids["project_statuses"]:
        errors.append(f"{prefix}: unknown project status")
    if project.get("status") == "superseded":
        if "superseded_by" not in project:
            errors.append(f"{prefix}: superseded status requires superseded_by")
        elif project["superseded_by"] == project.get("id"):
            errors.append(f"{prefix}: a project cannot supersede itself")
    elif "superseded_by" in project:
        errors.append(f"{prefix}: superseded_by requires the superseded status")
    validate_string_list(project, "licenses", enum_ids["licenses"], prefix, errors)
    source_model = project.get("source_model")
    if source_model not in enum_ids["source_models"]:
        errors.append(f"{prefix}: unknown source model")
    else:
        project_license_kinds = {
            license_kinds[license_id]
            for license_id in project.get("licenses", [])
            if license_id in license_kinds
        }
        coherent = {
            "open_source": bool(project_license_kinds)
            and project_license_kinds <= {"open_source"},
            "mixed_open_source": len(project.get("licenses", [])) >= 2
            and bool(project_license_kinds)
            and project_license_kinds <= {"open_source", "open_content"},
            "mixed_source": "open_source" in project_license_kinds
            and bool(project_license_kinds & {"restricted", "proprietary"}),
            "open_core": "open_source" in project_license_kinds
            and bool(project_license_kinds & {"restricted", "proprietary"}),
            "source_available": "restricted" in project_license_kinds
            and "open_source" not in project_license_kinds,
            "proprietary": project_license_kinds == {"proprietary"},
            "unclear": "unclear" in project_license_kinds,
        }[source_model]
        if not coherent:
            errors.append(f"{prefix}: source model and license kinds are inconsistent")
    if (
        project.get("license_review_status") not in enum_ids["license_review_statuses"]
        or project.get("license_review_status") == "declared"
    ):
        errors.append(f"{prefix}: unknown license review status")

    if family == "agent_system":
        for field, group in (
            ("agent_interfaces", "agent_interfaces"),
            ("execution_boundaries", "execution_boundaries"),
            ("agent_capabilities", "agent_capabilities"),
        ):
            validate_string_list(project, field, enum_ids[group], prefix, errors)


def validate_project_editorial_fields(
    project: dict[str, Any], prefix: str, repo: Any, errors: list[str]
) -> None:
    """Validate a project's editorial prose, review date, and live GitHub metadata."""
    for field in ("strengths", "weaknesses"):
        validate_string_list(project, field, None, prefix, errors)
    if not valid_date(project.get("verified_at")):
        errors.append(f"{prefix}: verified_at must be an ISO date")
    if project.get("stars") is not None and (
        not isinstance(project["stars"], int) or project["stars"] < 0
    ):
        errors.append(f"{prefix}: stars must be a non-negative integer or null")
    if (
        repo
        and project.get("status") in {"active", "archived", "superseded"}
        and project.get("stars") is None
    ):
        errors.append(
            f"{prefix}: active, archived, and superseded GitHub projects require refreshed stars"
        )
    if project.get("stars") is not None and not valid_date(
        project.get("stars_verified_at")
    ):
        errors.append(f"{prefix}: populated stars require stars_verified_at")
    if project.get("stars_verified_at") is not None and not valid_date(
        project["stars_verified_at"]
    ):
        errors.append(f"{prefix}: stars_verified_at must be null or an ISO date")
    if project.get("historical_stars") is not None and (
        not isinstance(project["historical_stars"], int)
        or project["historical_stars"] < 0
    ):
        errors.append(
            f"{prefix}: historical_stars must be a non-negative integer or null"
        )
    if project.get("current_repo_note") is not None and not isinstance(
        project["current_repo_note"], str
    ):
        errors.append(f"{prefix}: current_repo_note must be a string or null")
    if project.get("metadata_verified_at") is not None and not valid_date(
        project["metadata_verified_at"]
    ):
        errors.append(f"{prefix}: metadata_verified_at must be an ISO date")
    for field in ("forks", "open_issues"):
        if project.get(field) is not None and (
            not isinstance(project[field], int) or project[field] < 0
        ):
            errors.append(f"{prefix}: {field} must be a non-negative integer or null")
    for field in ("pushed_at", "github_detected_license"):
        if project.get(field) is not None and not isinstance(project[field], str):
            errors.append(f"{prefix}: {field} must be a string or null")


def validate_project_record(
    project: Any,
    tax: Taxonomy,
    ids: set[str],
    repos: set[str],
    project_url_keys: set[str],
    errors: list[str],
) -> None:
    if not isinstance(project, dict):
        errors.append("projects.json: every project must be an object")
        return
    prefix = str(project.get("repo") or project.get("id") or "unknown")
    repo = validate_project_identity(
        project, prefix, ids, repos, project_url_keys, errors
    )
    validate_project_classification(project, prefix, tax, errors)
    validate_project_editorial_fields(project, prefix, repo, errors)


def validate_projects(
    data: dict[str, Any], tax: Taxonomy, errors: list[str]
) -> ProjectIndex | None:
    """Validate every project record. Returns None when projects.json is unusable."""
    projects_value = data.get("projects")
    if not valid_date(data.get("generated_at")):
        errors.append("projects.json: generated_at must be an ISO date")
    if not isinstance(projects_value, list):
        return None
    entries: list[Any] = projects_value
    ids: set[str] = set()
    repos: set[str] = set()
    project_url_keys: set[str] = set()

    for entry in entries:
        validate_project_record(entry, tax, ids, repos, project_url_keys, errors)

    # An entry that is not an object was reported above and is dropped here. Every
    # later pass cross-checks records against each other — supersession, license
    # evidence, id collisions across collections — and a non-record has nothing to
    # cross-check. Carrying one in the index makes ProjectIndex.projects lie about
    # its own type, which is how a malformed entry used to replace the whole error
    # report with an AttributeError from the evidence pass.
    projects: list[dict[str, Any]] = [
        entry for entry in entries if isinstance(entry, dict)
    ]

    for project in projects:
        if "superseded_by" not in project:
            continue
        successor = project["superseded_by"]
        if successor != project.get("id") and successor not in ids:
            prefix = str(project.get("repo") or project.get("id") or "unknown")
            errors.append(f"{prefix}: unknown superseded_by {successor!r}")
    return ProjectIndex(
        projects=projects, ids=ids, repos=repos, url_keys=project_url_keys
    )


def validate_license_evidence(
    evidence_data: dict[str, Any], projects: list[dict[str, Any]], errors: list[str]
) -> dict[str, Any]:
    """Validate reviewed license evidence against the projects it proves."""
    evidence_entries = evidence_data.get("entries", [])
    if not valid_date(evidence_data.get("verified_at")):
        errors.append("license-evidence.json: verified_at must be an ISO date")
    evidence_ids = [
        item.get("project_id") for item in evidence_entries if isinstance(item, dict)
    ]
    duplicate_evidence = sorted(
        {item for item in evidence_ids if item and evidence_ids.count(item) > 1}
    )
    if duplicate_evidence:
        errors.append(
            f"license evidence has duplicate project ids: {duplicate_evidence}"
        )
    evidence = {
        item["project_id"]: item
        for item in evidence_entries
        if isinstance(item, dict) and isinstance(item.get("project_id"), str)
    }
    projects_by_id = {
        project["id"]: project
        for project in projects
        if isinstance(project.get("id"), str)
    }
    if set(evidence) != set(projects_by_id):
        errors.append(
            "license evidence/project ids differ: "
            f"missing={sorted(set(projects_by_id) - set(evidence))}, "
            f"extra={sorted(set(evidence) - set(projects_by_id))}"
        )
    for project_id, project in projects_by_id.items():
        proof = evidence.get(project_id)
        if not proof:
            continue
        prefix = str(project.get("repo") or project_id)
        if proof.get("repo") != project.get("repo"):
            errors.append(f"{prefix}: evidence repository does not match project")
        items = proof.get("items")
        if not isinstance(items, list) or not items:
            errors.append(f"{prefix}: license evidence items must be a non-empty list")
            items = []
        evidence_licenses = {
            item.get("license_id") for item in items if isinstance(item, dict)
        }
        if evidence_licenses != set(project.get("licenses", [])):
            errors.append(f"{prefix}: evidence licenses do not match project licenses")
        for item in items:
            if not isinstance(item, dict):
                errors.append(
                    f"{prefix}: every license evidence item must be an object"
                )
                continue
            if not isinstance(item.get("scope"), str) or not item["scope"].strip():
                errors.append(f"{prefix}: license evidence requires a scope")
            kind = item.get("kind")
            if kind == "git_blob":
                if not project.get("repo"):
                    errors.append(
                        f"{prefix}: git-blob evidence requires a GitHub repository"
                    )
                    continue
                blob_sha = item.get("blob_sha")
                if not isinstance(blob_sha, str) or not SHA_PATTERN.fullmatch(blob_sha):
                    errors.append(f"{prefix}: invalid license blob SHA")
                    continue
                path = item.get("path")
                if not isinstance(path, str) or not path:
                    errors.append(f"{prefix}: license evidence requires a path")
                source_prefix = f"https://github.com/{project['repo']}/blob/"
                if not isinstance(item.get("url"), str) or not item["url"].startswith(
                    source_prefix
                ):
                    errors.append(
                        f"{prefix}: source license URL must be a GitHub blob URL"
                    )
                expected_immutable = f"https://api.github.com/repos/{project['repo']}/git/blobs/{blob_sha}"
                if item.get("immutable_url") != expected_immutable:
                    errors.append(
                        f"{prefix}: immutable license URL must address the recorded blob SHA"
                    )
            elif kind == "web_terms":
                if not isinstance(item.get("url"), str) or not item["url"].startswith(
                    "https://"
                ):
                    errors.append(
                        f"{prefix}: web terms require an authoritative HTTPS URL"
                    )
                if not valid_date(item.get("verified_at")):
                    errors.append(f"{prefix}: web terms require verified_at")
            else:
                errors.append(f"{prefix}: unknown license evidence kind {kind!r}")
    return projects_by_id


def validate_hub_blob(item: dict[str, Any], prefix: str, errors: list[str]) -> None:
    repo, revision, path = (item.get(key) for key in ("repo", "revision", "path"))
    if not isinstance(repo, str) or not HUB_REPO_PATTERN.fullmatch(repo):
        errors.append(f"{prefix}: hub_blob requires a Hugging Face repository ID")
        return
    if not isinstance(revision, str) or not SHA_PATTERN.fullmatch(revision):
        errors.append(f"{prefix}: hub_blob requires a full commit SHA")
        return
    if (
        not isinstance(path, str)
        or not HUB_PATH_PATTERN.fullmatch(path)
        or {".", ".."}.intersection(path.split("/"))
    ):
        errors.append(f"{prefix}: hub_blob requires a relative file path")
        return
    origin = f"https://huggingface.co/{repo}"
    if item.get("url") != f"{origin}/blob/{revision}/{path}":
        errors.append(f"{prefix}: hub_blob source URL must address the pinned file")
    if item.get("immutable_url") != f"{origin}/resolve/{revision}/{path}":
        errors.append(f"{prefix}: hub_blob immutable URL must address the pinned file")
    digest = item.get("content_sha256")
    if not isinstance(digest, str) or not CONTENT_SHA_PATTERN.fullmatch(digest):
        errors.append(f"{prefix}: hub_blob requires a SHA-256 digest")
    if not valid_date(item.get("verified_at")):
        errors.append(f"{prefix}: hub_blob requires verified_at")


def validate_scoped_license_evidence(
    record: dict[str, Any],
    repo: Any,
    prefix: str,
    errors: list[str],
    *,
    allow_declarations: bool = False,
) -> None:
    """Validate scoped license evidence. Specifications and runtimes prove licences alike."""
    license_items = record.get("license_evidence")
    if not isinstance(license_items, list) or not license_items:
        errors.append(f"{prefix}: license_evidence must be a non-empty list")
        license_items = []
    evidence_licenses = {
        item.get("license_id") for item in license_items if isinstance(item, dict)
    }
    if evidence_licenses != set(record.get("licenses", [])):
        errors.append(f"{prefix}: license evidence does not match licenses")
    for item in license_items:
        if (
            not isinstance(item, dict)
            or not isinstance(item.get("scope"), str)
            or not item["scope"].strip()
        ):
            errors.append(f"{prefix}: license evidence requires a scope")
            continue
        if "declaration_only" in item and (
            not allow_declarations
            or item["declaration_only"] is not True
            or item.get("kind") != "web_terms"
            or item.get("license_id") == "LicenseRef-Unclear"
        ):
            errors.append(
                f"{prefix}: declaration_only requires model web_terms for a named license"
            )
        if item.get("kind") == "git_blob":
            blob_sha = item.get("blob_sha")
            if not repo:
                errors.append(
                    f"{prefix}: git-blob license evidence requires a repository"
                )
            elif not isinstance(blob_sha, str) or not SHA_PATTERN.fullmatch(blob_sha):
                errors.append(f"{prefix}: invalid license blob SHA")
            elif (
                item.get("immutable_url")
                != f"https://api.github.com/repos/{repo}/git/blobs/{blob_sha}"
            ):
                errors.append(
                    f"{prefix}: immutable license URL must address the blob SHA"
                )
            if not isinstance(item.get("path"), str) or not item["path"]:
                errors.append(f"{prefix}: git-blob license evidence requires a path")
            if not isinstance(item.get("url"), str) or not item["url"].startswith(
                f"https://github.com/{repo}/blob/"
            ):
                errors.append(f"{prefix}: license source must be a GitHub blob URL")
        elif item.get("kind") == "hub_blob":
            validate_hub_blob(item, prefix, errors)
        elif item.get("kind") == "web_terms":
            if not isinstance(item.get("url"), str) or not item["url"].startswith(
                "https://"
            ):
                errors.append(f"{prefix}: web terms require an authoritative HTTPS URL")
            if not valid_date(item.get("verified_at")):
                errors.append(f"{prefix}: web terms require verified_at")
        else:
            errors.append(
                f"{prefix}: unknown license evidence kind {item.get('kind')!r}"
            )


def validate_web_evidence(
    record: dict[str, Any], prefix: str, errors: list[str]
) -> None:
    """Validate reviewed web sources. Services and runtimes cite evidence alike."""
    evidence_items = record.get("evidence")
    if not isinstance(evidence_items, list) or not evidence_items:
        errors.append(f"{prefix}: evidence must be a non-empty list")
        evidence_items = []
    evidence_urls: set[str] = set()
    for item in evidence_items:
        if not isinstance(item, dict) or set(item) != {
            "kind",
            "label",
            "url",
            "verified_at",
        }:
            errors.append(f"{prefix}: evidence must match the web evidence schema")
            continue
        if item.get("kind") != "web":
            errors.append(f"{prefix}: evidence kind must be web")
        if not isinstance(item.get("label"), str) or not item["label"].strip():
            errors.append(f"{prefix}: evidence requires a label")
        if not isinstance(item.get("url"), str) or not item["url"].startswith(
            "https://"
        ):
            errors.append(f"{prefix}: evidence requires an authoritative HTTPS URL")
        elif item["url"] in evidence_urls:
            errors.append(f"{prefix}: evidence URLs must be unique")
        else:
            evidence_urls.add(item["url"])
        if not valid_date(item.get("verified_at")):
            errors.append(f"{prefix}: evidence requires verified_at")


def validate_trust_record(
    trust: Any,
    prefix: str,
    statuses: set[str],
    collection_verified_at: object,
    errors: list[str],
) -> None:
    """Validate an unscored trust record with documentation statuses and pinned third-party findings.

    The block never enters a score. Its statuses say whether the operator publishes a
    statement, never what the service does; the note carries every exception in prose.
    See docs/adr/029-trust-records-are-unscored-and-never-first-hand.md.
    """
    if not isinstance(trust, dict):
        errors.append(f"{prefix}: trust must be an object")
        return
    if set(trust) != TRUST_REQUIRED:
        missing = sorted(TRUST_REQUIRED - set(trust))
        extra = sorted(set(trust) - TRUST_REQUIRED)
        errors.append(
            f"{prefix}: trust fields differ from schema: missing={missing}, extra={extra}"
        )
        return
    reviewed_at: str | None = trust["verified_at"]
    if not valid_date(reviewed_at):
        errors.append(f"{prefix}: trust verified_at must be an ISO date")
        reviewed_at = None
    elif valid_date(collection_verified_at) and reviewed_at > collection_verified_at:
        errors.append(
            f"{prefix}: trust verified_at must not be after the collection verified_at"
        )
    properties = trust["properties"]
    if not isinstance(properties, dict) or set(properties) != set(TRUST_PROPERTIES):
        errors.append(
            f"{prefix}: trust properties must be exactly {sorted(TRUST_PROPERTIES)}"
        )
    else:
        for name in TRUST_PROPERTIES:
            validate_trust_property(
                properties[name],
                f"{prefix}: trust {name}",
                statuses,
                reviewed_at,
                errors,
            )
    findings = trust["findings"]
    if not isinstance(findings, list):
        errors.append(f"{prefix}: trust findings must be a list")
        return
    for index, finding in enumerate(findings):
        validate_trust_finding(
            finding, f"{prefix}: trust finding {index}", reviewed_at, errors
        )


def validate_trust_property(
    item: Any,
    prefix: str,
    statuses: set[str],
    reviewed_at: str | None,
    errors: list[str],
) -> None:
    """One property: a taxonomy status, a prose note, and a scoped, public, first-party URL."""
    if not isinstance(item, dict) or set(item) != TRUST_PROPERTY_REQUIRED:
        errors.append(f"{prefix}: must have exactly {sorted(TRUST_PROPERTY_REQUIRED)}")
        return
    if item["status"] not in statuses:
        errors.append(f"{prefix}: unknown trust status {item['status']!r}")
    for field in ("note", "scope"):
        if not isinstance(item[field], str) or not item[field].strip():
            errors.append(f"{prefix}: {field} must be a non-empty string")
    if https_url_host(item["url"]) is None:
        errors.append(f"{prefix}: url must be an HTTPS URL on a public DNS host")
    if not valid_date(item["verified_at"]):
        errors.append(f"{prefix}: verified_at must be an ISO date")
    elif reviewed_at is not None and item["verified_at"] > reviewed_at:
        errors.append(f"{prefix}: verified_at must not be after the trust verified_at")


def validate_trust_finding(
    finding: Any, prefix: str, reviewed_at: str | None, errors: list[str]
) -> None:
    """One third-party finding: a quoted claim, a pinned source, and optional dated responses."""
    if not isinstance(finding, dict) or set(finding) != TRUST_FINDING_REQUIRED:
        errors.append(f"{prefix}: must have exactly {sorted(TRUST_FINDING_REQUIRED)}")
        return
    if not isinstance(finding["claim"], str) or not finding["claim"].strip():
        errors.append(f"{prefix}: claim must be a non-empty string")
    published_at: str | None = finding["published_at"]
    if not valid_date(published_at):
        errors.append(f"{prefix}: published_at must be an ISO date")
        published_at = None
    source = finding["source"]
    if not isinstance(source, dict) or set(source) != EVIDENCE_REQUIRED:
        errors.append(f"{prefix}: source must have exactly {sorted(EVIDENCE_REQUIRED)}")
    else:
        if source["kind"] != "third_party":
            errors.append(f"{prefix}: source kind must be third_party")
        if not isinstance(source["label"], str) or not source["label"].strip():
            errors.append(f"{prefix}: source requires a label")
        if https_url_host(source["url"]) is None:
            errors.append(
                f"{prefix}: source requires an HTTPS URL on a public DNS host"
            )
        if not isinstance(
            source["content_sha256"], str
        ) or not CONTENT_SHA_PATTERN.fullmatch(source["content_sha256"]):
            errors.append(f"{prefix}: source requires a content_sha256")
        if not valid_date(source["fetched_at"]):
            errors.append(f"{prefix}: source fetched_at must be an ISO date")
        else:
            if published_at is not None and published_at > source["fetched_at"]:
                errors.append(
                    f"{prefix}: published_at must not be after the source fetched_at"
                )
            if reviewed_at is not None and source["fetched_at"] > reviewed_at:
                errors.append(
                    f"{prefix}: source fetched_at must not be after the trust verified_at"
                )
    for field in ("operator_response", "resolved"):
        value = finding[field]
        if value is None:
            continue
        if not isinstance(value, dict) or set(value) != TRUST_RESPONSE_REQUIRED:
            errors.append(
                f"{prefix}: {field} must be null or have exactly {sorted(TRUST_RESPONSE_REQUIRED)}"
            )
            continue
        if https_url_host(value["url"]) is None:
            errors.append(
                f"{prefix}: {field} url must be an HTTPS URL on a public DNS host"
            )
        if not isinstance(value["summary"], str) or not value["summary"].strip():
            errors.append(f"{prefix}: {field} summary must be a non-empty string")
        if not valid_date(value["verified_at"]):
            errors.append(f"{prefix}: {field} verified_at must be an ISO date")
        elif reviewed_at is not None and value["verified_at"] > reviewed_at:
            errors.append(
                f"{prefix}: {field} verified_at must not be after the trust verified_at"
            )


def validate_evidence_items(
    evidence_items: Any, repo: Any, prefix: str, errors: list[str]
) -> None:
    """Validate pinned git-blob or dated web evidence. Specifications and packs cite alike."""
    if not isinstance(evidence_items, list) or not evidence_items:
        errors.append(f"{prefix}: evidence must be a non-empty list")
        evidence_items = []
    for item in evidence_items:
        if not isinstance(item, dict) or not isinstance(item.get("label"), str):
            errors.append(f"{prefix}: evidence requires an object with a label")
            continue
        if item.get("kind") == "git_blob":
            blob_sha = item.get("blob_sha")
            if not repo:
                errors.append(f"{prefix}: git-blob evidence requires a repository")
            elif not isinstance(blob_sha, str) or not SHA_PATTERN.fullmatch(blob_sha):
                errors.append(f"{prefix}: invalid evidence blob SHA")
            elif (
                item.get("immutable_url")
                != f"https://api.github.com/repos/{repo}/git/blobs/{blob_sha}"
            ):
                errors.append(
                    f"{prefix}: immutable evidence URL must address the blob SHA"
                )
            if not isinstance(item.get("path"), str) or not item["path"]:
                errors.append(f"{prefix}: git-blob evidence requires a path")
            if not isinstance(item.get("url"), str) or not item["url"].startswith(
                f"https://github.com/{repo}/blob/"
            ):
                errors.append(f"{prefix}: evidence source must be a GitHub blob URL")
        elif item.get("kind") == "web":
            if not isinstance(item.get("url"), str) or not item["url"].startswith(
                "https://"
            ):
                errors.append(
                    f"{prefix}: web evidence requires an authoritative HTTPS URL"
                )
            if not valid_date(item.get("verified_at")):
                errors.append(f"{prefix}: web evidence requires verified_at")
        else:
            errors.append(f"{prefix}: unknown evidence kind {item.get('kind')!r}")


def validate_specifications(
    specifications_data: dict[str, Any], tax: Taxonomy, errors: list[str]
) -> list[Any]:
    """Validate unscored specification records and their evidence."""
    enum_ids = tax.enum_ids
    specifications_value = validate_collection_envelope(
        specifications_data,
        "specifications.json",
        "1.0",
        "specifications",
        errors,
    )
    specification_ids = {
        item.get("id")
        for item in specifications_value
        if isinstance(item, dict) and isinstance(item.get("id"), str)
    }
    for specification in specifications_value:
        if not isinstance(specification, dict):
            errors.append("specifications.json: every specification must be an object")
            continue
        prefix = f"specification {specification.get('id', 'unknown')}"
        missing = sorted(SPECIFICATION_REQUIRED - set(specification))
        extra = sorted(
            set(specification) - SPECIFICATION_REQUIRED - SPECIFICATION_OPTIONAL
        )
        if missing or extra:
            errors.append(
                f"{prefix}: fields differ from schema: missing={missing}, extra={extra}"
            )
        specification_id = specification.get("id")
        if not isinstance(specification_id, str) or not ID_PATTERN.fullmatch(
            specification_id
        ):
            errors.append(f"{prefix}: invalid id")
        for field in (
            "name",
            "short_name",
            "url",
            "description",
            "standardizes",
            "does_not_standardize",
            "license_note",
        ):
            if (
                not isinstance(specification.get(field), str)
                or not specification[field].strip()
            ):
                errors.append(f"{prefix}: {field} must be a non-empty string")
        if not isinstance(specification.get("url"), str) or not specification[
            "url"
        ].startswith("https://"):
            errors.append(f"{prefix}: url must be authoritative HTTPS")
        repo = specification.get("repo")
        if repo is not None and (
            not isinstance(repo, str) or not REPO_PATTERN.fullmatch(repo)
        ):
            errors.append(f"{prefix}: invalid GitHub repository")
        if specification.get("current_version") is not None and not isinstance(
            specification["current_version"], str
        ):
            errors.append(f"{prefix}: current_version must be a string or null")
        if (
            specification.get("specification_type")
            not in enum_ids["specification_types"]
        ):
            errors.append(f"{prefix}: unknown specification type")
        if specification.get("scope") not in enum_ids["specification_scopes"]:
            errors.append(f"{prefix}: unknown specification scope")
        if specification.get("status") not in enum_ids["specification_statuses"]:
            errors.append(f"{prefix}: unknown specification status")
        validate_string_list(specification, "stewards", None, prefix, errors)
        validate_string_list(
            specification, "licenses", enum_ids["licenses"], prefix, errors
        )
        validate_string_list(
            specification,
            "related_specifications",
            specification_ids,
            prefix,
            errors,
            allow_empty=True,
        )
        if specification_id in specification.get("related_specifications", []):
            errors.append(f"{prefix}: cannot relate to itself")
        if not valid_date(specification.get("verified_at")):
            errors.append(f"{prefix}: verified_at must be an ISO date")
        if specification.get("stars") is not None and (
            not isinstance(specification["stars"], int) or specification["stars"] < 0
        ):
            errors.append(f"{prefix}: stars must be a non-negative integer or null")
        if specification.get("stars") is not None and not valid_date(
            specification.get("stars_verified_at")
        ):
            errors.append(f"{prefix}: populated stars require stars_verified_at")
        if specification.get("stars_verified_at") is not None and not valid_date(
            specification["stars_verified_at"]
        ):
            errors.append(f"{prefix}: stars_verified_at must be null or an ISO date")
        if repo is None and (
            specification.get("stars") is not None
            or specification.get("stars_verified_at") is not None
        ):
            errors.append(f"{prefix}: a specification without a repo carries no stars")

        validate_evidence_items(specification.get("evidence"), repo, prefix, errors)

        validate_scoped_license_evidence(specification, repo, prefix, errors)
    return specifications_value


def validate_packs(
    packs_data: dict[str, Any],
    tax: Taxonomy,
    specification_ids: set[str],
    index: ProjectIndex,
    errors: list[str],
) -> list[Any]:
    """Validate unscored agent-pack records: what a host installs, never what it does (ADR 032)."""
    enum_ids = tax.enum_ids
    packs_value = validate_collection_envelope(
        packs_data, "packs.json", "1.0", "packs", errors
    )
    pack_ids = {
        item.get("id")
        for item in packs_value
        if isinstance(item, dict) and isinstance(item.get("id"), str)
    }
    pack_repos_seen: set[str] = set()
    for pack in packs_value:
        if not isinstance(pack, dict):
            errors.append("packs.json: every pack must be an object")
            continue
        prefix = f"pack {pack.get('id', 'unknown')}"
        for field in sorted(PACK_FORBIDDEN & set(pack)):
            errors.append(f"{prefix}: {field} is never recorded on a pack")
        fields = set(pack) - PACK_FORBIDDEN
        if PACK_REQUIRED - fields or fields - PACK_REQUIRED - PACK_OPTIONAL:
            missing = sorted(PACK_REQUIRED - fields)
            extra = sorted(fields - PACK_REQUIRED - PACK_OPTIONAL)
            errors.append(
                f"{prefix}: fields differ from schema: missing={missing}, extra={extra}"
            )
        pack_id = pack.get("id")
        if not isinstance(pack_id, str) or not ID_PATTERN.fullmatch(pack_id):
            errors.append(f"{prefix}: invalid id")
        for field in (
            "name",
            "steward",
            "url",
            "description",
            "installs",
            "not_a_system",
            "license_note",
        ):
            if not isinstance(pack.get(field), str) or not pack[field].strip():
                errors.append(f"{prefix}: {field} must be a non-empty string")
        for field in ("short_name", "distribution_machinery"):
            if field in pack and (
                not isinstance(pack[field], str) or not pack[field].strip()
            ):
                errors.append(
                    f"{prefix}: {field} must be a non-empty string when present"
                )
        if not isinstance(pack.get("url"), str) or not pack["url"].startswith(
            "https://"
        ):
            errors.append(f"{prefix}: url must be authoritative HTTPS")
        repo = pack.get("repo")
        if not isinstance(repo, str) or not REPO_PATTERN.fullmatch(repo):
            errors.append(f"{prefix}: invalid GitHub repository")
            repo = None
        else:
            if repo.lower() in index.repos:
                errors.append(f"{prefix}: {repo} cannot be both a system and a pack")
            if repo.lower() in pack_repos_seen:
                errors.append(f"{prefix}: duplicate pack repository {repo}")
            pack_repos_seen.add(repo.lower())
        if pack.get("pack_type") not in enum_ids["pack_types"]:
            errors.append(f"{prefix}: unknown pack type")
        if pack.get("install_mechanism") not in enum_ids["pack_install_mechanisms"]:
            errors.append(f"{prefix}: unknown install mechanism")
        if pack.get("status") not in enum_ids["project_statuses"]:
            errors.append(f"{prefix}: unknown status")
        validate_string_list(pack, "hosts", enum_ids["pack_hosts"], prefix, errors)
        validate_string_list(pack, "licenses", enum_ids["licenses"], prefix, errors)
        validate_string_list(
            pack,
            "packaging_formats",
            specification_ids,
            prefix,
            errors,
            allow_empty=True,
        )
        if "related_packs" in pack:
            validate_string_list(
                pack, "related_packs", pack_ids, prefix, errors, allow_empty=True
            )
            if pack_id in pack.get("related_packs", []):
                errors.append(f"{prefix}: cannot relate to itself")
        if "related_systems" in pack:
            validate_string_list(
                pack, "related_systems", index.ids, prefix, errors, allow_empty=True
            )
        if not valid_date(pack.get("verified_at")):
            errors.append(f"{prefix}: verified_at must be an ISO date")
        if pack.get("stars") is not None and (
            not isinstance(pack["stars"], int) or pack["stars"] < 0
        ):
            errors.append(f"{prefix}: stars must be a non-negative integer or null")
        if pack.get("stars") is not None and not valid_date(
            pack.get("stars_verified_at")
        ):
            errors.append(f"{prefix}: populated stars require stars_verified_at")
        if pack.get("stars_verified_at") is not None and not valid_date(
            pack["stars_verified_at"]
        ):
            errors.append(f"{prefix}: stars_verified_at must be null or an ISO date")
        validate_evidence_items(pack.get("evidence"), repo, prefix, errors)
        validate_scoped_license_evidence(pack, repo, prefix, errors)
    return packs_value


def validate_lab_research_locations(
    lab: dict[str, Any],
    prefix: str,
    enum_ids: dict[str, set[str]],
    errors: list[str],
) -> None:
    """Where a lab says its work happens, apart from where it is headquartered
    (ADR 052). Optional, and never derived from the headquarters: an organization
    whose engineering sits in another country carries both facts."""
    if "research_locations" not in lab:
        return
    values = lab["research_locations"]
    if not isinstance(values, list):
        errors.append(f"{prefix}: research_locations must be a list when present")
        return
    if len(values) > LAB_RESEARCH_LOCATIONS_MAX:
        errors.append(
            f"{prefix}: research_locations carries {len(values)} entries, more than "
            f"the {LAB_RESEARCH_LOCATIONS_MAX} a card's flag row has room for; keep "
            "the full list in organization_note"
        )
    seen: set[str] = set()
    for value in values:
        if not isinstance(value, str) or value not in enum_ids["countries"]:
            errors.append(
                f"{prefix}: research_locations entry {value!r} is not a "
                "country in the taxonomy"
            )
            continue
        # The headquarters already has its own flag and its own rule, so listing
        # it here would print the same circle twice.
        if value == lab.get("headquarters"):
            errors.append(
                f"{prefix}: research_locations entry {value!r} is the headquarters, "
                "which is recorded there"
            )
        if value == "none_listed":
            errors.append(
                f"{prefix}: none_listed is not a place work happens, so it cannot be "
                "a research_locations entry"
            )
        if value in seen:
            errors.append(
                f"{prefix}: research_locations entry {value!r} is listed twice"
            )
        seen.add(value)


def validate_lab_catalog_names(
    lab: dict[str, Any],
    prefix: str,
    names_by_field: dict[str, set[str]],
    enum_ids: dict[str, set[str]],
    project_ids: set[str],
    robot_ids: set[str],
    errors: list[str],
) -> set[str]:
    """Each catalog name must name a record; a lab needs a reviewed release, a
    reviewed system it developed, or a published frontier-model commitment
    (ADR 044, ADR 048)."""
    # An announced lab joins to nothing, so it may carry no names at all (ADR 044).
    validate_string_list(lab, "catalog_names", None, prefix, errors, allow_empty=True)
    values = lab.get("catalog_names")
    basis = lab.get("admission_basis")
    if basis not in enum_ids["lab_admission_bases"]:
        errors.append(f"{prefix}: unknown admission basis")
    if not isinstance(values, list):
        return set()
    names = {name for name in values if isinstance(name, str)}
    # `systems` spans the systems and robot collections (ADR 048, ADR 053), so the
    # bases read the two apart: a robot is not a reviewed system.
    listed = {item for item in lab.get("systems") or [] if isinstance(item, str)}
    systems = listed & project_ids
    robots = listed & robot_ids
    for name in sorted(names):
        if not name.strip() or name != name.strip():
            errors.append(
                f"{prefix}: catalog name {name!r} must be a trimmed, non-empty string"
            )
        elif not any(name in field_names for field_names in names_by_field.values()):
            errors.append(f"{prefix}: catalog name {name!r} names no catalog record")
    # The bases are ordered from the strongest join to the weakest, so a record
    # never understates its own join and never hides an absence behind stronger
    # vocabulary. Each direction is refused, not merely permitted.
    develops_release = bool(names & names_by_field["developer"])
    strongest = "reviewed_release" if develops_release else None
    for present, basis_name in (
        (systems, "reviewed_system"),
        (robots, "reviewed_robot"),
    ):
        if present and strongest is None:
            strongest = basis_name
    if basis == "reviewed_release":
        # The original gate: the organization must have a release in the collection.
        if not develops_release:
            weaker = strongest or "frontier_announcement"
            errors.append(
                f"{prefix}: develops no reviewed model release, so its admission basis "
                f"must be {weaker} (ADR 044, ADR 048, ADR 053)"
            )
    elif basis == "reviewed_system":
        # A research group whose reviewed work is a system, not a release (ADR 048).
        if develops_release:
            errors.append(
                f"{prefix}: has a reviewed model release, so its admission basis must "
                "be reviewed_release (ADR 044)"
            )
        elif not systems:
            weaker = strongest or "frontier_announcement"
            errors.append(
                f"{prefix}: develops no reviewed system, so its admission basis must "
                f"be {weaker} (ADR 048, ADR 053)"
            )
    elif basis == "reviewed_robot":
        # A hardware maker whose reviewed work is a robot it makes (ADR 053).
        if develops_release:
            errors.append(
                f"{prefix}: has a reviewed model release, so its admission basis must "
                "be reviewed_release (ADR 044)"
            )
        elif systems:
            errors.append(
                f"{prefix}: has a reviewed system, so its admission basis must be "
                "reviewed_system (ADR 048)"
            )
        elif not robots:
            errors.append(
                f"{prefix}: makes no reviewed robot, so its admission basis must be "
                f"{strongest or 'frontier_announcement'} (ADR 053)"
            )
    elif basis == "frontier_announcement":
        # Recorded before any release, so it joins to nothing by construction. Any
        # reviewed record would make a stronger basis the honest one.
        if develops_release:
            errors.append(
                f"{prefix}: has a reviewed model release, so its admission basis must "
                "be reviewed_release (ADR 044)"
            )
        elif systems:
            errors.append(
                f"{prefix}: has a reviewed system, so its admission basis must be "
                "reviewed_system (ADR 048)"
            )
        elif robots:
            errors.append(
                f"{prefix}: makes a reviewed robot, so its admission basis must be "
                "reviewed_robot (ADR 053)"
            )
    return names


def validate_lab_channels(
    lab: dict[str, Any], prefix: str, kinds: set[str], errors: list[str]
) -> set[str]:
    """Validate where a lab publishes; return its GitHub organizations, lower-cased."""
    channels = lab.get("channels")
    github_orgs: set[str] = set()
    if not isinstance(channels, list) or not channels:
        errors.append(f"{prefix}: channels must be a non-empty list")
        return github_orgs
    urls: set[str] = set()
    for channel in channels:
        if not isinstance(channel, dict) or set(channel) != LAB_CHANNEL_REQUIRED:
            errors.append(
                f"{prefix}: every channel must have exactly {sorted(LAB_CHANNEL_REQUIRED)}"
            )
            continue
        kind, url = channel["kind"], channel["url"]
        if kind not in kinds:
            errors.append(f"{prefix}: unknown channel kind {kind!r}")
        if https_url_host(url) is None:
            errors.append(
                f"{prefix}: channel url must be an HTTPS URL on a public DNS host"
            )
            continue
        if url in urls:
            errors.append(f"{prefix}: channel URLs must be unique")
        urls.add(url)
        pattern = LAB_CHANNEL_URL_PATTERNS.get(kind)
        if pattern is None:
            continue
        match = pattern.fullmatch(url)
        if match is None:
            errors.append(
                f"{prefix}: a {kind} channel must be an organization URL with no path "
                "or trailing slash"
            )
        elif kind == "github":
            github_orgs.add(match.group(1).lower())
    return github_orgs


def validate_lab_safety_framework(
    lab: dict[str, Any], prefix: str, errors: list[str]
) -> None:
    """A framework the lab publishes on its own pages; absence is never a finding."""
    if "safety_framework" not in lab:
        return
    framework = lab["safety_framework"]
    if (
        not isinstance(framework, dict)
        or set(framework) != LAB_SAFETY_FRAMEWORK_REQUIRED
    ):
        errors.append(
            f"{prefix}: safety_framework must have exactly "
            f"{sorted(LAB_SAFETY_FRAMEWORK_REQUIRED)}"
        )
        return
    if not isinstance(framework["title"], str) or not framework["title"].strip():
        errors.append(f"{prefix}: safety_framework title must be a non-empty string")
    if https_url_host(framework["url"]) is None:
        errors.append(
            f"{prefix}: safety_framework url must be an HTTPS URL on a public DNS host"
        )
    if not valid_date(framework["verified_at"]):
        errors.append(f"{prefix}: safety_framework verified_at must be an ISO date")
    elif valid_date(lab.get("verified_at")) and (
        framework["verified_at"] > lab["verified_at"]
    ):
        errors.append(
            f"{prefix}: safety_framework verified_at must not be after the lab verified_at"
        )


class LabJoinIndex(NamedTuple):
    namespaces: dict[str, set[str]]
    models: dict[str, list[dict[str, Any]]]
    projects: dict[str, list[dict[str, Any]]]


def index_lab_joins(catalog: dict[str, list[Any]]) -> LabJoinIndex:
    """Index the two ownership checks once per catalog, before visiting labs."""
    joins = LabJoinIndex({}, {}, {})
    for model in catalog["models"]:
        if not isinstance(model, dict):
            continue
        namespace = source_namespace(model.get("source_id"))
        if namespace is None:
            continue
        joins.models.setdefault(namespace, []).append(model)
        developer = model.get("developer")
        if isinstance(developer, str):
            joins.namespaces.setdefault(developer, set()).add(namespace)
    for project in catalog["projects"]:
        repo = project.get("repo") if isinstance(project, dict) else None
        if isinstance(repo, str) and "/" in repo:
            owner = repo.split("/", 1)[0].lower()
            joins.projects.setdefault(owner, []).append(project)
    return joins


def validate_lab_joins(
    prefix: str,
    names: set[str],
    systems: set[str],
    github_orgs: set[str],
    joins: LabJoinIndex,
    errors: list[str],
) -> None:
    """A lab's joins must be whole: no split namespace, no unlisted system of its own."""
    namespaces = {ns for name in names for ns in joins.namespaces.get(name, ())}
    for namespace in sorted(namespaces):
        for model in joins.models[namespace]:
            if model.get("developer") not in names:
                errors.append(
                    f"{prefix}: models.dev namespace {namespace} is split: "
                    f"{model.get('id')} names developer {model.get('developer')!r}, "
                    "which the lab does not name"
                )
    for owner in sorted(github_orgs):
        for project in joins.projects.get(owner, ()):
            if project.get("id") not in systems:
                errors.append(
                    f"{prefix}: system {project.get('id')} is published from the lab's "
                    f"GitHub organization {owner} but is not listed in systems"
                )


def validate_labs(
    labs_data: dict[str, Any],
    tax: Taxonomy,
    catalog: dict[str, list[Any]],
    index: ProjectIndex,
    robot_ids: set[str],
    *,
    errors: list[str],
) -> list[Any]:
    """Validate unscored lab records: organizations joined to what they develop (ADR 041).

    A lab's `systems` lists ids from the systems and robot collections (ADR 048,
    ADR 053), so both id sets are checked against it.
    """
    enum_ids = tax.enum_ids
    labs_value = validate_collection_envelope(
        labs_data, "labs.json", "1.0", "labs", errors
    )
    names_by_field = organization_names(catalog)
    joins = index_lab_joins(catalog)
    owners: dict[tuple[str, str], Any] = {}
    for lab in labs_value:
        if not isinstance(lab, dict):
            errors.append("labs.json: every lab must be an object")
            continue
        prefix = f"lab {lab.get('id', 'unknown')}"
        for field in sorted(LAB_FORBIDDEN & set(lab)):
            errors.append(f"{prefix}: {field} is never recorded on a lab")
        fields = set(lab) - LAB_FORBIDDEN
        if LAB_REQUIRED - fields or fields - LAB_REQUIRED - LAB_OPTIONAL:
            missing = sorted(LAB_REQUIRED - fields)
            extra = sorted(fields - LAB_REQUIRED - LAB_OPTIONAL)
            errors.append(
                f"{prefix}: fields differ from schema: missing={missing}, extra={extra}"
            )
        lab_id = lab.get("id")
        if not isinstance(lab_id, str) or not LAB_ID_PATTERN.fullmatch(lab_id):
            errors.append(f"{prefix}: id must be a slug starting with lab-")
        for field in ("name", "description", "organization_note"):
            if not isinstance(lab.get(field), str) or not lab[field].strip():
                errors.append(f"{prefix}: {field} must be a non-empty string")
        if "parent_organization" in lab and (
            not isinstance(lab["parent_organization"], str)
            or not lab["parent_organization"].strip()
        ):
            errors.append(
                f"{prefix}: parent_organization must be a non-empty string when present"
            )
        if https_url_host(lab.get("url")) is None:
            errors.append(f"{prefix}: url must be an HTTPS URL on a public DNS host")
        if lab.get("lab_type") not in enum_ids["lab_types"]:
            errors.append(f"{prefix}: unknown lab type")
        if lab.get("headquarters") not in enum_ids["countries"]:
            errors.append(f"{prefix}: unknown headquarters country")
        if not isinstance(lab.get("display_order"), int) or isinstance(
            lab.get("display_order"), bool
        ):
            errors.append(f"{prefix}: display_order must be an integer")
        elif lab["display_order"] <= 0 or lab["display_order"] % LAB_DISPLAY_ORDER_STEP:
            errors.append(
                f"{prefix}: display_order must be a positive multiple of "
                f"{LAB_DISPLAY_ORDER_STEP}"
            )
        names = validate_lab_catalog_names(
            lab, prefix, names_by_field, enum_ids, index.ids, robot_ids, errors
        )
        validate_lab_research_locations(lab, prefix, enum_ids, errors)
        validate_string_list(
            lab, "systems", index.ids | robot_ids, prefix, errors, allow_empty=True
        )
        systems = {item for item in lab.get("systems") or [] if isinstance(item, str)}
        github_orgs = validate_lab_channels(
            lab, prefix, enum_ids["lab_channel_kinds"], errors
        )
        validate_lab_safety_framework(lab, prefix, errors)
        validate_web_evidence(lab, prefix, errors)
        if not valid_date(lab.get("verified_at")):
            errors.append(f"{prefix}: verified_at must be an ISO date")
        # One lab per catalog name, system, and GitHub organization: a shared one
        # would make a join ambiguous.
        for kind, values in (
            ("catalog name", names),
            ("system", systems),
            ("GitHub organization", github_orgs),
        ):
            for value in sorted(values):
                owner = owners.setdefault((kind, value), lab_id)
                if owner != lab_id:
                    errors.append(
                        f"{prefix}: {kind} {value!r} already belongs to {owner}"
                    )
        validate_lab_joins(prefix, names, systems, github_orgs, joins, errors)
    return labs_value


ROBOT_EVIDENCE_ROLES = (
    "product_page",
    "technical_documentation",
    "named_model",
    "model_interface",
    "supporting",
)
ROBOT_BASIS_EVIDENCE_ROLE = {
    "vendor_named_model": "named_model",
    "open_model_interface": "model_interface",
}
FIRST_PARTY_HOST = re.compile(r"[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9-]+)+")
FIRST_PARTY_GITHUB_ORG = re.compile(
    r"github\.com/[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?"
)
# Hosts many unrelated parties publish on. A bare entry, or any subdomain of
# one (raw.githubusercontent.com, www.youtube.com, vendor.github.io), would
# make every tenant of that host first-party, so a shared host enters only as
# github.com/<org>; a maker whose only site is a github.io page cites it that
# way too (docs/ROBOTS.md's evidence workflow step 1).
MULTI_TENANT_HOSTS = frozenset(
    {
        "github.com",
        "github.io",
        "githubusercontent.com",
        "api.github.com",
        "gist.github.com",
        "gitlab.com",
        "huggingface.co",
        "hf.co",
        "readthedocs.io",
        "vercel.app",
        "netlify.app",
        "pages.dev",
        "web.app",
        "wixsite.com",
        "wordpress.com",
        "blogspot.com",
        "squarespace.com",
        "webflow.io",
        "youtube.com",
        "medium.com",
        "substack.com",
        "notion.site",
        "x.com",
        "twitter.com",
        "linkedin.com",
    }
)

# Public suffixes under which any number of unrelated makers register their
# own distinct domain (engineeredarts.co.uk, sony.co.jp). Unlike a
# MULTI_TENANT_HOSTS entry, a maker's own registrable domain *under* one of
# these is a perfectly good first-party anchor; only the bare suffix itself is
# refused, since nobody's site is "co.uk".
PUBLIC_SUFFIXES = frozenset(
    {
        "co.uk",
        "com.au",
        "co.jp",
        "com.cn",
        "co.nz",
        "com.br",
        "co.kr",
        "com.tw",
    }
)


def _is_shared_host_entry(entry: str) -> bool:
    """True when `entry` is a shared host itself, or any subdomain of one."""
    return any(
        entry == host or entry.endswith("." + host) for host in MULTI_TENANT_HOSTS
    )


def url_is_first_party(url: object, domains: list[str]) -> bool:
    """True when `url` falls under a declared host, a subdomain of one, or a GitHub org."""
    if not isinstance(url, str):
        return False
    try:
        parsed = urllib.parse.urlsplit(url)
        # .port only raises here, on access, for a value outside 0-65535;
        # urlsplit() itself already raises ValueError for a malformed
        # authority such as an unterminated IPv6 literal.
        _ = parsed.port
    except ValueError:
        return False
    # A trailing dot makes a hostname fully qualified without changing what it
    # names, so robots.example. must anchor the same as robots.example.
    host = (parsed.hostname or "").lower().rstrip(".")
    if parsed.scheme != "https" or not host:
        return False
    segments = [part for part in parsed.path.split("/") if part]
    # api.github.com blob URLs are /repos/<owner>/<repo>/git/blobs/<sha>.
    owner_position = {
        "github.com": 0,
        "raw.githubusercontent.com": 0,
        "api.github.com": 1,
    }
    for entry in domains:
        if "/" in entry:
            position = owner_position.get(host)
            if (
                position is not None
                and len(segments) > position
                and segments[position].lower() == entry.split("/", 1)[1].lower()
            ):
                return True
        elif host == entry or host.endswith("." + entry):
            return True
    return False


def validate_robot_first_party_domains(
    robot: dict[str, Any], prefix: str, errors: list[str]
) -> list[str]:
    """Validate first_party_domains and return the entries that are usable as anchors."""
    domains = robot.get("first_party_domains")
    if not isinstance(domains, list) or not domains:
        errors.append(f"{prefix}: first_party_domains must be a non-empty list")
        domains = []
    clean_domains: list[str] = []
    for entry in domains:
        if isinstance(entry, str) and _is_shared_host_entry(entry):
            errors.append(
                f"{prefix}: first_party_domains entry {entry!r} is a shared host"
            )
        elif isinstance(entry, str) and entry in PUBLIC_SUFFIXES:
            errors.append(
                f"{prefix}: first_party_domains entry {entry!r} is a public "
                "suffix, not a maker's domain"
            )
        elif isinstance(entry, str) and (
            FIRST_PARTY_GITHUB_ORG.fullmatch(entry) or FIRST_PARTY_HOST.fullmatch(entry)
        ):
            clean_domains.append(entry)
        else:
            errors.append(
                f"{prefix}: first_party_domains entries must be a bare lowercase "
                f"host or github.com/<org>, not {entry!r}"
            )
    return clean_domains


def validate_robot_evidence_roles(
    robot: dict[str, Any],
    ai_basis: list[str],
    named_models: list[Any],
    repo: Any,
    prefix: str,
    errors: list[str],
) -> list[dict[str, Any]]:
    """Validate evidence roles against ai_basis and named_models; return the clean items."""
    evidence_value = robot.get("evidence")
    validate_evidence_items(evidence_value, repo, prefix, errors)
    evidence = (
        [item for item in evidence_value if isinstance(item, dict)]
        if isinstance(evidence_value, list)
        else []
    )
    for item in evidence:
        if item.get("role") not in ROBOT_EVIDENCE_ROLES:
            errors.append(
                f"{prefix}: unknown evidence role {item.get('role')!r} on "
                f"{item.get('label')!r}"
            )
        # unpinnable marks a source the vendor can silently edit (a marketing page
        # rather than a dated capture); it may only soften web evidence, and only
        # when explicitly true, never a pinned git blob or a falsy placeholder.
        if "unpinnable" in item and (
            item["unpinnable"] is not True or item.get("kind") != "web"
        ):
            errors.append(
                f"{prefix}: unpinnable must be true when present, "
                "and only on web evidence"
            )
    # A role that failed the ROBOT_EVIDENCE_ROLES check above is already reported;
    # only a string can be hashed into this set, so a list or dict role is dropped
    # here rather than crashing the set comprehension.
    present_roles = {
        item.get("role") for item in evidence if isinstance(item.get("role"), str)
    }
    # validate_string_list already reported a non-string ai_basis entry (a
    # nested list is unhashable and would crash the dict lookup below).
    required_roles = ["product_page"] + [
        ROBOT_BASIS_EVIDENCE_ROLE[basis]
        for basis in ai_basis
        if isinstance(basis, str) and basis in ROBOT_BASIS_EVIDENCE_ROLE
    ]
    missing_roles = [role for role in required_roles if role not in present_roles]
    if missing_roles:
        errors.append(f"{prefix}: evidence lacks required roles {missing_roles}")
    named_model_labels = {
        item.get("label")
        for item in evidence
        if item.get("role") == "named_model" and isinstance(item.get("label"), str)
    }
    for entry in named_models:
        if not isinstance(entry, dict):
            continue
        evidence_label = entry.get("evidence_label")
        # A non-string evidence_label already failed the named_models schema check
        # above (Task 3); testing it against a set of labels here would otherwise
        # crash on an unhashable list or dict.
        if isinstance(evidence_label, str) and evidence_label not in named_model_labels:
            errors.append(
                f"{prefix}: named model {entry.get('name')!r} evidence_label "
                f"{evidence_label!r} does not name a named_model source"
            )
    return evidence


def validate_robot_terms(
    robot: dict[str, Any],
    enum_ids: dict[str, set[str]],
    prefix: str,
    errors: list[str],
) -> list[dict[str, Any]]:
    """Validate terms and terms_evidence together; return the clean evidence items."""
    validate_string_list(robot, "terms", enum_ids["robot_terms_kinds"], prefix, errors)
    terms_value = robot.get("terms")
    terms = terms_value if isinstance(terms_value, list) else []
    if "none_published" in terms and len(terms) > 1:
        errors.append(f"{prefix}: none_published must appear alone in terms")

    terms_evidence_value = robot.get("terms_evidence")
    if not isinstance(terms_evidence_value, list):
        errors.append(f"{prefix}: terms_evidence must be a list")
        terms_evidence_value = []

    # The allowed key set: the five required fields, plus an optional `unpinnable`
    # that is checked on its own below (see the comment there) so this schema check
    # only ever reports a genuinely wrong shape.
    terms_evidence_keys = {"terms_kind", "scope", "kind", "url", "verified_at"}
    terms_evidence: list[dict[str, Any]] = []
    covered: set[object] = set()
    for item in terms_evidence_value:
        if not isinstance(item, dict):
            errors.append(
                f"{prefix}: terms evidence must match the terms evidence schema"
            )
            continue
        terms_evidence.append(item)
        if set(item) - {"unpinnable"} != terms_evidence_keys:
            errors.append(
                f"{prefix}: terms evidence must match the terms evidence schema"
            )
            continue
        if item.get("unpinnable", True) is not True:
            errors.append(
                f"{prefix}: terms evidence unpinnable must be true when present"
            )
            continue
        terms_kind = item["terms_kind"]
        if isinstance(terms_kind, str):
            # An unknown-but-real kind is left to the coverage check below, which
            # reports it by name; only a non-string can't be hashed into `covered`
            # at all, so it needs its own error here.
            covered.add(terms_kind)
        else:
            errors.append(f"{prefix}: terms evidence terms_kind must be a string")
        if item["kind"] != "web_terms":
            errors.append(f"{prefix}: terms evidence kind must be web_terms")
        if not isinstance(item["scope"], str) or not item["scope"].strip():
            errors.append(f"{prefix}: terms evidence requires a scope")
        if not valid_date(item["verified_at"]):
            errors.append(f"{prefix}: terms evidence requires verified_at")
    # validate_string_list already reported a non-string terms entry (a nested
    # list is unhashable and would crash set(terms) below).
    expected_terms = {t for t in terms if isinstance(t, str)} - {"none_published"}
    if covered != expected_terms:
        errors.append(f"{prefix}: terms evidence does not match terms")
    return terms_evidence


def validate_robot_first_party_urls(
    robot: dict[str, Any],
    evidence: list[dict[str, Any]],
    terms_evidence: list[dict[str, Any]],
    clean_domains: list[str],
    prefix: str,
    errors: list[str],
) -> None:
    """Every URL a robot record cites must resolve under a declared first-party domain."""
    for label, url in (
        [("url", robot.get("url"))]
        + [(f"evidence {item.get('label')!r}", item.get("url")) for item in evidence]
        + [
            (f"evidence {item.get('label')!r} immutable_url", item["immutable_url"])
            for item in evidence
            if "immutable_url" in item
        ]
        + [("terms evidence", item.get("url")) for item in terms_evidence]
    ):
        if not url_is_first_party(url, clean_domains):
            errors.append(f"{prefix}: {label} {url!r} is not first-party")


def validate_robot_identity(
    robot: dict[str, Any],
    repo: Any,
    robot_id: Any,
    index: ProjectIndex,
    model_ids: set[str],
    pack_repos: set[str],
    robot_ids: set[str],
    robot_repos_seen: set[str],
    robot_urls_seen: set[str],
    prefix: str,
    errors: list[str],
) -> None:
    """A robot's repo, url, and related_*/superseded_by references cross into other collections."""
    if isinstance(repo, str):
        if repo.lower() in index.repos:
            errors.append(f"{prefix}: {repo} cannot be both a system and a robot")
        if repo.lower() in pack_repos:
            errors.append(f"{prefix}: {repo} cannot be both a pack and a robot")
        if repo.lower() in robot_repos_seen:
            errors.append(f"{prefix}: duplicate robot repository {repo}")
        robot_repos_seen.add(repo.lower())
    url_key = canonical_url_key(robot.get("url", ""))
    if url_key in index.url_keys:
        errors.append(f"{prefix}: {robot.get('url')} is already a system record")
    if url_key in robot_urls_seen:
        errors.append(f"{prefix}: duplicate robot url {robot.get('url')}")
    robot_urls_seen.add(url_key)
    for field, allowed in (
        ("related_systems", index.ids),
        ("related_models", model_ids),
        ("related_robots", robot_ids),
    ):
        if field in robot:
            validate_string_list(
                robot, field, allowed, prefix, errors, allow_empty=True
            )
    # Only a list can be searched for self-membership without risk: a null or
    # dict value already failed the schema check above via validate_string_list.
    related_robots = robot.get("related_robots")
    if isinstance(related_robots, list) and robot_id in related_robots:
        errors.append(f"{prefix}: cannot relate to itself")
    if "superseded_by" in robot:
        superseded_by = robot["superseded_by"]
        if not isinstance(superseded_by, str) or superseded_by not in robot_ids:
            errors.append(f"{prefix}: superseded_by must name a robot record")


def validate_robots(
    robots_data: dict[str, Any],
    tax: Taxonomy,
    index: ProjectIndex,
    errors: list[str],
    *,
    model_ids: set[str],
    pack_repos: set[str],
) -> list[Any]:
    """Validate unscored robot records: what a vendor documents, never what a robot does (ADR 037)."""
    robots_value = validate_collection_envelope(
        robots_data, "robots.json", "1.0", "robots", errors
    )
    enum_ids = tax.enum_ids
    robot_ids = {
        item.get("id")
        for item in robots_value
        if isinstance(item, dict) and isinstance(item.get("id"), str)
    }
    robot_repos_seen: set[str] = set()
    robot_urls_seen: set[str] = set()
    for robot in robots_value:
        if not isinstance(robot, dict):
            errors.append("robots.json: every robot must be an object")
            continue
        prefix = f"robot {robot.get('id', 'unknown')}"
        for field in sorted(ROBOT_FORBIDDEN & set(robot)):
            errors.append(f"{prefix}: {field} is never recorded on a robot")
        fields = set(robot) - ROBOT_FORBIDDEN
        if ROBOT_REQUIRED - fields or fields - ROBOT_REQUIRED - ROBOT_OPTIONAL:
            missing = sorted(ROBOT_REQUIRED - fields)
            extra = sorted(fields - ROBOT_REQUIRED - ROBOT_OPTIONAL)
            errors.append(
                f"{prefix}: fields differ from schema: missing={missing}, extra={extra}"
            )
        robot_id = robot.get("id")
        if not isinstance(robot_id, str) or not ID_PATTERN.fullmatch(robot_id):
            errors.append(f"{prefix}: invalid id")
        for field in (
            "name",
            "manufacturer",
            "description",
            "availability_note",
            "developer_access",
            "terms_note",
            "not_verified",
        ):
            if not isinstance(robot.get(field), str) or not robot[field].strip():
                errors.append(f"{prefix}: {field} must be a non-empty string")
        for field in ("short_name", "variants"):
            if field in robot and (
                not isinstance(robot[field], str) or not robot[field].strip()
            ):
                errors.append(
                    f"{prefix}: {field} must be a non-empty string when present"
                )
        if not isinstance(robot.get("url"), str) or not robot["url"].startswith(
            "https://"
        ):
            errors.append(f"{prefix}: url must be authoritative HTTPS")
        # Membership on a set/dict requires a hashable key: a list or dict value
        # would otherwise crash `not in` instead of being reported below.
        if (
            not isinstance(robot.get("form_factor"), str)
            or robot.get("form_factor") not in enum_ids["robot_form_factors"]
        ):
            errors.append(f"{prefix}: unknown form factor")
        if (
            not isinstance(robot.get("availability"), str)
            or robot.get("availability") not in enum_ids["robot_availability"]
        ):
            errors.append(f"{prefix}: unknown availability")
        if (
            not isinstance(robot.get("status"), str)
            or robot.get("status") not in enum_ids["project_statuses"]
        ):
            errors.append(f"{prefix}: unknown status")
        if not isinstance(robot.get("research_confidence"), str) or (
            robot.get("research_confidence")
            not in enum_ids["research_confidence_levels"]
        ):
            errors.append(f"{prefix}: unknown research confidence")
        if not valid_date(robot.get("verified_at")):
            errors.append(f"{prefix}: verified_at must be an ISO date")
        if robot.get("status") == "superseded":
            if "superseded_by" not in robot:
                errors.append(f"{prefix}: superseded status requires superseded_by")
            elif robot["superseded_by"] == robot_id:
                errors.append(f"{prefix}: a robot cannot supersede itself")
        elif "superseded_by" in robot:
            errors.append(f"{prefix}: superseded_by requires the superseded status")

        validate_string_list(
            robot, "ai_basis", enum_ids["robot_ai_bases"], prefix, errors
        )
        ai_basis = (
            robot.get("ai_basis") if isinstance(robot.get("ai_basis"), list) else []
        )
        named_models = robot.get("named_models")
        if not isinstance(named_models, list):
            errors.append(f"{prefix}: named_models must be a list")
            named_models = []
        if ("vendor_named_model" in ai_basis) != bool(named_models):
            errors.append(
                f"{prefix}: vendor_named_model must be in ai_basis exactly when "
                "named_models is non-empty"
            )
        for entry in named_models:
            if not isinstance(entry, dict) or set(entry) != ROBOT_NAMED_MODEL_FIELDS:
                errors.append(
                    f"{prefix}: named_models entries must carry exactly "
                    f"{sorted(ROBOT_NAMED_MODEL_FIELDS)}"
                )
                continue
            for field in ("name", "role_note", "evidence_label"):
                if not isinstance(entry[field], str) or not entry[field].strip():
                    errors.append(
                        f"{prefix}: named_models.{field} must be a non-empty string"
                    )
            if (
                not isinstance(entry["kind"], str)
                or entry["kind"] not in enum_ids["robot_model_kinds"]
            ):
                errors.append(f"{prefix}: unknown named model kind")

        hardware = robot.get("hardware")
        if not isinstance(hardware, dict) or set(hardware) != set(
            ROBOT_HARDWARE_FIELDS
        ):
            errors.append(
                f"{prefix}: hardware must carry exactly {list(ROBOT_HARDWARE_FIELDS)}"
            )
        else:
            for field in ROBOT_HARDWARE_FIELDS:
                if not isinstance(hardware[field], str) or not hardware[field].strip():
                    errors.append(
                        f"{prefix}: hardware.{field} must be a non-empty string"
                    )

        clean_domains = validate_robot_first_party_domains(robot, prefix, errors)

        repo = robot.get("repo")
        if repo is not None and (
            not isinstance(repo, str) or not REPO_PATTERN.fullmatch(repo)
        ):
            errors.append(f"{prefix}: repo must be owner/name when present")
            repo = None

        validate_robot_identity(
            robot,
            repo,
            robot_id,
            index,
            model_ids,
            pack_repos,
            robot_ids,
            robot_repos_seen,
            robot_urls_seen,
            prefix,
            errors,
        )

        evidence = validate_robot_evidence_roles(
            robot, ai_basis, named_models, repo, prefix, errors
        )
        terms_evidence = validate_robot_terms(robot, enum_ids, prefix, errors)
        validate_robot_first_party_urls(
            robot, evidence, terms_evidence, clean_domains, prefix, errors
        )
    return robots_value


def validate_inference_services(
    inference_services_data: dict[str, Any], tax: Taxonomy, errors: list[str]
) -> list[Any]:
    """Validate managed inference services against their dedicated score profile."""
    enum_ids, inference_score_dimensions = tax.enum_ids, tax.inference_dimensions
    inference_services_value = validate_collection_envelope(
        inference_services_data,
        "inference-services.json",
        "2.0",
        "services",
        errors,
    )
    for service in inference_services_value:
        if not isinstance(service, dict):
            errors.append("inference-services.json: every service must be an object")
            continue
        prefix = f"inference service {service.get('id', 'unknown')}"
        missing = sorted(INFERENCE_SERVICE_REQUIRED - set(service))
        extra = sorted(
            set(service) - INFERENCE_SERVICE_REQUIRED - INFERENCE_SERVICE_OPTIONAL
        )
        if missing or extra:
            errors.append(
                f"{prefix}: fields differ from schema: missing={missing}, extra={extra}"
            )
        service_id = service.get("id")
        if not isinstance(service_id, str) or not ID_PATTERN.fullmatch(service_id):
            errors.append(f"{prefix}: invalid id")
        for field in (
            "name",
            "operator",
            "url",
            "description",
            "service_boundary",
            "regional_controls",
            "retention_controls",
            "routing",
            "customization",
        ):
            if not isinstance(service.get(field), str) or not service[field].strip():
                errors.append(f"{prefix}: {field} must be a non-empty string")
        if not isinstance(service.get("url"), str) or not service["url"].startswith(
            "https://"
        ):
            errors.append(f"{prefix}: url must be authoritative HTTPS")
        if service.get("service_type") not in enum_ids["inference_service_types"]:
            errors.append(f"{prefix}: unknown inference service type")
        for field, group in (
            ("delivery_modes", "inference_delivery_modes"),
            ("model_sources", "inference_model_sources"),
            ("api_styles", "inference_api_styles"),
        ):
            validate_string_list(service, field, enum_ids[group], prefix, errors)
        for field in ("strengths", "tradeoffs"):
            validate_string_list(service, field, None, prefix, errors)
        validate_record_score(
            service,
            inference_score_dimensions,
            "inference_service",
            "inference service",
            prefix,
            errors,
        )
        if not valid_date(service.get("verified_at")):
            errors.append(f"{prefix}: verified_at must be an ISO date")

        terms = service.get("terms")
        if not isinstance(terms, dict) or set(terms) != {
            "kind",
            "label",
            "url",
            "verified_at",
        }:
            errors.append(f"{prefix}: terms must match the web-terms evidence schema")
        else:
            if terms.get("kind") != "web_terms":
                errors.append(f"{prefix}: terms kind must be web_terms")
            if not isinstance(terms.get("label"), str) or not terms["label"].strip():
                errors.append(f"{prefix}: terms require a label")
            if not isinstance(terms.get("url"), str) or not terms["url"].startswith(
                "https://"
            ):
                errors.append(f"{prefix}: terms require an authoritative HTTPS URL")
            if not valid_date(terms.get("verified_at")):
                errors.append(f"{prefix}: terms require verified_at")

        validate_web_evidence(service, prefix, errors)
        if "trust" in service:
            validate_trust_record(
                service["trust"],
                prefix,
                enum_ids["trust_property_statuses"],
                inference_services_data.get("verified_at"),
                errors,
            )
    return inference_services_value


def validate_local_runtimes(
    local_runtimes_data: dict[str, Any], tax: Taxonomy, errors: list[str]
) -> list[Any]:
    """Validate self-operated runtimes against their dedicated score profile."""
    enum_ids, local_runtime_score_dimensions = tax.enum_ids, tax.runtime_dimensions
    local_runtimes_value = validate_collection_envelope(
        local_runtimes_data,
        "local-runtimes.json",
        "1.0",
        "runtimes",
        errors,
    )
    for runtime in local_runtimes_value:
        if not isinstance(runtime, dict):
            errors.append("local-runtimes.json: every runtime must be an object")
            continue
        prefix = f"local runtime {runtime.get('id', 'unknown')}"
        missing = LOCAL_RUNTIME_REQUIRED - set(runtime)
        unknown_fields = set(runtime) - LOCAL_RUNTIME_REQUIRED - LOCAL_RUNTIME_OPTIONAL
        if missing or unknown_fields:
            errors.append(
                f"{prefix}: fields differ from schema: missing={sorted(missing)}, extra={sorted(unknown_fields)}"
            )
            continue
        runtime_id = runtime.get("id")
        if not isinstance(runtime_id, str) or not ID_PATTERN.fullmatch(runtime_id):
            errors.append(f"{prefix}: invalid id")
        for field in (
            "name",
            "maintainer",
            "description",
            "runtime_boundary",
            "model_management",
            "hardware_requirements",
            "operational_controls",
            "license_note",
        ):
            if not isinstance(runtime.get(field), str) or not runtime[field].strip():
                errors.append(f"{prefix}: {field} must be a non-empty string")
        if not isinstance(runtime.get("url"), str) or not runtime["url"].startswith(
            "https://"
        ):
            errors.append(f"{prefix}: url must be authoritative HTTPS")
        repo = runtime.get("repo")
        if repo is not None and (
            not isinstance(repo, str) or not REPO_PATTERN.fullmatch(repo)
        ):
            errors.append(f"{prefix}: repo must be owner/name or null")
        if runtime.get("runtime_type") not in enum_ids["local_runtime_types"]:
            errors.append(f"{prefix}: unknown runtime type")
        if runtime.get("source_model") not in enum_ids["source_models"]:
            errors.append(f"{prefix}: unknown source model")
        for field, group in (
            ("accelerators", "runtime_accelerators"),
            ("model_formats", "runtime_model_formats"),
            ("serving_modes", "runtime_serving_modes"),
            ("api_styles", "inference_api_styles"),
            ("deployment_surfaces", "runtime_deployment_surfaces"),
            ("licenses", "licenses"),
        ):
            validate_string_list(runtime, field, enum_ids[group], prefix, errors)
        for field in ("strengths", "tradeoffs"):
            validate_string_list(runtime, field, None, prefix, errors)
        validate_record_score(
            runtime,
            local_runtime_score_dimensions,
            "local_runtime",
            "local runtime",
            prefix,
            errors,
        )
        if not valid_date(runtime.get("verified_at")):
            errors.append(f"{prefix}: verified_at must be an ISO date")
        if runtime.get("stars") is not None and (
            not isinstance(runtime["stars"], int) or runtime["stars"] < 0
        ):
            errors.append(f"{prefix}: stars must be a non-negative integer or null")
        if runtime.get("stars") is not None and not valid_date(
            runtime.get("stars_verified_at")
        ):
            errors.append(f"{prefix}: populated stars require stars_verified_at")
        if runtime.get("stars_verified_at") is not None and not valid_date(
            runtime["stars_verified_at"]
        ):
            errors.append(f"{prefix}: stars_verified_at must be null or an ISO date")

        validate_web_evidence(runtime, prefix, errors)

        validate_scoped_license_evidence(runtime, repo, prefix, errors)
    return local_runtimes_value


def validate_model_source_metadata(
    metadata: object,
    prefix: str,
    tax: Taxonomy,
    errors: list[str],
) -> None:
    """Validate the models.dev-owned snapshot without treating it as editorial truth."""
    if (
        not isinstance(metadata, dict)
        or set(metadata) != MODEL_SOURCE_METADATA_REQUIRED
    ):
        errors.append(f"{prefix}: source_metadata fields differ from schema")
        return
    if not isinstance(metadata.get("name"), str) or not metadata["name"].strip():
        errors.append(f"{prefix}: source_metadata.name must be a non-empty string")
    if metadata.get("description") is not None and (
        not isinstance(metadata["description"], str)
        or not metadata["description"].strip()
    ):
        errors.append(
            f"{prefix}: source_metadata.description must be null or a non-empty string"
        )
    for field in ("family", "reported_license"):
        if metadata.get(field) is not None and not isinstance(metadata[field], str):
            errors.append(f"{prefix}: source_metadata.{field} must be a string or null")
    for field in ("release_date", "last_updated", "knowledge_cutoff"):
        if not valid_partial_date(metadata.get(field)):
            errors.append(
                f"{prefix}: source_metadata.{field} must be null, YYYY-MM, or YYYY-MM-DD"
            )

    modalities = metadata.get("modalities")
    if not isinstance(modalities, dict) or set(modalities) != {"input", "output"}:
        errors.append(
            f"{prefix}: source_metadata.modalities must contain input and output"
        )
    else:
        for field in ("input", "output"):
            validate_string_list(
                modalities,
                field,
                tax.enum_ids["model_modalities"],
                f"{prefix}: source_metadata.modalities",
                errors,
            )

    capabilities = metadata.get("capabilities")
    if not isinstance(capabilities, dict) or set(capabilities) != MODEL_CAPABILITIES:
        errors.append(
            f"{prefix}: source_metadata.capabilities fields differ from schema"
        )
    elif any(
        value is not None and not isinstance(value, bool)
        for value in capabilities.values()
    ):
        errors.append(f"{prefix}: source capability values must be boolean or null")

    limits = metadata.get("limits")
    if not isinstance(limits, dict) or set(limits) != MODEL_LIMITS:
        errors.append(f"{prefix}: source_metadata.limits fields differ from schema")
    elif any(
        value is not None
        and (not isinstance(value, int) or isinstance(value, bool) or value < 0)
        for value in limits.values()
    ):
        errors.append(f"{prefix}: source limits must be non-negative integers or null")
    if metadata.get("reported_open_weights") is not None and not isinstance(
        metadata["reported_open_weights"], bool
    ):
        errors.append(f"{prefix}: reported_open_weights must be boolean or null")

    for field, allowed_fields in (
        ("links", {"label", "url", "type"}),
        ("weights", {"label", "url", "format", "quantization"}),
    ):
        items = metadata.get(field)
        if not isinstance(items, list):
            errors.append(f"{prefix}: source_metadata.{field} must be a list")
            continue
        for item in items:
            if not isinstance(item, dict) or not set(item) <= allowed_fields:
                errors.append(
                    f"{prefix}: source_metadata.{field} item fields differ from schema"
                )
                continue
            if not isinstance(item.get("url"), str) or not item["url"].startswith(
                "https://"
            ):
                errors.append(f"{prefix}: source_metadata.{field} requires HTTPS URLs")
            if any(not isinstance(value, str) for value in item.values()):
                errors.append(
                    f"{prefix}: source_metadata.{field} values must be strings"
                )


def publisher_site(url: object) -> str | None:
    """The site a URL belongs to, for the first-party check on reviewed flags.

    A host minus a leading www., reduced to its registrable part, or host/owner on a
    host many publishers share, or the full subdomain on a host whose subdomains
    belong to different publishers. None for anything that is not a public HTTPS URL.
    """
    # Malformed JSON fields may be unhashable. Cache only the pure string
    # lookup, never the evidence or the result of validating a record.
    return _publisher_site(url) if isinstance(url, str) else None


@lru_cache(maxsize=16384)
def _publisher_site(url: str) -> str | None:
    host = https_url_host(url)
    if host is None:
        return None
    host = host.removeprefix("www.")
    if host in SHARED_PUBLISHER_HOSTS:
        owner = urllib.parse.urlsplit(url).path.strip("/").split("/", 1)[0]
        return f"{host}/{owner.lower()}" if owner else None
    labels = host.split(".")
    keep = (
        3
        if len(labels) >= 3
        and (
            ".".join(labels[-2:]) in SUBDOMAIN_PUBLISHER_HOSTS
            or (len(labels[-1]) == 2 and labels[-2] in SECOND_LEVEL_LABELS)
        )
        else 2
    )
    return ".".join(labels[-keep:])


def record_publisher_sites(model: dict[str, Any]) -> set[str]:
    """Sites a reviewed model already cites: its url, evidence, and license evidence.

    No site in NON_FIRST_PARTY_FLAG_SITES is ever one. The models.dev repository
    among them is attributed source metadata, and models.dev text never establishes
    a flag (ADR 042, AGENTS.md rule 11).
    """
    urls: list[object] = [model.get("url")]
    for field in ("evidence", "license_evidence"):
        items = model.get(field)
        if isinstance(items, list):
            urls += [item.get("url") for item in items if isinstance(item, dict)]
    return {
        site
        for url in urls
        if (site := publisher_site(url)) is not None
        and site not in NON_FIRST_PARTY_FLAG_SITES
    }


def validate_found_statement(
    entry: dict[str, Any], prefix: str, tax: Taxonomy, errors: list[str]
) -> None:
    """The developer's term, domains, determination, scope, quote, and pin."""
    for field in ("tier_term", "statement"):
        if not isinstance(entry[field], str) or not entry[field].strip():
            errors.append(f"{prefix}: {field} must be a non-empty string")
    validate_string_list(entry, "domains", tax.enum_ids["flag_domains"], prefix, errors)
    if entry["determination"] not in tax.enum_ids["flag_determinations"]:
        errors.append(f"{prefix}: unknown determination {entry['determination']!r}")
    if entry["scope"] not in tax.enum_ids["flag_scopes"]:
        errors.append(f"{prefix}: unknown scope {entry['scope']!r}")
    if "unpinnable" in entry:
        if entry["unpinnable"] is not True:
            errors.append(
                f"{prefix}: unpinnable must be true; cite content_sha256 when the page pins"
            )
    elif not isinstance(
        entry["content_sha256"], str
    ) or not CONTENT_SHA_PATTERN.fullmatch(entry["content_sha256"]):
        errors.append(
            f"{prefix}: content_sha256 must be a 64-character lowercase hex digest"
        )


def validate_model_flag(
    entry: Any,
    prefix: str,
    sites: set[str],
    tax: Taxonomy,
    errors: list[str],
) -> str | None:
    """One flag entry in one of its exact shapes. Returns its kind for the duplicate check."""
    if not isinstance(entry, dict):
        errors.append(f"{prefix}: must be an object")
        return None
    kind = entry.get("kind")
    if kind not in tax.flag_collections:
        errors.append(f"{prefix}: unknown flag kind {kind!r}")
    elif "models" not in tax.flag_collections[kind]:
        errors.append(f"{prefix}: flag kind {kind} is not allowed on reviewed models")
    status = entry.get("status")
    shapes = FLAG_SHAPES.get(status)
    if shapes is None:
        errors.append(f"{prefix}: unknown flag status {status!r}")
        return kind
    if not any(set(entry) == shape for shape in shapes):
        errors.append(
            f"{prefix}: fields differ from the {status} shape: expected exactly "
            f"{sorted(shapes[0])}"
            + (
                ", with unpinnable: true in place of content_sha256"
                if len(shapes) > 1
                else ""
            )
        )
        return kind
    if publisher_site(entry["url"]) not in sites:
        errors.append(
            f"{prefix}: url must be a first-party page on a site the record already "
            "cites in its url, evidence, or license evidence"
        )
    if entry["research_confidence"] not in tax.enum_ids["research_confidence_levels"]:
        errors.append(f"{prefix}: unknown research_confidence")
    # A flag's date stands alone: a flag reviewed after the record says nothing
    # about the record's classification, prose, or score, so it never moves or
    # waits on the record's verified_at (ADR 042).
    if not valid_date(entry["verified_at"]):
        errors.append(f"{prefix}: verified_at must be an ISO date")
    if status == "statement_found":
        validate_found_statement(entry, prefix, tax, errors)
    return kind


def validate_model_flags(
    model: dict[str, Any], prefix: str, tax: Taxonomy, errors: list[str]
) -> None:
    """A reviewed model's flags: a maker's own statement, never an Atlas verdict (ADR 042).

    The field is omitted until a reviewer examines the record, which is the third
    state, "not examined". An empty list would claim an examination that says nothing.
    """
    flags = model["flags"]
    if not isinstance(flags, list) or not flags:
        errors.append(
            f"{prefix}: flags must be a non-empty list; omit the field until the record is examined"
        )
        return
    sites = record_publisher_sites(model)
    seen: set[str] = set()
    for index, entry in enumerate(flags):
        kind = validate_model_flag(
            entry,
            f"{prefix}: flag {index}",
            sites,
            tax,
            errors,
        )
        if isinstance(kind, str) and kind in seen:
            errors.append(f"{prefix}: flag kind {kind} appears more than once")
        elif isinstance(kind, str):
            seen.add(kind)


def validate_shared_flag_pages(models: list[Any], errors: list[str]) -> None:
    """A page cited by several found statements is either pinned or unpinnable.

    The evidence check stops hashing a URL once any citation marks it unpinnable, so
    one unpinnable citation would silently turn off every other flag's pin there.
    """
    pinned: dict[str, str] = {}
    unpinnable: dict[str, str] = {}
    for model in models:
        flags = model.get("flags") if isinstance(model, dict) else None
        for entry in flags if isinstance(flags, list) else []:
            if not isinstance(entry, dict) or entry.get("status") != "statement_found":
                continue
            side = unpinnable if entry.get("unpinnable") is True else pinned
            side.setdefault(str(entry.get("url")), str(model.get("id")))
    for url in sorted(pinned.keys() & unpinnable.keys()):
        errors.append(
            f"models.json: flag page {url} is both pinned and unpinnable: model "
            f"{unpinnable[url]} cites it with unpinnable: true and model {pinned[url]} "
            "pins it with content_sha256; re-run --pin and give every flag citing it "
            "the same treatment"
        )


def stable_model_id(source_id: str) -> str:
    """The id models.dev import derives for a source id; kept equal to the importer's."""
    return "model-" + re.sub(r"[^a-z0-9]+", "-", source_id.lower()).strip("-")


def validate_models(
    models_data: dict[str, Any], tax: Taxonomy, errors: list[str]
) -> list[Any]:
    """Validate reviewed model releases against their independent access profile."""
    source = models_data.get("source")
    expected_source_fields = {"id", "name", "repo", "commit", "url", "license"}
    if not isinstance(source, dict) or set(source) != expected_source_fields:
        errors.append("models.json: source fields differ from schema")
    else:
        if (
            source.get("id") != "models-dev"
            or source.get("repo") != "anomalyco/models.dev"
        ):
            errors.append("models.json: source must identify the models.dev repository")
        if not isinstance(source.get("commit"), str) or not SHA_PATTERN.fullmatch(
            source["commit"]
        ):
            errors.append("models.json: source commit must be a full Git SHA")
        if (
            source.get("url") != "https://github.com/anomalyco/models.dev"
            or source.get("license") != "MIT"
        ):
            errors.append("models.json: source URL and license must match models.dev")

    models_value = validate_collection_envelope(
        models_data,
        "models.json",
        "1.0",
        "models",
        errors,
    )
    source_ids: set[str] = set()
    for model in models_value:
        if not isinstance(model, dict):
            errors.append("models.json: every model must be an object")
            continue
        prefix = f"model {model.get('id', 'unknown')}"
        if not MODEL_REQUIRED <= set(model) <= MODEL_REQUIRED | MODEL_OPTIONAL:
            errors.append(
                f"{prefix}: fields differ from schema: "
                f"missing={sorted(MODEL_REQUIRED - set(model))}, "
                f"extra={sorted(set(model) - MODEL_REQUIRED - MODEL_OPTIONAL)}"
            )
            continue
        model_id = model.get("id")
        if (
            not isinstance(model_id, str)
            or not ID_PATTERN.fullmatch(model_id)
            or not model_id.startswith("model-")
        ):
            errors.append(f"{prefix}: invalid id")
        source_id = model.get("source_id")
        if source_id is None:
            # ADR 038: reviewed before models.dev listed it. The id stands in for
            # the expected upstream id, so it must have the stable slug form.
            if not isinstance(model_id, str) or not re.fullmatch(
                r"model-[a-z0-9]+(?:-[a-z0-9]+)*", model_id
            ):
                errors.append(
                    f"{prefix}: a model without a models.dev source_id needs a stable slug id"
                )
        elif not isinstance(source_id, str) or not re.fullmatch(
            r"[A-Za-z0-9][A-Za-z0-9._/-]*", source_id
        ):
            errors.append(f"{prefix}: invalid models.dev source_id")
        elif source_id in source_ids:
            errors.append(f"{prefix}: duplicate models.dev source_id")
        else:
            source_ids.add(source_id)
        for field in (
            "name",
            "developer",
            "description",
            "access_boundary",
            "license_note",
        ):
            if not isinstance(model.get(field), str) or not model[field].strip():
                errors.append(f"{prefix}: {field} must be a non-empty string")
        if not isinstance(model.get("url"), str) or not model["url"].startswith(
            "https://"
        ):
            errors.append(f"{prefix}: url must be authoritative HTTPS")
        model_type = model.get("model_type")
        if model_type not in tax.enum_ids["model_types"]:
            errors.append(f"{prefix}: unknown model type")
        validate_string_list(
            model,
            "distribution_modes",
            tax.enum_ids["model_distribution_modes"],
            prefix,
            errors,
        )
        validate_model_source_metadata(
            model.get("source_metadata"), prefix, tax, errors
        )
        # ADR 051: the type says what the release produces, so the attributed
        # output modalities have to agree with it rather than the other way round.
        required_modality = MODEL_TYPE_OUTPUT_MODALITY.get(model_type)
        outputs = (model.get("source_metadata") or {}).get("modalities", {})
        if (
            required_modality is not None
            and isinstance(outputs, dict)
            and required_modality not in (outputs.get("output") or [])
        ):
            errors.append(
                f"{prefix}: {model_type} must record {required_modality} "
                "as an output modality"
            )

        validate_string_list(
            model, "licenses", tax.enum_ids["licenses"], prefix, errors
        )
        source_model = model.get("source_model")
        if source_model not in tax.enum_ids["source_models"]:
            errors.append(f"{prefix}: unknown source model")
        else:
            license_kinds = {
                tax.license_kinds[item]
                for item in model.get("licenses", [])
                if item in tax.license_kinds
            }
            if source_model == "open_source":
                # A single open content license can cover the model artifacts.
                coherent = license_kinds == {"open_source"} or (
                    license_kinds == {"open_content"} and len(model["licenses"]) == 1
                )
            elif source_model == "source_available":
                coherent = (
                    "restricted" in license_kinds and "open_source" not in license_kinds
                )
            elif source_model == "proprietary":
                coherent = license_kinds == {"proprietary"}
            elif source_model == "unclear":
                coherent = "unclear" in license_kinds
            else:
                coherent = True
            if not coherent:
                errors.append(
                    f"{prefix}: source model and license kinds are inconsistent"
                )
        if (
            model.get("license_review_status")
            not in tax.enum_ids["license_review_statuses"]
        ):
            errors.append(f"{prefix}: unknown license review status")
        validate_scoped_license_evidence(
            model, None, prefix, errors, allow_declarations=True
        )
        license_items = model.get("license_evidence")
        if isinstance(license_items, list):
            declarations = {
                item.get("license_id")
                for item in license_items
                if isinstance(item, dict) and item.get("declaration_only") is True
            }
            other_evidence = {
                item.get("license_id")
                for item in license_items
                if isinstance(item, dict) and item.get("declaration_only") is not True
            }
            # One license ID can cover several components. Text for one
            # component need not substantiate a declaration for another.
            if model.get("license_review_status") == "declared" and not declarations:
                errors.append(
                    f"{prefix}: declared status requires declaration-only license evidence"
                )
            if model.get("license_review_status") == "verified" and (
                declarations - other_evidence
            ):
                errors.append(
                    f"{prefix}: a declaration alone cannot verify a material license"
                )

        for field in ("strengths", "tradeoffs"):
            validate_string_list(model, field, None, prefix, errors)
        validate_record_score(
            model,
            tax.model_dimensions,
            "model_access",
            "model",
            prefix,
            errors,
        )
        validate_web_evidence(model, prefix, errors)
        if "flags" in model:
            validate_model_flags(model, prefix, tax, errors)
        for field in ("metadata_verified_at", "verified_at"):
            if not valid_date(model.get(field)):
                errors.append(f"{prefix}: {field} must be an ISO date")
    validate_shared_flag_pages(models_value, errors)
    return models_value


def validate_models_dev(
    source_data: dict[str, Any], tax: Taxonomy, errors: list[str]
) -> list[Any]:
    """Validate the complete, attributed models.dev snapshot separately from reviews."""
    expected_fields = {
        "version",
        "updated_at",
        "source_record_count",
        "source",
        "models",
    }
    if set(source_data) != expected_fields:
        errors.append("models-dev.json: document fields differ from schema")
    if source_data.get("version") != "1.0":
        errors.append("models-dev.json: unsupported version")
    if not valid_date(source_data.get("updated_at")):
        errors.append("models-dev.json: updated_at must be an ISO date")
    source = source_data.get("source")
    source_fields = {
        "repo",
        "ref",
        "commit",
        "url",
        "immutable_url",
        "path",
        "license",
        "sha256",
    }
    if not isinstance(source, dict) or set(source) != source_fields:
        errors.append("models-dev.json: source fields differ from schema")
    else:
        commit = source.get("commit")
        if source.get("repo") != "anomalyco/models.dev" or source.get("ref") != "dev":
            errors.append(
                "models-dev.json: source repo and ref must identify models.dev"
            )
        if not isinstance(commit, str) or not SHA_PATTERN.fullmatch(commit):
            errors.append("models-dev.json: source commit must be a full Git SHA")
        elif (
            source.get("immutable_url")
            != f"https://codeload.github.com/anomalyco/models.dev/tar.gz/{commit}"
        ):
            errors.append(
                "models-dev.json: immutable URL must address the source commit"
            )
        if source.get("url") != "https://github.com/anomalyco/models.dev":
            errors.append(
                "models-dev.json: source URL must be the models.dev repository"
            )
        if source.get("path") != "models/**/*.toml" or source.get("license") != "MIT":
            errors.append(
                "models-dev.json: source path and license must identify model TOMLs"
            )
        if not isinstance(
            source.get("sha256"), str
        ) or not CONTENT_SHA_PATTERN.fullmatch(source["sha256"]):
            errors.append("models-dev.json: source sha256 is invalid")

    records = source_data.get("models")
    if not isinstance(records, list):
        errors.append("models-dev.json: models must be a list")
        return []
    if source_data.get("source_record_count") != len(records):
        errors.append(
            "models-dev.json: source_record_count must equal the models list length"
        )
    ids: set[str] = set()
    source_ids: set[str] = set()
    for record in records:
        prefix = f"models.dev source {record.get('source_id', 'unknown') if isinstance(record, dict) else 'unknown'}"
        if isinstance(record, dict) and "flags" in record:
            errors.append(
                f"{prefix}: an imported models.dev row carries no Atlas conclusion "
                "and never carries a flag (ADR 042)"
            )
        if not isinstance(record, dict) or set(record) != {
            "id",
            "source_id",
            "source_metadata",
        }:
            errors.append(f"{prefix}: fields differ from schema")
            continue
        model_id = record.get("id")
        source_id = record.get("source_id")
        if (
            not isinstance(model_id, str)
            or not ID_PATTERN.fullmatch(model_id)
            or not model_id.startswith("model-")
        ):
            errors.append(f"{prefix}: invalid id")
        elif model_id in ids:
            errors.append(f"{prefix}: duplicate id")
        else:
            ids.add(model_id)
        if not isinstance(source_id, str) or not re.fullmatch(
            r"[A-Za-z0-9][A-Za-z0-9._/-]*", source_id
        ):
            errors.append(f"{prefix}: invalid source_id")
        elif source_id in source_ids:
            errors.append(f"{prefix}: duplicate source_id")
        else:
            source_ids.add(source_id)
            expected_id = stable_model_id(source_id)
            if model_id != expected_id:
                errors.append(
                    f"{prefix}: id must be the stable source-derived id {expected_id}"
                )
        validate_model_source_metadata(
            record.get("source_metadata"),
            prefix,
            tax,
            errors,
        )
    return records


def validate_model_candidates(
    candidates_data: dict[str, Any],
    published_models: list[Any],
    source_models: list[Any],
    tax: Taxonomy,
    errors: list[str],
    dispositioned_ids: set[str] | None = None,
) -> None:
    """Validate the automated models.dev queue and keep it disjoint from reviewed records."""
    dispositioned_ids = dispositioned_ids or set()
    if candidates_data.get("version") != "1.0":
        errors.append("model-candidates.json: unsupported version")
    if not valid_date(candidates_data.get("updated_at")):
        errors.append("model-candidates.json: updated_at must be an ISO date")
    for field in ("source_record_count", "eligible_record_count"):
        if (
            not isinstance(candidates_data.get(field), int)
            or candidates_data[field] < 0
        ):
            errors.append(
                f"model-candidates.json: {field} must be a non-negative integer"
            )
    source = candidates_data.get("source")
    source_fields = {
        "repo",
        "ref",
        "commit",
        "url",
        "immutable_url",
        "path",
        "license",
        "sha256",
    }
    if not isinstance(source, dict) or set(source) != source_fields:
        errors.append("model-candidates.json: source fields differ from schema")
    else:
        commit = source.get("commit")
        if source.get("repo") != "anomalyco/models.dev" or source.get("ref") != "dev":
            errors.append(
                "model-candidates.json: source repo and ref must identify models.dev"
            )
        if not isinstance(commit, str) or not SHA_PATTERN.fullmatch(commit):
            errors.append("model-candidates.json: source commit must be a full Git SHA")
        elif (
            source.get("immutable_url")
            != f"https://codeload.github.com/anomalyco/models.dev/tar.gz/{commit}"
        ):
            errors.append(
                "model-candidates.json: immutable URL must address the source commit"
            )
        if source.get("url") != "https://github.com/anomalyco/models.dev":
            errors.append(
                "model-candidates.json: source URL must be the models.dev repository"
            )
        if source.get("path") != "models/**/*.toml" or source.get("license") != "MIT":
            errors.append(
                "model-candidates.json: source path and license must identify model TOMLs"
            )
        if not isinstance(source.get("sha256"), str) or not re.fullmatch(
            r"[0-9a-f]{64}", source["sha256"]
        ):
            errors.append("model-candidates.json: source sha256 is invalid")

    candidates = candidates_data.get("candidates")
    if not isinstance(candidates, list):
        errors.append("model-candidates.json: candidates must be a list")
        return
    published_ids = {
        item.get("source_id")
        for item in published_models
        if isinstance(item, dict) and isinstance(item.get("source_id"), str)
    }
    candidate_ids: set[str] = set()
    source_by_id = {
        item.get("source_id"): item
        for item in source_models
        if isinstance(item, dict) and isinstance(item.get("source_id"), str)
    }
    for candidate in candidates:
        prefix = f"model candidate {candidate.get('source_id', 'unknown') if isinstance(candidate, dict) else 'unknown'}"
        required = {
            "id",
            "source_id",
            "source_metadata",
            "status",
            "discovered_at",
            "last_seen_at",
            "review_required",
        }
        if not isinstance(candidate, dict) or set(candidate) != required:
            errors.append(f"{prefix}: fields differ from schema")
            continue
        source_id = candidate.get("source_id")
        if not isinstance(source_id, str) or source_id in candidate_ids:
            errors.append(f"{prefix}: source_id must be a unique string")
        else:
            candidate_ids.add(source_id)
        if source_id in published_ids:
            errors.append(f"{prefix}: already exists in the reviewed collection")
        model_id = candidate.get("id")
        if (
            not isinstance(model_id, str)
            or not ID_PATTERN.fullmatch(model_id)
            or not model_id.startswith("model-")
        ):
            errors.append(f"{prefix}: invalid id")
        if candidate.get("status") != "provisional":
            errors.append(f"{prefix}: status must be provisional")
        for field in ("discovered_at", "last_seen_at"):
            if not valid_date(candidate.get(field)):
                errors.append(f"{prefix}: {field} must be an ISO date")
        review_required = candidate.get("review_required")
        if (
            not isinstance(review_required, list)
            or set(review_required) != MODEL_REVIEW_REQUIRED
        ):
            errors.append(f"{prefix}: review_required is incomplete")
        validate_model_source_metadata(
            candidate.get("source_metadata"), prefix, tax, errors
        )
        source_record = source_by_id.get(source_id)
        if source_record is None:
            errors.append(
                f"{prefix}: missing from the complete models.dev source snapshot"
            )
        elif source_record.get("source_metadata") != candidate.get("source_metadata"):
            errors.append(
                f"{prefix}: metadata differs from the complete models.dev source snapshot"
            )
    eligible_count = candidates_data.get("eligible_record_count")
    if isinstance(eligible_count, int) and eligible_count != len(candidates) + len(
        published_ids
    ) + len(dispositioned_ids):
        errors.append(
            "model-candidates.json: eligible count must equal queued plus reviewed plus dispositioned source ids"
        )
    for source_id in sorted(candidate_ids & dispositioned_ids):
        errors.append(
            f"model candidate {source_id}: dispositioned source ids must not remain queued"
        )


def validate_model_dispositions(
    dispositions_data: dict[str, Any],
    published_models: list[Any],
    source_models: list[Any],
    errors: list[str],
) -> set[str]:
    """Validate the durable model hold/exclusion record the importer filters on."""
    dispositioned: set[str] = set()
    if dispositions_data.get("version") != "1.0":
        errors.append("model-dispositions.json: unsupported version")
    if not valid_date(dispositions_data.get("updated_at")):
        errors.append("model-dispositions.json: updated_at must be an ISO date")
    dispositions = dispositions_data.get("dispositions")
    if not isinstance(dispositions, list):
        errors.append("model-dispositions.json: dispositions must be a list")
        return dispositioned
    published_ids = {
        item.get("source_id")
        for item in published_models
        if isinstance(item, dict) and isinstance(item.get("source_id"), str)
    }
    source_ids = {
        item.get("source_id")
        for item in source_models
        if isinstance(item, dict) and isinstance(item.get("source_id"), str)
    }
    for entry in dispositions:
        prefix = f"model disposition {entry.get('source_id', 'unknown') if isinstance(entry, dict) else 'unknown'}"
        if not isinstance(entry, dict) or set(entry) != {
            "source_id",
            "disposition",
            "reason",
            "decided_at",
        }:
            errors.append(f"{prefix}: fields differ from schema")
            continue
        source_id = entry.get("source_id")
        if (
            not isinstance(source_id, str)
            or not source_id
            or source_id in dispositioned
        ):
            errors.append(f"{prefix}: source_id must be a unique non-empty string")
            continue
        dispositioned.add(source_id)
        if entry.get("disposition") not in {"held", "excluded"}:
            errors.append(f"{prefix}: disposition must be held or excluded")
        reason = entry.get("reason")
        if not isinstance(reason, str) or not reason.strip():
            errors.append(f"{prefix}: reason must be a non-empty string")
        if not valid_date(entry.get("decided_at")):
            errors.append(f"{prefix}: decided_at must be an ISO date")
        if source_id in published_ids:
            errors.append(
                f"{prefix}: already exists in the reviewed collection; lift the disposition first"
            )
        if source_id not in source_ids:
            errors.append(
                f"{prefix}: missing from the complete models.dev source snapshot; prune the stale disposition"
            )
    return dispositioned


def validate_openrouter_dispositions(
    data: dict[str, Any], errors: list[str]
) -> tuple[set[str], bool]:
    """Validate the OpenRouter terms review and each disposition.

    Returns the dispositioned routes and whether a terms review is recorded (ADR 039).
    """
    name = openrouter.DISPOSITIONS_NAME
    dispositioned: set[str] = set()
    if set(data) != {"version", "updated_at", "terms_reviewed_at", "dispositions"}:
        errors.append(f"{name}: document fields differ from schema")
    if data.get("version") != "1.0":
        errors.append(f"{name}: unsupported version")
    if not valid_date(data.get("updated_at")):
        errors.append(f"{name}: updated_at must be an ISO date")
    reviewed_at = data.get("terms_reviewed_at")
    if reviewed_at is not None and not valid_date(reviewed_at):
        errors.append(f"{name}: terms_reviewed_at must be an ISO date or null")
    terms_reviewed = valid_date(reviewed_at)
    dispositions = data.get("dispositions")
    if not isinstance(dispositions, list):
        errors.append(f"{name}: dispositions must be a list")
        return dispositioned, terms_reviewed
    for entry in dispositions:
        route_id = entry.get("openrouter_id") if isinstance(entry, dict) else None
        prefix = f"OpenRouter disposition {route_id if isinstance(route_id, str) else 'unknown'}"
        if not isinstance(entry, dict) or set(entry) != {
            "openrouter_id",
            "disposition",
            "reason",
            "decided_at",
        }:
            errors.append(f"{prefix}: fields differ from schema")
            continue
        if (
            not isinstance(route_id, str)
            or not openrouter.ROUTE_ID.fullmatch(route_id)
            or route_id in dispositioned
        ):
            errors.append(
                f"{prefix}: openrouter_id must be a unique route without a variant suffix"
            )
            continue
        dispositioned.add(route_id)
        if entry.get("disposition") not in {"held", "excluded"}:
            errors.append(f"{prefix}: disposition must be held or excluded")
        reason = entry.get("reason")
        if not isinstance(reason, str) or not reason.strip():
            errors.append(f"{prefix}: reason must be a non-empty string")
        if not valid_date(entry.get("decided_at")):
            errors.append(f"{prefix}: decided_at must be an ISO date")
    return dispositioned, terms_reviewed


def validate_openrouter_lead(
    lead: Any, fetched_at: Any, prefix: str, errors: list[str]
) -> None:
    """One lead holds identifiers only, each seen in the recorded fetch."""
    if not isinstance(lead.get("canonical_slug"), str) or not (
        openrouter.ROUTE_ID.fullmatch(lead["canonical_slug"])
    ):
        errors.append(f"{prefix}: canonical_slug is invalid")
    name = lead.get("name")
    if (
        not isinstance(name, str)
        or not name.strip()
        or CONTROL_CHARACTER_PATTERN.search(name)
    ):
        errors.append(f"{prefix}: name must be a non-empty single-line string")
    hugging_face_id = lead.get("hugging_face_id")
    if hugging_face_id is not None and (
        not isinstance(hugging_face_id, str)
        or not openrouter.HUGGING_FACE_ID.fullmatch(hugging_face_id)
    ):
        errors.append(f"{prefix}: hugging_face_id must be null or ORG/REPO")
    for field in ("listed_at", "discovered_at", "last_seen_at"):
        if not valid_date(lead.get(field)):
            errors.append(f"{prefix}: {field} must be an ISO date")
    if (
        valid_date(lead.get("discovered_at"))
        and valid_date(lead.get("last_seen_at"))
        and lead["discovered_at"] > lead["last_seen_at"]
    ):
        errors.append(f"{prefix}: discovered_at must not follow last_seen_at")
    if lead.get("last_seen_at") != fetched_at:
        errors.append(f"{prefix}: last_seen_at must equal the recorded fetch date")


def validate_openrouter_leads(
    data: dict[str, Any],
    dispositioned: set[str],
    terms_reviewed: bool,
    errors: list[str],
) -> None:
    """Validate the unpublished OpenRouter cross-check (ADR 039).

    A never-fetched file carries nulls and no leads. A fetched one pins the response by
    date and SHA-256, requires a recorded terms review, and keeps its sorted leads
    disjoint from the dispositions.
    """
    name = openrouter.LEADS_NAME
    if set(data) != {
        "version",
        "updated_at",
        "source",
        "listed_count",
        "eligible_count",
        "leads",
    }:
        errors.append(f"{name}: document fields differ from schema")
    if data.get("version") != "1.0":
        errors.append(f"{name}: unsupported version")
    if not valid_date(data.get("updated_at")):
        errors.append(f"{name}: updated_at must be an ISO date")
    source = data.get("source")
    if not isinstance(source, dict) or set(source) != {
        "name",
        "url",
        "terms_url",
        "fetched_at",
        "sha256",
    }:
        errors.append(f"{name}: source fields differ from schema")
        source = {}
    elif (source["name"], source["url"], source["terms_url"]) != (
        openrouter.SOURCE_NAME,
        openrouter.ENDPOINT,
        openrouter.TERMS_URL,
    ):
        errors.append(
            f"{name}: source must identify OpenRouter's public model list and terms"
        )
    leads = data.get("leads")
    if not isinstance(leads, list):
        errors.append(f"{name}: leads must be a list")
        leads = []
    fetched_at, sha256 = source.get("fetched_at"), source.get("sha256")
    listed, eligible = data.get("listed_count"), data.get("eligible_count")
    if fetched_at is None and sha256 is None and listed is None and eligible is None:
        if leads:
            errors.append(f"{name}: leads require a recorded fetch")
        return
    if not valid_date(fetched_at):
        errors.append(f"{name}: source fetched_at must be an ISO date once fetched")
    if not isinstance(sha256, str) or not CONTENT_SHA_PATTERN.fullmatch(sha256):
        errors.append(f"{name}: source sha256 is invalid")
    if not all(
        isinstance(count, int) and not isinstance(count, bool) and count >= 0
        for count in (listed, eligible)
    ):
        errors.append(
            f"{name}: listed_count and eligible_count must be non-negative integers once fetched"
        )
    elif not len(leads) <= eligible <= listed:
        errors.append(
            f"{name}: counts must satisfy leads <= eligible_count <= listed_count"
        )
    if not terms_reviewed:
        errors.append(
            f"{name}: an import requires terms_reviewed_at in "
            f"{openrouter.DISPOSITIONS_NAME}; clear the leads or record the review"
        )
    seen: set[str] = set()
    previous = ""
    for lead in leads:
        route_id = lead.get("openrouter_id") if isinstance(lead, dict) else None
        prefix = (
            f"OpenRouter lead {route_id if isinstance(route_id, str) else 'unknown'}"
        )
        if not isinstance(lead, dict) or set(lead) != set(openrouter.LEAD_FIELDS):
            errors.append(f"{prefix}: fields differ from schema")
            continue
        if (
            not isinstance(route_id, str)
            or not openrouter.ROUTE_ID.fullmatch(route_id)
            or route_id in seen
        ):
            errors.append(
                f"{prefix}: openrouter_id must be a unique route without a variant suffix"
            )
            continue
        seen.add(route_id)
        if route_id < previous:
            errors.append(f"{prefix}: leads must be sorted by openrouter_id")
        previous = route_id
        if route_id in dispositioned:
            errors.append(
                f"{prefix}: dispositioned OpenRouter routes must not remain leads"
            )
        validate_openrouter_lead(lead, fetched_at, prefix, errors)


def validate_unique_record_ids(
    projects: list[dict[str, Any]],
    specifications_value: list[Any],
    inference_services_value: list[Any],
    local_runtimes_value: list[Any],
    models_value: list[Any],
    errors: list[str],
    packs_value: list[Any] | None = None,
    labs_value: list[Any] | None = None,
    robots_value: list[Any] | None = None,
) -> None:
    """No identifier may name a record in more than one collection."""
    collection_ids: dict[str, list[str]] = {}
    for collection_name, collection_records in (
        ("projects.json", projects),
        ("specifications.json", specifications_value),
        ("inference-services.json", inference_services_value),
        ("local-runtimes.json", local_runtimes_value),
        ("models.json", models_value),
        ("packs.json", packs_value or []),
        ("labs.json", labs_value or []),
        ("robots.json", robots_value or []),
    ):
        for record in collection_records:
            if isinstance(record, dict) and isinstance(record.get("id"), str):
                collection_ids.setdefault(record["id"], []).append(collection_name)
    for record_id, sources in sorted(collection_ids.items()):
        if len(sources) > 1:
            errors.append(
                f"id {record_id!r} appears in more than one collection: {sorted(sources)}"
            )


def validate_triage(
    triage: Any, repo: Any, prefix: str, tax: Taxonomy, errors: list[str]
) -> None:
    """Validate an unaccepted triage proposal: gathered evidence, never a conclusion."""
    if not isinstance(triage, dict):
        errors.append(f"candidate {prefix}: triage must be an object")
        return
    missing = sorted(TRIAGE_REQUIRED - set(triage))
    unknown = sorted(set(triage) - TRIAGE_REQUIRED - TRIAGE_OPTIONAL)
    if missing or unknown:
        errors.append(
            f"candidate {prefix}: triage fields differ from schema: missing={missing}, extra={unknown}"
        )
        return
    verdict = triage["verdict"]
    if verdict not in TRIAGE_VERDICTS:
        errors.append(f"candidate {prefix}: unknown triage verdict {verdict!r}")
    if (verdict == "held") != ("held_by" in triage):
        errors.append(
            f"candidate {prefix}: held_by is required for a held verdict and forbidden otherwise"
        )
    elif "held_by" in triage and (
        not isinstance(triage["held_by"], str) or not triage["held_by"].strip()
    ):
        errors.append(
            f"candidate {prefix}: held_by must name the decision that holds the record"
        )
    for field in ("rule", "proposer"):
        if not isinstance(triage[field], str) or not triage[field].strip():
            errors.append(
                f"candidate {prefix}: triage {field} must be a non-empty string"
            )
    finding = triage["finding"]
    if not isinstance(finding, str) or not finding.strip():
        errors.append(f"candidate {prefix}: triage requires a finding")
    else:
        classifying = tax.enum_ids["system_families"] | tax.enum_ids["primary_roles"]
        leaked = taxonomy_ids_named(finding, classifying)
        if leaked:
            errors.append(
                f"candidate {prefix}: finding must not classify; it names taxonomy ids {leaked}"
            )
    if not valid_date(triage["proposed_at"]):
        errors.append(f"candidate {prefix}: triage proposed_at must be an ISO date")
    items = triage["evidence"]
    if not isinstance(items, list) or not items:
        errors.append(f"candidate {prefix}: triage evidence must be a non-empty list")
        return
    for item in items:
        if not isinstance(item, dict):
            errors.append(f"candidate {prefix}: every evidence item must be an object")
            continue
        allowed = EVIDENCE_REQUIRED | (
            BLOB_EVIDENCE_REQUIRED if item.get("kind") == "git_blob" else set()
        )
        if set(item) != allowed:
            errors.append(f"candidate {prefix}: evidence fields differ from schema")
            continue
        if not isinstance(item["label"], str) or not item["label"].strip():
            errors.append(f"candidate {prefix}: evidence requires a label")
        if not isinstance(item["url"], str) or not item["url"].startswith("https://"):
            errors.append(
                f"candidate {prefix}: evidence requires an authoritative HTTPS URL"
            )
        if not isinstance(
            item["content_sha256"], str
        ) or not CONTENT_SHA_PATTERN.fullmatch(item["content_sha256"]):
            errors.append(f"candidate {prefix}: evidence requires a content_sha256")
        if not valid_date(item["fetched_at"]):
            errors.append(f"candidate {prefix}: evidence requires fetched_at")
        if item["kind"] == "git_blob":
            blob_sha = item["blob_sha"]
            if not isinstance(blob_sha, str) or not SHA_PATTERN.fullmatch(blob_sha):
                errors.append(f"candidate {prefix}: invalid evidence blob SHA")
            elif (
                item["immutable_url"]
                != f"https://api.github.com/repos/{repo}/git/blobs/{blob_sha}"
            ):
                errors.append(
                    f"candidate {prefix}: immutable evidence URL must address the blob SHA"
                )
        elif item["kind"] != "web":
            errors.append(f"candidate {prefix}: unknown evidence kind {item['kind']!r}")


def validate_hn_signals(
    document: dict[str, Any], tax: Taxonomy, errors: list[str]
) -> None:
    """Attention-source signals carry provenance and never a classification. See ADR 028."""
    if document.get("version") != "1.0":
        errors.append("hn-signals.json: unsupported version")
    signals = document.get("signals")
    if not isinstance(signals, list):
        errors.append("hn-signals.json: signals must be a list")
        return

    source = document.get("source")
    if signals:
        if not isinstance(source, dict) or set(source) != SIGNAL_ENVELOPE_REQUIRED:
            errors.append(
                "hn-signals.json: source envelope does not match the sweep schema"
            )
        else:
            # bool is a subclass of int, so an explicit isinstance(..., bool) is
            # required here or `truncated: 1` would pass as truthy.
            if not isinstance(source["truncated"], bool):
                errors.append(
                    "hn-signals.json: source envelope truncated must be a boolean"
                )
            suppressed = source["suppressed"]
            if (
                not isinstance(suppressed, int)
                or isinstance(suppressed, bool)
                or suppressed < 0
            ):
                errors.append(
                    "hn-signals.json: source envelope suppressed must be a non-negative integer"
                )

    seen: set[str] = set()
    classifying = tax.enum_ids["system_families"] | tax.enum_ids["primary_roles"]
    for signal in signals:
        prefix = (
            (signal.get("story_id") or "unknown")
            if isinstance(signal, dict)
            else "unknown"
        )
        if not isinstance(signal, dict) or (
            SIGNAL_REQUIRED - set(signal)
            or set(signal) - SIGNAL_REQUIRED - SIGNAL_OPTIONAL
        ):
            errors.append(f"signal {prefix}: fields do not match signal schema")
            continue
        story_id = signal["story_id"]
        if not isinstance(story_id, str) or not STORY_ID_PATTERN.fullmatch(story_id):
            errors.append(f"signal {prefix}: story_id must be a numeric string")
        else:
            if story_id in seen:
                errors.append(f"signal {prefix}: duplicate signal identity")
            seen.add(story_id)
        if signal["status"] != "provisional":
            errors.append(f"signal {prefix}: status must be provisional")
        if signal["page_status"] not in PAGE_STATUSES:
            errors.append(f"signal {prefix}: page_status must name a fetch outcome")
        if https_url_host(signal["url"]) is None:
            errors.append(
                f"signal {prefix}: url must be an HTTPS URL on a public DNS host"
            )
        elif CONTROL_CHARACTER_PATTERN.search(signal["url"]):
            errors.append(f"signal {prefix}: url must not contain control characters")
        readable = signal["page_status"] == "readable"
        digest = signal["content_sha256"]
        if readable and not (
            isinstance(digest, str) and CONTENT_SHA_PATTERN.fullmatch(digest)
        ):
            errors.append(f"signal {prefix}: a readable page requires a content_sha256")
        if not readable and digest is not None:
            errors.append(
                f"signal {prefix}: only a readable page carries a content_sha256"
            )
        if not valid_date(signal["discovered_at"]):
            errors.append(f"signal {prefix}: discovered_at must be an ISO date")
        points = signal["points"]
        if not isinstance(points, int) or isinstance(points, bool) or points < 0:
            errors.append(f"signal {prefix}: points must be a non-negative integer")
        num_comments = signal["num_comments"]
        if (
            not isinstance(num_comments, int)
            or isinstance(num_comments, bool)
            or num_comments < 0
        ):
            errors.append(
                f"signal {prefix}: num_comments must be a non-negative integer"
            )
        title = signal["title"]
        if not isinstance(title, str) or not title.strip():
            errors.append(f"signal {prefix}: title must be a non-empty string")
        if https_url_host(signal["story_url"]) is None:
            errors.append(
                f"signal {prefix}: story_url must be an HTTPS URL on a public DNS host"
            )
        for field in ("submitted_at", "fetched_at"):
            if not isinstance(signal[field], str) or not signal[field].strip():
                errors.append(f"signal {prefix}: {field} must be a non-empty string")
            elif not valid_timestamp(signal[field]):
                errors.append(f"signal {prefix}: {field} must be an ISO 8601 timestamp")

        assessment = signal.get("assessment")
        if assessment is None:
            continue
        if not isinstance(assessment, dict) or set(assessment) != ASSESSMENT_REQUIRED:
            errors.append(f"signal {prefix}: assessment fields do not match the schema")
            continue
        if assessment["verdict"] not in ASSESSMENT_VERDICTS:
            errors.append(
                f"signal {prefix}: assessment verdict is not one of the three"
            )
        # A page nobody could read cannot be dispositioned from its title. ADR 028.
        if not readable and assessment["verdict"] != "unreadable":
            errors.append(
                f"signal {prefix}: an unreadable page may only carry the unreadable verdict"
            )
        finding = assessment["finding"]
        if not isinstance(finding, str) or not finding.strip():
            errors.append(f"signal {prefix}: assessment requires a finding")
        else:
            leaked = taxonomy_ids_named(finding, classifying)
            if leaked:
                errors.append(
                    f"signal {prefix}: finding must not classify; it names taxonomy ids {leaked}"
                )
        rule = assessment["rule"]
        if isinstance(rule, str):
            leaked_rule = taxonomy_ids_named(rule, classifying)
            if leaked_rule:
                errors.append(
                    f"signal {prefix}: rule must not classify; it names taxonomy ids {leaked_rule}"
                )
        evidence = assessment["evidence"]
        if not isinstance(evidence, list):
            errors.append(f"signal {prefix}: assessment evidence must be a list")
        else:
            if assessment["verdict"] != "unreadable" and not evidence:
                errors.append(
                    f"signal {prefix}: assessment evidence must cite at least one source"
                )
            for item in evidence:
                if not isinstance(item, dict) or set(item) != EVIDENCE_REQUIRED:
                    errors.append(
                        f"signal {prefix}: evidence fields differ from schema"
                    )
                    continue
                if item["kind"] != "web":
                    errors.append(f"signal {prefix}: evidence kind must be web")
                if not isinstance(item["label"], str) or not item["label"].strip():
                    errors.append(f"signal {prefix}: evidence requires a label")
                else:
                    leaked_label = taxonomy_ids_named(item["label"], classifying)
                    if leaked_label:
                        errors.append(
                            f"signal {prefix}: evidence label must not classify; "
                            f"it names taxonomy ids {leaked_label}"
                        )
                if https_url_host(item["url"]) is None:
                    errors.append(
                        f"signal {prefix}: evidence requires an HTTPS URL on a public DNS host"
                    )
                if not isinstance(
                    item["content_sha256"], str
                ) or not CONTENT_SHA_PATTERN.fullmatch(item["content_sha256"]):
                    errors.append(
                        f"signal {prefix}: evidence requires a content_sha256"
                    )
                if (
                    not isinstance(item["fetched_at"], str)
                    or not item["fetched_at"].strip()
                ):
                    errors.append(f"signal {prefix}: evidence requires fetched_at")
                # The routine is handed exactly one page — the one this signal pins — so
                # a citation to anything else is a citation nobody fetched. Shape alone
                # (HTTPS, 64 hex) accepts an invented URL beside an invented digest;
                # only this comparison ties the assessment to the bytes that were read.
                if item["url"] != signal["url"] or item["content_sha256"] != digest:
                    errors.append(
                        f"signal {prefix}: evidence must cite the signal's own pinned page"
                    )
        if not valid_date(assessment["proposed_at"]):
            errors.append(
                f"signal {prefix}: assessment proposed_at must be an ISO date"
            )
        if assessment["proposer"] not in ASSESSMENT_PROPOSERS:
            errors.append(
                f"signal {prefix}: assessment proposer must be hn-signals or human"
            )


def validate_candidates(
    candidates_data: dict[str, Any],
    tax: Taxonomy,
    index: ProjectIndex,
    errors: list[str],
) -> set[str]:
    """Validate the provisional discovery queue against the curated catalog."""
    families, roles = tax.families, tax.roles
    repos, project_url_keys = index.repos, index.url_keys
    candidate_entries = candidates_data.get("candidates")
    if not isinstance(candidate_entries, list):
        errors.append("candidates.json: candidates must be a list")
        candidate_entries = []
    candidate_repos: set[str] = set()
    candidate_keys: set[str] = set()
    for candidate in candidate_entries:
        prefix = (
            (candidate.get("repo") or candidate.get("url") or "unknown")
            if isinstance(candidate, dict)
            else "unknown"
        )
        if not isinstance(candidate, dict) or (
            CANDIDATE_REQUIRED - set(candidate)
            or set(candidate) - CANDIDATE_REQUIRED - CANDIDATE_OPTIONAL
        ):
            errors.append(f"candidate {prefix}: fields do not match candidate schema")
            continue
        candidate_repo = candidate["repo"]
        repo_key = candidate_repo.lower() if isinstance(candidate_repo, str) else ""
        candidate_key = repo_key or canonical_url_key(candidate.get("url", ""))
        if candidate_key in candidate_keys:
            errors.append(f"candidate {prefix}: duplicate candidate identity")
        candidate_keys.add(candidate_key)
        if repo_key:
            if repo_key in candidate_repos or repo_key in repos:
                errors.append(
                    f"candidate {prefix}: duplicate or already curated repository"
                )
            candidate_repos.add(repo_key)
        elif candidate_key in project_url_keys:
            errors.append(f"candidate {prefix}: URL is already curated")
        if candidate["status"] != "provisional":
            errors.append(f"candidate {prefix}: status must be provisional")
        if (
            candidate_repo
            and candidate["url"] != f"https://github.com/{candidate_repo}"
        ):
            errors.append(
                f"candidate {prefix}: url must be the canonical GitHub repository URL"
            )
        if not candidate_repo and (
            not isinstance(candidate["url"], str)
            or not candidate["url"].startswith("https://")
        ):
            errors.append(
                f"candidate {prefix}: non-GitHub candidate requires an HTTPS URL"
            )
        family = candidate["proposed_system_family"]
        role = candidate["proposed_primary_role"]
        triage = candidate.get("triage")
        held_by = triage.get("held_by") if isinstance(triage, dict) else None
        if family is None and role is None:
            if not held_by:
                errors.append(
                    f"candidate {prefix}: family and role may only be null while "
                    "triage.held_by names the decision that holds the record"
                )
        elif family not in families or role not in roles or roles.get(role) != family:
            errors.append(
                f"candidate {prefix}: proposed family and role are incompatible"
            )
        if candidate["github_detected_license"] is not None and not isinstance(
            candidate["github_detected_license"], str
        ):
            errors.append(
                f"candidate {prefix}: detected license must be a string or null"
            )
        if (
            not is_number(candidate["classification_confidence"])
            or not 0 <= candidate["classification_confidence"] <= 1
        ):
            errors.append(
                f"candidate {prefix}: classification confidence must be between 0 and 1"
            )
        if candidate["stars"] is not None and (
            not isinstance(candidate["stars"], int) or candidate["stars"] < 0
        ):
            errors.append(
                f"candidate {prefix}: stars must be a non-negative integer or null"
            )
        if not isinstance(candidate["topics"], list) or any(
            not isinstance(topic, str) for topic in candidate["topics"]
        ):
            errors.append(f"candidate {prefix}: topics must be a list of strings")
        review_required = candidate["review_required"]
        if (
            not isinstance(review_required, list)
            or any(not isinstance(item, str) for item in review_required)
            or set(review_required)
            != {"licensing", "classification", "traits", "editorial_score"}
        ):
            errors.append(f"candidate {prefix}: review_required is incomplete")
        if not valid_date(candidate["discovered_at"]):
            errors.append(f"candidate {prefix}: discovered_at must be an ISO date")
        if "triage" in candidate:
            validate_triage(candidate["triage"], candidate_repo, prefix, tax, errors)
    return candidate_repos


def validate_license_review(
    license_review_data: dict[str, Any],
    projects_by_id: dict[str, Any],
    errors: list[str],
) -> None:
    """The license-review queue and the project review statuses must agree exactly."""
    review_entries = license_review_data.get("entries")
    if not isinstance(review_entries, list):
        errors.append("license-review.json: entries must be a list")
        review_entries = []
    review_ids = [
        item.get("project_id") for item in review_entries if isinstance(item, dict)
    ]
    if len(review_ids) != len(set(review_ids)):
        errors.append("license-review.json: project entries must be unique")
    review_required = {
        project_id
        for project_id, project in projects_by_id.items()
        if project.get("license_review_status") == "review_required"
    }
    if set(review_ids) != review_required:
        errors.append("license-review queue and project review statuses must match")
    for item in review_entries:
        if not isinstance(item, dict):
            errors.append("license-review.json: every entry must be an object")
            continue
        project = projects_by_id.get(str(item.get("project_id", "")))
        if item.get("status") != "open" or not valid_date(item.get("detected_at")):
            errors.append(
                f"license review {item.get('project_id', 'unknown')}: invalid status or detected_at"
            )
        if project and item.get("expected_licenses") != project.get("licenses"):
            errors.append(
                f"license review {item.get('project_id', 'unknown')}: expected licenses do not match project"
            )


def validate_exclusions(
    exclusions_data: dict[str, Any],
    repos: set[str],
    candidate_repos: set[str],
    errors: list[str],
) -> None:
    """A repository is curated, a candidate, or excluded - never two of those.

    Every exclusion carries two editorial dates. ``excluded_at`` records when the
    decision was first made and ``verified_at`` when a reviewer last checked the
    reason against current sources. Metadata refreshes leave both dates alone.
    """
    for item in exclusions_data.get("entries", []):
        prefix = (
            (item.get("name") or "unknown") if isinstance(item, dict) else "unknown"
        )
        if not isinstance(item, dict) or (
            EXCLUSION_REQUIRED - set(item)
            or set(item) - EXCLUSION_REQUIRED - EXCLUSION_OPTIONAL
        ):
            errors.append(f"exclusion {prefix}: fields do not match exclusion schema")
            continue
        if "url" in item and https_url_host(item["url"]) is None:
            errors.append(
                f"exclusion {prefix}: url must be an HTTPS URL on a public DNS host"
            )
        for field in ("excluded_at", "verified_at"):
            if not valid_date(item[field]):
                errors.append(f"exclusion {prefix}: {field} must be an ISO date")
        if (
            valid_date(item["excluded_at"])
            and valid_date(item["verified_at"])
            and item["verified_at"] < item["excluded_at"]
        ):
            errors.append(
                f"exclusion {prefix}: verified_at must not precede excluded_at"
            )
    excluded_repos = {
        item["repo"].lower()
        for item in exclusions_data.get("entries", [])
        if isinstance(item, dict) and isinstance(item.get("repo"), str)
    }
    if overlap := excluded_repos & repos:
        errors.append(
            f"repositories cannot be both included and excluded: {sorted(overlap)}"
        )
    if overlap := excluded_repos & candidate_repos:
        errors.append(
            f"repositories cannot be both candidates and excluded: {sorted(overlap)}"
        )


def validate_queue_envelopes(
    candidates_data: dict[str, Any],
    license_review_data: dict[str, Any],
    errors: list[str],
) -> None:
    for queue_name, document in (
        ("candidates.json", candidates_data),
        ("license-review.json", license_review_data),
    ):
        if document.get("version") != "1.0":
            errors.append(f"{queue_name}: unsupported version")
        if document.get("updated_at") is not None and not valid_date(
            document["updated_at"]
        ):
            errors.append(f"{queue_name}: updated_at must be null or an ISO date")


def validate_published_copies(root: Path, errors: list[str]) -> None:
    """web/ must be a byte-for-byte copy of the canonical directory/ files."""
    for name in PUBLISHED_DATA:
        if (root / "directory" / name).read_bytes() != (
            root / "web" / name
        ).read_bytes():
            errors.append(f"web/{name} is not synchronized with directory/{name}")


def validate_model_source_links(
    models: list[Any], source_models: list[Any], errors: list[str]
) -> None:
    """Check reviewed models against the snapshot they claim to come from (ADR 038)."""
    rows_by_source = {
        row.get("source_id"): row
        for row in source_models
        if isinstance(row, dict) and isinstance(row.get("source_id"), str)
    }
    source_by_row_id = {
        row.get("id"): source_id for source_id, row in rows_by_source.items()
    }
    row_by_id = {row.get("id"): row for row in source_models if isinstance(row, dict)}
    linked_by_source_id = {
        model.get("source_id"): model.get("id")
        for model in models
        if isinstance(model, dict) and isinstance(model.get("source_id"), str)
    }
    for model in models:
        if not isinstance(model, dict):
            continue
        source_id = model.get("source_id")
        prefix = f"model {model.get('id', 'unknown')}"
        if source_id is None:
            # ADR 038: a null-source record contains no models.dev data, so no
            # surface may attribute it to models.dev; a leftover pinned entry
            # from a hand repair (unlink, upstream deletion) is rejected here.
            evidence = model.get("evidence")
            if isinstance(evidence, list) and any(
                str(item.get("url", "")).startswith(MODELS_DEV_REPO)
                for item in evidence
                if isinstance(item, dict)
            ):
                errors.append(
                    f"{prefix}: a model without a models.dev source_id cannot cite "
                    "models.dev evidence"
                )
            # ADR 038: an id that matches a row already claimed by a different
            # linked record means two reviews point at one release; the row
            # a null-source record's id merely coincides with must still be
            # unclaimed, or it is not a link-pending state but a collision.
            row = row_by_id.get(model.get("id"))
            row_source_id = row.get("source_id") if isinstance(row, dict) else None
            other_model_id = (
                linked_by_source_id.get(row_source_id)
                if isinstance(row_source_id, str)
                else None
            )
            if other_model_id is not None:
                errors.append(
                    f"{prefix}: id matches models.dev row {row_source_id}, which "
                    f"{other_model_id} is already linked to (ADR 038)"
                )
            continue
        if not isinstance(source_id, str):
            continue
        if source_id not in rows_by_source:
            errors.append(
                f"{prefix}: source_id {source_id} is missing from the complete "
                "models.dev source snapshot; set it to null and re-attest the "
                "metadata if upstream removed the row"
            )
        colliding = source_by_row_id.get(model.get("id"))
        if colliding is not None and colliding != source_id:
            errors.append(
                f"{prefix}: id collides with models.dev row {colliding} while linked "
                f"to {source_id}; unlink to null, link to {colliding}, and exclude "
                f"{source_id} (ADR 038)"
            )


def model_link_pending(
    models: list[Any], candidates: list[Any]
) -> list[tuple[str, str]]:
    """Queued rows whose stable id matches a reviewed model that has no source_id yet."""
    waiting = {
        model.get("id")
        for model in models
        if isinstance(model, dict) and model.get("source_id") is None
    }
    return sorted(
        (candidate["id"], candidate["source_id"])
        for candidate in candidates
        if isinstance(candidate, dict)
        and candidate.get("id") in waiting
        and isinstance(candidate.get("source_id"), str)
    )


def load_all(directory: Path = DIRECTORY) -> dict[str, dict[str, Any]]:
    """Load every canonical document once, for the reporting path.

    `validate()` builds the same map and discarded it, so `main()` re-read thirteen
    files from disk and parsed models.json three times (CR-15).
    """
    return {name: load_document(directory, name) for name in CATALOG_DOCUMENTS}


def validate(root: Path = ROOT) -> list[str]:
    """Validate the canonical catalog, its review queues, and the published copies."""
    directory = root / "directory"
    catalog = {name: load_document(directory, name) for name in CATALOG_DOCUMENTS}

    errors: list[str] = []

    errors.extend(validate_discovery_sources(catalog["discovery-sources.json"]))
    if (root / "web" / "discovery-sources.json").exists():
        errors.append(
            "discovery-sources.json: operational discovery sources must not be published"
        )
    if (root / "web" / "model-candidates.json").exists():
        errors.append(
            "model-candidates.json: provisional model candidates must not be published"
        )
    if (root / "web" / "model-dispositions.json").exists():
        errors.append(
            "model-dispositions.json: model hold and exclusion decisions must not be published"
        )
    if (root / "web" / "hn-signals.json").exists():
        errors.append("hn-signals.json: attention-source signals must not be published")
    if (root / "web" / openrouter.LEADS_NAME).exists():
        errors.append(
            f"{openrouter.LEADS_NAME}: OpenRouter-derived model leads must not be published"
        )
    if (root / "web" / openrouter.DISPOSITIONS_NAME).exists():
        errors.append(
            f"{openrouter.DISPOSITIONS_NAME}: OpenRouter lead decisions must not be published"
        )

    tax = validate_taxonomy(catalog["taxonomy.json"], errors)

    index = validate_projects(catalog["projects.json"], tax, errors)
    if index is None:
        return [*errors, "projects.json: projects must be a list"]

    projects_by_id = validate_license_evidence(
        catalog["license-evidence.json"], index.projects, errors
    )
    specifications_value = validate_specifications(
        catalog["specifications.json"], tax, errors
    )
    inference_services_value = validate_inference_services(
        catalog["inference-services.json"], tax, errors
    )
    local_runtimes_value = validate_local_runtimes(
        catalog["local-runtimes.json"], tax, errors
    )
    models_value = validate_models(catalog["models.json"], tax, errors)
    source_models_value = validate_models_dev(catalog["models-dev.json"], tax, errors)
    validate_model_source_links(models_value, source_models_value, errors)
    if catalog["models.json"].get("source", {}).get("commit") != catalog[
        "models-dev.json"
    ].get("source", {}).get("commit"):
        errors.append(
            "models.json: source commit differs from the models-dev.json snapshot"
        )
    if catalog["model-candidates.json"].get("source") != catalog["models-dev.json"].get(
        "source"
    ):
        errors.append(
            "model-candidates.json: source snapshot differs from models-dev.json"
        )
    if catalog["model-candidates.json"].get("source_record_count") != catalog[
        "models-dev.json"
    ].get("source_record_count"):
        errors.append(
            "model-candidates.json: source_record_count differs from models-dev.json"
        )

    specification_ids = {
        item["id"]
        for item in specifications_value
        if isinstance(item, dict) and isinstance(item.get("id"), str)
    }
    packs_value = validate_packs(
        catalog["packs.json"], tax, specification_ids, index, errors
    )
    pack_repos = {
        item["repo"].lower()
        for item in packs_value
        if isinstance(item, dict) and isinstance(item.get("repo"), str)
    }
    # Robots validate before labs because a robot manufacturer is now a lab join
    # source and an admission basis (ADR 053): a lab's `systems` may list a robot
    # id, and a `reviewed_robot` lab must name a robot this catalog has reviewed.
    model_ids = {
        item["id"]
        for item in models_value
        if isinstance(item, dict) and isinstance(item.get("id"), str)
    }
    robots_value = validate_robots(
        catalog["robots.json"],
        tax,
        index,
        errors,
        model_ids=model_ids,
        pack_repos=pack_repos,
    )
    labs_value = validate_labs(
        catalog["labs.json"],
        tax,
        {
            "projects": index.projects,
            "models": models_value,
            "source_models": source_models_value,
            "services": inference_services_value,
            "runtimes": local_runtimes_value,
            "specifications": specifications_value,
            "packs": packs_value,
            "robots": robots_value,
        },
        index,
        robot_ids={item["id"] for item in robots_value if isinstance(item, dict)},
        errors=errors,
    )
    robot_repos = {
        item["repo"].lower()
        for item in robots_value
        if isinstance(item, dict) and isinstance(item.get("repo"), str)
    }

    validate_unique_record_ids(
        index.projects,
        specifications_value,
        inference_services_value,
        local_runtimes_value,
        models_value,
        errors,
        packs_value=packs_value,
        labs_value=labs_value,
        robots_value=robots_value,
    )

    candidate_repos = validate_candidates(
        catalog["candidates.json"], tax, index, errors
    )
    if overlap := candidate_repos & pack_repos:
        errors.append(
            f"repositories cannot be both candidates and packs: {sorted(overlap)}"
        )
    if overlap := candidate_repos & robot_repos:
        errors.append(
            f"repositories cannot be both candidates and robots: {sorted(overlap)}"
        )
    validate_hn_signals(catalog["hn-signals.json"], tax, errors)
    dispositioned_ids = validate_model_dispositions(
        catalog["model-dispositions.json"],
        models_value,
        source_models_value,
        errors,
    )
    validate_model_candidates(
        catalog["model-candidates.json"],
        models_value,
        source_models_value,
        tax,
        errors,
        dispositioned_ids,
    )
    openrouter_dispositioned, terms_reviewed = validate_openrouter_dispositions(
        catalog[openrouter.DISPOSITIONS_NAME], errors
    )
    validate_openrouter_leads(
        catalog[openrouter.LEADS_NAME],
        openrouter_dispositioned,
        terms_reviewed,
        errors,
    )
    validate_license_review(catalog["license-review.json"], projects_by_id, errors)
    validate_exclusions(
        catalog["exclusions.json"],
        index.repos | pack_repos | robot_repos,
        candidate_repos,
        errors,
    )
    validate_queue_envelopes(
        catalog["candidates.json"], catalog["license-review.json"], errors
    )
    validate_published_copies(root, errors)

    return errors


def catalog_counts(catalog: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """Every count docs/COVERAGE.md publishes, derived from one loaded catalog.

    CR-11. That document carried a dated snapshot paragraph whose numbers were
    transcribed by hand and recomputed by nobody, so a data batch moved the catalog and
    left the prose describing one that no longer existed. The snapshot now quotes a
    block this function renders, and a test compares the two.
    """
    projects = catalog["projects.json"]["projects"]
    models = catalog["models.json"]["models"]
    labs = catalog["labs.json"]["labs"]
    lab_names = {name for lab in labs for name in lab["catalog_names"]}
    families = sorted({project["system_family"] for project in projects})
    return {
        "systems": len(projects),
        "by_family": {
            family: sum(project["system_family"] == family for project in projects)
            for family in families
        },
        "active_choice": sum(
            project.get("status") not in {"archived", "superseded"}
            for project in projects
        ),
        "archived": sum(project.get("status") == "archived" for project in projects),
        "superseded": sum(
            project.get("status") == "superseded" for project in projects
        ),
        "specifications": len(catalog["specifications.json"]["specifications"]),
        "inference_services": len(catalog["inference-services.json"]["services"]),
        "local_runtimes": len(catalog["local-runtimes.json"]["runtimes"]),
        "model_releases": len(models),
        "models_dev_source_records": len(catalog["models-dev.json"]["models"]),
        "model_candidates": len(catalog["model-candidates.json"]["candidates"]),
        "packs": len(catalog["packs.json"]["packs"]),
        "labs": len(labs),
        "labs_covered_releases": sum(
            model["developer"] in lab_names for model in models
        ),
        "robots": len(catalog["robots.json"]["robots"]),
        "system_candidates": len(catalog["candidates.json"]["candidates"]),
        "exclusions": len(catalog["exclusions.json"]["entries"]),
    }


def counts_markdown(counts: dict[str, Any]) -> str:
    """Render catalog_counts() as the fenced block docs/COVERAGE.md quotes verbatim."""
    families = counts["by_family"]
    return "\n".join(
        [
            f"systems: {counts['systems']}",
            "  "
            + ", ".join(f"{family} {families[family]}" for family in sorted(families)),
            f"  active-choice {counts['active_choice']} "
            f"(archived {counts['archived']}, superseded {counts['superseded']})",
            f"specifications: {counts['specifications']}",
            f"inference_services: {counts['inference_services']}",
            f"local_runtimes: {counts['local_runtimes']}",
            f"model_releases: {counts['model_releases']}",
            f"models_dev_source_records: {counts['models_dev_source_records']}",
            f"model_candidates: {counts['model_candidates']}",
            f"system_candidates: {counts['system_candidates']}",
            f"exclusions: {counts['exclusions']}",
            f"packs: {counts['packs']}",
            f"labs: {counts['labs']} covering {counts['labs_covered_releases']} releases",
            f"robots: {counts['robots']}",
        ]
    )


def main(argv: list[str] | None = None) -> int:
    errors = validate()
    if errors:
        raise SystemExit("\n".join(errors))
    counts = catalog_counts(load_all())
    if "--counts" in (sys.argv[1:] if argv is None else argv):
        print(counts_markdown(counts))
        return 0
    families = counts["by_family"]
    print(
        f"validated {counts['systems']} projects with reviewed license evidence: "
        f"{families}; {counts['specifications']} unscored specifications; "
        f"{counts['inference_services']} scored inference services; "
        f"{counts['local_runtimes']} scored local runtimes; "
        f"{counts['model_releases']} scored model releases; "
        f"{counts['packs']} unscored agent packs; "
        f"{counts['labs']} unscored labs developing "
        f"{counts['labs_covered_releases']} of the reviewed model releases; "
        f"{counts['robots']} unscored robots; "
        f"{counts['models_dev_source_records']} attributed models.dev source records"
    )
    for model_id, source_id in model_link_pending(
        load("models.json")["models"], load("model-candidates.json")["candidates"]
    ):
        print(f"link pending: {model_id} <- {source_id}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
