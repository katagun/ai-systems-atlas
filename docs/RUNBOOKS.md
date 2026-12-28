# Runbooks

Step-by-step procedures for reviewing queues and running the scheduled routines. Policy,
verification, refresh, evidence-link, and repository rules live in
[`OPERATIONS.md`](OPERATIONS.md); this document is the "how", and where the two touch the
policy document governs.

## Autonomous editorial review

Apply [ADR 058](adr/058-autonomous-catalog-review.md) to every new or revised
editorial decision in every collection, including removals, exclusions,
dispositions and drift resolutions. Finish the review without requesting an owner sample,
confirmation, or feedback.

1. Establish the record boundary and decision from the collection's required sources.
   Read primary evidence directly. Retain all scope, two-fetch, pin, terms, and
   licensing requirements. Treat discovery results and earlier conclusions as leads.
2. Reopen the evidence and try to reject **each** decision. Independently derive
   the identity, eligibility, classification, terms and dates. Check related records
   for duplicates or mistaken joins. Recompute any score against its profile.
   Check claims, flags and quoted statements against their actual scope.
3. Compare that result with the draft. Correct discrepancies and repeat the affected
   review. If evidence still falls short, leave the item queued or held, explain the
   gap and what would resolve it, and continue with the others. Preserve existing
   reviewed records and unresolved incidents.
4. Use this disclosure in the `description` of every new or re-reviewed record
   and in the `reason` of exclusions and dispositions.

   > Reviewed and double-checked by automation under ADR 058. Verify against the cited evidence.

   Preserve earlier attribution on unchanged records. Link the review report
   in the pull request and summarize the results, corrections and holds.
5. Regenerate published data with `uv run python scripts/regenerate.py`. Run the
   [local checks](OPERATIONS.md#pre-commit) and the [browser checks](WEB.md)
   for published changes. Fix failures and rerun the affected checks. Merge only
   after CI passes on the reviewed commit.

These steps govern editorial review. Scheduled triage, signal assessment, metadata
refresh and drift detection keep their narrower write permissions.

### Record and verify the second pass

With the catalog changes in place, choose a new batch name. This example uses
`december-releases`.

```bash
uv run python scripts/check_catalog_review.py --base origin/main --init december-releases
```

This seeds `reviews/catalog/december-releases.json` from the changed records.
Check the IDs against the diff. For each entry, write a `challenge` giving the
strongest specific reason to reject the decision and an `outcome` naming the
evidence that resolves it and explaining what you confirmed or changed.
For example, a model could share a checkpoint with a cheaper endpoint. Check
the developer's version history and any mapping between the two IDs before
deciding whether a distinct release exists. A passing validator cannot answer
that question.

Verify the completed report against the same base. Commit it with the catalog
changes and keep it out of the published data.

```bash
uv run python scripts/check_catalog_review.py --base origin/main
```

The pull request check compares the report with the catalog diff, including
exclusions, dispositions, changes to reviewed license evidence and license
incident resolutions. Each digest covers the record before and after the change.
If the draft changes, rerun `--init` with the same batch name, repeat the affected
reviews and complete the cleared entries. Keep merged reports unchanged.
Routine proposals, new alerts and scheduled live metadata refreshes require no
report. Linking a reviewed model to a new source row changes its evidence and
requires review.

## Review a candidate

For one record in `directory/candidates.json`:

1. Inspect authoritative license or terms sources and their component scope.
2. Classify `source_model` and record every material license; restricted, mixed, and proprietary systems remain eligible.
3. Read official documentation and enough implementation or product behavior to establish the operational outcome.
4. Follow `CURATION.md` to create the full project and evidence records.
5. Remove the candidate only in the same change that records its disposition.
6. Synchronize, validate, test, and exercise the UI.

Derive the classification and score from the evidence, then [double-check the decision](#autonomous-editorial-review) before promotion.

Provider traits are reviewed during the same workflow. Leave both fields absent when support evidence has not been checked; do not infer provider agnosticism from a plugin interface or community adapter.

`scripts/promote_system_candidate.py` scaffolds and guards steps 4-6 above. `init <repo-or-url> --output <path>` writes an incomplete review draft, prefilling only identity and automation-owned GitHub facts plus a `license-evidence.json` item built from the candidate's pinned `LICENSE` git blob — never the proposed family or role. `check <draft>` runs the full preflight against the current catalog and reports without writing. `apply <draft>` re-runs that preflight, then atomically writes the completed project into `projects.json`, its evidence into `license-evidence.json`, and removes the one candidate from `candidates.json`, rolling every file back if any write fails.

## Review a triage batch

`scripts/run_candidate_triage.py finish` commits proposed `triage` blocks to the
`triage/pending` branch in an isolated worktree; it never pushes and never touches `main`
or `origin`. To review a run:

1. See what it proposed: `git log --oneline main..triage/pending` and
   `git diff main..triage/pending -- directory/candidates.json`.
2. Treat every proposal as evidence, never a conclusion. Check the sources a `triage`
   block cites — the pinned `evidence` items and the quoted `finding` — not the `verdict`
   it reached. See [ADR 024](adr/024-candidate-triage-proposals-are-unaccepted-evidence.md).
3. Re-verify the pinned evidence with
   `uv run python scripts/build_candidate_evidence.py --recheck`. It re-fetches each
   citation and fails, naming it, when the URL it cites or the hash it recorded no longer
   matches the document. Run it from a checkout that actually holds the blocks — the run's
   worktree, or `triage/pending` checked out — because `main` holds none and the command
   exits 0 having verified nothing. It re-checks the blocks that differ from
   `origin/main` — the ones this run introduced or changed — and reports how many
   citations it examined, so a run that verified nothing cannot read as a run that
   verified everything. A block already on `origin/main` describes a document as it
   stood when the proposal was filed, and re-verifying those would turn ordinary upstream
   drift into a failure no run can clear. Scoping is deliberately not based on
   `proposed_at`: that field is written by the agent being checked, so a back-dated
   block could have skipped verification entirely. To check an older citation, open its
   `immutable_url`, which addresses a blob SHA and cannot change under it.
   Pass `--baseline-ref` to compare against something other than `origin/main`.
4. Check that each finding says what its documents say with
   `uv run python scripts/check_finding_support.py`. `--recheck` proves a cited document
   is real; it cannot show that the finding quotes it faithfully, and a quote nobody
   wrote passes every hash check. The script is read-only and works in two layers.
   Quotes are checked in code: every quoted span of twelve characters or more must
   appear verbatim in one of the block's pinned documents, after folding typography
   (curly quotes, dashes, Markdown emphasis, whitespace, a comma tucked inside the
   closing quote) and honouring `...` elisions. A miss is a fact, printed as
   `QUOTE NOT IN SOURCE`; `--strict` exits 1 on one. Claims are judged by TypeSafe's
   System One API when `TYPESAFE_API_KEY` exists (see "Pre-ranking the queue" for the key
   and what leaves the machine — here, the pinned documents and the finding). Each
   sentence is one question over the documents with four answers, and sentences about
   the review itself are never sent. Flags at confidence 0.6 or above are listed,
   strongest first; `--min-confidence 0` lists them all. `--quotes-only` skips this
   layer, and any failure in it leaves the quote report standing.

   Two things are reported rather than judged. A web page that no longer hashes to its
   pin cannot convict a quote or a claim written about the page as it was, so both are
   skipped for it. A git blob that does not hash to its recorded `content_sha256` is
   printed as `RECORD INCONSISTENT`, because a blob cannot change: the record pins a blob
   and a digest that describe different bytes, and the blob is still what gets checked.

   Measured on 2026-09-20 against the 45 findings then queued: 161 quotes, one not in
   its source (a heading and its body fused into one "quote" with an invented colon), one
   inconsistent record, and one listed claim, which rested on a page the block never
   pinned. With one fabricated sentence appended to each of 41 findings, the claim layer
   flagged 40 and listed 39. Those fabrications were blatant by construction and written
   by the tool's author, so read the 39 as a ceiling: a subtle distortion will score
   lower. A listed flag is a place to look, never a conclusion.

The unattended `finish` path validates the queue before any re-fetch and invokes the
rechecker with `--unattended`. That mode accepts only GitHub LICENSE and README blobs
whose request paths are derived from the unchanged candidate repository; it rejects
generic `web` evidence before network I/O. Direct rechecks outside the routine support
existing non-GitHub evidence, but require public DNS-backed HTTPS on port 443, keep every
redirect on the original host, reject non-public or multicast resolved addresses, pin the
TLS connection to a validated numeric address while retaining hostname verification, and
cap bodies at 2 MiB. The unattended path also permits each LICENSE and README label at
most once before making any request.

Then, per candidate:

- **Accepting `out_of_scope`:** follow `CURATION.md` — write the exclusion, with today's
  date as both `excluded_at` and `verified_at`, and remove the candidate in the same change. The `triage` block is removed with the candidate; nothing
  separate needs deleting.
- **Accepting `held`:** keep the candidate, keep its `triage.held_by`, and record the
  decision in `BACKLOG.md` so the open question stays visible outside the queue.
- **Accepting `review_ready`:** follow "Review a candidate" above, using the block's
  `finding` as research to check against its cited sources, not as a pre-made editorial
  conclusion to copy in.
- **Rejecting a proposal:** *edit* its `triage` block in `directory/candidates.json` to
  record your disposition — do not delete it. The routine never overwrites a block that is
  already there, so an edited block stays exactly as you left it. A deleted one does not:
  the candidate is untriaged again, and the next `prepare` carries the old block back from
  `triage/pending`, because the queue on that branch still has it and the harness cannot
  tell a deleted block from one that was never merged. Keeping the block, with
  your correction in it, is what makes a rejection durable. If the proposal is worthless
  rather than wrong, resolve the candidate instead: exclude it, or promote it.

`finish` refuses to commit a run that wrote anything but the two changes the routine is
allowed to make: adding a `triage` block to a candidate that had none, and nulling
`proposed_system_family` and `proposed_primary_role` on a candidate whose new block names
the decision holding it. Changes to any other candidate field or queue membership belong in the
separate editorial review. An out-of-scope change aborts the run and names the
candidate and field.

`prepare` resolves `origin/main` to a commit SHA when it builds the worktree and records
it in `.candidate-evidence/base-ref.json` under the primary checkout (`ROOT`), not the
worktree — still covered by `.gitignore`, so it never reaches a commit. `finish` reads
that file and uses the pinned SHA everywhere it would otherwise compare against
`origin/main`: the head-moved check, the committed-diff blast-radius check, and the `git
show <base>:directory/candidates.json` field-guard baseline all run against the exact
tree `prepare` handed the model, not whatever `origin/main` has become since. This matters
because `main` moves several times a day in this repository; without pinning, any commit
landing between `prepare` and `finish` made the blast-radius guard blame the run for files
it never touched. When no SHA was recorded — an older worktree, or a record that failed
the checks below — `finish` falls back to `origin/main` exactly as it always has. A
recorded value that is not exactly a 40-hex commit SHA, or that lives behind a symlink
instead of a plain file, is treated the same as no record at all rather than trusted. This
machinery is shared with `run_hn_signals.py` through `scripts/routine_guards.py`; see
"Running the loop locally" below for that routine's additional `--from-ref` option, which
candidate triage has no equivalent need for and does not implement.

The harness authenticates with `GITHUB_TOKEN` when it is set and otherwise falls back to
`gh auth token`, so a scheduled run needs no secret stored anywhere. With neither, GitHub
allows 60 anonymous requests an hour against the roughly 80 a default `--limit 40` run
issues, and the run fails on the rate limit before any judgment happens.

To schedule the routine, install its prompt from the checkout it should run in — one
whose scripts track `origin/main`, such as the attention-source sweep worktree, which
rebases onto `origin/main` before every sweep:

```bash
uv run python scripts/run_candidate_triage.py install-prompt
```

That writes `docs/routines/candidate-triage.md` to
`~/.claude/scheduled-tasks/candidate-triage/SKILL.md` with `{{ATLAS_CHECKOUT}}` filled in
with that checkout's path. A scheduled run starts in no particular directory, so the prompt
has to name one, and a machine path cannot be reviewed into the repository. `prepare`
renders the reviewed prompt for its own checkout before comparing, so the placeholder is the
only difference the drift check allows, and the installed prompt can only name the checkout
doing the checking. Then register a `candidate-triage` scheduled task for Tuesday morning
local time in the desktop app. A `SKILL.md` file alone is not a registered routine and never
runs; if registering rewrites the file, run `install-prompt` again afterwards, and again
after every change to the repository prompt. Scheduled tasks only run while the desktop app
is open; a missed run catches
up the next time the app launches, so a run is not guaranteed at the exact scheduled time.

## Review a signal batch

`scripts/run_hn_signals.py finish` commits proposed `assessment` blocks to the
`hn-signals/pending` branch in an isolated worktree; it never pushes and never touches
`main` or `origin`. To review a run:

1. See what it proposed: `git log --oneline main..hn-signals/pending` and
   `git diff main..hn-signals/pending -- directory/hn-signals.json`.
2. Treat every assessment as evidence, never a conclusion. Check the sources an
   `assessment` block cites — the pinned `evidence` items and the quoted `finding` — not
   the `verdict` it reached. See
   [ADR 028](adr/028-attention-sources-are-pointers-not-claims.md).
3. Re-verify a signal's digest with
   `uv run python scripts/verify_signal_pages.py --recheck`. It re-fetches only the
   signals whose `assessment` this run introduced or changed — found by diffing the
   queue against a baseline, `origin/main` by default — and fails, naming it, when a
   cited page's current content no longer hashes to the recorded `content_sha256`. That
   catches a vendor page that changed underneath the very assessment citing it. A signal
   that already carried its assessment on the baseline, or one that carries no
   assessment at all, is not re-fetched: an already-baselined citation was verified when
   it was introduced, and an unassessed signal stakes no citation this run needs the page
   to still support. Vendor pages drift constantly — timestamps, view counts, rotating
   content — so re-checking every readable signal on every run meant a handful of
   unrelated drifting pages could discard a whole day's worth of otherwise-verifiable
   assessments. Scoping is deliberately not based on `proposed_at` or `proposer`: both
   are written by the agent being checked, so either could let a back-dated or
   relabelled assessment exempt itself from verification. Pass `--base-ref` to compare
   against something other than `origin/main` — `finish` always passes the exact SHA
   `prepare` recorded (see "Running the loop locally" below), so a direct recheck
   against a checkout built with `--from-ref` should do the same. Validation is what
   stops a fabricated citation from pointing anywhere but the signal's own page: an
   assessment may cite only its own signal's pinned page, and an `evidence` entry whose
   `url` or `content_sha256` differs from the signal's is rejected. Together they mean
   the digest this command re-fetches, for a signal it examines, is the digest every
   citation on that signal carries.

Then, per signal:

- **Accepting `worth_review`:** the assessment is a dossier, not a classification. A
  signal is not a candidate — nothing in this pipeline writes `directory/candidates.json`.
  Follow `CURATION.md`'s review workflow yourself to decide whether the linked page
  describes a system the Atlas should carry, and, if so, create the candidate and carry it
  through review like any other discovery.
- **Accepting `out_of_scope`:** the verdict proposes an exclusion; it is not one. Write the
  exclusion in `directory/exclusions.json` following `CURATION.md`, dating `excluded_at` and
  `verified_at` to the day you decide it. When the rejected page
  has no GitHub repository — the ordinary case for an attention source — set the
  exclusion's optional `url` to the signal's `url`. The weekly discovery refresh folds
  every exclusion `url` into its known-URL set; without it, the same page can reappear as
  a new candidate the next time an official feed reports it.
- **Accepting `unreadable`:** no page text was ever read, so there is nothing to promote or
  exclude. Confirm `page_status` really is not `readable` and leave the signal as is.
- **Disagreeing with a verdict:** leave the original proposal and its provenance
  intact. Record the independent decision and its evidence in the appropriate
  durable record after full review. Never attribute an automated decision to
  `proposer: "human"`. Deleting a block causes the next run to reassess the signal
  and loses the record of what the routine proposed.

`finish` refuses to commit a run that changed anything but the one thing the routine is
allowed to do: adding an `assessment` to a signal that had none. Every provenance field the
sweep wrote — `story_id` through `discovered_at` — and the membership of the queue itself
belong to the sweep alone; a run that touches one aborts, naming the signal and the field.
Reviewing a batch therefore means judging verdicts and evidence, not auditing the diff for
overreach. These guards compare against `origin/main` by default; see "Running the loop
locally" under "Attention-source sweep" below for the `--from-ref` option that lets
`prepare` build from a local branch instead, and how `finish` still checks the right base
when it does.

`finish` makes one change to the queue itself. Before any guard reads the queue, it
re-fetches each page whose signal gained an `assessment` this run — using the `url` and
`content_sha256` from the base commit, not the run's copy — and hashes it with the same
`extract_visible_text` and `content_hash` the sweep and `verify_signal_pages.py` use. An
assessment whose page no longer matches is removed, and the rest of the run still commits.
Vendor pages drift within minutes: on 2026-09-15 two runs, of 29 and 55 assessments, were
each discarded whole because one unrelated page changed between `prepare` and `finish`.
The removal is deliberately narrow. It touches only blocks the base queue did not have,
so a disposition already on the branch is never removed; only a digest mismatch triggers
it, while a page that cannot be fetched still aborts the run; the decision is made in
`finish`'s own process, never from anything a `CHECKS` command prints; and the dropped
story ids go to stderr and into the commit message. The field guard, validation, the
`--recheck` in `CHECKS`, and the re-read before `git add` all run afterwards against the
final bytes, so a page that drifts in the short window between the drop and that recheck
still fails the run. A signal whose assessment was dropped is left with none.

The queue itself is transient, and a reviewer has to act accordingly. `sweep_hackernews.py`
rebuilds `directory/hn-signals.json` from one day's window and carries nothing forward, so
every assessment in it disappears at the next sweep, on `main` and on the branch. Only
the durable records outlive it: a candidate, a project, or an exclusion carrying the page's
`url`, each of which the next sweep then suppresses before it fetches anything. So a day's
proposals are worth reviewing before the following morning's sweep, and a disposition you
want to keep belongs in one of those files rather than in the queue. Nothing enforces this;
it is a property of a queue rebuilt daily from an attention source, and the reason a
verdict is accepted by writing a record elsewhere rather than by editing the signal.

To schedule the routine, run `uv run python scripts/run_hn_signals.py install-prompt` from
the sweep worktree — the checkout holding the `local/hn-signals` branch the prompt reads with
`--from-ref` — then register an `hn-signals` scheduled task in the desktop app for each
morning after the local sweep has run. The installed copy is `docs/routines/hn-signals.md`
with `{{ATLAS_CHECKOUT}}` filled in with that worktree's path, exactly as for candidate
triage above. `prepare` refuses to run — `error: the routine prompt is not installed` —
when the installed copy is absent or differs from the reviewed prompt rendered for its own
checkout, so every later change to the repository prompt needs `install-prompt` again
before a run proceeds. A `SKILL.md` file alone is not a registered routine. Scheduled tasks only run
while the desktop app is open; a missed run catches up the next time the app launches, so
a run is not guaranteed at the exact scheduled time.

## Review an inference service

Follow `INFERENCE_SERVICES.md` and review each named service separately. Review product documentation, data controls, and governing terms together. Keep endpoint-, model-, region-, feature-, and contract-specific exceptions in prose. Synchronize and verify the complete catalog, then exercise inference-service search, filters, and details in the browser.

Do not copy prices, rate limits, model leaderboards, or exhaustive model inventories into the editorial record. A model offered by several services remains one model behind several operational and contractual boundaries; it does not merge those service records.

## Review a model candidate

Follow [`MODELS.md`](MODELS.md) and review one provider-independent release at a time. Verify the official identity, boundary, every governing distribution term, source model, distribution modes, evidence, and `model_access` score. Treat every models.dev field as attributed discovery metadata until first-party evidence supports the Atlas conclusion. Remove the candidate only in the same change that publishes or otherwise disposes of it, then synchronize, regenerate share pages, verify, and exercise Models search, filters, comparison, URL restoration, and details.

For publication, scaffold a review draft with `scripts/promote_model_candidate.py init`, complete the editorial fields from primary evidence and double-check them, run `check`, and only then run `apply`. The command validates the complete proposed model collection and remaining queue before it writes. It preserves the imported metadata and queue snapshot, requires exact pinned-source and authoritative-model evidence, and refuses incomplete licensing, scoring, dates, taxonomy, or identity. The exact command sequence and guard contract are in [`MODELS.md`](MODELS.md). When models.dev does not list the release yet, `init-gap` is the second entry path: it scaffolds a `source_id: null` draft, which the same `check` and `apply` commands validate before anything is written; `MODELS.md` documents when to use it and how to `link` the record once models.dev lists the release.

Never copy models.dev benchmarks or prices. Never convert its `license` or `open_weights` field directly into a reviewed Atlas license or source-model classification. An OpenRouter lead is only a pointer: cite the developer's own documentation, never the listing, for identity, licensing, or hosting.

## Review a lab

Follow [`LABS.md`](LABS.md) and review one organization under all its catalog names. Check all four admission bases in priority order. Read the organization's own terms, privacy policy, or filings for its entity and headquarters, then each channel page and any framework it publishes. Never record funding, valuation, headcount, benchmarks, or news, and never give an organization a licence or a score. Validation refuses a name, system, or GitHub organization claimed by two labs, a models.dev namespace split between developer strings the lab does not all name, and a system in the lab's own GitHub organization that its `systems` list leaves out. Synchronize, regenerate the payloads and share pages, validate, and exercise the Labs view and a record dialog's Lab link.

Automation reviews, authors and dates labs under [ADR 058](adr/058-autonomous-catalog-review.md). Recheck the organization independently of the release. When the evidence does not establish a lab's identity or type, keep the verified release and defer the lab. When a new developer string names an existing organization, verify the relationship and update its catalog names to avoid a split namespace.

## Resolve a license review

Use [autonomous editorial review](#autonomous-editorial-review) to inspect the authoritative license or terms sources again. Compare the scoped evidence with the previous review and with the incident. GitHub's detected SPDX value only triggers this work.

- Update `licenses` and `source_model` when the reviewed scope changed.
- Once the second pass confirms every material license, update the scoped evidence, set `license_review_status` to `verified`, and resolve the incident.
- If scope remains unclear, keep the project visible with its last reviewed classification, retain `review_required`, and explain the uncertainty in the incident and project weaknesses.
- A change in licensing alone never justifies exclusion. Move a project to exclusions only when it fails the operational family or role boundary.

Resolution must update all related records atomically. Validation rejects mismatches between project review status and the license-review queue.

## Scheduled workflow

The weekly refresh runs locally, not in GitHub Actions — the same move already made for the
attention-source sweep, and for the same reason: a pull request opened with `GITHUB_TOKEN`
never triggers the required `verify` check, so a workflow-opened refresh pull request could
never reach a mergeable state without an extra repository secret. `scripts/run_directory_refresh.py`
reproduces the retired `.github/workflows/update-directory.yml` on the maintainer's own
machine instead: it refreshes system/runtime metadata, the complete public models.dev source
snapshot, and both candidate queues; cross-checks the models against OpenRouter's public model
list into unpublished leads (ADR 039); regenerates every published tree after the model import and icon updates; checks reviewed
links and mutable terms; verifies
the result and opens or updates a pull request when invoked with `--publish`. It never commits directly to
the default branch, and it runs no judgment of its own — it is a deterministic wrapper around
the same scripts described above, which is what makes it safe to schedule unattended.

```bash
uv run python scripts/run_directory_refresh.py            # generate, verify, commit locally
uv run python scripts/run_directory_refresh.py --publish   # also push and open/update the PR
```

The runner refuses to start on a dirty working tree or on a `HEAD` that does not match a
freshly fetched `origin/main` — a refresh must be generated from current main, never from a
stale or locally modified checkout. It runs generation in order, then runs every verification check even after one fails, so a single broken
record cannot hide the rest, and prints a pass/fail summary. It uses `regenerate.py` for generation and freshness.
A failed OpenRouter cross-check is the one generation step that does not stop the run: the importer leaves its leads unchanged, and the
failure is reported in the pull-request body rather than costing the week's GitHub and
models.dev reads. It stages the same explicit path
list the retired workflow staged (`STAGED_DIRECTORY_FILES` in the script), the npm manifests
its icon-package bump edits (`STAGED_TOOLING_FILES`), and the generated counts block in
`docs/COVERAGE.md`. An unqualified
`git add -A directory`, which once swept the daily attention-source queue into this weekly
branch. If nothing is staged, the runner reports the check outcome without a commit. Otherwise it
commits on `automation/directory-refresh` using the maintainer's own git identity, never
`github-actions[bot]`.

Verification is reported, not fatal, exactly as before: a refresh that fails a check still
commits, because discarding an hour of live GitHub and feed reads over one broken record means
waiting a week for the next run. The fail-closed gate belongs on merging into `main`, which
branch protection already enforces — not on preserving the work. What changes with `--publish`
is where that gate is checked: the runner force-with-lease pushes `automation/directory-refresh`
and opens or updates its pull request with `gh`, as a **draft** titled `(verification failed)`
carrying the per-check results when any check failed. Because the pull request is opened with
the maintainer's own `gh` credentials rather than a workflow token, `verify` actually runs on
it. Without `--publish`, the runner stops after the local commit and prints the exact command
to publish. Check the commit before using that command. Either way the runner exits
non-zero when a check or the OpenRouter cross-check failed, even after a successful publish,
so a scheduler notices.

### Install and monitor the weekly refresh

Create a dedicated refresh worktree once. It shares the evidence-link cache with the
primary checkout.

```bash
git worktree add --detach ../atlas-directory-refresh origin/main
```

Use a separate worktree for the installed launcher so switching branches in the
primary checkout does not change the scheduled code. Set `REVISION` to the checked
commit that contains `scripts/weekly_refresh.py`.

```bash
refresh_state="$HOME/Library/Application Support/AI Systems Atlas/weekly-refresh"
git worktree add --detach "$refresh_state/runner" "$REVISION"
```

The launch agent runs `scripts/weekly_refresh.py` from the installed worktree. The
launcher checks that the refresh worktree is clean, fetches and detaches it at current
`origin/main`, installs the locked Node dependencies, then invokes the refresh runner
against that worktree. Each verified refresh is recorded locally. Inspect its commit on
`automation/directory-refresh` before publishing.

Create `~/Library/LaunchAgents/com.atlas.directory-refresh.plist` with these settings.
Use absolute paths and create the log directory first.

| Key | Value |
| --- | --- |
| `Label` | `com.atlas.directory-refresh` |
| `ProgramArguments` | Absolute path to `uv`, then `run`, `python`, `-u`, the absolute path to `scripts/weekly_refresh.py`, `--checkout`, and the dedicated worktree's absolute path |
| `WorkingDirectory` | Absolute path to the installed launcher worktree |
| `EnvironmentVariables` | A `PATH` that resolves the intended versions of `uv`, `node`, `npm`, and `gh` |
| `StartCalendarInterval` | Sunday at 07:17 Mountain time on a Mac set to that time zone. Use integers 1, 7, and 17 for `Weekday`, `Hour`, and `Minute` |
| `StandardOutPath`, `StandardErrorPath` | `~/Library/Application Support/AI Systems Atlas/weekly-refresh/launchd.log`, with the home path expanded |

```bash
launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/com.atlas.directory-refresh.plist"
launchctl kickstart -p "gui/$(id -u)/com.atlas.directory-refresh"
cd "$refresh_state/runner"
uv run python scripts/weekly_refresh.py --status
```

The launcher records the latest attempt and the last successful run in `status.json`
beside the log. Status exits nonzero for a failed attempt or when the latest scheduled
week has no successful run after a 24-hour grace period. A separate monitor can call it
on Monday without relying on the refresh ever starting. launchd requires a logged-in
session. When diagnosing a silent week, check the agent registration, status file, and
log. A fresh clone needs its own installation. Update the installed worktree to the
reviewed runner revision when its code changes. Recover reviewed terms baselines from a
previous cache if available, following [Operations](OPERATIONS.md#evidence-links-and-terms-drift).

If generation produced a committed refresh candidate and verification failed, repair
and commit the candidate in the dedicated worktree. Run
`uv run python scripts/weekly_refresh.py --verify-candidate /path/to/refresh-worktree`
from the installed runner. This reruns the complete weekly verification and records
the outcome for that candidate in the same state file. It does not fetch or reset the
worktree while recovering the recorded run.

Review license incidents, evidence-link or terms-drift
signals, candidates, model candidates, OpenRouter leads, and the check summary before merging
any refresh pull request. The refresh's check summary and the pull-request body both list a "Models awaiting a
models.dev link" section when models.dev now lists a release Atlas reviewed earlier; run the
`link` command in [`MODELS.md`](MODELS.md) for each one. Running `validate_directory.py` directly
prints the same `link pending:` lines those sections are built from. The pull-request body also
carries an "OpenRouter model leads" section with the importer's own summary: how many leads it
staged, that it skipped because no terms review is recorded, or why it failed, and any prunable
dispositions.

### Tokens

The runner obtains its token from the maintainer's own GitHub CLI login — `gh auth token` —
and passes it as `GITHUB_TOKEN` only to the three scripts that read it: `update_directory.py`,
`import_models_dev.py`, and `check_evidence_links.py`. It never prints the token. If
`gh auth token` fails, the runner warns that GitHub rate limits may bite and runs anyway without
one; a missing token slows discovery but does not stop it.

No repository secret is needed anywhere. The old `ATLAS_AUTOMATION_TOKEN` secret existed only to
work around a pull request opened by a GitHub Actions job with `GITHUB_TOKEN`, which never
triggers the required `verify` check. Since `--publish` opens the pull request with the
maintainer's own `gh` credentials instead, `verify` runs on it the same way it runs on a
pull request from any other local branch, and the workaround secret has nothing left to fix.

## Attention-source sweep

The sweep runs locally, not in GitHub Actions. `scripts/sweep_hackernews.py` needs no
credential of any kind — it reads a public search API and public vendor pages — and
`scripts/run_hn_signals.py` commits to a local branch and never pushes, so the whole
pipeline works on a checkout with no tokens configured. A workflow ran it in CI briefly;
it was retired because a pull request opened with `GITHUB_TOKEN` never triggers the
required `verify` check, so its output could not reach a mergeable state without adding a
credential the pipeline does not otherwise need.

Run a sweep by hand at any time:

```bash
uv run python scripts/sweep_hackernews.py
```

Before fetching any page, the sweep drops stories whose outbound URL already
appears in `directory/exclusions.json`, `directory/projects.json` or
`directory/candidates.json`. This avoids rechecking pages already reviewed or queued. The comparison uses
`canonical_url_key` from `scripts/discovery_sources.py`, the same key
`update_directory.py` uses for this: it is a conservative key, not a full normaliser, so
it folds a trailing slash, a default port, and `utm_`/tracking query parameters, but it
does not fold a `www.` host prefix — a page linked both with and without `www.` is not
recognized as the same URL. The three catalog files are local JSON in the same checkout;
if one cannot be read or parsed, the sweep aborts instead of silently suppressing
nothing, since an empty suppression set would recreate the exact defect this guards
against. The count of stories dropped this way is recorded as `suppressed` in the
committed queue's `source` envelope, alongside `truncated`, and printed to stdout so it
shows up in the launchd log.

`scripts/verify_signal_pages.py --refresh` (invoked by `run_hn_signals.py prepare`) caps
each page at `MAX_BUNDLE_CHARS` (8,000 characters) when it writes `bundle.json` for the
routine's model to read. A real 39-page bundle ran 568,518 characters uncapped (~142,000
tokens); 8,000 chars/page cut that to ~63,000 tokens (~2.3x cheaper) while retaining 40 of
56 distinct AI-relevant terms present uncapped, against 19/56 and 25/56 at 2,000- and
4,000-char caps respectively. The cap applies only to what is written into the bundle,
never to what is hashed: `verify()` hashes each page's full extracted text and compares
that against the signal's recorded `content_sha256` before truncating anything, so drift
detection sees the whole page regardless of the cap. A truncated page gets a trailing
marker naming its `url` so the model knows the rest was cut, not that the page ended.

For daily runs, schedule `scripts/run_hn_sweep.py` with launchd from
a dedicated worktree on the branch the routine reads:

```bash
git worktree add -b local/hn-signals ../atlas-hn-sweep origin/main
```

Write `~/Library/LaunchAgents/com.atlas.hn-sweep.plist`, substituting that worktree's
path, then load it with `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.atlas.hn-sweep.plist`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.atlas.hn-sweep</string>
  <key>WorkingDirectory</key><string>/path/to/atlas-hn-sweep</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/sh</string><string>-lc</string>
    <string>uv run python scripts/run_hn_sweep.py</string>
  </array>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>7</integer><key>Minute</key><integer>23</integer></dict>
  <key>StandardOutPath</key><string>/tmp/atlas-hn-sweep.log</string>
  <key>StandardErrorPath</key><string>/tmp/atlas-hn-sweep.log</string>
</dict>
</plist>
```

The agent runs only while you are logged in, and launchd fires a missed run once at next
login rather than once per missed day. A gap is recoverable rather than lost: `--lag-days`
moves the swept window back, so `--lag-days 3` sweeps the day that ended three days ago.
`sweep_hackernews.py` alone leaves `directory/hn-signals.json` modified in the working
tree. The scheduled routine reads the queue from the local branch `local/hn-signals`, so
the launchd job runs `scripts/run_hn_sweep.py`, which owns the git sequence around the
sweep: refuse a dirty tree, refuse any branch but `local/hn-signals`, fetch `origin main`,
move the branch onto `origin/main` so the sweep and the routine both run current code,
sweep, and commit the file. Arguments it does not know, such as `--lag-days`, pass through
to the sweep. The plist holds the only machine-specific values, the worktree's path and
the schedule; the `-lc` login shell supplies `PATH`.

The branch check is a safety catch, not a convention. The runner hard-resets its branch,
so started by mistake in a working checkout it would discard that branch's unpushed
commits; it refuses instead, before anything moves.

That last step resets rather than rebases, and the difference is load-bearing. Each sweep
rewrites the queue wholesale, so replaying yesterday's sweep commits onto `main` conflicts
with any queue change merged there. On 2026-09-15, after [#165](https://github.com/katagun/ai-systems-atlas/pull/165)
merged a day of assessments, that rebase conflicted, aborted, and every later sweep refused
with `could not rebase onto origin/main` — while the scheduled routine silently reran on the
previous day's queue, because a queue that is merely stale still reads as a queue. A reset
discards nothing that matters: assessments are committed to `hn-signals/pending` by
`run_hn_signals.py finish`, never to this branch, and the branch is never pushed. Keep the
previous tip on a ref such as `local/hn-signals-prev` before resetting, so a swept day
remains recoverable for one generation.

The commit skips the repository's hooks (`git commit --no-verify`), and a commit that
fails anyway is unstaged and discarded before the runner exits, as is a queue the sweep
half-wrote before failing. Both halves come from one
failure. On 2026-09-18 the pre-commit hook failed the sweep's commit, the queue stayed
staged, and the dirty-tree guard then refused the next two sweeps — so the routine reran a
four-day-old queue, again unnoticed, until 2026-09-20. Installing the hook's dependencies
does not rescue it: the suite asserts that a checkout holds no `.hn-signal-bundle`
(`test_running_the_suite_leaves_no_stray_bundle_in_the_real_checkout`), and this checkout
is the one `prepare` writes that directory into, so the suite cannot pass here. Skipping
it costs nothing, because the commit is one data file on a branch that is never pushed,
and `run_hn_signals.py finish` and the `verify` check both validate the queue before
`main` sees it. The rule the two failures share: no step may leave the tree in a state
the runner's own first guard refuses, because a refused sweep is silent and a stale queue
still reads as a queue. Both failures happened while this sequence was a shell script
outside the repository, where no test could hold that rule. `tests/test_run_hn_sweep.py`
now drives a real repository, injects a failure at the fetch, the reset, the add, and the
commit, and after each asserts a clean tree and that the next sweep still runs.

`run_hn_signals.py prepare` is where that silence ends. It warns on stderr when the queue
it was handed was swept more than two days ago, naming the sweep date and
`/tmp/atlas-hn-sweep.log`, and then prepares the queue anyway: old unassessed signals are
still work. Inspect the sweep log and resolve the cause of the stale queue. A queue with no
readable `updated_at` draws no warning, because a guess that fires wrongly stops being
read.

### Pre-ranking the queue

`prepare` can order the pending list by how likely each page is to be a system, so the
routine reads the likeliest signals first and the `--limit` cap keeps those rather than
the lowest story ids. `scripts/rank_signals.py` sends one yes/no question per bundled
page to TypeSafe's System One API, which returns a probability and no generated text.
The order is all it produces: every signal still gets an assessment, none is skipped, and
a rank is never evidence and never cited, exactly as ADR 028 treats points and comment
counts.

It is off until a key exists. Put `TYPESAFE_API_KEY=...` in the environment, or in an
ignored `.env` at the root of the checkout `prepare` runs from — for the scheduled
routine that is the sweep checkout, not the primary one. The key never belongs in the
repository, a plist that is committed, or a workflow secret. Everything fails open: no
key, an unreachable API, a rejected request, or a malformed answer leaves the queue in
sweep order with a warning, and `verify` never reaches the network because only `main`
passes `prepare` a ranker.

Two things leave the machine when it is on: each pending signal's title and URL, and up
to 8,000 characters of its page text. All three are already public, and the submitter
chose the first two, so treat the returned number as you treat the page: data about an
attacker-influenceable input. The model is pinned by version in `rank_signals.MODEL`;
move it deliberately, and re-measure against recorded verdicts when you do. The
2026-09-20 measurement replayed 265 re-fetched pages from every queue in Git history:
20 seconds in total, about 141,000 tokens and $0.006 per 60-signal queue, and against the
59 readable signals the routine had already judged, all five `worth_review` ranked in the
top eight. Three cautions bound it. Five positives is a small sample. Only 106 of the 265
pages still matched their pinned hash, so the verdicts had been given to text that has
since changed. And a companion question asking which collection a page belongs to was
unreliable — it called the iOS 27 page not a product and a Moon essay a model release —
which is why only the yes/no probability is used. The question also cannot know what the
catalog already holds: the top of the unjudged ranking was pages about Claude, the Gemini
app, and the OpenAI Agents API, which the routine calls `out_of_scope` as rehashes.
`BACKLOG.md` holds the re-measurement that decides whether the step stays.

### Running the loop locally

By default `run_hn_signals.py prepare` builds its worktree from `origin/main`, which is
protected (`required_pr: true`, `required_checks: ["verify"]`, `enforce_admins: true`), so
a swept queue that has not yet cleared a pull request cannot reach the routine. Pass
`--from-ref` to point `prepare` at a local branch instead, and the whole sweep-assess-
iterate loop runs without touching `origin/main` at all:

```bash
uv run python scripts/sweep_hackernews.py
git checkout -b hn-signals/local-sweep
git add directory/hn-signals.json
git commit -m "Sweep signals for $(date +%F)"
uv run python scripts/run_hn_signals.py prepare --from-ref hn-signals/local-sweep
```

`prepare` resolves `--from-ref` to a commit SHA and records it in
`.hn-signal-bundle/base-ref.json` under the primary checkout (`ROOT`), not the worktree —
still covered by `.gitignore`, so it never reaches a commit. That location matters: the
worktree is where the unattended model works, so a record `finish` trusts had to live
somewhere an ordinary file edit there cannot reach. `finish` reads that file and uses the
pinned SHA everywhere it would otherwise compare against `origin/main`: the head-moved
check, the committed-diff blast-radius check, and the `git show
<base>:directory/hn-signals.json` field-guard baseline all run against the exact tree
`prepare` handed the model, not whatever `origin/main` has become since. A SHA rather than
the ref name, because a branch can move between `prepare` and `finish`; pinning the commit
means the guards always check the tree the model actually saw. When no SHA was recorded —
an older worktree, one built without `--from-ref`, or a record that failed the checks
below — `finish` falls back to `origin/main` exactly as it always has. A recorded value
that is not exactly a 40-hex commit SHA, or that lives behind a symlink instead of a plain
file, is treated the same as no record at all rather than trusted.

`prepare`'s first step is `git fetch --quiet origin`; a failure there is fatal only when
`--from-ref` names a remote-tracking ref (its prefix matches a configured remote, as
`origin/main` does). A purely local ref cannot be stale against a remote, so a fetch
failure is tolerated and the run proceeds offline — the same rule `git worktree add`
implicitly follows for any commit-ish it is given directly. `--from-ref` naming a
remote-tracking ref of a remote other than `origin` (`fork/main`, say) is rejected outright
— `prepare` only ever fetches `origin`, so checking freshness against a different remote's
ref under that fetch would pass while the baseline was arbitrarily stale.

Iterate locally as long as you like — re-run `prepare --from-ref` after every sweep or
edit, since it always resolves the ref fresh — and push only once there is something on
the queue worth a full editorial review. Nothing about the default `origin/main` path changes:
omitting `--from-ref` behaves exactly as before.

### Guard threat model

`scripts/run_candidate_triage.py` and `scripts/run_hn_signals.py` share their mechanical
guards through `scripts/routine_guards.py`, and this threat model applies identically to
both. One behavior is not shared: `run_hn_signals.py finish` removes this run's assessments
whose pinned page changed before its guards run (see "Review a signal batch"), while
`run_candidate_triage.py finish` still aborts when its evidence recheck fails. It was sharpened by an adversarial review that found the base-record file could be
relocated out of the worktree but still bypassed — read on for what closed and what did
not.

The guards are built to bound an honest-but-misled model: one that misreads what
`docs/routines/hn-signals.md` or `docs/routines/candidate-triage.md` asked of it, or one
steered by prompt injection carried in a fetched vendor page or README. That is the
failure this pipeline actually runs into — an unattended model reading attacker-influenced
text and drawing the wrong conclusion from it — and the blast-radius, committed-diff, and
field-level checks catch a real, broad class of mistakes: an edit outside the one file the
routine may touch, a rewritten provenance field, an added or removed queue entry, a
second commit riding along with the legitimate one.

The guards do not bound a hostile model with shell access to this checkout, and the
reason is not that it shares a ref store and object database with the repository — that
explains one bypass, not the general case. The general case is simpler: `finish` executes
worktree-controlled code between its last read of the queue and the commit that stages
it, and a `git status`-based blast-radius guard can be made to describe a tree that is no
longer the one it checked. Concretely: `git update-index --assume-unchanged <a tracked
script CHECKS runs>`, then poison that script. `git status --porcelain` stops reporting
the modification, so the blast-radius guard sees only the one file the routine is allowed
to touch; every guard up to that point passes. `finish` then runs `CHECKS`, which executes
the now-poisoned script, which rewrites the queue after the field guard already read it;
`finish` stages and commits the rewritten file. Demonstrated against both routines: on
`run_hn_signals.py` it committed `points: 9999`; on `run_candidate_triage.py` it flipped
`confidence` to `high` and added the candidate `acme/injected` — the two writes ADR 024's
review step exists to catch. `finish` re-reads the queue immediately before `git add` and
refuses if it differs from what the field guard read, which closes this deterministic
form of the route — a CHECKS command that rewrites the queue itself is now caught — but a
hostile model with shell access has other channels no file-comparison guard reads, so the
class stays open.

A related but distinct route runs through the shared git dir rather than the working
tree: every worktree of a repository shares one ref store and object database, so `git
replace -f <pinned> <forged>` — one command, run from inside the worktree — makes `git
diff` and `git show`, which every field-level guard is built from, silently substitute a
different object for the one a pinned SHA names; a truthful two-file diff can become
empty output. `finish` runs its git commands with `GIT_NO_REPLACE_OBJECTS=1` and refuses
outright when `refs/replace` is non-empty, which closes the cheapest route to that
bypass — it does not close the class either. A model with shell access can act on the
repository through channels no file-comparison guard reads.

Both routines commit proposals only to isolated local branches
(`hn-signals/pending` and `triage/pending`). Never publish those branches directly.
Start the [editorial review](#autonomous-editorial-review) from a trusted checkout,
inspect the diff and read the original sources independently. The proposal and
its verdict cannot establish a catalog fact. [ADR 024](adr/024-candidate-triage-proposals-are-unaccepted-evidence.md)
and [ADR 058](adr/058-autonomous-catalog-review.md) apply even when the guards pass.

One route the guards still do not close, documented rather than fixed: `finish` falls
back to comparing against `origin/main` whenever no base record is found — including when
one was deleted. A model with shell access could delete
`.hn-signal-bundle/base-ref.json` (or, for candidate triage, `.candidate-evidence/base-ref.json`) and then `git
update-ref refs/remotes/origin/main <forged>` to make that fallback compare against a
forged tree instead of the real one.
The `refs/replace` refusal and `GIT_NO_REPLACE_OBJECTS=1` do not touch this path — it
never goes through `git replace` — and closing it would mean either hard-erroring on a
missing record (a real behavior change to the always-worked default path) or trusting a
second location no more defensible than the first. This limitation makes an independent check against a trusted baseline essential.

The points floor (`--points-floor`, default 25) is the sweep's only tuning knob: the
minimum score a story needs to be swept at all. Its right value is not settled; watch what
the current floor lets through and adjust it. `directory/hn-signals.json`'s
`source.eligible_count` is capped at 60 signals per run. When the cap binds,
`source.truncated` is `true` and the sweep prints a warning naming how many qualifying
stories it dropped — because the attention source returns stories newest-first, a bound
cap always drops the oldest stories in the swept window, never a random sample. A
`truncated: true` envelope is a signal to raise `--points-floor`, not to ignore: the
response is a narrower query that the cap can carry in full, not silence about the stories
the run never kept. The first run at a floor of 10 reported `truncated: true` against 1,142
stories, which is why the default is 25.

Not every page can be read. A first live run failed to fetch 11 of 60 pages: seven
returned HTTP 403 to the fetcher, including `openai.com`; three resolved to more than the
eight addresses `_validated_web_endpoint` permits; one redirected across hosts. Those
signals are recorded `page_status: "failed"` and carry no digest, so the routine may only
give them the `unreadable` verdict. A separate editorial review may seek readable first-party evidence. A vendor that
blocks the fetcher is not a defect to route around by weakening the fetch guards.
