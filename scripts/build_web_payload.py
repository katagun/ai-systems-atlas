#!/usr/bin/env python3
"""Generate the web application's data payloads from the published catalog.

The published files under web/ are an API with a compatibility promise.
These payloads are a projection of them shaped for how the page loads: a small
boot payload per collection, a lazily fetched search index, per-reviewed-record
detail files, and one shared imported-model detail payload. See
docs/adr/026-app-payloads-are-a-projection-of-the-published-endpoints.md.

``--counts`` reports the blocking boot payload's gzipped size per file, which is
the measurement docs/WEB.md's budget is written against. It is a report and
always exits 0: the budget's gate is the separate ``--check`` below.
"""

from __future__ import annotations

import gzip
import hashlib
import json
import re
import shutil
import subprocess
import sys
from collections import Counter
from itertools import pairwise, product
from pathlib import Path
from string import ascii_uppercase

if __package__:
    from .import_models_dev import stable_model_id
else:
    from import_models_dev import stable_model_id

ROOT = Path(__file__).resolve().parents[1]

# collection, published file, record key, record-reference kind
COLLECTIONS = (
    ("systems", "projects.json", "projects", "system"),
    ("inference", "inference-services.json", "services", "inference"),
    ("runtimes", "local-runtimes.json", "runtimes", "runtime"),
    ("specifications", "specifications.json", "specifications", "spec"),
    ("models", "models.json", "models", "model"),
    ("packs", "packs.json", "packs", "pack"),
    ("labs", "labs.json", "labs", "lab"),
    ("robots", "robots.json", "robots", "robot"),
)

# What a card, a filter, a sort, and the finder read before anything is clicked.
BOOT_FIELDS = {
    "systems": (
        "id",
        "name",
        "system_family",
        "primary_role",
        "secondary_roles",
        "score_profile",
        "stars",
        "status",
        "source_model",
        "licenses",
        "license_review_status",
        "description",
        "agent_relation",
        # Trait co-occurrence in Explore groups by reviewed provider relationship.
        "provider_relationship",
        "architectures",
        "repo",
        "url",
        "deployment",
        "agent_interfaces",
        "local_first",
        "superseded_by",
        # Card badges test these; see CARD_BADGES in web/app-core.js.
        "human_editable",
        "execution_boundaries",
        "agent_capabilities",
        "retrieval_modes",
    ),
    "inference": (
        "id",
        "name",
        "service_type",
        "operator",
        "url",
        "api_styles",
        "model_sources",
        "delivery_modes",
        "description",
        "score_profile",
        "terms",
    ),
    "runtimes": (
        "id",
        "name",
        "runtime_type",
        "maintainer",
        "repo",
        "url",
        "api_styles",
        "accelerators",
        "model_formats",
        "serving_modes",
        "deployment_surfaces",
        "licenses",
        "source_model",
        "stars",
        "description",
        "score_profile",
    ),
    "specifications": (
        "id",
        "name",
        "short_name",
        "specification_type",
        "scope",
        "status",
        "current_version",
        "repo",
        "url",
        "licenses",
        "description",
        "stewards",
        "related_specifications",
        "stars",
    ),
    # source_metadata is a nested block rather than a card field, and it is here
    # for the same reason the flat ones are: the card prints the family and the
    # modality route out of it, and the modality facet filters on
    # source_metadata.modalities. The complete block rides with the detail.
    # Keep the developer beside its namespace, then group classification
    # fields for gzip. Only one of the IDs is needed for most releases.
    "models": (
        "developer",
        "source_id",
        "id",
        "name",
        "description",
        "source_metadata",
        "model_type",
        "source_model",
        "licenses",
        "distribution_modes",
        "score_profile",
        "review_status",
    ),
    "packs": (
        "id",
        "name",
        "short_name",
        "steward",
        "repo",
        "url",
        "description",
        "pack_type",
        "hosts",
        "install_mechanism",
        "packaging_formats",
        "licenses",
        "status",
        "stars",
    ),
    # A lab card and every cross-link to a lab join through catalog_names and
    # systems (ADR 041), so both must be on the boot record; the join itself runs
    # in the browser over boot records the page already holds. A card also paints
    # its geography from boot, so research_locations rides with headquarters
    # (ADR 052) rather than waiting for the detail payload.
    "labs": (
        "id",
        "name",
        "url",
        "description",
        "lab_type",
        "headquarters",
        "research_locations",
        "parent_organization",
        "catalog_names",
        "systems",
        "admission_basis",
        "display_order",
    ),
    "robots": (
        "id",
        "name",
        "short_name",
        "manufacturer",
        "url",
        "description",
        "form_factor",
        "ai_basis",
        "availability",
        "status",
    ),
}

# List fields a card needs only part of, keyed by each item's status. Boot carries
# the listed keys of each item; detail carries the whole field, because the field
# is not in BOOT_FIELDS. ADR 042: a found statement's term, domains, determination,
# and scope paint and explain the flag emblem; the quote, link, hash, and dates
# live in the model's detail file, because boot is already over its size budget.
BOOT_ITEM_FIELDS = {
    "models": {
        "flags": {
            "statement_found": (
                "kind",
                "status",
                "tier_term",
                "domains",
                "determination",
                "scope",
            ),
            "no_statement_found": ("kind", "status"),
        },
    },
}


def project_boot_items(
    items: list[dict], keys_by_status: dict[str, tuple[str, ...]]
) -> list[dict]:
    """Each item cut to the keys boot keeps for its status; kind and status otherwise."""
    return [
        {
            key: item[key]
            for key in keys_by_status.get(item.get("status"), ("kind", "status"))
            if key in item
        }
        for item in items
    ]


# Exactly the fields each filter in web/app-core.js searches today. A system's
# `retrieval_modes` carries trait ids such as `semantic_vector`; the browser's
# tokenizer splits an underscore into a space, so the indexed words are the ones
# a reader types, and a trait hit weighs 3 rather than a name's 50.
SEARCH_FIELDS = {
    "systems": (
        "id",
        "name",
        "description",
        "repo",
        "url",
        "why_it_matters",
        "strengths",
        "weaknesses",
        "retrieval_modes",
    ),
    "inference": (
        "id",
        "name",
        "operator",
        "description",
        "service_boundary",
        "regional_controls",
        "retention_controls",
        "routing",
        "customization",
        "strengths",
        "tradeoffs",
    ),
    "runtimes": (
        "id",
        "name",
        "maintainer",
        "description",
        "runtime_boundary",
        "model_management",
        "hardware_requirements",
        "operational_controls",
        "strengths",
        "tradeoffs",
    ),
    "specifications": (
        "id",
        "name",
        "short_name",
        "description",
        "standardizes",
        "does_not_standardize",
        "repo",
        "stewards",
    ),
    "models": (
        "id",
        "source_id",
        "name",
        "developer",
        "description",
        "access_boundary",
        "strengths",
        "tradeoffs",
    ),
    "packs": (
        "id",
        "name",
        "short_name",
        "steward",
        "repo",
        "description",
        "installs",
    ),
    "labs": (
        "id",
        "name",
        "description",
        "organization_note",
        "catalog_names",
        "parent_organization",
    ),
    "robots": (
        "id",
        "name",
        "short_name",
        "manufacturer",
        "description",
        "named_models",
        "variants",
    ),
}

# Both card types use family, modalities and the release-date sort. Only
# imported cards show upstream license and open-weight claims at boot.
MODEL_SOURCE_CARD_METADATA = ("release_date", "family", "modalities")
IMPORTED_MODEL_CARD_METADATA = (
    *MODEL_SOURCE_CARD_METADATA,
    "reported_open_weights",
    "reported_license",
)

# Envelope keys the page reads: bootstrap() prints the newest of these as "Data updated".
ENVELOPE_KEYS = ("generated_at", "verified_at")


def load_catalog(root: Path) -> dict[str, dict]:
    """Read the published copies the payloads project from."""
    web = root / "web"
    catalog = {
        name: json.loads((web / name).read_text(encoding="utf-8"))
        for _, name, _, _ in COLLECTIONS
    }
    catalog["models-dev.json"] = json.loads(
        (web / "models-dev.json").read_text(encoding="utf-8")
    )
    return catalog


def _overlay_models(catalog: dict[str, dict]) -> tuple[list[dict], int]:
    """Overlay reviewed Atlas models on the complete attributed source snapshot.

    A linked record matches its row by source_id. A record reviewed before
    models.dev listed it has no source_id and matches by id (ADR 038), but
    only against a row no linked record has already claimed by source_id -
    the single pass below is the one place that distinction is made, so the
    combined list and the unmatched count can never drift apart.

    Returns the combined list and the count of null-source records left
    unmatched after the pass.
    """
    linked: dict[str, dict] = {}
    unlisted: dict[str, dict] = {}
    for record in catalog["models.json"]["models"]:
        reviewed = {**record, "review_status": "reviewed"}
        if record["source_id"] is None:
            unlisted[record["id"]] = reviewed
        else:
            linked[record["source_id"]] = reviewed
    source = catalog["models-dev.json"]
    commit = source["source"]["commit"]
    combined: list[dict] = []
    for source_record in source["models"]:
        source_id = source_record["source_id"]
        if source_id in linked:
            combined.append(linked.pop(source_id))
            continue
        if source_record["id"] in unlisted:
            combined.append(unlisted.pop(source_record["id"]))
            continue
        metadata = source_record["source_metadata"]
        combined.append(
            {
                "id": source_record["id"],
                "source_id": source_id,
                "name": metadata["name"],
                "developer": source_id.split("/", 1)[0],
                "description": metadata["description"]
                or "No description reported by models.dev.",
                "source_metadata": metadata,
                "review_status": "imported",
                "source_url": f"https://github.com/anomalyco/models.dev/blob/{commit}/models/{source_id}.toml",
            }
        )
    combined.extend(linked.values())
    combined.extend(unlisted.values())
    return combined, len(unlisted)


def model_records(catalog: dict[str, dict]) -> list[dict]:
    """Overlay reviewed Atlas models on the complete attributed source snapshot."""
    records, _ = _overlay_models(catalog)
    return records


def unlisted_model_count(catalog: dict[str, dict]) -> int:
    """Reviewed models that no models.dev row stands behind yet."""
    _, count = _overlay_models(catalog)
    return count


def searchable_text(value) -> str:
    """Flatten a field the way the browser's filters do before matching."""
    if value is None:
        return ""
    if isinstance(value, list):
        return " ".join(searchable_text(item) for item in value)
    if isinstance(value, dict):
        # A robot's named_models entries carry role notes, kinds, and labels
        # beside the model name; only the name is meant to be findable, so a
        # dict is reduced to it rather than stringified whole.
        return searchable_text(value.get("name"))
    return str(value)


SEARCH_ORDER = {"models": "model_order", "systems": "system_order", "labs": "lab_order"}


def search_entry(collection: str, record: dict) -> str:
    """Reuse the ordered scalar prefix already on each card.

    A leading tab names card fields up to the next tab. The suffix is
    ordinary indexed text. Search loads the reviewed descriptions alongside
    the index. Imported descriptions live in a detail-only file, so they
    still need to travel with the index.
    """
    fields = SEARCH_FIELDS[collection]
    if collection == "labs":
        # The lab card also holds the two fields after organization_note.
        # The positional decoder appends them after expanding the note.
        fields = fields[: fields.index("organization_note") + 1]
    shared = []
    for field in fields:
        if field not in BOOT_FIELDS[collection] or (
            collection == "models"
            and field == "description"
            and record["review_status"] == "imported"
        ):
            break
        if not isinstance(record.get(field), (str, type(None))):
            break
        shared.append(field)
    suffix = " ".join(
        searchable_text(record.get(field)) for field in fields[len(shared) :]
    ).lower()
    return f"\t{' '.join(shared)}\t{suffix}" if shared else suffix


def search_index(collection: str, records: list[dict]) -> dict:
    """Share common words beyond gzip's 32 KiB sliding window.

    Entries are lowercase, so a capital always starts a word code. The
    decoder restores a single space between any ASCII letter and a code.
    The smaller indexes save little or nothing after shipping a dictionary.
    """
    entries = {row["id"]: search_entry(collection, row) for row in records}
    if collection not in {"models", "systems", "inference", "labs", "runtimes"}:
        return entries

    pattern = re.compile("[a-z]+" if collection == "systems" else "[a-z]{2,}")
    counts = Counter(
        word for text in entries.values() for word in pattern.findall(text)
    )
    # Gzip already compresses repeated phrases. Favor words that appear in
    # many distinct pairs in the prose, excluding the shared card field names.
    pairs = {
        pair
        for text in entries.values()
        for pair in pairwise(pattern.findall(text.rsplit("\t", 1)[-1]))
    }
    neighbors = Counter(word for pair in pairs for word in pair)
    # Table position gives the code (A ... Z, Aa ... Zz, Aaa ... Zzz).
    # Stop at three letters so rare words cannot grow the table indefinitely.
    codes = (
        "".join(chars).capitalize()
        for width in (1, 2, 3)
        for chars in product(ascii_uppercase, repeat=width)
    )
    min_count = 2 if collection in {"models", "systems"} else 4
    words = [word for word, count in counts.items() if count >= min_count]
    words.sort(key=lambda word: -neighbors[word])  # First occurrence breaks ties.
    # Longer codes only replace words they shorten. Group prefixes for gzip.
    short_codes = len(ascii_uppercase) + len(ascii_uppercase) ** 2
    words[short_codes:] = sorted(w for w in words[short_codes:] if len(w) > 3)
    encode = dict(zip(words, codes, strict=False))

    def pack(text: str) -> str:
        coded = pattern.sub(lambda m: encode.get(m[0], m[0]), text)
        coded = re.sub(r"([a-zA-Z]) (?=[A-Z])", r"\1", coded)
        # Also imply a space after common punctuation. Escape adjacent codes
        # (as in a domain name) and literal tildes before dropping spaces.
        coded = re.sub(r"([.,:;)])(?=[A-Z~])", r"\1~", coded)
        return re.sub(r"([.,:;)]) (?=[A-Z])", r"\1", coded)

    return {
        "punctuationSpaces": True,
        "words": " ".join(encode),
        "runs": {k: pack(v) for k, v in entries.items()},
    }


RECENT_LIMIT = 3


def recent_record_ids(records: list[dict], limit: int = RECENT_LIMIT) -> list[str]:
    """The ids of the records reviewed most recently, ties broken by name.

    A tile shows these as marks (Phase 2 spec, section 3). A review date is
    not a ranking, so the rule never touches a score. Records without
    ``verified_at`` are left out.
    """
    dated = [record for record in records if record.get("verified_at")]
    by_name = sorted(dated, key=lambda record: record["name"])
    newest_first = sorted(
        by_name, key=lambda record: record["verified_at"], reverse=True
    )
    return [record["id"] for record in newest_first[:limit]]


def review_date_index(
    records: list[dict], *, active_only: bool = False
) -> dict[str, str]:
    """Review dates for the systems list.

    The boot record does not carry ``verified_at``. The systems list orders
    active records by it without loading every detail file.
    """
    return {
        record["id"]: record["verified_at"]
        for record in records
        if record.get("verified_at")
        and (not active_only or record.get("status") == "active")
    }


def dumps(payload) -> str:
    """Payloads are machine-read, so they are written minified with a trailing newline."""
    return json.dumps(payload, separators=(",", ":"), sort_keys=False) + "\n"


MODEL_TABLE_FIELDS = {
    # Group the initial cards' descriptions so gzip can share disclosures.
    "description",
    "source_metadata.modalities",
    "source_metadata.reported_license",
    "source_metadata.reported_open_weights",
    "model_type",
    "source_model",
    "licenses",
    "distribution_modes",
    "score_profile",
    "review_status",
    "flags",
    "license_review_status",
}


def _model_id_prefix(row: dict) -> str | None:
    """For standalone reviews, reuse an exact ASCII name slug at the end of the ID."""
    name = row.get("name")
    if row["source_id"] is not None or not name or not name.isascii():
        return None
    if not re.search(r"[A-Za-z0-9]", name):
        return None
    suffix = stable_model_id(name).removeprefix("model-")
    prefix = row["id"].removesuffix(f"-{suffix}")
    if prefix != row["id"] and re.fullmatch(r"model-[a-z0-9]+(?:-[a-z0-9]+)*", prefix):
        return prefix
    return None


def _model_source_prefix(row: dict) -> str | None:
    """Only drop a source suffix we can restore verbatim, punctuation included."""
    name = row.get("name")
    if not name or not name.isascii():
        return None
    provider, _, suffix = row["source_id"].partition("/")
    if re.fullmatch(r"[a-z0-9-]+", provider) and suffix == name.lower().replace(
        " ", "-"
    ):
        return provider
    return None


def pack_model_payload(payload: dict) -> dict:
    """Share field lists and repeated card values without changing row order.

    AppCore.decodeModelPayload can reproduce the importer slug for ASCII
    source IDs or reuse the name suffix of a standalone ID. Keep explicit
    IDs for mapped exceptions and names that cannot round-trip exactly.
    """
    layouts: dict[tuple[str, ...], int] = {}
    tables: dict[str, list] = {}
    codes: dict[tuple[str, str], int] = {}

    def encode(field, value):
        if field not in MODEL_TABLE_FIELDS:
            return value
        # Lists and objects are common here. Preserve order and distinguish
        # an explicit null from a field absent from the row's layout.
        key = (field, dumps(value))
        if key not in codes:
            table = tables.setdefault(field, [])
            codes[key] = len(table)
            table.append(value)
        return codes[key]

    rows = []
    for row in payload["models"]:
        source_id = row["source_id"]
        derive_id = (
            source_id
            and source_id.isascii()
            and row["id"] == stable_model_id(source_id)
        )
        card = {}
        for key, value in row.items():
            if key == "source_metadata" and value:
                card.update({f"source_metadata.{k}": v for k, v in value.items()})
            elif (
                key == "source_id"
                and derive_id
                and (prefix := _model_source_prefix(row))
            ):
                card["source_prefix"] = prefix
            elif key == "id" and (prefix := _model_id_prefix(row)):
                card["id_prefix"] = prefix
            elif key != "id" or not derive_id:
                card[key] = value
        fields = tuple(card)
        index = layouts.setdefault(fields, len(layouts))
        rows.append([index, *(encode(key, card[key]) for key in fields)])
    return {
        **payload,
        "model_fields": list(layouts),
        "model_values": tables,
        "models": rows,
    }


def _group_models(models: list[dict]) -> list[dict]:
    """Keep related cards and review prose close in gzip's sliding window."""
    # Equal names must retain their relative order, even across developers.
    # Use the first occurrence to place the whole tie in a single group.
    first = {}
    for row in models:
        first.setdefault(row["name"], row)
    groups: dict[str, list[dict]] = {}
    for row in sorted(models, key=lambda item: first[item["name"]]["id"]):
        developer = first[row["name"]]["developer"]
        groups.setdefault(developer, []).append(row)

    def first_review(group: list[dict]) -> str:
        # Group imports (no verification date) together, then review batches.
        return min(row.get("verified_at", "") for row in group)

    return [row for group in sorted(groups.values(), key=first_review) for row in group]


def build_payloads(catalog: dict[str, dict]) -> dict[str, str]:
    payloads: dict[str, str] = {}
    model_source_details: dict[str, dict] = {}
    overlaid_models, unlisted_count = _overlay_models(catalog)
    # Derive views and live joins from the same order.
    overlaid_models = _group_models(overlaid_models)
    for collection, name, key, kind in COLLECTIONS:
        document = catalog[name]
        records = overlaid_models if collection == "models" else document[key]
        boot_fields = BOOT_FIELDS[collection]

        entries = []
        for record in records:
            entry = {field: record[field] for field in boot_fields if field in record}
            for field, keys_by_status in BOOT_ITEM_FIELDS.get(collection, {}).items():
                if field in record:
                    entry[field] = project_boot_items(record[field], keys_by_status)
            if collection == "models":
                if record.get("license_review_status") == "declared":
                    entry["license_review_status"] = "declared"
                # Every model row, reviewed or imported, boots with only the card
                # metadata; the full models.dev block (capabilities, limits, links,
                # weights) arrives with the record's detail.
                card_fields = (
                    IMPORTED_MODEL_CARD_METADATA
                    if record["review_status"] == "imported"
                    else MODEL_SOURCE_CARD_METADATA
                )
                entry["source_metadata"] = {
                    field: record["source_metadata"][field] for field in card_fields
                }
            if collection == "models" and record.get("review_status") == "imported":
                entry.pop("description", None)
                model_source_details[record["id"]] = {
                    "description": record["description"],
                    "source_metadata": record["source_metadata"],
                    "source_url": record["source_url"],
                }
            if "score" in record:
                entry["score"] = {"overall": record["score"]["overall"]}
            entries.append(entry)

        envelope = {
            envelope_key: document[envelope_key]
            for envelope_key in ENVELOPE_KEYS
            if envelope_key in document
        }
        envelope["recent"] = recent_record_ids(document[key])
        if collection == "systems":
            active = [record for record in records if record.get("status") == "active"]
            envelope["recent"] = recent_record_ids(active)
            dates = sorted(
                record["verified_at"] for record in active if record.get("verified_at")
            )
            envelope["active_review_dates"] = {
                "first": dates[0] if dates else None,
                "last": dates[-1] if dates else None,
                "missing": len(active) - len(dates),
            }
        if collection == "systems":
            envelope["review_dates"] = review_date_index(records, active_only=True)
        if collection == "models":
            envelope.update(
                {
                    "source_updated_at": catalog["models-dev.json"]["updated_at"],
                    "source_record_count": catalog["models-dev.json"][
                        "source_record_count"
                    ],
                    "reviewed_count": len(document[key]),
                    "unlisted_reviewed_count": unlisted_count,
                }
            )
        index = search_index(collection, records)
        if collection in SEARCH_ORDER:
            # Search can reuse the IDs in the card request. Reject a
            # mismatched pair of cached files even if the row counts agree.
            order = hashlib.sha256(dumps(list(index["runs"])).encode()).hexdigest()
            field = SEARCH_ORDER[collection]
            envelope[field] = index[field] = order
            index["runs"] = list(index["runs"].values())
        payloads[f"app/{collection}.json"] = dumps({**envelope, collection: entries})
        payloads[f"app/search/{collection}.json"] = dumps(index)

        for record, entry in zip(records, entries, strict=True):
            if collection == "models" and record.get("review_status") == "imported":
                continue
            detail = {
                field: value
                for field, value in record.items()
                if field not in boot_fields
            }
            if "score" in record:
                detail["score"] = record["score"]
            if collection == "models":
                detail["source_metadata"] = record["source_metadata"]
                if "license_review_status" in entry:
                    detail.pop("license_review_status")
            payloads[f"app/detail/{kind}/{record['id']}.json"] = dumps(detail)
    payloads["app/model-source-details.json"] = dumps(model_source_details)
    payloads.update(view_payloads(payloads))
    # The view builder uses the browser's sort rules to decide which card
    # descriptions are deferred. Keep a single copy of each in the app.
    deferred = json.loads(payloads["app/views/model-descriptions.json"])
    models = json.loads(payloads["app/models.json"])
    for entry in models["models"]:
        if entry["id"] in deferred:
            del entry["description"]
    payloads["app/models.json"] = dumps(pack_model_payload(models))
    return payloads


def view_payloads(payloads: dict[str, str]) -> dict[str, str]:
    """Use the browser's own join, count, and sort rules at generation time."""
    data = {key: json.loads(payloads[f"app/{key}.json"]) for key, *_ in COLLECTIONS}
    inputs = {
        key: json.loads((ROOT / "web" / f"{key}.json").read_text(encoding="utf-8"))
        for key in ("logos", "taxonomy")
    }
    result = subprocess.run(
        ["node", str(ROOT / "scripts/build_views.mjs")],
        input=dumps({"data": data, **inputs}),
        text=True,
        encoding="utf-8",
        stdout=subprocess.PIPE,
        check=True,
    )
    return {
        f"app/views/{name}.json": dumps(value)
        for name, value in json.loads(result.stdout).items()
    }


# The homepage loads only its summary. Include the optional marks as well so
# changes to the logo set cannot inflate the first visit unnoticed.
BOOT_PAYLOADS = ("app/views/home.json", "app/views/home-marks.json")
BOOT_BUDGET_KB = 10


def boot_payload_counts(web: Path) -> list[tuple[str, int]]:
    """Each blocking boot payload's gzipped size in bytes, largest first.

    Read from disk rather than from a running server, so the number needs no
    port, no background process, and no sleep. gzip level 9 matches the
    measurement docs/WEB.md documents, and the served bytes are gzipped the same
    way by every host the site is deployed to.
    """
    sizes: list[tuple[str, int]] = []
    for path in BOOT_PAYLOADS:
        target = web / path
        if not target.exists():
            continue
        sizes.append((path, len(gzip.compress(target.read_bytes(), 9))))
    return sorted(sizes, key=lambda entry: entry[1], reverse=True)


def render_boot_counts(sizes: list[tuple[str, int]]) -> str:
    """Format the boot-payload measurement as a report."""
    total = sum(size for _, size in sizes)
    lines = [f"blocking boot payload: {total / 1024:.1f} KB gzipped"]
    for path, size in sizes:
        lines.append(f"  {size / 1024:>6.1f} KB  web/{path}")
    verdict = "over" if total / 1024 > BOOT_BUDGET_KB else "within"
    lines.append(
        f"budget: {BOOT_BUDGET_KB} KB — {verdict} by {abs(total / 1024 - BOOT_BUDGET_KB):.1f} KB"
    )
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    payloads = build_payloads(load_catalog(ROOT))
    web = ROOT / "web"
    if "--counts" in argv:
        print(render_boot_counts(boot_payload_counts(web)))
        return 0
    if "--check" in argv:
        problems = [
            f"web/{path} is missing or stale"
            for path, content in payloads.items()
            if not (web / path).exists()
            or (web / path).read_text(encoding="utf-8") != content
        ]
        app_dir = web / "app"
        if app_dir.exists():
            committed = {
                str(path.relative_to(web))
                for path in app_dir.rglob("*")
                if path.is_file()
            }
            problems += [
                f"web/{path} is not produced by the catalog"
                for path in sorted(committed - set(payloads))
            ]
        counts = boot_payload_counts(web)
        if sum(size for _, size in counts) > BOOT_BUDGET_KB * 1024:
            print(render_boot_counts(counts), file=sys.stderr)
            return 1
        if problems:
            print(
                "\n".join(
                    problems[:20]
                    + (
                        [f"… and {len(problems) - 20} more"]
                        if len(problems) > 20
                        else []
                    )
                ),
                file=sys.stderr,
            )
            print(
                "Run `uv run python scripts/build_web_payload.py` and commit the result.",
                file=sys.stderr,
            )
            return 1
        print(f"{len(payloads)} app payload files are up to date.")
        return 0
    shutil.rmtree(web / "app", ignore_errors=True)
    for path, content in payloads.items():
        target = web / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")
    print(f"wrote {len(payloads)} app payload files under web/app/")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
