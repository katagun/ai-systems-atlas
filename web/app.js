const PAGE_SIZE_OPTIONS = [24, 48, 96];
const PAGE_SIZE_STORAGE_KEY = "atlas.pageSize";

function readStoredPageSize() {
  try {
    const stored = Number(localStorage.getItem(PAGE_SIZE_STORAGE_KEY));
    return PAGE_SIZE_OPTIONS.includes(stored) ? stored : PAGE_SIZE_OPTIONS[0];
  } catch {
    return PAGE_SIZE_OPTIONS[0];
  }
}

function writeStoredPageSize(pageSize) {
  try { localStorage.setItem(PAGE_SIZE_STORAGE_KEY, String(pageSize)); } catch {}
}

const state = {
  projects: [], specifications: [], inferenceServices: [], localRuntimes: [], models: [], packs: [], labs: [], robots: [], taxonomy: null,
  labIndex: null, labMembership: null,
  reviewedModelCount: 0, modelSourceCount: 0,
  licenses: new Map(), logos: { icons: {}, records: {} },
  directoryCollection: "all", directoryStage: "door", directoryRoles: null, directoryRolesLabel: null, badgeLegendPreference: null,
  comparison: { kind: null, profile: null, ids: [], limitReached: false },
  finder: { direction: "", goal: "", priority: "balanced" },
  pageSize: readStoredPageSize(),
  page: { all: 1, systems: 1, inference: 1, runtimes: 1, models: 1, specifications: 1, packs: 1, labs: 1, robots: 1 },
  resultCounts: {},
  urlReady: false,
};
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const escapeHTML = (value = "") => String(value).replace(/[&<>'"]/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;","'":"&#39;",'"':"&quot;"}[char]));
// A card or a dialog paints from the boot record — before that record's detail
// file has landed, and forever if the fetch for it failed. Every detail-only
// prose field is therefore printed through this: a heading over an em dash
// reads as a value that is missing, where a heading over a blank line reads as
// a page that is broken. It is the fallback comparisonTable already makes for
// an absent cell, held to across the finder and all four record dialogs.
const detailText = value => escapeHTML(value || "—");
// The same rule for the lists a detail file carries. An absent list renders an
// empty <ul> under its heading — a heading over nothing, which reads as a broken
// page rather than a value that is missing — so the bullets fall back to the one
// em dash detailText prints for absent prose. A list that has items is untouched.
const detailList = values => `<ul>${(values || []).map(item => `<li>${escapeHTML(item)}</li>`).join("") || "<li>—</li>"}</ul>`;
// And the same for a score dimension. The inference and runtime tables label
// their rows from the taxonomy profile, which is always loaded, and read the
// value off the record, which the boot payload does not carry — so a failed
// detail fetch leaves a full table of labels with blank cells. The test is
// `== null`, not truthiness, for the reason scoreCell tests that way: zero is
// a score a record can actually hold, and a dash would be a lie about it.
const detailScore = value => value == null ? "—" : escapeHTML(value);
const compactNumber = value => value == null ? "—" : Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(value);
const label = value => String(value || "")
  .replaceAll("_", " ")
  .replace(/\b\w/g, letter => letter.toUpperCase())
  .replace(/\bApi\b/g, "API")
  .replace(/\bAi\b/g, "AI");
const projectLocation = project => project.repo || new URL(project.url).hostname.replace(/^www\./, "");
const isReviewedModel = model => model.review_status === "reviewed";

const home = window.AtlasHome;
const loadJSON = home.loadJSON;
const closeDocsMenu = home.closeDocsMenu;
const datasets = new Map();
const pendingDatasets = new Map();
const collectionFields = {
  systems: "projects", models: "models", labs: "labs", inference: "inferenceServices",
  runtimes: "localRuntimes", robots: "robots", specifications: "specifications", packs: "packs",
};
const recordScopes = { system: "systems", runtime: "runtimes", spec: "specifications", model: "models", lab: "labs", robot: "robots", inference: "inference", pack: "packs" };
const stageScopes = { system: "systems", model: "models", lab: "labs", robot: "robots" };
function needs(scope) {
  if (scope === "all") return [...CATALOG_INDEXES, "lab-links"];
  if (scope === "finder") return ["systems", "inference", "runtimes", "lab-map"];
  if (scope === "explore") return ["explore", "runtimes"];
  if (scope === "labs") return ["labs", "lab-links"];
  if (scope === "packs") return ["packs", "systems", "specifications", "lab-map"];
  if (Object.hasOwn(collectionFields, scope)) return [scope, "lab-map"];
  return [];
}

function urlScopes() {
  const p = new URLSearchParams(location.search);
  const view = p.get("view");
  // Match restoreFromURL: dropping an unknown view can reveal a collection.
  if (view && !AppCore.parseViewId(view) && !AppCore.parseViewAlias(view)) p.delete("view");
  const record = AppCore.parseRecordReference(p.get("record"));
  const scopes = [];
  if (p.has("element")) scopes.push("systems");
  else if (AppCore.directoryStageFromURL(p) !== "door") scopes.push(AppCore.scopeFromURL(p) || view);
  if (record) scopes.push(recordScopes[record.kind]);
  if (p.get("job")) scopes.push("finder");
  if (p.get("q") && scopes.length === 0) scopes.push("all");
  return scopes;
}

function actionScopes(action) {
  if (action.restore) return urlScopes();
  if (action.query || action.mobileNav === "search") return ["all"];
  if (action.doorGoal) return ["finder"];
  if (action.element) return ["systems"];
  if (action.openStage) return [stageScopes[action.openStage]];
  return [action.openCollection || action.mobileNav || action.mobileView || action.openView || action.openTab || action.tab];
}

function fetchDataset(key) {
  if (datasets.has(key)) return Promise.resolve();
  if (pendingDatasets.has(key)) return pendingDatasets.get(key);
  const collection = Object.hasOwn(collectionFields, key);
  const path = collection ? `app/${key}.json` : key === "taxonomy" ? "taxonomy.json" : `app/views/${key}.json`;
  const request = loadJSON(path).then(payload => {
    const data = key === "models" ? AppCore.decodeModelPayload(payload) : payload;
    if (!data || typeof data !== "object" || Array.isArray(data) !== (key === "lab-map")
        || (collection && (!Array.isArray(data[key]) || data[key].some(row => !row?.id || !row.name)))
        || (key === "lab-links" && Object.values(data).some(row => !Array.isArray(row?.models)))
        || (key === "taxonomy" && !Array.isArray(data.system_families))
        || (key === "explore" && !data.access)) throw new Error(path);
    datasets.set(key, data);
    if (collection && widening) scheduleFirstMatch();
  }).finally(() => pendingDatasets.delete(key));
  pendingDatasets.set(key, request);
  return request;
}

const installed = new Set();
let installedSize = 0;
const labDirectory = () => installed.has("labs") ? state.labs : datasets.get("lab-map") || [];
function installData() {
  state.taxonomy = datasets.get("taxonomy");
  const added = new Set();
  for (const [key, field] of Object.entries(collectionFields)) {
    if (datasets.has(key) && !installed.has(key)) {
      state[field] = datasets.get(key)[key];
      added.add(key);
      installed.add(key);
    }
  }
  if (added.has("systems")) state.systemReviewDates = datasets.get("systems").review_dates || {};
  if (added.has("runtimes")) state.runtimesVerifiedAt = datasets.get("runtimes").verified_at;
  if (added.has("models")) {
    const models = datasets.get("models");
    state.reviewedModelCount = models.reviewed_count;
    state.modelSourceCount = models.source_record_count;
    state.modelUnlistedCount = models.unlisted_reviewed_count;
    applyModelDescriptions();
  }
  // A failed card request also prevents decoding a positional index.
  // Restore editorial matches when Retry brings those cards back.
  for (const key of added) {
    if (positionalIndexes.has(key) && searchIndexFailed.delete(key) && isSearching()) fetchSearchIndex(key);
  }
  const rebuild = added.size || !state.labIndex || datasets.size !== installedSize;
  if (rebuild) {
    finderGoalList = null;
    state.labIndex = AppCore.buildLabIndex(labDirectory(), state.models);
    state.labMembership = AppCore.buildLabMembership(labDirectory(), collectionPayloads());
    matchCache.key = null;
  }
  if (rebuild && datasets.has("lab-links")) {
    for (const [id, row] of Object.entries(datasets.get("lab-links"))) {
      state.labMembership.distributionsOf.set(id, [...new Set(row.models.flatMap(model => model.distribution_modes))]);
    }
  }
  if (added.has("systems")) populateFilters();
  added.delete("labs");
  if (installed.has("labs") && datasets.has("lab-links") && !installed.has("lab-links")) {
    installed.add("lab-links");
    added.add("labs");
  }
  populateCollectionFilters(added);
  populateLabFilters();
  installedSize = datasets.size;
  if (partial && !missing(["all"]).length) partial = false;
}

let routeSerial = 0;
const missing = scopes => [...new Set(scopes.flatMap(needs))].filter(key =>
  !datasets.has(key) && !(key === "lab-map" && datasets.has("labs")));
function cancelPendingRoute() {
  home.endAll(true);
  ++routeSerial;
  $("#load-status").hidden = true;
}

// All can paint a partial list. A direct link to a particular record, page
// or facet must wait for its dependencies before URL validation runs.
let widening = null;
let partial = false;
function reportPartial(failures) {
  partial = failures.length > 0;
  if (partial) home.showError(`Partial results. Could not load ${failures.join(", ")}.`, widenCatalog, { partial: true });
}

function settle(keys) {
  return Promise.allSettled(keys.map(fetchDataset)).then(results =>
    keys.filter((key, i) => results[i].status === "rejected"));
}

// A matching collection can miss the initial paint by milliseconds. While
// the grid is empty, install arrivals together once per frame. Once a match
// is usable, leave it in place until the usual index or completion updates.
let firstMatchFrame = false;
function scheduleFirstMatch() {
  if (firstMatchFrame) return;
  const request = widening;
  firstMatchFrame = true;
  requestAnimationFrame(() => {
    firstMatchFrame = false;
    if (request !== widening || activeScope() !== "all" || !isSearching()
        || state.resultCounts.all || installedSize === datasets.size) return;
    installData();
    renderSearchSurfaces("all");
  });
}

function widenCatalog(request) {
  if (widening) return;
  widening = (request || settle(missing(["all"]))).then(failures => {
    widening = null;
    installData();
    if (!isSearching() && activeScope() !== "all") return;
    reportPartial(failures);
    renderSearchSurfaces("all");
  });
}

async function prepare(scopes, retry, active = () => true) {
  const serial = ++routeSerial;
  const status = $("#load-status");
  status.hidden = false;
  status.textContent = "Loading…";
  const all = scopes.includes("all");
  const required = ["taxonomy", ...missing(scopes.filter(scope => scope !== "all"))];
  const rest = all ? settle(missing(["all"])) : null;
  const failures = await settle(required);
  if (!active() || serial !== routeSerial) return false;
  if (failures.length) {
    home.showError(`Could not load ${failures.join(", ")}.`, retry);
    return false;
  }
  if (all) {
    // Avoid a flicker on fast connections. If a collection stalls, draw the
    // others and update the active search once the remaining requests settle.
    const paged = new URLSearchParams(location.search).has("page");
    const grace = home.startingAll() && !currentQuery() ? 850 : 250;
    const failed = paged ? await rest : await Promise.race([rest, new Promise(resolve => setTimeout(resolve, grace))]);
    if (!active() || serial !== routeSerial) return false;
    if (failed) reportPartial(failed);
    else widenCatalog(rest);
  }
  if (!all || !partial) status.hidden = true;
  installData();
  return true;
}

// Keep synchronous behavior (notably focus and history) for cached routes.
// While loading, a newer navigation supersedes an older one.
function deferScope(scope, resume) {
  if (scope === "all" && (widening || partial)) {
    if (partial) reportPartial(missing(["all"]));
    return false;
  }
  if (!missing([scope]).length) {
    if (datasets.size !== installedSize) installData();
    return false;
  }
  prepare([scope], resume).then(ok => { if (ok) resume(); });
  return true;
}

function runAction(action) {
  if (action.query) {
    $("#door-search").dispatchEvent(new Event("input", { bubbles: true }));
  } else if (action.mobileNav === "search") openMobileSearch();
  else if (action.element) openRole(action.element);
  else if (action.openStage) openNewest(action.openStage);
  else if (action.openCollection) {
    const facet = action.facetKey ? { key: action.facetKey, value: action.facetValue } : null;
    openCollection(action.openCollection, { facet });
  } else if (action.doorGoal) openFinderAt(action.doorDirection, action.doorGoal);
  else if (!action.restore) {
    const view = actionScopes(action)[0];
    if (action.mobileNav || action.mobileView) {
      try { window.history.pushState(null, "", location.href); } catch {}
    }
    activateView(view);
    if (action.mobileNav || action.mobileView) document.getElementById($(".view.is-active").getAttribute("aria-labelledby"))?.focus({ preventScroll: true });
  }
}

home.open = async function bootstrap(action, active) {
  if (!await prepare(actionScopes(action), () => home.open(action, active), active) || !active()) return;
  const handoff = home.detach();
  bindEvents();
  if (action.restore) {
    if (handoff.all) {
      // Only plain Everything and query URLs have an editable preview.
      const url = new URL(location.href);
      if (handoff.all.value) url.searchParams.set("q", handoff.all.value);
      else url.searchParams.delete("q");
      url.searchParams.set("collection", "all");
      writeURL(url);
    }
    restoreFromURL({ boot: true });
  } else {
    state.urlReady = true;
    if (!handoff.all) showFrontDoor({ updateURL: false });
    runAction(action);
  }
  if (handoff.all) {
    const { focus, start, end, ref } = handoff.all;
    if (focus) {
      const input = $("#results-search");
      input.focus({ preventScroll: true });
      input.setSelectionRange(start, end);
    }
    const record = AppCore.parseRecordReference(ref);
    if (record) {
      const { kind, id } = record;
      const key = { system: "project", spec: "specification", runtime: "local-runtime", inference: "inference-service" }[kind] || kind;
      $(`#all-directory-grid [data-${key}="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
    }
  }
  if (activeScope() === "models") {
    const input = $("#results-search");
    if (handoff.query) {
      input.value = handoff.query;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    if (handoff.search) input.focus({ preventScroll: true });
    if (handoff.model) $(`#model-grid [data-model="${CSS.escape(handoff.model)}"]`)?.focus({ preventScroll: true });
  }
  if ($("#door-search").value && state.directoryStage === "door") $("#door-search").dispatchEvent(new Event("input", { bubbles: true }));
  syncStickyClearance();
  document.fonts.ready.then(syncStickyClearance);
};

// Marks are decorative next to the record name, so they stay hidden from
// assistive technology. Icon bodies come from the vendored, build-sanitized
// logos.json; every dynamic value still passes through escapeHTML.
function cardMark(record, kind = null) {
  const marks = state.logos.records;
  const markId = AppCore.markRecordId(kind, record, state.labIndex, marks);
  const icon = state.logos.icons[marks[markId]];
  const monogram = AppCore.monogramGlyph(AppCore.markMonogramName(kind, record, markId, state.labIndex));
  if (icon) return `<span class="card-mark" data-mark="${escapeHTML(markId)}" aria-hidden="true"><svg viewBox="0 0 24 24">${icon.body}</svg></span>`;
  const direct = kind === "model" ? ` data-model-mark="${escapeHTML(record.id)}"` : "";
  return `<span class="card-mark card-monogram"${direct} data-mark="${escapeHTML(markId)}" aria-hidden="true">${escapeHTML(monogram)}</span>`;
}

// A card says where the organization behind it is based and where its work
// happens: one circle per geography fact, taken from the lab the record joins to
// (ADR 052, ADR 053). The circles are decoration — the lab's own card and dialog
// name every country in words, and a model or robot card already prints its
// developer or manufacturer — so the row is aria-hidden, is never a card badge,
// and carries no title. They are regional indicator characters drawn by the
// platform's font rather than artwork this catalog has to keep accurate. A record
// that joins to no lab prints nothing, and a lab whose record lists no
// headquarters gets no circle for it, because an empty one would stand for a
// country the record does not name.
function cardFlags(kind, record) {
  const circles = AppCore.labsForRecord(kind, record, state.labIndex)
    .flatMap(lab => [lab.headquarters, ...(lab.research_locations || [])])
    .map(country => AppCore.countryFlag(country))
    .filter(Boolean)
    .map(flag => `<span class="card-flag" aria-hidden="true">${flag}</span>`)
    .join("");
  return circles ? `<div class="card-flags">${circles}</div>` : "";
}

function labFlags(lab) {
  const circles = [lab.headquarters, ...(lab.research_locations || [])]
    .map(country => AppCore.countryFlag(country))
    .filter(Boolean)
    .map(flag => `<span class="card-flag" aria-hidden="true">${flag}</span>`)
    .join("");
  return circles ? `<div class="card-flags">${circles}</div>` : "";
}

function cardMarkWithGeography(kind, record) {
  const flags = kind === "lab" ? labFlags(record) : cardFlags(kind, record);
  const mark = cardMark(record, kind === "lab" ? null : kind);
  if (!flags) return mark;
  return `<span class="card-mark-wrap">${mark}${flags}</span>`;
}

let marksRequest;
let modelMarksRequest;
function loadMarks(scope) {
  if (scope === "models") {
    if (marksRequest) return;
    modelMarksRequest ??= loadJSON("app/views/model-marks.json").then(logos => {
      // A later navigation may already have installed the complete set.
      if (marksRequest || !logos?.records || !logos.icons) return;
      state.logos = logos;
      paintMarks();
    }).catch(() => { modelMarksRequest = null; });
    return;
  }
  marksRequest ??= loadJSON("logos.json").then(logos => {
    state.logos = logos;

    paintMarks();
  }).catch(() => { marksRequest = null; });
}

function paintMarks(root = document) {
  $$("[data-mark]", root).forEach(mark => {
    // A model can override its lab's mark. Its mapping may arrive after
    // the monogram was drawn using the lab alone.
    if (state.logos.records[mark.dataset.modelMark]) mark.dataset.mark = mark.dataset.modelMark;
    const icon = state.logos.icons[state.logos.records[mark.dataset.mark]];
    if (!icon) return;
    mark.classList.remove("card-monogram");
    mark.innerHTML = `<svg viewBox="0 0 24 24">${icon.body}</svg>`;
  });
}

function taxonomyName(group, id) {
  return state.taxonomy[group].find(item => item.id === id)?.name || label(id);
}
const familyName = id => taxonomyName("system_families", id);
const finderDirectionName = id => AppCore.FINDER_DIRECTION_NAMES[id] || familyName(id);
const roleName = id => taxonomyName("primary_roles", id);
const relationName = id => taxonomyName("agent_relations", id);
const architectureName = id => taxonomyName("architectures", id);
const sourceModelName = id => taxonomyName("source_models", id);
const modelLicenseName = id => state.taxonomy.source_models.find(item => item.id === id)?.model_name || id;
const licenseName = id => taxonomyName("licenses", id);
const scoreProfileName = id => taxonomyName("score_profiles", id);
const traitNames = (group, values = []) => values.map(id => taxonomyName(group, id)).join(" · ");

// A record's role or type in words, which search weighs above its prose.
function searchLabel(kind, record) {
  if (kind === "system") return `${roleName(record.primary_role)} ${familyName(record.system_family)} ${sourceModelName(record.source_model)}`;
  if (kind === "inference") return taxonomyName("inference_service_types", record.service_type);
  if (kind === "runtime") return taxonomyName("local_runtime_types", record.runtime_type);
  if (kind === "model") return record.model_type ? taxonomyName("model_types", record.model_type) : "";
  if (kind === "pack") return taxonomyName("pack_types", record.pack_type);
  if (kind === "lab") return taxonomyName("lab_types", record.lab_type);
  if (kind === "spec") return taxonomyName("specification_types", record.specification_type);
  if (kind === "robot") return taxonomyName("robot_form_factors", record.form_factor);
  return "";
}

// Static dispatch on purpose. The comparison kind comes from the compare URL
// parameter, so any dynamic lookup keyed on it can resolve an unintended target;
// an object literal would return inherited names such as "constructor". Each
// branch names one collection, so an unknown kind can only fall through to null.
function comparisonCollection(kind) {
  if (kind === "system") return state.projects;
  if (kind === "inference") return state.inferenceServices;
  if (kind === "runtime") return state.localRuntimes;
  if (kind === "model") return state.models.filter(isReviewedModel);
  return null;
}

function comparisonRecords() {
  const records = comparisonCollection(state.comparison.kind) || [];
  return state.comparison.ids.map(id => records.find(item => item.id === id)).filter(Boolean);
}

// Every history write goes through here. WebKit throws a SecurityError once a
// page makes too many history calls in a short window, and every writer draws
// on that one budget: a keystroke's scope, a chip's collection, a dialog's
// record. So an unchanged URL makes no call, and a refused call is dropped
// rather than stopping whatever asked for it: the page keeps working, and
// only the address bar falls behind. Two writers push: `record`
// (writeRecordURL) and leaving the front door (leaveFrontDoor).
function writeURL(url, { push = false } = {}) {
  if (url.href === window.location.href) return;
  try {
    if (push) window.history.pushState(null, "", url);
    else window.history.replaceState(null, "", url);
  } catch {}
  settledSearch = window.location.search;
}

// The query string the page last restored or wrote, so the page's state
// agrees with it. A popstate that arrives with the same one changed only the
// fragment, as the skip link does, and has nothing to restore: a restore
// there would reset the grid and forget in-memory state the URL cannot
// carry, such as the sort from before a query or a Finder role set.
let settledSearch = null;

// The front door's URL names no collection and no comparison, so a reload or
// a Back that lands on it lands on the door (front-door spec, "URL and
// history"). A comparison in progress stays in memory there, marked by its
// tile's dot, and returns to the URL when a collection opens.
function writeDirectoryURL() {
  const url = new URL(window.location.href);
  if (state.directoryStage === "door") url.searchParams.delete("collection");
  else {
    url.searchParams.set("collection", state.directoryCollection);
    url.searchParams.delete("element");
    url.searchParams.delete("elementRecord");
  }
  if (state.comparison.ids.length && state.directoryStage !== "door") {
    url.searchParams.set("compare", `${state.comparison.kind}:${state.comparison.ids.join(",")}`);
  } else {
    url.searchParams.delete("compare");
  }
  writeURL(url);
}

// Each scope's URL parameters and the control that holds each one. Keys are
// AppCore.SCOPE_URL_PARAMS keys; selectors are web/index.html's.
const SCOPE_CONTROLS = {
  all: { q: "#results-search", layout: "#layout-filter" },
  systems: { q: "#results-search", family: "#family-filter", role: "#role-filter", agent: "#agent-filter", architecture: "#architecture-filter", deployment: "#deployment-filter", agentInterface: "#agent-interface-filter", capability: "#capability-filter", retrieval: "#retrieval-filter", sourceModel: "#source-model-filter", license: "#license-filter", status: "#status-filter", localOnly: "#local-filter", lab: "#system-lab-filter", sort: "#sort-filter", layout: "#layout-filter" },
  inference: { q: "#results-search", type: "#inference-type-filter", delivery: "#inference-delivery-filter", modelSource: "#inference-model-source-filter", apiStyle: "#inference-api-filter", lab: "#inference-lab-filter", sort: "#sort-filter", layout: "#layout-filter" },
  runtimes: { q: "#results-search", type: "#runtime-type-filter", accelerator: "#runtime-accelerator-filter", modelFormat: "#runtime-format-filter", apiStyle: "#runtime-api-filter", lab: "#runtime-lab-filter", sort: "#sort-filter", layout: "#layout-filter" },
  packs: { q: "#results-search", type: "#pack-type-filter", host: "#pack-host-filter", install: "#pack-install-filter", license: "#pack-license-filter", layout: "#layout-filter" },
  robots: { q: "#results-search", formFactor: "#robot-form-factor-filter", aiBasis: "#robot-ai-basis-filter", availability: "#robot-availability-filter", status: "#robot-status-filter", layout: "#layout-filter" },
  models: { q: "#results-search", type: "#model-type-filter", distribution: "#model-distribution-filter", modality: "#model-modality-filter", sourceModel: "#model-source-filter", license: "#model-license-filter", lab: "#model-lab-filter", reviewed: "#reviewed-filter", sort: "#sort-filter", layout: "#layout-filter" },
  labs: { q: "#results-search", type: "#lab-type-filter", headquarters: "#lab-country-filter", distribution: "#lab-distribution-filter", layout: "#layout-filter" },
  specifications: { q: "#results-search", type: "#specification-type-filter", scope: "#specification-scope-filter", status: "#specification-status-filter", license: "#specification-license-filter", lab: "#specification-lab-filter", layout: "#layout-filter" },
};

// The scope whose state the URL carries: the Directory's collection while
// results show. The front door, the Finder, Taxonomy, and API carry none.
function activeScope() {
  const view = $(".view.is-active")?.id;
  if (view === "directory") return state.directoryStage === "door" ? null : state.directoryCollection;
  return SCOPE_CONTROLS[view] ? view : null;
}

function readScopeControls(scope) {
  return Object.fromEntries(Object.entries(SCOPE_CONTROLS[scope] || {}).map(([key, selector]) => {
    const control = $(selector);
    return [key, control.type === "checkbox" ? (control.checked ? "1" : "") : control.value];
  }));
}

function allowedScopeValues(scope) {
  const allowed = Object.fromEntries(Object.entries(SCOPE_CONTROLS[scope] || {}).map(([key, selector]) => {
    const control = $(selector);
    if (control.type === "checkbox") return [key, new Set(["1"])];
    if (control.tagName === "SELECT") return [key, new Set([...control.options].filter(option => !option.disabled).map(option => option.value))];
    return [key, "text"];
  }));
  if (SORT_OPTIONS[scope]) {
    const sorts = new Set(SORT_OPTIONS[scope].filter(([value]) => value !== "match").map(([value]) => value));
    allowed.sort = sorts;
    allowed.browseSort = sorts;
  }
  return allowed;
}

// Rewrites the active scope's parameters in place: only `record` and
// leaving the front door push history (docs/WEB.md), so Back still closes a
// dialog and returns to the door. Quiet until the page has restored itself,
// so boot never writes a half-restored state.
function writeScopeURL() {
  if (!state.urlReady) return;
  const url = new URL(window.location.href);
  AppCore.SCOPE_URL_KEYS.forEach(key => url.searchParams.delete(key));
  const scope = activeScope();
  if (scope) {
    const values = readScopeControls(scope);
    if (SORT_OPTIONS[scope] && !sortChosenDuringQuery[scope] && sortBeforeQuery[scope]) values.browseSort = sortBeforeQuery[scope];
    for (const [key, value] of AppCore.scopeURLParams(scope, values)) url.searchParams.set(key, value);
    if (state.page[scope] > 1) url.searchParams.set("page", String(state.page[scope]));
  }
  // Every render and keystroke lands here, so this is the writer that spends
  // most of WebKit's history budget; writeURL skips an unchanged URL.
  writeURL(url);
}

// Scopes whose Sort control has "Best match": a query selects it unless the
// reader picked a sort since typing, and clearing the query gives back the
// sort from before (spec, Phase 1 "Order"). syncMatchSort runs wherever the
// query or the collection changes: typing, a Clear control, a handoff that
// clears the query, a collection switch, and a restore. So a sort chosen for
// one query never outlives it. Best match orders a query's matches, so it is
// offered only beside a query.
const SORT_OPTIONS = {
  systems: [["match", "Best match", true], ["score", "Editorial score"], ["stars", "GitHub stars"], ["reviewed", "Review date, newest first"], ["name", "Name"]],
  inference: [["match", "Best match", true], ["score", "Service score"], ["name", "Name"]],
  runtimes: [["match", "Best match", true], ["score", "Runtime score"], ["name", "Name"]],
  models: [["match", "Best match", true], ["score", "Review and access score"], ["release", "Release date, newest first"], ["name", "Name"]],
};
const sortBeforeQuery = {};
const sortChosenDuringQuery = {};
// One sort select serves every collection, so each collection's choice lives here.
const sortValue = {};
const layoutValue = {};

function rememberedSort(scope) {
  return sortValue[scope] || AppCore.SCOPE_URL_PARAMS[scope]?.sort || "";
}

function ensureSortOptions(scope) {
  const select = $("#sort-filter");
  const label = $("#sort-label");
  const options = SORT_OPTIONS[scope];
  if (!options) {
    label.hidden = true;
    delete label.dataset.sortScope;
    return;
  }
  label.hidden = false;
  label.dataset.sortScope = scope;
  const signature = options.map(([value]) => value).join(",");
  if (select.dataset.options !== signature) {
    select.innerHTML = options.map(([value, name, disabled]) => `<option value="${value}"${disabled ? " disabled" : ""}>${escapeHTML(name)}</option>`).join("");
    select.dataset.options = signature;
  }
  if (scope === "systems") updateScoreSortAvailability();
}

function syncLayoutButtons() {
  const layout = $("#layout-filter").value === "list" ? "list" : "cards";
  $("#directory").classList.toggle("is-list-view", layout === "list");
  $$("[data-set-layout]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.setLayout === layout)));
}

function syncMatchSort(scope) {
  if (!SORT_OPTIONS[scope]) return;
  const hasQuery = isSearching();
  let value = rememberedSort(scope);
  if (hasQuery && !sortChosenDuringQuery[scope] && value !== "match") {
    // A restored browseSort may already hold the sort from before the query;
    // keep it, because it is the one clearing gives back.
    sortBeforeQuery[scope] ??= value;
    value = "match";
  } else if (!hasQuery) {
    if (value === "match") value = sortBeforeQuery[scope] || AppCore.SCOPE_URL_PARAMS[scope].sort;
    delete sortBeforeQuery[scope];
    sortChosenDuringQuery[scope] = false;
  }
  if (scope === "systems" && !hasQuery && value === "score" && !$("#family-filter").value) value = "name";
  sortValue[scope] = value;
  if (scope !== state.directoryCollection) return;
  ensureSortOptions(scope);
  const select = $("#sort-filter");
  const match = select.querySelector('option[value="match"]');
  if (match) match.disabled = !hasQuery;
  if ([...select.options].some(option => option.value === value && !option.disabled)) select.value = value;
}

// The one query every collection reads (Phase 3 spec, section 1).
const currentQuery = () => $("#results-search").value;

// Whether a query searches at all: a query of stop words alone ("the", "me")
// holds no search word, so every filter lists what browsing lists, and the
// strip and an empty result treat it as browsing too.
const isSearching = (term = currentQuery()) => AppCore.parseSearchQuery(term).tokens.length > 0;

function syncMatchSorts() {
  Object.keys(SORT_OPTIONS).forEach(syncMatchSort);
}

// Every collection back to its first page: a page kept from one list
// belongs to no other, after a new query or a new page size.
function resetPages() {
  Object.keys(state.page).forEach(key => { state.page[key] = 1; });
}

// What a change to the one query resets: every collection's page, and each
// sort as syncMatchSort decides (docs/WEB.md, Phase 3 spec section 1).
function resetForQuery() {
  restoredSearch = null;
  resetPages();
  syncMatchSorts();
}

// Empties the one query, as the Finder's handoffs, Clear filters, "Browse
// all in Models", and the front door do.
function clearQuery() {
  $("#results-search").value = "";
  resetForQuery();
}

// Clear filters, in every collection: the collection's own controls return
// to their defaults, and the query, which every collection shares, clears
// everywhere (front-door spec, Phase 1). Cards | List is one setting for the
// whole results page, not a filter (ADR 054), so Clear keeps it (ruling
// R-T3-12), as clearScopeFacets does.
function resetCollection(scope) {
  if (scope === "systems") applyDirectoryDefaults();
  else {
    ensureSortOptions(scope);
    for (const [key, selector] of Object.entries(SCOPE_CONTROLS[scope])) {
      if (key !== "q" && key !== "layout") $(selector).value = AppCore.SCOPE_URL_PARAMS[scope][key] ?? "";
    }
    sortValue[scope] = AppCore.SCOPE_URL_PARAMS[scope].sort || "";
  }
  clearQuery();
  RESULT_VIEWS[scope].render();
  // Systems' defaults can change the family, which the strip's second row
  // shows, so it rebuilds; elsewhere only the counts move. The rail follows
  // the family on its own (syncFilterRail).
  if (scope === "systems") renderScopeStrip();
  else syncScopeStrip();
}

// The active collection gets the connection first. Always give other
// collections a turn, even when the selected index stalls. Counts stay
// provisional until the rows and every editorial index have settled.
let pendingScope;
function loadCatalogIndexes() {
  const scope = state.directoryCollection;
  if (pendingScope === scope) return;
  pendingScope = scope;
  const startOthers = () => {
    if (pendingScope !== scope) return;
    pendingScope = null;
    if (!isSearching()) return;
    if (missing(["all"]).length) {
      if (partial) reportPartial(missing(["all"]));
      else widenCatalog();
    }
    for (const name of CATALOG_INDEXES) fetchSearchIndex(name);
  };
  if (scope === "all") return startOthers();
  const primary = scope === "packs" ? ["packs", "systems"] : [scope];
  primary.forEach(name => fetchSearchIndex(name));
  const requests = primary.map(name => searchIndexRequests[name]).filter(Boolean);
  if (!requests.length) return startOthers();
  const deadline = setTimeout(startOthers, 1500);
  Promise.all(requests).then(() => { clearTimeout(deadline); startOthers(); });
}

// Typing repaints once the reader pauses (CR-21): the results, the strip's
// counts, and the URL follow 150 ms after the last keystroke, while the
// sort, a control's state rather than a paint, follows at once. The results
// region says it is busy meanwhile.
const RESULTS_PAUSE_MS = 150;
let resultsTimer = null;
function scheduleResults() {
  clearTimeout(resultsTimer);
  $(RESULT_VIEWS[state.directoryCollection].panel).setAttribute("aria-busy", "true");
  resultsTimer = setTimeout(flushResults, RESULTS_PAUSE_MS);
}

function flushResults() {
  clearTimeout(resultsTimer);
  resultsTimer = null;
  $$(".collection-panel[aria-busy]").forEach(panel => panel.removeAttribute("aria-busy"));
  if (!activeScope()) return;
  RESULT_VIEWS[state.directoryCollection].render();
  syncScopeStrip();
}

// A change to the query's text starts every collection on its first page.
// Typing on continues the same query, so a sort chosen during it stays.
function onQueryInput() {
  if (home.startingAll()) return;
  resetForQuery();
  if (isSearching()) loadCatalogIndexes();
  else loadMarks(state.directoryCollection);
  scheduleResults();
}

// The one match pass per query and index state, shared by the strip's
// counts and the empty result's pointers.
let matchCache = { key: null, matched: new Set() };
function currentMatches(term = currentQuery()) {
  const key = `${term}\u0000${CATALOG_INDEXES.filter(name => searchIndexes[name]).join(",")}`;
  if (matchCache.key !== key) matchCache = { key, matched: AppCore.queryMatches(term, collectionPayloads(), searchIndexes, { labelOf: searchLabel }) };
  return matchCache.matched;
}

function syncResultsHint(scope) {
  const input = $("#results-search");
  const full = RESULT_VIEWS[scope].placeholder;
  const collection = AppCore.COLLECTIONS.find(entry => entry.id === scope);
  input.placeholder = compactResults.matches || wantsList() ? `Search ${collection.short.toLowerCase()}` : full;
  input.setAttribute("aria-description", full);
}

function syncResultsBar(scope) {
  syncResultsHint(scope);
  ensureSortOptions(scope);
  syncLayoutButtons();
}

// A single live announcement, even when the desktop field contains the
// number and only the scope note needs to appear below it.
function renderResultCount(selector, total, suffix, progress = "") {
  const result = document.createElement("span");
  result.className = "result-total";
  result.textContent = total;
  if (!suffix) {
    $(selector).replaceChildren(progress, result);
    return;
  }
  const separator = document.createElement("span");
  separator.className = "count-divider";
  separator.textContent = " · ";
  const note = document.createElement("span");
  note.className = "score-note";
  note.textContent = suffix;
  $(selector).replaceChildren(progress, result, separator, note);
}

// The sidebar counts matches before facets. Only suppress the active
// number when it would repeat the total after filtering.
function syncActiveMatchCount() {
  const count = $(".scope-entry.is-active .scope-count");
  if (count) count.toggleAttribute("data-repeats-total", isSearching() && Number(count.textContent) === state.resultCounts[state.directoryCollection]);
}

// Update the sticky count and hide the badge key when no records remain.
function setSearchCount(scope, count) {
  const wasEmpty = state.resultCounts[scope] === 0;
  state.resultCounts[scope] = count;
  if (wasEmpty !== (count === 0)) syncBadgeLegend();
  syncActiveMatchCount();
  const selector = SCOPE_CONTROLS[scope]?.q;
  const input = selector && $(selector);
  const badge = input && input.parentElement.querySelector(".search-count");
  if (badge) badge.textContent = input.value.trim() ? `${count} ${count === 1 ? "result" : "results"}` : "";
}

// Applies the URL to one scope's controls before its first paint. Family goes
// first because it decides which roles and sorts Systems offers, the score
// sort among them. It goes first even beside a comparison, which decides the
// family itself (spec, "URL state and history"): restoreComparisonFromURL runs
// later and replaces a family that disagrees, so the URL then names the
// comparison's. Anything a control cannot take is removed from the URL rather
// than half-applied. Returns what it applied, for loadRestoredSearch.
function restoreScopeFromURL(scope) {
  if (!SCOPE_CONTROLS[scope]) return {};
  const url = new URL(window.location.href);
  if (scope === "systems" && url.searchParams.has("family")) {
    const family = url.searchParams.get("family");
    if ([...$("#family-filter").options].some(option => option.value === family)) {
      $("#family-filter").value = family;
      populateRoleFilter();
    }
  }
  ensureSortOptions(scope);
  const { values, rejected } = AppCore.readScopeURLParams(scope, url.searchParams, allowedScopeValues(scope));
  for (const [key, value] of Object.entries(values)) {
    if (key === "page") {
      state.page[scope] = value;
      continue;
    }
    // The sort clearing the query returns to; syncMatchSort keeps it
    // (`sortBeforeQuery[scope] ??= …`).
    if (key === "browseSort") {
      sortBeforeQuery[scope] = value;
      continue;
    }
    if (key === "sort") sortValue[scope] = value;
    if (key === "layout") layoutValue[scope] = value;
    const control = $(SCOPE_CONTROLS[scope][key]);
    if (control.type === "checkbox") control.checked = value === "1";
    else control.value = value;
  }
  if (rejected.length) {
    rejected.forEach(key => url.searchParams.delete(key));
    writeURL(url);
  }
  return values;
}

// A restored query searches what a typed one does: the indexes its search box
// loads on focus, with a repaint as each one lands. The first paint clamped a
// restored page to the pages the boot records alone fill, which can be fewer
// than the index fills, so each repaint puts that page back first, until the
// URL shows the reader has changed something since the page settled.
let restoredSearch;
function loadRestoredSearch(scope, page) {
  restoredSearch = page ? { scope, page, url: location.href } : null;
  loadCatalogIndexes();
}

function clearComparison({ updateURL = true } = {}) {
  state.comparison = { kind: null, profile: null, ids: [], limitReached: false };
  if ($("#comparison-dialog")?.open) $("#comparison-dialog").close();
  renderComparisonControls();
  syncDoorDots();
  if (updateURL) writeDirectoryURL();
}

// A tile's dot follows the comparison, so the index is rebuilt only when the
// comparison changes. Rebuilding it on every grid repaint, as each search
// index lands, would drop the focus and the click a reader has on a tile.
function syncDoorDots() {
  if (state.directoryStage === "door") renderCollectionIndex();
}

// The views where records can be compared, and so the only ones that show the
// comparison tray. activateView and every repaint decide through here, so a
// repaint that lands while another view is open, such as a search index or
// the exclusions list arriving, never unhides the tray over it.
const COMPARISON_VIEWS = ["directory"];

function renderComparisonControls() {
  const records = comparisonRecords();
  $$('[data-compare-kind]').forEach(button => {
    const selected = button.dataset.compareKind === state.comparison.kind && state.comparison.ids.includes(button.dataset.compareId);
    button.classList.toggle("is-selected", selected);
    button.setAttribute("aria-pressed", String(selected));
    const collection = comparisonCollection(button.dataset.compareKind);
    const record = collection ? collection.find(item => item.id === button.dataset.compareId) : null;
    button.setAttribute("aria-label", `${selected ? "Remove" : "Add"} ${record?.name || "item"} ${selected ? "from" : "to"} comparison`);
    button.textContent = selected ? "Selected" : "Compare";
  });
  const tray = $("#comparison-tray");
  if (!tray) return;
  const items = $("#comparison-tray-items");
  const buttons = items.querySelectorAll("button");
  // Capture focus before hiding an empty tray. Going from two picks to one
  // also changes the phone layout, so paint that state before restoring focus.
  const focused = [...buttons].indexOf(document.activeElement);
  tray.hidden = records.length === 0 || !COMPARISON_VIEWS.includes($(".view.is-active")?.id);
  // The strip's dots follow the comparison, updated in place.
  if (state.directoryStage === "results") syncScopeStrip();
  syncBadgeLegend();
  $("#comparison-tray-title").textContent = records.length === 1 ? "1 item selected" : `${records.length} items selected`;
  $("#comparison-open").disabled = records.length < 2;
  const selection = $("#comparison-selection");
  selection.textContent = `${records.length} selected`;
  if (tray.hidden || records.length < 2) selection.setAttribute("aria-expanded", "false");
  if (records.length !== buttons.length || records.some((item, i) => buttons[i].dataset.unselect !== item.id)) {
    items.innerHTML = records.map(item => `<button type="button" data-unselect="${escapeHTML(item.id)}" aria-label="Unselect ${escapeHTML(item.name)}"><span>${escapeHTML(item.name)}</span><span aria-hidden="true">×</span></button>`).join("");
    if (focused >= 0) {
      const next = items.children[focused] || items.lastElementChild || $(".result-count");
      next.focus();
    }
  }
  $("#comparison-status").textContent = state.comparison.limitReached
    ? "Four is the maximum. Remove an item before adding another."
    : records.length === 1 ? "Pick one more to compare" : "";
}

// The disclosure is a phone-only view of the existing selection. A single
// pick stays directly removable beside the prompt for a second one.
function initComparisonTray() {
  const tray = $("#comparison-tray");
  const toggle = $("#comparison-selection");
  const collapse = () => toggle.setAttribute("aria-expanded", "false");
  const dismissOutside = event => {
    if (toggle.getAttribute("aria-expanded") === "true" && !tray.contains(event.target)) collapse();
  };
  toggle.addEventListener("click", () => {
    toggle.setAttribute("aria-expanded", String(toggle.getAttribute("aria-expanded") !== "true"));
  });
  tray.addEventListener("keydown", event => {
    if (event.key === "Escape" && toggle.getAttribute("aria-expanded") === "true") {
      collapse();
      toggle.focus();
    }
  });
  document.addEventListener("pointerdown", dismissOutside);
  document.addEventListener("focusin", dismissOutside);
  mobileLayout.addEventListener("change", collapse);
  $("#comparison-open").addEventListener("click", openComparison);
  $("#comparison-clear").addEventListener("click", () => {
    clearComparison();
    $(".result-count")?.focus();
  });
  $("#comparison-tray-items").addEventListener("click", event => {
    const button = event.target.closest("[data-unselect]");
    if (button) toggleComparison(state.comparison.kind, button.dataset.unselect);
  });
}

function toggleComparison(kind, id) {
  const collection = comparisonCollection(kind);
  const record = collection ? collection.find(item => item.id === id) : null;
  if (!record) return;
  state.comparison = AppCore.updateComparisonSelection(state.comparison, { kind, profile: record.score_profile, id });
  renderComparisonControls();
  syncDoorDots();
  writeDirectoryURL();
}

function restoreComparisonFromURL() {
  const url = new URL(window.location.href);
  const raw = url.searchParams.get("compare");
  if (!raw) return false;
  const separator = raw.indexOf(":");
  const kind = raw.slice(0, separator);
  const referencedIds = raw.slice(separator + 1).split(",").filter(Boolean);
  const ids = [...new Set(referencedIds)];
  const collection = comparisonCollection(kind);
  const records = collection ? ids.map(id => collection.find(item => item.id === id)).filter(Boolean) : [];
  const profiles = new Set(records.map(item => item.score_profile));
  if (separator < 1 || referencedIds.length > 4 || records.length !== ids.length || !records.length || profiles.size !== 1 || profiles.has(undefined)) {
    url.searchParams.delete("compare");
    writeURL(url);
    return false;
  }
  const profile = [...profiles][0];
  state.comparison = { kind, profile, ids, limitReached: false };
  if (kind === "system") {
    state.directoryRoles = null;
    state.directoryRolesLabel = null;
    // A role restored from the URL stays when the comparison's family offers
    // it; populateRoleFilter falls back to All roles when it does not.
    $("#family-filter").value = records[0].system_family;
    populateRoleFilter();
    updateScoreSortAvailability();
    setDirectoryCollection("systems", { updateURL: false, preserveControls: true });
  } else if (kind === "model") {
    setDirectoryCollection("models", { updateURL: false, preserveControls: true });
    activateView("directory");
  } else {
    setDirectoryCollection(kind === "runtime" ? "runtimes" : "inference", { updateURL: false, preserveControls: true });
  }
  renderComparisonControls();
  writeDirectoryURL();
  return true;
}

function populateFilters() {
  const defaults = AppCore.directoryDefaults();
  const family = $("#family-filter");
  state.taxonomy.system_families.forEach(item => family.insertAdjacentHTML("beforeend", `<option value="${escapeHTML(item.id)}">${escapeHTML(item.name)}</option>`));
  family.value = defaults.family;
  populateRoleFilter();
  state.taxonomy.agent_relations.forEach(item => $("#agent-filter").insertAdjacentHTML("beforeend", `<option value="${escapeHTML(item.id)}">${escapeHTML(item.name)}</option>`));
  state.taxonomy.architectures.forEach(item => $("#architecture-filter").insertAdjacentHTML("beforeend", `<option value="${escapeHTML(item.id)}">${escapeHTML(item.name)}</option>`));
  const publishedDeployments = new Set(state.projects.flatMap(project => project.deployment));
  state.taxonomy.deployment_modes.filter(item => publishedDeployments.has(item.id)).forEach(item => $("#deployment-filter").insertAdjacentHTML("beforeend", `<option value="${escapeHTML(item.id)}">${escapeHTML(item.name)}</option>`));
  const publishedInterfaces = new Set(state.projects.flatMap(project => project.agent_interfaces || []));
  state.taxonomy.agent_interfaces.filter(item => publishedInterfaces.has(item.id)).forEach(item => $("#agent-interface-filter").insertAdjacentHTML("beforeend", `<option value="${escapeHTML(item.id)}">${escapeHTML(item.name)}</option>`));
  const publishedCapabilities = new Set(state.projects.flatMap(project => project.agent_capabilities || []));
  state.taxonomy.agent_capabilities.filter(item => publishedCapabilities.has(item.id)).forEach(item => $("#capability-filter").insertAdjacentHTML("beforeend", `<option value="${escapeHTML(item.id)}">${escapeHTML(item.name)}</option>`));
  const publishedRetrievalModes = new Set(state.projects.flatMap(project => project.retrieval_modes || []));
  state.taxonomy.retrieval_modes.filter(item => publishedRetrievalModes.has(item.id)).forEach(item => $("#retrieval-filter").insertAdjacentHTML("beforeend", `<option value="${escapeHTML(item.id)}">${escapeHTML(item.name)}</option>`));
  const publishedSourceModels = new Set(state.projects.map(project => project.source_model));
  state.taxonomy.source_models.filter(item => publishedSourceModels.has(item.id)).forEach(item => $("#source-model-filter").insertAdjacentHTML("beforeend", `<option value="${escapeHTML(item.id)}">${escapeHTML(item.name)}</option>`));
  const publishedLicenses = new Set(state.projects.flatMap(project => project.licenses));
  state.taxonomy.licenses.filter(item => publishedLicenses.has(item.id)).forEach(item => $("#license-filter").insertAdjacentHTML("beforeend", `<option value="${escapeHTML(item.id)}">${escapeHTML(item.id)} — ${escapeHTML(item.name)}</option>`));
  updateScoreSortAvailability();
}

function populateRoleFilter() {
  const role = $("#role-filter");
  const selected = role.value;
  const family = $("#family-filter").value;
  const publishedRoles = new Set(state.projects
    .filter(project => !family || project.system_family === family)
    .map(project => project.primary_role));
  const roles = state.taxonomy.primary_roles.filter(item => publishedRoles.has(item.id));
  role.innerHTML = '<option value="">All roles</option>' + roles.map(item => `<option value="${escapeHTML(item.id)}">${escapeHTML(item.name)}</option>`).join("");
  if (roles.some(item => item.id === selected)) role.value = selected;
}

// Every scored collection populates its filters the same way: for each taxonomy
// group, list only the values the published records actually use, so a filter
// never offers a choice that returns nothing. Adding a collection is a row here.
const COLLECTION_FILTERS = {
  specifications: {
    records: () => state.specifications,
    groups: [
      ["specification_types", "#specification-type-filter", item => [item.specification_type]],
      ["specification_scopes", "#specification-scope-filter", item => [item.scope]],
      ["specification_statuses", "#specification-status-filter", item => [item.status]],
    ],
    // Licences read "MIT — Massachusetts Institute of Technology License".
    licenseFilter: "#specification-license-filter",
  },
  inference: {
    records: () => state.inferenceServices,
    groups: [
      ["inference_service_types", "#inference-type-filter", item => [item.service_type]],
      ["inference_delivery_modes", "#inference-delivery-filter", item => item.delivery_modes],
      ["inference_model_sources", "#inference-model-source-filter", item => item.model_sources],
      ["inference_api_styles", "#inference-api-filter", item => item.api_styles],
    ],
  },
  runtimes: {
    records: () => state.localRuntimes,
    groups: [
      ["local_runtime_types", "#runtime-type-filter", item => [item.runtime_type]],
      ["runtime_accelerators", "#runtime-accelerator-filter", item => item.accelerators],
      ["runtime_model_formats", "#runtime-format-filter", item => item.model_formats],
      ["inference_api_styles", "#runtime-api-filter", item => item.api_styles],
    ],
  },
  models: {
    records: () => state.models,
    groups: [
      ["model_types", "#model-type-filter", item => [item.model_type]],
      ["model_distribution_modes", "#model-distribution-filter", item => item.distribution_modes || []],
      ["model_modalities", "#model-modality-filter", item => [
        ...item.source_metadata.modalities.input, ...item.source_metadata.modalities.output,
      ]],
      ["source_models", "#model-source-filter", item => item.source_model ? [item.source_model] : []],
    ],
    licenseFilter: "#model-license-filter",
  },
  packs: {
    records: () => state.packs,
    groups: [
      ["pack_types", "#pack-type-filter", item => [item.pack_type]],
      ["pack_hosts", "#pack-host-filter", item => item.hosts],
      ["pack_install_mechanisms", "#pack-install-filter", item => [item.install_mechanism]],
    ],
    licenseFilter: "#pack-license-filter",
  },
  labs: {
    records: () => state.labs,
    groups: [
      ["lab_types", "#lab-type-filter", item => [item.lab_type]],
      ["countries", "#lab-country-filter", item => [item.headquarters]],
      ["model_distribution_modes", "#lab-distribution-filter", item => labRelationsFor(item).models.flatMap(model => model.distribution_modes || [])],
    ],
  },
  robots: {
    records: () => state.robots,
    groups: [
      ["robot_form_factors", "#robot-form-factor-filter", item => [item.form_factor]],
      ["robot_ai_bases", "#robot-ai-basis-filter", item => item.ai_basis],
      ["robot_availability", "#robot-availability-filter", item => [item.availability]],
      ["project_statuses", "#robot-status-filter", item => [item.status]],
    ],
  },
};

// Each collection's Lab filter lists, A–Z, the labs that join at least one of
// its records, Models included (ruling R-T3-7, AppCore.joinedLabs).
function populateLabFilters() {
  for (const [selector, records] of [
    ["#system-lab-filter", state.projects], ["#inference-lab-filter", state.inferenceServices],
    ["#runtime-lab-filter", state.localRuntimes], ["#model-lab-filter", state.models],
    ["#specification-lab-filter", state.specifications],
  ]) {
    if (!records.length || $(selector).options.length > 1) continue;
    AppCore.joinedLabs(labDirectory(), records, state.labMembership).forEach(lab =>
      $(selector).insertAdjacentHTML("beforeend", `<option value="${escapeHTML(lab.id)}">${escapeHTML(lab.name)}</option>`));
  }
}

function populateCollectionFilters(added) {
  for (const [key, collection] of Object.entries(COLLECTION_FILTERS)) {
    if (!added.has(key)) continue;
    const records = collection.records();
    for (const [group, selector, values] of collection.groups) {
      const published = new Set(records.flatMap(values));
      state.taxonomy[group]
        .filter(item => published.has(item.id))
        .forEach(item => $(selector).insertAdjacentHTML("beforeend", `<option value="${escapeHTML(item.id)}">${escapeHTML(selector === "#model-source-filter" ? item.model_name : item.name)}</option>`));
    }
    if (!collection.licenseFilter) continue;
    const licenses = new Set(records.flatMap(item => item.licenses || []));
    state.taxonomy.licenses.filter(item => licenses.has(item.id)).forEach(item =>
      $(collection.licenseFilter).insertAdjacentHTML("beforeend", `<option value="${escapeHTML(item.id)}">${escapeHTML(item.id)} — ${escapeHTML(item.name)}</option>`)
    );
  }
}

function updateScoreSortAvailability() {
  if ($("#sort-label").dataset.sortScope !== "systems") return;
  const scoreOption = $("#sort-filter").querySelector('option[value="score"]');
  if (!scoreOption) return;
  const hasFamily = Boolean($("#family-filter").value);
  scoreOption.disabled = !hasFamily;
  if (!hasFamily && $("#sort-filter").value === "score") {
    $("#sort-filter").value = "name";
    sortValue.systems = "name";
  }
}

function applyDirectoryDefaults() {
  clearComparison();
  const defaults = AppCore.directoryDefaults();
  state.directoryRoles = null;
  state.directoryRolesLabel = null;
  $("#family-filter").value = defaults.family;
  $("#role-filter").value = defaults.role;
  populateRoleFilter();
  $("#source-model-filter").value = defaults.sourceModel;
  $("#license-filter").value = defaults.license;
  $("#agent-filter").value = defaults.agent;
  $("#architecture-filter").value = defaults.architecture;
  $("#deployment-filter").value = defaults.deployment;
  $("#agent-interface-filter").value = defaults.agentInterface;
  $("#capability-filter").value = defaults.capability;
  $("#retrieval-filter").value = defaults.retrieval;
  $("#status-filter").value = defaults.status;
  ensureSortOptions("systems");
  $("#sort-filter").value = defaults.sort;
  sortValue.systems = defaults.sort;
  $("#local-filter").value = defaults.localOnly ? "1" : "";
  $("#system-lab-filter").value = "";
  updateScoreSortAvailability();
  syncBadgeLegend();
}


// Every registry function reads the boot payloads in this shape.
function collectionPayloads() {
  return {
    projects: state.projects, services: state.inferenceServices, runtimes: state.localRuntimes, models: state.models,
    packs: state.packs, robots: state.robots, labs: state.labs, specifications: state.specifications,
  };
}

function collectionEmblem(entry) {
  return AppCore.collectionEmblem(entry);
}

function collectionStateFor(id) {
  return AppCore.collectionState(id, {
    comparisonKind: state.comparison.ids.length ? state.comparison.kind : null,
    finderRoles: state.directoryRoles,
  });
}

// A state dot is decoration with a hidden label, so the entry's accessible
// name still starts with the collection's name and count.
function stateDot(kind) {
  if (kind === "compare") return '<span class="state-dot is-compare" title="A comparison is in progress here"><span class="visually-hidden">A comparison is in progress here</span></span>';
  if (kind === "finder") return '<span class="state-dot is-finder" title="Finder roles applied"><span class="visually-hidden">Finder roles applied</span></span>';
  return "";
}

function renderCollectionIndex() {
  for (const tile of $$("#collection-index [data-tile]")) {
    tile.querySelector(".state-dot")?.remove();
    tile.insertAdjacentHTML("beforeend", stateDot(collectionStateFor(tile.dataset.tile)));
  }
}

const mobileLayout = window.matchMedia("(max-width: 767px)");
const compactResults = window.matchMedia("(max-width: 1000px)");
const shortDesktop = window.matchMedia("(min-width: 1001px) and (max-height: 800px)");

function rememberCollectionControls(scope) {
  layoutValue[scope] = $("#layout-filter").value || layoutValue[scope] || "cards";
  if (SORT_OPTIONS[scope] && $("#sort-label").dataset.sortScope === scope) sortValue[scope] = $("#sort-filter").value || sortValue[scope];
}

// A role tile opens Systems narrowed to that family and role, by name, as a
// list. Name order is the handoff so the list is not a ranking; a family is
// selected, so the catalog's own score column is present.
function openRole(roleId) {
  if (deferScope("systems", () => openRole(roleId))) return;
  const role = state.taxonomy.primary_roles.find(item => item.id === roleId);
  if (!role) return;
  const family = role.family;
  if (state.directoryCollection !== "systems") rememberCollectionControls(state.directoryCollection);
  leaveFrontDoor();
  wearResults("systems");
  clearScopeFacets("systems", { focus: false });
  $("#status-filter").value = "active";
  $("#family-filter").value = family;
  populateRoleFilter();
  $("#role-filter").value = roleId;
  ensureSortOptions("systems");
  $("#sort-filter").value = "name";
  sortValue.systems = "name";
  $("#layout-filter").value = "list";
  layoutValue.systems = "list";
  syncLayoutButtons();
  updateScoreSortAvailability();
  state.page.systems = 1;
  home.syncFamily(family);
  setDirectoryCollection("systems", { preserveControls: true });
  $("#result-count")?.focus({ preventScroll: true });
}

// Models, Systems, Labs, and Robots on the front door are entry points into the
// same results surface. Models are Atlas-reviewed releases by release date, and
// systems are active records by review date. Each opens as cards.
function openNewest(kind) {
  if (deferScope(stageScopes[kind], () => openNewest(kind))) return;
  const scope = { model: "models", system: "systems", lab: "labs", robot: "robots" }[kind];
  if (!scope) return;
  if (state.directoryCollection !== scope) rememberCollectionControls(state.directoryCollection);
  leaveFrontDoor();
  wearResults(scope);
  clearScopeFacets(scope, { focus: false });
  if (kind === "model") {
    ensureSortOptions("models");
    $("#reviewed-filter").value = "1";
    $("#sort-filter").value = "release";
    sortValue.models = "release";
    state.page.models = 1;
  } else if (kind === "system") {
    $("#status-filter").value = "active";
    $("#family-filter").value = "";
    populateRoleFilter();
    ensureSortOptions("systems");
    $("#sort-filter").value = "reviewed";
    sortValue.systems = "reviewed";
    updateScoreSortAvailability();
    state.page.systems = 1;
  } else state.page[scope] = 1;
  $("#layout-filter").value = "cards";
  layoutValue[scope] = "cards";
  syncLayoutButtons();
  setDirectoryCollection(scope, { preserveControls: true });
  $(".result-count")?.focus({ preventScroll: true });
}

// Old element links land on the role's list. A record that belongs to the
// role opens its dialog; anything else is dropped rather than half-applied.
function absorbElementParams(url) {
  const params = url.searchParams;
  if (!params.has("element")) return;
  const roleId = params.get("element");
  const recordId = params.get("elementRecord");
  params.delete("element");
  params.delete("elementRecord");
  const role = (state.taxonomy.primary_roles || []).find(item => item.id === roleId);
  if (!role) {
    writeURL(url);
    return;
  }
  params.set("collection", "systems");
  params.set("family", role.family);
  params.set("role", roleId);
  if (!params.has("sort")) params.set("sort", "name");
  params.set("layout", "list");
  const project = state.projects.find(item => item.id === recordId && item.primary_role === roleId);
  if (project) params.set("record", `system:${project.id}`);
  writeURL(url);
}


// Leaving the front door pushes one history entry, so Back returns to it;
// every change inside results keeps replacing (front-door spec, "URL state
// and history"). Pushing the current URL first, then replacing it with the
// new state, spends one history call, within WebKit's budget (writeURL).
// Returns whether it left the door, so a caller can hand on the focus the
// hidden door held.
function leaveFrontDoor() {
  if (state.directoryStage !== "door") return false;
  try { window.history.pushState(null, "", window.location.href); } catch {}
  state.directoryStage = "results";
  return true;
}

// The front door is a clean start: the query is cleared, so no tile opens
// with a search the door's empty box never showed.
function showFrontDoor({ updateURL = true } = {}) {
  home.marks();
  state.directoryStage = "door";
  if (currentQuery()) clearQuery();
  $$(".collection-panel").forEach(panel => { panel.hidden = true; });
  $("#scope-strip").hidden = true;
  $("#results-bar").hidden = true;
  $("#results-frame").hidden = true;
  $("#directory").classList.remove("is-results");
  $("#front-door").hidden = false;
  $("#hero-kicker").hidden = false;
  $("#directory-title").classList.remove("visually-hidden");
  syncStickyClearance();
  syncMobileNavigation();
  renderCollectionIndex();
  syncBadgeLegend();
  if (updateURL) {
    writeDirectoryURL();
    writeScopeURL();
  }
}

// The heading stays in the page, visually hidden, because activateView lands
// focus on it when a switch into the Directory leaves another view.
function showResults() {
  home.endAll();
  if (!isSearching() || !catalogIndexesPending()) loadMarks(state.directoryCollection);
  state.directoryStage = "results";
  $("#front-door").hidden = true;
  $("#hero-kicker").hidden = true;
  $("#directory-title").classList.add("visually-hidden");
  $("#scope-strip").hidden = false;
  $("#results-bar").hidden = false;
  $("#results-frame").hidden = false;
  const panel = $(".collection-panel");
  if (panel) panel.hidden = false;
  $("#directory").classList.add("is-results");
  syncMobileNavigation();
}

// The sidebar and the small-screen picker use the same collection buttons.
// Rebuild only on scope changes. Counts and state dots update in place so
// that a search settling under the pointer never loses a click.
const FAMILY_ORDER = ["memory_system", "agent_system", "assistant_system"];
function scopeHeading() {
  const role = state.directoryCollection === "systems" && $("#role-filter").value;
  return role ? roleName(role) : AppCore.COLLECTIONS.find(entry => entry.id === state.directoryCollection).name;
}

function renderScopeStrip() {
  const strip = $("#scope-strip");
  const focused = strip.contains(document.activeElement) ? document.activeElement : null;
  const focusKey = focused?.dataset.openCollection !== undefined
    ? `[data-open-collection="${focused.dataset.openCollection}"]`
    : focused?.dataset.familyEntry !== undefined ? `[data-family-entry="${focused.dataset.familyEntry}"]` : null;
  const entries = AppCore.COLLECTIONS.map(entry => {
    if (!home.summary.tiles.some(tile => tile.id === entry.id)) return "";
    const pressed = entry.id === state.directoryCollection;
    // Keep an initial as a fallback for any future collection without a glyph.
    const emblem = collectionEmblem(entry) || `<span class="scope-monogram" aria-hidden="true">${escapeHTML(AppCore.monogramGlyph(entry.name))}</span>`;
    return `<button type="button" class="scope-entry${pressed ? " is-active" : ""}" data-open-collection="${escapeHTML(entry.id)}" aria-pressed="${pressed}">${emblem}<span class="scope-name">${escapeHTML(entry.name)}</span><strong class="scope-count"></strong><span class="scope-count-label visually-hidden"></span></button>`;
  }).join("");
  const familyRow = state.directoryCollection === "systems" ? renderFamilyRow() : "";
  strip.innerHTML = `<button type="button" class="scope-caption" data-scope-picker aria-expanded="false" aria-controls="collection-options"></button>
    <div class="scope-row" id="collection-options"><h2>Collections</h2>${entries}</div>
    <div class="scope-context"><h2 class="scope-heading">${escapeHTML(scopeHeading())}</h2>${familyRow}</div>
    <button type="button" class="options-caption" data-scope-picker aria-expanded="false" aria-controls="results-options"></button>`;
  syncScopeStrip();
  if (focusKey) focusScopeControl(strip.querySelector(focusKey));
  syncStickyClearance();
}

function focusScopeControl(button) {
  if (!button) return;
  const picker = button.closest(".family-row, .scope-row").previousElementSibling;
  (picker.getClientRects().length ? picker : button).focus({ preventScroll: true });
}

function initScopePickers() {
  const strip = $("#scope-strip");
  const options = $("#results-options");
  const close = () => strip.querySelector('[data-scope-picker][aria-expanded="true"]')?.setAttribute("aria-expanded", "false");
  const dismiss = () => {
    close();
    strip.querySelector(".options-caption")?.focus({ preventScroll: true });
  };
  $("#options-done").addEventListener("click", dismiss);
  strip.addEventListener("click", event => {
    const picker = event.target.closest("[data-scope-picker]");
    if (!picker) return;
    const expand = picker.getAttribute("aria-expanded") === "false";
    close();
    if (expand) {
      picker.setAttribute("aria-expanded", "true");
      const panel = document.getElementById(picker.getAttribute("aria-controls"));
      panel.querySelector('label:not([hidden]) select, [aria-pressed="true"]').focus({ preventScroll: panel === options });
    }
  });
  document.addEventListener("keydown", event => {
    const open = strip.querySelector('[data-scope-picker][aria-expanded="true"]');
    if (open && event.key === "Escape") {
      close();
      open.focus();
    }
  });
  const dismissOutside = event => {
    if (!strip.contains(event.target) && !(options.contains(event.target) && mobileLayout.matches)) close();
  };
  document.addEventListener("pointerdown", dismissOutside);
  document.addEventListener("focusin", dismissOutside);
  compactResults.addEventListener("change", () => {
    close();
    if (!strip.hidden) syncResultsHint(state.directoryCollection);
  });
  mobileLayout.addEventListener("change", close);
  shortDesktop.addEventListener("change", () => {
    close();
    syncScopeStrip();
  });
}

// The picker changes only the presentation of the existing controls. Their
// values remain authoritative through searches, history and width changes.
function syncOptionsCaption() {
  const button = $(".options-caption");
  if (!button) return;
  const sort = $("#sort-label").hidden ? null : $("#sort-filter").selectedOptions[0];
  const layout = wantsList() ? "List" : "Cards";
  const order = { name: "Name", score: "Score", match: "Match", reviewed: "Review", release: "Release", stars: "Stars" };
  button.textContent = sort ? `${order[sort.value] || sort.textContent} · ${layout}` : layout;
  button.setAttribute("aria-label", sort ? `Sort by ${sort.textContent}, ${layout} layout` : `Change layout, ${layout}`);
}

function renderFamilyRow() {
  const current = $("#family-filter").value;
  const entry = (value, label) => `<button type="button" class="family-entry${value === current ? " is-active" : ""}" data-family-entry="${escapeHTML(value)}" aria-pressed="${value === current}">${label} <strong></strong></button>`;
  const families = FAMILY_ORDER.map(id => entry(id, escapeHTML(AppCore.FAMILY_SHORT_NAMES[id])));
  return `<button type="button" class="family-caption" data-scope-picker aria-expanded="false" aria-controls="family-options"></button>
    <div id="family-options" class="family-row" role="group" aria-label="System families">${entry("", "All families")}${families.join("")}</div>`;
}

// Fills the strip's counts, caption, and dots in place. While a query is
// present each entry counts its matches in its default view and says so;
// otherwise what that view lists (Phase 3 spec, section 2).
function syncScopeStrip() {
  const strip = $("#scope-strip");
  if (strip.hidden || !strip.firstElementChild) return;
  syncOptionsCaption();
  const payloads = collectionPayloads();
  const searching = isSearching();
  const progress = $("#search-progress");
  const pending = searching && (widening || catalogIndexesPending());
  const incomplete = searching && !pending && searchIndexes.models && !modelDescriptions;
  progress.hidden = !pending && !incomplete;
  if (incomplete) {
    if (!progress.firstElementChild) {
      progress.innerHTML = 'Partial results. <button type="button" class="link-button" data-retry-descriptions>Retry model descriptions</button>';
    }
  } else {
    const message = pending ? "Updating counts…" : "";
    if (progress.textContent !== message) progress.textContent = message;
  }
  const matched = searching ? currentMatches() : null;
  const counts = searching ? AppCore.collectionMatchCounts(matched, payloads) : null;
  const matchWord = count => (count === 1 ? " match" : " matches");
  for (const button of strip.querySelectorAll(".scope-entry")) {
    const id = button.dataset.openCollection;
    const count = searching ? counts[id] : installed.has(id)
      ? AppCore.collectionCount(id, payloads).count : home.summary.tiles.find(tile => tile.id === id).count;
    button.querySelector(".scope-count").textContent = String(count);
    button.querySelector(".scope-count-label").textContent = searching ? matchWord(count) : "";
    // A dot is replaced only when it changes, so a click on it is not lost.
    const dot = stateDot(collectionStateFor(id));
    const current = button.querySelector(".state-dot");
    if ((current?.outerHTML ?? "") !== dot) {
      current?.remove();
      button.insertAdjacentHTML("beforeend", dot);
    }
    if (id === state.directoryCollection) {
      const name = AppCore.COLLECTIONS.find(entry => entry.id === id).name;
      const caption = strip.querySelector(".scope-caption");
      caption.dataset.activeCollection = id;
      caption.textContent = shortDesktop.matches ? "Collections" : name;
      if (shortDesktop.matches && dot) caption.insertAdjacentHTML("beforeend", dot);
      const action = shortDesktop.matches ? "switch collections" : "switch collection";
      caption.setAttribute("aria-label", `${name} ${count}${searching ? matchWord(count) : ""}, ${action}`);
    }
  }
  syncActiveMatchCount();
  const families = AppCore.familyMatchCounts(matched, payloads);
  strip.querySelectorAll(".family-entry").forEach(button => {
    const family = button.dataset.familyEntry;
    const count = families[family] ?? 0;
    button.querySelector("strong").textContent = String(count);
    if (button.classList.contains("is-active")) {
      const caption = strip.querySelector(".family-caption");
      const name = AppCore.FAMILY_SHORT_NAMES[family] || "All families";
      caption.textContent = name;
      caption.setAttribute("aria-label", `${name} ${count}, switch system family`);
    }
  });
}

// The rail: the active collection's filter groups (AppCore.FILTER_GROUPS),
// drawn from the hidden select that holds each one's value (ruling R-P3-1).
// Its values are the select's options, in their order, with "Any" first;
// each counts what choosing it would list, given the query and every other
// choice. It is built for one collection and, in Systems, one family, which
// decides the roles on offer: syncFilterRail builds it once when either
// changes, and otherwise updates it in place, so focus stays on the radio a
// reader is moving through.
const FILTER_SHOWN = 8;
const expandedGroups = new Set();
let railBuiltFor = null;
const railFor = () => (state.directoryCollection === "systems" ? `systems:${$("#family-filter").value}` : state.directoryCollection);

// Every record a collection holds, before any filter or query: its boot
// payload, which collectionPayloads names by kind rather than collection.
const PAYLOAD_KEYS = { systems: "projects", inference: "services" };
const collectionRecords = scope => collectionPayloads()[PAYLOAD_KEYS[scope] ?? scope] || [];

// What the rail counts: the collection's records the query matches, and in
// Systems those in the family and, unless `finderRoles` is false, the
// Finder's role set, which no group holds.
function railRecords(scope, { finderRoles = true } = {}) {
  const searching = isSearching();
  const matched = searching ? currentMatches() : null;
  const inQuery = record => !matched || matched.has(record);
  if (scope === "systems") {
    const outsideGroups = { family: $("#family-filter").value, roles: finderRoles ? state.directoryRoles : null };
    return state.projects.filter(project => AppCore.matchesFamilyAndRoles(project, outsideGroups) && inQuery(project));
  }
  // Pack facets narrow packs alone (ADR 035), so their counts are packs.
  return collectionRecords(scope).filter(inQuery);
}

// A group shows once at least two of its values list records in the whole
// collection, or while it holds a choice; a group of one offers no choice.
function railGroups(scope) {
  const values = readScopeControls(scope);
  const records = collectionRecords(scope);
  const ctx = { labs: state.labMembership };
  return AppCore.FILTER_GROUPS[scope].filter(group => {
    const used = new Set(records.flatMap(record => group.values(record, ctx)));
    const chosen = values[group.key] ?? "";
    return used.size >= 2 || (chosen !== "" && chosen !== (AppCore.SCOPE_URL_PARAMS[scope][group.key] ?? ""));
  });
}

function filterOptionsMarkup(scope, prefix, key) {
  const select = $(SCOPE_CONTROLS[scope][key]);
  const chosen = select.value;
  const options = [...select.options].filter(option => option.value !== "");
  const expanded = expandedGroups.has(`${scope}:${key}`);
  const shown = expanded ? options : options.filter((option, index) => index < FILTER_SHOWN || option.value === chosen);
  const radio = (value, text) => `<label class="filter-option"><input type="radio" name="${prefix}-${escapeHTML(key)}" value="${escapeHTML(value)}"${value === chosen ? " checked" : ""}> <span>${escapeHTML(text)}</span>${value ? '<span class="filter-count"></span>' : ""}</label>`;
  const more = !expanded && options.length > shown.length ? `<button type="button" class="link-button filter-more" data-filter-more="${escapeHTML(key)}">Show all ${options.length}</button>` : "";
  return `${radio("", "Any")}${shown.map(option => radio(option.value, option.textContent)).join("")}${more}`;
}

function filterGroupsMarkup(scope, prefix, groups) {
  const note = scope === "packs" ? '<p class="filter-note">Counts are packs; installed systems follow the search only.</p>' : "";
  return note + groups.map(({ key, name }, index) => {
    const open = prefix === "rail" && index === 0;
    return `<details${open ? " open" : ""}>
      <summary>${escapeHTML(name)}<span class="sheet-value"></span></summary>
      <fieldset class="filter-group" data-filter-group="${escapeHTML(key)}">
        <legend class="visually-hidden">${escapeHTML(name)}</legend>
        ${filterOptionsMarkup(scope, prefix, key)}
      </fieldset>
    </details>`;
  }).join("");
}

// A collection with no group to show, as All, which has none, gets no rail
// and no Filters button, rather than an empty column or sheet.
function renderFilterRail() {
  const scope = state.directoryCollection;
  railBuiltFor = railFor();
  const groups = railGroups(scope);
  const hasGroups = groups.length > 0;
  $("#filter-rail").hidden = !hasGroups;
  $("#filters-button").hidden = !hasGroups;
  $("#results-frame").classList.toggle("has-rail", hasGroups);
  $("#filter-rail .filter-groups").innerHTML = hasGroups ? filterGroupsMarkup(scope, "rail", groups) : "";
  if ($("#filter-sheet").open) {
    $("#filter-sheet .filter-groups").innerHTML = filterGroupsMarkup(scope, "sheet", groups);
  } else {
    // A closed sheet can still contain controls for the previous collection.
    $("#filter-sheet .filter-groups").replaceChildren();
  }
  syncFilterRail();
}

// Counts, disabled states, checked radios, the chips, the Filters button's
// count, and an open sheet's "Show N results", in place; every repaint of
// the collection ends here.
function syncFilterRail() {
  const scope = state.directoryCollection;
  if (railBuiltFor !== railFor()) return renderFilterRail();
  const values = readScopeControls(scope);
  const heading = $(".scope-heading");
  const title = scopeHeading();
  if (heading && heading.textContent !== title) heading.textContent = title;
  syncOptionsCaption();
  const groups = AppCore.FILTER_GROUPS[scope];
  const ctx = { labs: state.labMembership };
  const counts = AppCore.filterGroupCounts(railRecords(scope), values, groups, ctx);
  // Choosing a role replaces the Finder's role set, so Role counts without it.
  if (scope === "systems" && state.directoryRoles) {
    counts.role = AppCore.filterGroupCounts(railRecords(scope, { finderRoles: false }), values, groups, ctx).role;
  }
  for (const container of $$("#filter-rail .filter-groups, #filter-sheet .filter-groups")) {
    for (const fieldset of container.querySelectorAll("[data-filter-group]")) {
      const key = fieldset.dataset.filterGroup;
      const chosen = values[key] ?? "";
      const label = fieldset.closest("details").querySelector(".sheet-value");
      const selection = $(SCOPE_CONTROLS[scope][key]).selectedOptions[0];
      const defaultValue = AppCore.SCOPE_URL_PARAMS[scope][key] ?? "";
      const finder = key === "role" && scope === "systems" && state.directoryRolesLabel;
      label.textContent = chosen === defaultValue ? finder || "" : chosen ? selection?.textContent || chosen : "Any";
      for (const input of fieldset.querySelectorAll("input[type=radio]")) {
        const count = input.value ? counts[key]?.get(input.value) || 0 : null;
        const label = input.closest(".filter-option");
        if (count !== null) label.querySelector(".filter-count").textContent = String(count);
        input.checked = input.value === chosen;
        input.disabled = count === 0 && !input.checked;
      }
    }
  }
  renderFilterChips(scope, values);
  if ($("#filter-sheet").open) syncFilterSheetButton();
}

// Every non-default choice as a removable chip, then Clear filters, which
// also clears the query (docs/WEB.md). The Finder's role set keeps its own
// chip. The row shows only while it holds a chip (ruling R-T3-8). The chips
// are replaced only when one changes, so a repaint never takes the focus or
// a click from one.
let chipMarkup = null;
// A grid repaint replaces the empty panel. Keep the same reset control
// and listener as it moves between that panel and the results toolbar.
const clearResults = $("#clear-filters");
function renderFilterChips(scope, values) {
  const chips = AppCore.FILTER_GROUPS[scope].flatMap(group => {
    const chosen = values[group.key] ?? "";
    if (chosen === (AppCore.SCOPE_URL_PARAMS[scope][group.key] ?? "")) return [];
    const option = [...$(SCOPE_CONTROLS[scope][group.key]).options].find(item => item.value === chosen);
    let text = chosen === "" ? "Any" : option?.textContent || chosen;
    if (mobileLayout.matches && group.key === "license" && chosen) {
      // The full identifier and title remain together in the filter sheet.
      text = chosen.startsWith("LicenseRef-") ? licenseName(chosen) : chosen;
    }
    return [`<button type="button" class="filter-chip" data-chip-key="${escapeHTML(group.key)}"><span class="chip-label">${escapeHTML(group.name)}: </span>${escapeHTML(text)}<span aria-hidden="true"> ×</span><span class="visually-hidden">, remove</span></button>`];
  });
  const markup = chips.join("");
  if (markup !== chipMarkup) {
    chipMarkup = markup;
    $("#filter-chips .filter-chip-list").innerHTML = markup;
  }
  // The Finder's role set narrows Systems alone, so its chip shows only there.
  const finder = scope === "systems" && Boolean(state.directoryRolesLabel);
  $("#finder-roles-chip").hidden = !finder;
  const active = chips.length + (finder ? 1 : 0);
  const chipped = active > 0;
  $("#filter-chips").hidden = !chipped;
  const more = $("#more-filters");
  more.hidden = active < 2;
  if (!more.hidden) more.textContent = `+${active - 1} ${active === 2 ? "filter" : "filters"}`;
  // In empty results the reset becomes the main action. Otherwise it
  // follows the chips or ends the result row. Systems' family resets too.
  const clear = clearResults;
  const recovery = $(".empty-actions");
  const place = recovery || (chipped ? $("#filter-chips") : $(".collection-panel .result-row"));
  if (clear.parentElement !== place) {
    if (recovery) recovery.prepend(clear);
    else place.append(clear);
  }
  clear.className = recovery ? "primary-button" : "link-button";
  clear.hidden = !chipped && !isSearching();
  const hasFilters = chipped || (scope === "systems" && $("#family-filter").value);
  clear.textContent = mobileLayout.matches && active > 1 ? "Clear all" : hasFilters ? "Clear filters" : "Clear search";
  for (const label of $$(".filters-count")) label.textContent = active ? String(active) : "";
  $("#sheet-clear").disabled = !active;
}

// Choosing in the rail or the sheet writes the hidden select and lets its
// own input handler repaint, as the dropdown did.
function chooseFilter(key, value) {
  const control = $(SCOPE_CONTROLS[state.directoryCollection][key]);
  control.value = value;
  control.dispatchEvent(new Event("input", { bubbles: true }));
}

// Start at the group index. Opening a group puts its checked radio next in
// the tab order without moving focus to an unnamed scrolling container.
function openFilterSheet(event) {
  const scope = state.directoryCollection;
  const opener = event.currentTarget;
  const sheet = $("#filter-sheet");
  sheet.querySelector(".filter-groups").innerHTML = filterGroupsMarkup(scope, "sheet", railGroups(scope));
  syncFilterRail();
  // The extra-chips shortcut is for editing active choices. Put them first
  // in reading and keyboard order, without moving them as the user edits.
  if (opener.id === "more-filters") {
    const groups = sheet.querySelector(".filter-groups");
    groups.append(...groups.querySelectorAll("details:has(.sheet-value:empty)"));
  }
  syncFilterSheetButton({ announce: false });
  sheet.showModal();
  sheet.querySelector(".filter-groups").scrollTop = 0;
  sheet.querySelector("summary")?.focus({ preventScroll: true });
  sheet.addEventListener("close", () => {
    const fallback = compactResults.matches ? $("#filters-button") : $("#skip-to-results");
    (opener.getClientRects().length ? opener : fallback).focus();
  }, { once: true });
}

// Clear only the facets shown here. Keep the collection, family, sort,
// query and layout, which have their own controls outside the sheet.
function clearSheetFilters() {
  const scope = state.directoryCollection;
  for (const { key } of AppCore.FILTER_GROUPS[scope]) {
    $(SCOPE_CONTROLS[scope][key]).value = AppCore.SCOPE_URL_PARAMS[scope][key] ?? "";
  }
  if (scope === "systems") {
    state.directoryRoles = null;
    state.directoryRolesLabel = null;
  }
  state.page[scope] = 1;
  RESULT_VIEWS[scope].render();
  $("#filter-sheet summary")?.focus();
}

// "Show N results", and the sheet's own status, which says the new count:
// the result counts' live regions sit outside the modal sheet, so a screen
// reader would hear nothing while choosing (review M8). The status speaks
// only for a change made in the open sheet, not as it opens, and only when
// the count differs from the one the button already shows, so a repaint
// that changes no count, such as "Show all", says nothing (review N2).
function syncFilterSheetButton({ announce = true } = {}) {
  const count = state.resultCounts[state.directoryCollection] ?? 0;
  const results = `${count} ${count === 1 ? "result" : "results"}`;
  const done = $("#filter-sheet-done");
  const changed = done.textContent !== `Show ${results}`;
  done.textContent = `Show ${results}`;
  const status = $("#filter-sheet-status");
  if (!announce) status.textContent = "";
  else if (changed) status.textContent = results;
}

function syncStickyClearance() {
  const header = $(".site-header");
  if (!header) return;
  document.documentElement.style.setProperty("--header-height", `${header.getBoundingClientRect().height}px`);
  document.documentElement.style.setProperty("--strip-height", `${stripHeight()}px`);
  const bar = $("#results-bar");
  document.documentElement.style.setProperty("--results-bar-height", `${bar && !bar.hidden ? bar.getBoundingClientRect().height : 0}px`);
  const toolbar = stickyHeight();
  document.documentElement.style.setProperty("--toolbar-height", `${toolbar}px`);
  // Tab and fragment navigation also clear the table heading (List) or
  // the active constraints (Cards) while the listing itself starts higher.
  const pinned = stickyRowHeight($(".result-summary")) + stickyRowHeight($(".results-table thead"))
    + stickyRowHeight($(".explore-sections"));
  document.documentElement.style.setProperty("--sticky-clearance", `${toolbar + pinned}px`);
}

// The bottom's counterpart, which the rail ends above: how far up the
// viewport the overlays fixed to its bottom reach: the badge legend, its
// Key chip while it is closed, or, while a comparison is in progress, the
// tray both step aside for (ruling R-T3-5). Whichever top edge is highest
// decides, so the rail clears whatever they stack to.
const BOTTOM_OVERLAYS = ["#badge-legend", "#badge-legend-chip", "#comparison-tray"];
function syncBottomClearance() {
  const reaches = BOTTOM_OVERLAYS.map(selector => $(selector))
    // On phones the collapsed key sits in the header, clear of list controls.
    .filter(overlay => !mobileLayout.matches || overlay.id !== "badge-legend-chip")
    .filter(overlay => overlay.getClientRects().length && getComputedStyle(overlay).position === "fixed")
    .map(overlay => window.innerHeight - overlay.getBoundingClientRect().top);
  document.documentElement.style.setProperty("--bottom-clearance", `${Math.max(0, ...reaches)}px`);
}

// The one way a tile or a strip entry opens a collection. A facet narrows
// the collection to one category first (the stage's Models control passes the
// `sort` key, which only orders it: the release-date sort); a family goes
// through jumpToDirectoryFamily so the role and Finder set are cleared as ever.
// Every collection reads the one query, so a query only a lab or a
// specification answers follows the reader from the All results into Labs
// or Specifications; the front door clears it on arrival.
function openCollection(id, { facet = null } = {}) {
  if (deferScope(id, () => openCollection(id, { facet }))) return;
  const entry = AppCore.COLLECTIONS.find(item => item.id === id);
  if (!entry) return;
  const fromDoor = leaveFrontDoor();
  const layout = fromDoor ? "cards" : null;
  if (fromDoor && !facet && id === "systems" && collectionStateFor("systems")) reopenSystems({ layout });
  else {
    // A tile or a category link opens what its count promises: the facets a
    // previous visit left set are cleared, and Systems keeps its default
    // status, the one its counts are taken at. A strip entry in results
    // keeps the collection's facets as the reader left them.
    if (facet || fromDoor) {
      wearResults(id);
      clearScopeFacets(id, { focus: false });
      if (id === "systems") $("#status-filter").value = AppCore.directoryDefaults().status;
      state.page[id] = 1;
    }
    if (id === "systems") jumpToDirectoryFamily(facet && facet.key === "family" ? facet.value : "", { layout });
    else {
      if (facet) $(SCOPE_CONTROLS[id][facet.key]).value = facet.value;
      setDirectoryCollection(id, { layout });
    }
  }
  // The door that held the pressed tile or link is hidden now, so focus
  // moves to the collection's own entry in the strip rather than the page.
  if (fromDoor && document.activeElement !== $("#results-search")) focusScopeControl($('#scope-strip .scope-row [aria-pressed="true"]'));
}

// The Systems tile's dot promises a comparison in progress or a Finder role
// set, so the tile reopens Systems with it, at the Finder's family or the
// comparison's (as restoreComparisonFromURL chooses it), and with the other
// facets as the reader left them. The strip's Systems entry still clears
// both through jumpToDirectoryFamily (Phase 0).
function reopenSystems({ layout = null } = {}) {
  if (!state.directoryRoles) {
    $("#family-filter").value = comparisonRecords()[0]?.system_family ?? $("#family-filter").value;
    populateRoleFilter();
    updateScoreSortAvailability();
  }
  setDirectoryCollection("systems", { layout });
}

// Opens Systems on one family, or on every family when `family` is empty,
// clearing any role or Finder role set. A page kept from the list this
// replaces, or restored from the URL, belongs to that list, so the new one
// opens on its first page, as a Family choice does.
function jumpToDirectoryFamily(family, { layout = null } = {}) {
  clearComparison();
  $("#family-filter").value = family;
  state.directoryRoles = null;
  state.directoryRolesLabel = null;
  $("#role-filter").value = "";
  populateRoleFilter();
  updateScoreSortAvailability();
  state.page.systems = 1;
  setDirectoryCollection("systems", { layout });
}

// One panel wears the active collection's historical ids, so the filters,
// the count, the grid, and the pager keep the selectors the page already uses.
// Every count takes focus, since a chip, Clear, and "Skip to results" hand
// it there (ruling R-T3-6). The data-filters blocks are the rail's hidden
// state (ruling R-P3-1), so none of them is ever shown; one Clear control,
// #clear-filters, serves every collection (ruling R-T3-8).
const RESULT_SURFACE = {
  all: { panel: "all-directory-panel", grid: "all-directory-grid", pager: "all-directory-pager", count: "all-directory-result-count", gridClass: "project-grid", gridLabel: "Reviewed systems, model releases, inference services, local runtimes, agent packs, robots, labs, and specifications", pagerLabel: "All-directory pagination" },
  systems: { panel: "systems-directory-panel", grid: "project-grid", pager: "project-pager", count: "result-count", gridClass: "project-grid", gridLabel: "Reviewed systems", pagerLabel: "Systems pagination" },
  inference: { panel: "inference-directory-panel", grid: "inference-grid", pager: "inference-pager", count: "inference-result-count", gridClass: "project-grid inference-grid", gridLabel: "Reviewed inference services", pagerLabel: "Inference services pagination" },
  runtimes: { panel: "runtimes-directory-panel", grid: "runtime-grid", pager: "runtime-pager", count: "runtime-result-count", gridClass: "project-grid inference-grid", gridLabel: "Reviewed local runtimes", pagerLabel: "Local runtimes pagination" },
  packs: { panel: "packs-directory-panel", grid: "pack-grid", pager: "pack-pager", count: "pack-result-count", gridClass: "project-grid inference-grid", gridLabel: "Reviewed agent packs and scored systems installed as packs", pagerLabel: "Agent packs pagination" },
  robots: { panel: "robots-directory-panel", grid: "robot-grid", pager: "robot-pager", count: "robot-result-count", gridClass: "project-grid inference-grid", gridLabel: "Reviewed robots", pagerLabel: "Robots pagination" },
  models: { panel: "models-directory-panel", grid: "model-grid", pager: "model-pager", count: "model-result-count", gridClass: "project-grid inference-grid", gridLabel: "models.dev source records and Atlas-reviewed model releases", pagerLabel: "Models pagination" },
  labs: { panel: "labs-directory-panel", grid: "lab-grid", pager: "lab-pager", count: "lab-result-count", gridClass: "project-grid inference-grid", gridLabel: "Labs", pagerLabel: "Labs pagination" },
  specifications: { panel: "specifications-directory-panel", grid: "specification-grid", pager: "specification-pager", count: "specification-result-count", gridClass: "project-grid specification-grid", gridLabel: "Reviewed specifications", pagerLabel: "Specifications pagination" },
};

// Whether the results panel shows this collection: it wears one collection
// at a time, so a collection it is not wearing has no panel to paint.
const showsCollection = scope => state.directoryCollection === scope && !$(".collection-panel").hidden;

function wearResults(scope) {
  const surface = RESULT_SURFACE[scope] || RESULT_SURFACE.all;
  const panel = $(".collection-panel");
  panel.id = surface.panel;
  const grid = panel.querySelector(".project-grid");
  const listed = grid.classList.contains("is-list");
  grid.id = surface.grid;
  grid.className = `${surface.gridClass}${listed ? " is-list" : ""}`;
  grid.setAttribute("aria-label", surface.gridLabel);
  const pager = panel.querySelector(".pager");
  pager.id = surface.pager;
  pager.setAttribute("aria-label", surface.pagerLabel);
  const count = panel.querySelector(".result-count");
  count.id = surface.count;
  count.tabIndex = -1;
  $("#scope-info").innerHTML = scope === "all" ? "Why<span> no scores</span>?" : "About";
  $$("[data-scope-note]").forEach(node => { node.hidden = node.dataset.scopeNote !== scope; });
  const hint = $("#job-hint");
  if (["all", "systems", "inference", "runtimes"].includes(scope)) hint.dataset.jobHint = scope;
  else delete hint.dataset.jobHint;
}

function setDirectoryCollection(collection, { updateURL = true, carryQuery = updateURL, preserveControls = false, layout = null } = {}) {
  const selected = AppCore.COLLECTIONS.some(entry => entry.id === collection) ? collection : "all";
  const previous = state.directoryCollection;
  if (!preserveControls && previous !== selected) rememberCollectionControls(previous);
  const compatible = (selected === "systems" && state.comparison.kind === "system")
    || (selected === "inference" && state.comparison.kind === "inference")
    || (selected === "runtimes" && state.comparison.kind === "runtime")
    || (selected === "models" && state.comparison.kind === "model");
  if (updateURL && state.comparison.ids.length && !compatible) clearComparison({ updateURL: false });
  state.directoryCollection = selected;
  wearResults(selected);
  if (preserveControls) {
    if (layout) $("#layout-filter").value = layout;
    layoutValue[selected] = $("#layout-filter").value || "cards";
    if (SORT_OPTIONS[selected]) sortValue[selected] = $("#sort-filter").value || sortValue[selected];
  } else {
    $("#layout-filter").value = layout || layoutValue[selected] || "cards";
    layoutValue[selected] = $("#layout-filter").value;
  }
  showResults();
  renderScopeStrip();
  syncResultsBar(selected);
  // One box holds the query for every collection, so nothing is carried:
  // the new collection reads it, and its sort follows it.
  syncMatchSort(selected);
  syncLayoutButtons();
  if (carryQuery && isSearching()) loadCatalogIndexes();
  RESULT_VIEWS[selected].render();
  if (updateURL) {
    writeDirectoryURL();
    // A role, shortcut or collection switch can start mid-page. Reveal the
    // first row, leaving history restoration and the Finder's own scroll alone.
    if ($("#directory").classList.contains("is-active")) window.scrollTo({ top: 0, behavior: "instant" });
  }
  syncBadgeLegend();
}

// One entry per collection: where its results live, how it paints, and its
// search box's hint. The collection switch, the pager, the page size, and
// the focus after a chip or Clear filters read this table instead of lists
// of their own. renderCollection's table (COLLECTIONS below) still
// names seven of these grids and result counts again, for Phase 3 task 4 to
// fold into one (CR-20; RECORD_DIALOGS is the pattern).
const RESULT_VIEWS = {
  all: { panel: "#all-directory-panel", grid: "#all-directory-grid", pager: "#all-directory-pager", count: "#all-directory-result-count", placeholder: "Search systems, models, services, runtimes, packs, robots, labs, and specifications", render: () => renderAllDirectoryEntries() },
  systems: { panel: "#systems-directory-panel", grid: "#project-grid", pager: "#project-pager", count: "#result-count", placeholder: "Search all systems", render: () => renderCollection("systems") },
  inference: { panel: "#inference-directory-panel", grid: "#inference-grid", pager: "#inference-pager", count: "#inference-result-count", placeholder: "Search services and boundaries", render: () => renderCollection("inference") },
  runtimes: { panel: "#runtimes-directory-panel", grid: "#runtime-grid", pager: "#runtime-pager", count: "#runtime-result-count", placeholder: "Search runtimes and boundaries", render: () => renderCollection("runtimes") },
  packs: { panel: "#packs-directory-panel", grid: "#pack-grid", pager: "#pack-pager", count: "#pack-result-count", placeholder: "Search packs and stewards", render: () => renderPacks() },
  robots: { panel: "#robots-directory-panel", grid: "#robot-grid", pager: "#robot-pager", count: "#robot-result-count", placeholder: "Search robots, makers, and named models", render: () => renderCollection("robots") },
  models: { panel: "#models-directory-panel", grid: "#model-grid", pager: "#model-pager", count: "#model-result-count", placeholder: "Search models, developers, and boundaries", render: () => renderCollection("models") },
  labs: { panel: "#labs-directory-panel", grid: "#lab-grid", pager: "#lab-pager", count: "#lab-result-count", placeholder: "Search labs, units, and parent companies", render: () => renderCollection("labs") },
  specifications: { panel: "#specifications-directory-panel", grid: "#specification-grid", pager: "#specification-pager", count: "#specification-result-count", placeholder: "Search specifications and purposes", render: () => renderCollection("specifications") },
};

const pageRenderer = key => RESULT_VIEWS[key]?.render;

function setPageSize(pageSize) {
  if (!PAGE_SIZE_OPTIONS.includes(pageSize) || pageSize === state.pageSize) return;
  state.pageSize = pageSize;
  writeStoredPageSize(pageSize);
  resetPages();
  RESULT_VIEWS[state.directoryCollection].render();
}

function renderPager(key, { page, pageCount, totalCount }) {
  const container = $(RESULT_VIEWS[key]?.pager);
  if (!container) return;
  container.hidden = totalCount === 0;
  if (container.hidden) {
    container.replaceChildren();
    return;
  }
  container.innerHTML = `
    <label class="pager-size"><span>Show</span>
      <select aria-label="Results per page">${PAGE_SIZE_OPTIONS.map(size => `<option value="${size}" ${size === state.pageSize ? "selected" : ""}>${size}</option>`).join("")}</select>
    </label>
    <div class="pager-nav">
      <button type="button" class="ghost-button" data-pager-prev ${page <= 1 ? "disabled" : ""}>← Prev</button>
      <span>Page ${page} of ${pageCount}</span>
      <button type="button" class="ghost-button" data-pager-next ${page >= pageCount ? "disabled" : ""}>Next →</button>
    </div>`;
  $("select", container).addEventListener("input", event => setPageSize(Number(event.target.value)));
  $("[data-pager-prev]", container).addEventListener("click", () => {
    state.page[key] = Math.max(1, page - 1);
    pageRenderer(key)();
  });
  $("[data-pager-next]", container).addEventListener("click", () => {
    state.page[key] = Math.min(pageCount, page + 1);
    pageRenderer(key)();
  });
}

function modelModalityRoute(model) {
  const modalities = model.source_metadata.modalities;
  return `${modalities.input.map(item => taxonomyName("model_modalities", item)).join(" + ")} → ${modalities.output.map(item => taxonomyName("model_modalities", item)).join(" + ")}`;
}

// Every card leads its badge row with one type badge (ADR 047). Each badge is
// an icon-only emblem whose frame names its family; the name and definition
// ride in visually hidden text for screen readers and in data attributes for
// the pointer tooltip. Badges are never controls and take no tab stop. A
// reviewed-model card's flag (ADR 042) sits directly after its type badge,
// outside the badge cap. The legend and Taxonomy hold the names; a record
// does not repeat them.
function badgeRow(badges, flags = [], record) {
  if (!badges.length && !flags.length) return "";
  const lead = badges[0]?.family === "type" ? 1 : 0;
  const emblems = [...badges.slice(0, lead).map(badgeItem), ...flags.map(flag => flagItem(flag, record)), ...badges.slice(lead).map(badgeItem)];
  return `<div class="badge-group"><ul class="card-badges" role="list">${emblems.join("")}</ul></div>`;
}

function badgeItem(badge) {
  return `<li class="card-badge" data-badge="${escapeHTML(badge.id)}" data-family="${escapeHTML(badge.family)}" data-name="${escapeHTML(badge.name)}" data-definition="${escapeHTML(badge.definition)}">${AppCore.badgeEmblem(badge.id)}<span class="visually-hidden">${escapeHTML(badge.name)}: ${escapeHTML(badge.definition)}</span></li>`;
}

// A flag's hidden text is its family name and tooltip sentence, the "name:
// definition" every badge gives a screen reader. Boot carries a found
// statement's term, domains, determination, and scope (ADR 042), so the card
// paints the developer's own words without waiting for the detail file. The
// class is not `card-flag`: that names a card's geography circles.
function flagItem(flag, record) {
  const text = AppCore.flagEmblemText(flag.entry, record.developer, state.taxonomy);
  return `<li class="card-badge card-reviewed-flag" data-badge="${escapeHTML(flag.id)}" data-family="${escapeHTML(flag.family)}" data-flag-record="${escapeHTML(record.id)}" data-name="${escapeHTML(text.name)}" data-definition="${escapeHTML(text.sentence)}">${AppCore.badgeEmblem(flag.id)}<span class="visually-hidden">${escapeHTML(flag.name)}: ${escapeHTML(text.sentence)}</span></li>`;
}

// The one control that opens a card's record. Its hidden text names the
// record, so a page of cards doesn't hold twenty-four buttons with one name,
// and `.card-open::after` in catalog.css stretches it over the whole card. The
// arrow is decoration, so screen readers hear "View details for <name>".
function detailsButton(attribute, id, name, text = "View details") {
  return `<button class="card-open" ${attribute}="${escapeHTML(id)}">${escapeHTML(text)}<span class="visually-hidden"> for ${escapeHTML(name)}</span><span aria-hidden="true"> →</span></button>`;
}

// Stars are live repository metadata, never a score or a badge, and every
// card whose record carries a count shows it, in every view where the card
// appears: systems, local runtimes, agent packs, and specifications with a
// repo. Screen readers hear "GitHub stars" instead of the glyph's name.
function starCount(record) {
  if (record.stars == null) return "";
  return `<span class="card-stars">${escapeHTML(compactNumber(record.stars))}<span aria-hidden="true"> ★</span><span class="visually-hidden"> GitHub stars</span></span>`;
}

const systemStatus = project => project.status === "active" ? "" : `<b class="archived">${escapeHTML(project.status)}</b>`;

// A footer reads its facts in order, a dot between each, skipping any absent.
const footerFacts = (...facts) => facts.filter(Boolean).join(" · ");

const evidenceReviewLabel = record => record.license_review_status === "review_required" ? '<span class="review-badge">Evidence review</span>' : "";
const declaredLicenseLabel = model => model.license_review_status === "declared" ? taxonomyName("license_review_statuses", "declared") : "";
const declaredLicenseBadge = model => {
  const label = declaredLicenseLabel(model);
  return label ? `<span class="review-badge">${escapeHTML(label)}</span>` : "";
};

// One tooltip serves every emblem. It is pointer-only help: screen readers
// already get the same words from each badge's hidden text, so the tooltip is
// aria-hidden and emblems stay out of the tab order.
// Grids repaint in place (search, filters, paging), detaching the emblem a
// tooltip points at; each badge grid's renderer calls this afterwards.
let hideDetachedBadgeTooltip = () => {};
function initBadgeTooltip() {
  const tooltip = $("#badge-tooltip");
  if (!tooltip) return;
  let anchor = null;
  const hide = () => { tooltip.hidden = true; anchor = null; };
  hideDetachedBadgeTooltip = () => { if (anchor && !anchor.isConnected) hide(); };
  const show = badge => {
    if (anchor === badge) return;
    anchor = badge;
    tooltip.dataset.family = badge.dataset.family;
    tooltip.querySelector(".badge-tooltip-family").textContent = AppCore.BADGE_FAMILIES[badge.dataset.family]?.name || "";
    tooltip.querySelector(".badge-tooltip-name").textContent = badge.dataset.name;
    tooltip.querySelector(".badge-tooltip-definition").textContent = badge.dataset.definition;
    tooltip.hidden = false;
    const target = badge.getBoundingClientRect();
    const box = tooltip.getBoundingClientRect();
    const margin = 8;
    const left = Math.min(Math.max(margin, target.left), window.innerWidth - box.width - margin);
    const below = target.bottom + margin;
    const top = below + box.height > window.innerHeight - margin ? target.top - box.height - margin : below;
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${Math.max(margin, top)}px`;
  };
  // Escape dismisses the tooltip until the pointer really moves. The card's
  // hover lift slides its emblems under a resting pointer, and a repaint or a
  // clamped scroll does the same. Each hands an emblem a pointerover at the
  // same spot, which must not bring back what the reader dismissed.
  const inHoverRegion = event => {
    if (!anchor) return false;
    const a = anchor.getBoundingClientRect();
    const b = tooltip.getBoundingClientRect();
    const inside = box => event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
    // The narrow bridge joins the trigger to the nearest edge of the tooltip.
    const bridge = { left: Math.min(a.left, b.left), right: Math.max(a.right, Math.min(b.right, a.right)), top: Math.min(a.bottom, b.bottom), bottom: Math.max(a.top, b.top) };
    return inside(a) || inside(b) || inside(bridge);
  };
  let pointer = null;
  let dismissedAt = null;
  const movedFrom = (spot, event) => Math.abs(event.clientX - spot.x) > 1 || Math.abs(event.clientY - spot.y) > 1;
  document.addEventListener("pointermove", event => {
    if (event.pointerType === "touch") return;
    if (dismissedAt && movedFrom(dismissedAt, event)) dismissedAt = null;
    pointer = { x: event.clientX, y: event.clientY };
    if (anchor && !inHoverRegion(event)) hide();
  }, { passive: true });
  document.addEventListener("pointerover", event => {
    if (event.pointerType === "touch") return;
    if (dismissedAt && !movedFrom(dismissedAt, event)) return;
    dismissedAt = null;
    pointer = { x: event.clientX, y: event.clientY };
    const badge = event.target.closest?.(".card-badge");
    if (badge) show(badge);
    else if (anchor && !inHoverRegion(event)) hide();
  });
  document.addEventListener("click", event => {
    dismissedAt = null;
    if (tooltip.contains(event.target)) return;
    const badge = event.target.closest?.(".card-badge");
    if (badge && badge !== anchor) show(badge);
    else hide();
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    hide();
    dismissedAt = pointer;
  });
  window.addEventListener("scroll", hide, { passive: true });
  window.addEventListener("resize", hide);
}

// The legend explains the emblems of whatever Directory scope is showing. The
// reader's open/closed choice is remembered; without one it starts open on
// wide viewports and closed on phones. The strip and its Key chip both step
// aside for the comparison tray, which owns the same edge of the viewport, and
// come back as the stored choice says once it closes.
const BADGE_LEGEND_STORAGE_KEY = "atlas.badgeLegend";
const BADGE_LEGEND_TITLES = {
  systems: "System badges", inference: "Service badges", runtimes: "Runtime badges", models: "Model badges",
  specifications: "Spec badges", robots: "Robot badges", labs: "Lab badges",
};
function badgeLegendPreference() {
  try {
    const stored = localStorage.getItem(BADGE_LEGEND_STORAGE_KEY);
    if (stored === "open" || stored === "closed") return stored;
  } catch {}
  return mobileLayout.matches ? "closed" : "open";
}
function setBadgeLegendPreference(value) {
  try { localStorage.setItem(BADGE_LEGEND_STORAGE_KEY, value); } catch {}
  state.badgeLegendPreference = value;
  syncBadgeLegend();
}
// Only visibility persists. The desktop grid expands on request, while a
// phone goes straight from the header chip to the full key above navigation.
function sizeBadgeLegend(expand) {
  const strip = $("#badge-legend");
  const toggle = $("#badge-legend-expand");
  const expanded = !strip.hidden && (mobileLayout.matches || expand);
  strip.classList.toggle("is-expanded", expanded);
  $("#badge-legend-title").textContent = expanded ? strip.dataset.title : "Key";
  toggle.setAttribute("aria-expanded", String(expand));
  toggle.textContent = expand ? "Collapse key" : "Expand key";
  $("#badge-legend-items").scrollTop = 0;
}
function syncBadgeLegend() {
  const strip = $("#badge-legend");
  const chip = $("#badge-legend-chip");
  if (!strip || !chip) return;
  const activeViewId = $(".view.is-active")?.id;
  const inDirectory = activeViewId === "directory";
  const systemFamily = state.directoryCollection === "systems" ? $("#family-filter").value : "";
  // The front door and empty collections have no badges to explain.
  const legend = inDirectory && (state.directoryStage === "door" || state.resultCounts[state.directoryCollection] === 0) ? null
    : inDirectory ? AppCore.badgeLegend(state.directoryCollection, systemFamily)
    : ["models", "specifications", "labs"].includes(activeViewId) ? AppCore.badgeLegend(activeViewId)
    : null;
  const shown = Boolean(legend) && $("#comparison-tray").hidden;
  const open = shown && (state.badgeLegendPreference || badgeLegendPreference()) === "open";
  if (legend) {
    strip.dataset.title = BADGE_LEGEND_TITLES[inDirectory ? state.directoryCollection : activeViewId] || "Badge families";
    $("#badge-legend-items").dataset.mode = legend.mode;
    $("#badge-legend-items").innerHTML = legend.mode === "families"
      ? legend.families.map(family => `<li data-family="${escapeHTML(family.id)}" title="${escapeHTML(family.meaning)}">${AppCore.familyEmblem(family.id)}<span>${escapeHTML(family.name)}</span></li>`).join("")
      : legend.badges.map(badge => `<li data-family="${escapeHTML(badge.family)}">${AppCore.badgeEmblem(badge.id)}<span>${escapeHTML(badge.name)}</span></li>`).join("");
  }
  strip.hidden = !open;
  chip.hidden = !shown || open;
  chip.setAttribute("aria-expanded", String(open));
  sizeBadgeLegend(open && $("#badge-legend-expand").getAttribute("aria-expanded") === "true");
  document.body.classList.toggle("has-badge-legend", open);
}
function initBadgeLegend() {
  const strip = $("#badge-legend");
  const chip = $("#badge-legend-chip");
  const toggle = $("#badge-legend-expand");
  const close = $("#badge-legend-close");
  const items = $("#badge-legend-items");
  // The strip's height depends on the scope and the viewport width, so the
  // page's bottom clearance and scroll padding read the measured height from
  // --legend-h instead of guessing a budget.
  new ResizeObserver(() => {
    document.documentElement.style.setProperty("--legend-h", `${strip.hidden ? 0 : strip.getBoundingClientRect().height}px`);
    // Let the keyboard scroll short sheets, without adding stops on emblems.
    items.tabIndex = strip.classList.contains("is-expanded") && items.scrollHeight > items.clientHeight ? 0 : -1;
  }).observe(strip);
  // Focus follows the toggle so a keyboard reader is not dropped on the page.
  close.addEventListener("click", () => { setBadgeLegendPreference("closed"); chip.focus(); });
  chip.addEventListener("click", () => { setBadgeLegendPreference("open"); close.focus(); });
  toggle.addEventListener("click", () => sizeBadgeLegend(toggle.getAttribute("aria-expanded") === "false"));
  strip.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !strip.classList.contains("is-expanded")) return;
    if (mobileLayout.matches) close.click();
    else {
      sizeBadgeLegend(false);
      toggle.focus();
    }
  });
  mobileLayout.addEventListener("change", () => {
    const focused = chip === document.activeElement || strip.contains(document.activeElement);
    syncBadgeLegend();
    if (focused) (strip.hidden ? chip : close).focus({ preventScroll: true });
  });
  $("#badge-legend-more").addEventListener("click", event => { event.preventDefault(); activateView("taxonomy"); });
  syncBadgeLegend();
}

function packHosts(pack) {
  return pack.hosts.map(item => taxonomyName("pack_hosts", item)).join(" · ");
}

// A short, single SPDX identifier is useful at a glance. In Everything,
// keep long custom terms behind the same disclosure as multi-license rows.
function cardLicenses(record, { mixed = false, model = false } = {}) {
  const labels = record.licenses.map(item => `<span class="license-badge" title="${escapeHTML(licenseName(item))}">${escapeHTML(item)}</span>`).join("");
  const count = record.licenses.length;
  if (!count || (!model && count === 1 && !(mixed && record.licenses[0].startsWith("LicenseRef-")))) return labels;
  const noun = model ? (count === 1 ? "license" : "licenses") : (count === 1 ? "term" : "terms");
  return `<details class="${model ? "model-licenses" : "card-terms"}"><summary>${count} ${noun}<span class="visually-hidden"> for ${escapeHTML(record.name)}</span></summary><div>${labels}</div></details>`;
}

function packCard(pack, { mixed = false } = {}) {
  const typeLabel = taxonomyName("pack_types", pack.pack_type);
  return `<article class="project-card agent-pack-card${mixed ? " mixed-directory-card" : ""}">
    <div class="card-top"><div class="card-identity">${cardMark(pack)}<div><p class="family-label">${mixed ? "Agent pack · " : ""}${escapeHTML(typeLabel)}</p><h2>${escapeHTML(pack.name)}</h2><div class="repo">${escapeHTML(pack.steward)}</div></div></div></div>
    <span class="role-badge">${escapeHTML(packHosts(pack))}</span>
    <div class="license-row">${cardLicenses(pack, { mixed })}</div>
    ${cardDescription(pack)}
    ${badgeRow(AppCore.cardBadges("pack", pack))}
    <div class="card-footer"><span>${footerFacts(starCount(pack), escapeHTML(taxonomyName("pack_install_mechanisms", pack.install_mechanism)))}${pack.status === "active" ? "" : ` · ${escapeHTML(label(pack.status))}`}</span>${detailsButton("data-pack", pack.id, pack.name)}</div>
  </article>`;
}

// Labels for cross-collection links are generated from the same joins as the catalog.
function labRelationsFor(lab) {
  return datasets.get("lab-links")?.[lab.id] || AppCore.labRelations(lab, collectionPayloads());
}

const labDistributionOrder = () => state.taxonomy.model_distribution_modes.map(item => item.id);

// Every Atlas count on a lab card is a join over reviewed records; nothing on it
// ranks the lab. The newest reviewed release date is a tracking signal only.
// One specification card serves the Specifications and All grids, which differ only
// in the mark the family label carries.
function specificationCard(specification, { mixed = false } = {}) {
  const version = specification.current_version ? `Version ${escapeHTML(specification.current_version)}` : escapeHTML(taxonomyName("specification_statuses", specification.status));
  return `<article class="project-card specification-card${mixed ? " mixed-directory-card" : ""}">
      <div class="card-top"><div><p class="family-label">${mixed ? "Specification · " : ""}${escapeHTML(taxonomyName("specification_types", specification.specification_type))}</p><h2>${escapeHTML(specification.short_name)}</h2><div class="repo">${escapeHTML(specification.repo || new URL(specification.url).hostname)}</div></div><span class="status-badge">${version}</span></div>
      <span class="role-badge">${escapeHTML(taxonomyName("specification_scopes", specification.scope))}</span>
      <div class="license-row">${cardLicenses(specification, { mixed })}</div>
      ${cardDescription(specification)}
      <div class="tags"><span>${escapeHTML(taxonomyName("specification_statuses", specification.status))}</span><span>${escapeHTML(specification.stewards[0])}</span></div>
      ${badgeRow(AppCore.cardBadges("spec", specification))}
      <div class="card-footer"><span>${footerFacts(starCount(specification), "No editorial score")}</span>${detailsButton("data-specification", specification.id, specification.name)}</div>
    </article>`;
}

// How many of a lab's releases, and of its systems, its card names before
// handing off to its dialog, which holds the full join.
const LAB_CARD_RECORDS = 3;

// The two joins a lab card lists inline, so a reader scanning results sees the
// records behind the organization rather than a count and a date. A card shows
// records, never a conclusion about the organization, so nothing here joins the
// card's own terms together: each row is one record with its own (ADR 025).
function labRelatedMarkup(lab, releases, systems) {
  const groups = [
    { label: "Reviewed releases", noun: "reviewed releases", attribute: "data-open-model", records: releases, dated: true },
    { label: "Systems it builds", noun: "systems", attribute: "data-open-project", records: systems, dated: false },
  ];
  const blocks = groups.filter(group => group.records.length).map(({ label, noun, attribute, records, dated }) => {
    const rows = records.slice(0, LAB_CARD_RECORDS).map(record => {
      const date = dated ? AppCore.releaseDate(record) : "";
      return `<li><button type="button" class="link-button" ${attribute}="${escapeHTML(record.id)}">${escapeHTML(record.name)}</button>${date ? `<span class="lab-related-date">${escapeHTML(date)}</span>` : ""}</li>`;
    }).join("");
    // The cap states a total the card cannot show, so the rest is one step away
    // rather than silent. The dialog is the full list in every collection.
    const more = records.length > LAB_CARD_RECORDS
      ? `<li class="lab-related-more"><button type="button" data-lab="${escapeHTML(lab.id)}">All ${records.length} ${escapeHTML(noun)}<span class="visually-hidden"> from ${escapeHTML(lab.name)}</span><span aria-hidden="true"> →</span></button></li>`
      : "";
    return `<div class="lab-related-group"><p class="lab-related-label">${escapeHTML(label)} · ${records.length}</p><ul class="lab-related-list">${rows}${more}</ul></div>`;
  }).join("");
  return blocks ? `<div class="lab-related">${blocks}</div>` : "";
}

// A card's own details control stretches over the whole card, so the records a
// lab card names need their own handlers and their own stacking level to stay
// clickable above it, the way the badge row already is.
function bindLabCardRecords(root) {
  for (const [attribute, open] of [["data-open-model", openModel], ["data-open-project", openProject]]) {
    $$(`.lab-card [${attribute}]`, root).forEach(button =>
      button.addEventListener("click", () => open(button.getAttribute(attribute))));
  }
}

function labCard(lab, { mixed = false } = {}) {
  const relations = labRelationsFor(lab);
  const modes = AppCore.labDistributionModes(relations.models, labDistributionOrder());
  const releases = AppCore.releasesNewestFirst(relations.models);
  const systems = [...relations.systems].sort((a, b) => a.name.localeCompare(b.name));
  // The two joins the card names below carry their own totals, so the tags row
  // counts only the four it does not list. Every type is still counted once.
  const counts = [
    [relations.services.length, "inference service", "inference services"],
    [relations.runtimes.length, "local runtime", "local runtimes"],
    [relations.specifications.length, "specification", "specifications"],
    [relations.packs.length, "agent pack", "agent packs"],
    [relations.robots.length, "robot", "robots"],
  ].filter(([count]) => count).map(([count, one, many]) => `<span>${count} ${count === 1 ? one : many}</span>`).join("");
  const origin = lab.parent_organization ? `Part of ${escapeHTML(lab.parent_organization)}` : escapeHTML(new URL(lab.url).hostname.replace(/^www\./, ""));
  const newestDate = AppCore.releaseDate(releases[0] || {});
  return `<article class="project-card lab-card${mixed ? " mixed-directory-card" : ""}">
    <div class="card-top"><div class="card-identity">${cardMarkWithGeography("lab", lab)}<div><p class="family-label">${mixed ? "Lab · " : ""}${escapeHTML(taxonomyName("lab_types", lab.lab_type))} · ${escapeHTML(taxonomyName("countries", lab.headquarters))}</p><h2>${escapeHTML(lab.name)}</h2><div class="repo">${origin}</div></div></div></div>
    ${modes.length ? `<span class="role-badge">${escapeHTML(modes.map(mode => taxonomyName("model_distribution_modes", mode)).join(" · "))}</span>` : ""}
    ${cardDescription(lab)}
    ${counts ? `<div class="tags">${counts}</div>` : ""}
    ${labRelatedMarkup(lab, releases, systems)}
    ${badgeRow(AppCore.cardBadges("lab", lab))}
    <div class="card-footer"><span>${newestDate ? `Newest reviewed release ${escapeHTML(newestDate)}` : ""}</span>${detailsButton("data-lab", lab.id, lab.name)}</div>
  </article>`;
}

// A record a lab claims links to that lab, by its own collection's join rule.
function labLinksMarkup(kind, record) {
  const labs = AppCore.labsForRecord(kind, record, state.labIndex);
  if (!labs.length) return "";
  return `<p><strong>Lab:</strong> <span>${labs.map(lab => `<button type="button" class="link-button" data-open-lab="${escapeHTML(lab.id)}">${escapeHTML(lab.name)}</button>`).join(" · ")}</span></p>`;
}

function robotCard(robot, { mixed = false } = {}) {
  const formLabel = taxonomyName("robot_form_factors", robot.form_factor);
  return `<article class="project-card robot-card${mixed ? " mixed-directory-card" : ""}">
    <div class="card-top"><div class="card-identity">${cardMarkWithGeography("robot", robot)}<div><p class="family-label">${mixed ? "Robot · " : ""}${escapeHTML(formLabel)}</p><h2>${escapeHTML(robot.name)}</h2><div class="repo">${escapeHTML(robot.manufacturer)}</div></div></div></div>
    <span class="role-badge">${escapeHTML(taxonomyName("robot_availability", robot.availability))}</span>
    ${cardDescription(robot)}
    ${badgeRow(AppCore.cardBadges("robot", robot))}
    <div class="card-footer"><span>${robot.status === "active" ? "Unscored" : escapeHTML(label(robot.status))}</span>${detailsButton("data-robot", robot.id, robot.name)}</div>
  </article>`;
}

// Modality and family on a reviewed-model card come from models.dev, or from
// developer documentation for a model models.dev does not list yet, not from
// Atlas review, so they carry attributed plain text instead of badges.
function modelSourceMeta(model) {
  const parts = [modelModalityRoute(model), model.source_metadata.family].filter(Boolean);
  const attribution = AppCore.modelMetadataAttribution(model);
  return `<div class="card-source-meta" title="${escapeHTML(attribution.cardTitle)}"><span class="visually-hidden">${escapeHTML(attribution.cardPrefix)}</span>${parts.map(part => `<span>${escapeHTML(part)}</span>`).join("")}</div>`;
}

function modelCardHeader(model, type, showScore = false) {
  return home.modelHeader({
    name: model.name, type, score: showScore ? model.score.overall : null,
    developer: isReviewedModel(model) ? model.developer : AppCore.modelCardDeveloperLabel(model, state.labIndex),
    mark: cardMarkWithGeography("model", model),
    date: AppCore.releaseDate(model),
  });
}

function importedModelCard(model, { mixed = false } = {}) {
  const metadata = model.source_metadata;
  const reportedLicense = metadata.reported_license || "Not reported";
  const openWeights = metadata.reported_open_weights == null
    ? "Open weights not reported"
    : metadata.reported_open_weights ? "Open weights reported" : "Closed weights reported";
  return `<article class="project-card model-card imported-model-card${mixed ? " mixed-directory-card" : ""}">
    ${modelCardHeader(model, "models.dev source record")}
    <span class="role-badge">Imported metadata · Not Atlas reviewed</span>
    <div class="license-row"><span class="source-badge">models.dev</span><span class="review-badge">Reported license · ${escapeHTML(reportedLicense)}</span></div>
    <p>${escapeHTML(model.description || "Imported provider-independent model metadata from models.dev.")}</p>
    <div class="tags"><span>${escapeHTML(modelModalityRoute(model))}</span>${metadata.family ? `<span>${escapeHTML(metadata.family)}</span>` : ""}<span>${escapeHTML(openWeights)}</span></div>
    ${badgeRow(AppCore.cardBadges("model", model))}
    <div class="card-footer"><span>${escapeHTML(model.source_id)}</span>${detailsButton("data-model", model.id, model.name, "View source details")}</div>
  </article>`;
}

// Only split off a recognized, complete trailing disclosure. Unrecognized
// wording stays in the description, and the underlying record is untouched.
function reviewNotice(text) {
  const review = text?.match(/(?: Reviewed (?:and double-checked )?by automation under (ADR 05[58])(?: with human spot-checks)?[.;] [Vv]erify against the cited evidence\.)+$/);
  if (!review) return null;
  // A refresh can precede the original review. Keep both statements verbatim
  // and surface the outstanding check even when the disclosure is collapsed.
  const refresh = text.slice(0, review.index).match(/ (?:Evidence refreshed|Framework citation refreshed|Metadata and lifecycle updated) by automation under ADR 055\. Human spot-check pending\.$/);
  const index = refresh?.index ?? review.index;
  return { index, text: text.slice(index), policy: review[1], pending: Boolean(refresh) };
}

function reviewDisclosure(name, notice) {
  if (!notice) return "";
  const label = notice.pending ? "Human spot-check pending" : `Automated review · ${notice.policy}`;
  return `<details class="card-review${notice.pending ? " review-pending" : ""}"><summary>${escapeHTML(label)}<span class="visually-hidden"> for ${escapeHTML(name)}</span></summary><p>${escapeHTML(notice.text.trim())}</p></details>`;
}

function cardDescription(record, { className = "" } = {}) {
  const notice = reviewNotice(record.description);
  const text = notice ? record.description.slice(0, notice.index) : record.description;
  return `<p${className ? ` class="${className}"` : ""}>${escapeHTML(text)}</p>${reviewDisclosure(record.name, notice)}`;
}

function systemCard(project, { mixed = false, family = "", role = "" } = {}) {
  const showScore = !mixed && Boolean(family);
  const score = showScore ? `<div class="score-ring" aria-label="${escapeHTML(project.score_profile)} score ${escapeHTML(project.score.overall)} out of 10">${escapeHTML(project.score.overall)}</div>` : "";
  const githubSignal = !mixed && project.stars == null ? "No GitHub metrics" : starCount(project);
  const label = mixed ? `System · ${familyName(project.system_family)}` : familyName(project.system_family);
  const familyLabel = family === project.system_family ? "" : `<p class="family-label">${escapeHTML(label)}</p>`;
  const roleBadge = role === project.primary_role ? "" : `<span class="role-badge">${escapeHTML(roleName(project.primary_role))}</span>`;
  const compare = showScore ? `<button class="compare-toggle" data-compare-kind="system" data-compare-id="${escapeHTML(project.id)}" aria-label="Add ${escapeHTML(project.name)} to comparison" aria-pressed="false">Compare</button>` : "";
  const actions = compare ? `<div class="card-actions">${compare}${detailsButton("data-project", project.id, project.name)}</div>` : detailsButton("data-project", project.id, project.name);
  return `<article class="project-card system-card${mixed ? " mixed-directory-card" : ""} ${escapeHTML(project.system_family)}">
      <div class="card-top"><div class="card-identity">${cardMarkWithGeography("system", project)}<div>${familyLabel}<h2>${escapeHTML(project.name)}</h2></div></div>${score}</div>
      <div class="repo">${escapeHTML(projectLocation(project))}</div>
      ${mixed ? "" : roleBadge}
      <div class="license-row">${mixed ? roleBadge : ""}<span class="source-badge">${escapeHTML(sourceModelName(project.source_model))}</span>${cardLicenses(project, { mixed })}${evidenceReviewLabel(project)}</div>
      ${cardDescription(project)}
      ${badgeRow(AppCore.cardBadges("system", project))}
      <div class="card-footer"><span>${footerFacts(githubSignal, systemStatus(project))}</span>${actions}</div>
    </article>`;
}

function inferenceCard(service, { mixed = false } = {}) {
  const score = mixed ? "" : `<div class="score-ring" aria-label="Inference-service score ${escapeHTML(service.score.overall)} out of 10">${escapeHTML(service.score.overall)}</div>`;
  const label = `${mixed ? "Inference service · " : ""}${taxonomyName("inference_service_types", service.service_type)}`;
  const footer = mixed ? "Dedicated service score" : escapeHTML(service.model_sources.map(item => taxonomyName("inference_model_sources", item)).join(" · "));
  const compare = mixed ? "" : `<button class="compare-toggle" data-compare-kind="inference" data-compare-id="${escapeHTML(service.id)}" aria-label="Add ${escapeHTML(service.name)} to comparison" aria-pressed="false">Compare</button>`;
  const actions = compare ? `<div class="card-actions">${compare}${detailsButton("data-inference-service", service.id, service.name)}</div>` : detailsButton("data-inference-service", service.id, service.name);
  return `<article class="project-card inference-service-card${mixed ? " mixed-directory-card" : ""}">
    <div class="card-top"><div class="card-identity">${cardMark(service)}<div><p class="family-label">${escapeHTML(label)}</p><h2>${escapeHTML(service.name)}</h2><div class="repo">${escapeHTML(service.operator)}</div></div></div>${score}</div>
    <span class="role-badge">${escapeHTML(service.api_styles.map(item => taxonomyName("inference_api_styles", item)).join(" · "))}</span>
    ${cardDescription(service)}
    ${badgeRow(AppCore.cardBadges("inference", service))}
    <div class="card-footer"><span>${footer}</span>${actions}</div>
  </article>`;
}

function runtimeCard(runtime, { mixed = false } = {}) {
  const score = mixed ? "" : `<div class="score-ring" aria-label="Local-runtime score ${escapeHTML(runtime.score.overall)} out of 10">${escapeHTML(runtime.score.overall)}</div>`;
  const label = `${mixed ? "Local runtime · " : ""}${taxonomyName("local_runtime_types", runtime.runtime_type)}`;
  const licenses = mixed ? "" : `<div class="license-row"><span class="source-badge">${escapeHTML(sourceModelName(runtime.source_model))}</span>${cardLicenses(runtime)}</div>`;
  const footer = mixed ? starCount(runtime) : footerFacts(starCount(runtime), escapeHTML(runtime.model_formats.map(item => taxonomyName("runtime_model_formats", item)).join(" · ")));
  const compare = mixed ? "" : `<button class="compare-toggle" data-compare-kind="runtime" data-compare-id="${escapeHTML(runtime.id)}" aria-label="Add ${escapeHTML(runtime.name)} to comparison" aria-pressed="false">Compare</button>`;
  const actions = compare ? `<div class="card-actions">${compare}${detailsButton("data-local-runtime", runtime.id, runtime.name)}</div>` : detailsButton("data-local-runtime", runtime.id, runtime.name);
  return `<article class="project-card local-runtime-card${mixed ? " mixed-directory-card" : ""}">
    <div class="card-top"><div class="card-identity">${cardMark(runtime)}<div><p class="family-label">${escapeHTML(label)}</p><h2>${escapeHTML(runtime.name)}</h2><div class="repo">${escapeHTML(mixed ? runtime.maintainer : runtime.repo || runtime.maintainer)}</div></div></div>${score}</div>
    <span class="role-badge">${escapeHTML(runtime.api_styles.map(item => taxonomyName("inference_api_styles", item)).join(" · "))}</span>
    ${licenses}
    ${cardDescription(runtime)}
    ${badgeRow(AppCore.cardBadges("runtime", runtime))}
    <div class="card-footer"><span>${footer}</span>${actions}</div>
  </article>`;
}

// The first pages already carry their prose. Other cards, mixed results
// and dialogs share one optional download. Never replace a focused card
// or repaint a previous page when the request completes.
let modelDescriptions;
let descriptionRequest;
function applyModelDescriptions() {
  if (!modelDescriptions) return;
  // Descriptions can arrive before the cards. Check the pair once both
  // are present, before applying any portion of a stale dictionary.
  if (state.models.some(row => isReviewedModel(row) && !row.description && !Object.hasOwn(modelDescriptions, row.id))) {
    modelDescriptions = undefined;
    descriptionRequest = null;
    return;
  }
  for (const model of state.models) {
    if (isReviewedModel(model) && !model.description) {
      model.description = modelDescriptions[model.id];
    }
  }
  matchCache.key = null;
}

function loadModelDescriptions() {
  descriptionRequest ??= loadJSON("app/views/model-descriptions.json").then(data => {
    if (!data || typeof data !== "object" || Array.isArray(data)
        || Object.values(data).some(text => typeof text !== "string" || !text)) {
      throw new Error("Invalid model descriptions");
    }
    modelDescriptions = data;
    applyModelDescriptions();
  }).catch(() => { descriptionRequest = null; }).then(() => {
    for (const node of $$("[data-model-description]")) {
      const text = modelDescriptions?.[node.dataset.modelDescription];
      node.innerHTML = text && node.dataset.mixedName
        ? cardDescription({ name: node.dataset.mixedName, description: text })
        : modelDescriptionMarkup(text || "Description unavailable.", Boolean(node.closest("#model-grid")));
      if (!modelDescriptions) {
        const retry = document.createElement("button");
        retry.type = "button";
        retry.className = "link-button";
        retry.textContent = "Retry descriptions";
        retry.onclick = loadModelDescriptions;
        node.append(" ", retry);
      }
    }
    // The initial search waits for both files. A later successful request
    // can also come from a visible card, so refresh matches here on recovery.
    if (modelDescriptions && searchIndexes.models && isSearching()) renderSearchSurfaces();
  });
  return descriptionRequest;
}

// Keep the original attribution available to assistive technology and in
// the full record. Separate it from the excerpt so it never ends mid-notice.
function modelDescriptionMarkup(text, preview) {
  if (!preview) return escapeHTML(text);
  const notice = reviewNotice(text);
  const excerpt = notice ? text.slice(0, notice.index) : text;
  const review = notice ? `<span class="model-review${notice.pending ? " review-pending" : ""}" data-policy="${escapeHTML(notice.policy)}"><span class="visually-hidden">${escapeHTML(notice.text)}</span></span>` : "";
  return `<span class="model-excerpt">${escapeHTML(excerpt)}</span>${review}`;
}

function modelDescription(model, { preview = false, mixed = false } = {}) {
  if (model.description) {
    if (mixed) return cardDescription(model);
    const copy = modelDescriptionMarkup(model.description, preview);
    return `<p>${copy}</p>`;
  }
  if (modelDescriptions) return "<p>Description unavailable.</p>";
  loadModelDescriptions();
  if (mixed) return `<div class="mixed-description" data-mixed-name="${escapeHTML(model.name)}" data-model-description="${escapeHTML(model.id)}">Loading description…</div>`;
  return `<p data-model-description="${escapeHTML(model.id)}">Loading description…</p>`;
}

function reviewedModelCard(model, { mixed = false } = {}) {
  const label = mixed ? `Model release · ${taxonomyName("model_types", model.model_type)}` : taxonomyName("model_types", model.model_type);
  const terms = cardLicenses(model, { mixed, model: true });
  const badges = badgeRow(AppCore.cardBadges("model", model), AppCore.cardFlags("model", model), model);
  const footer = mixed ? "<span>Dedicated model-access score</span>"
    : `<div class="model-credit">${badges}<span>${escapeHTML(AppCore.modelSourceLabel(model))}</span></div>`;
  const compare = mixed ? "" : `<button class="compare-toggle" data-compare-kind="model" data-compare-id="${escapeHTML(model.id)}" aria-label="Add ${escapeHTML(model.name)} to comparison" aria-pressed="false">Compare</button>`;
  const actions = compare ? `<div class="card-actions">${compare}${detailsButton("data-model", model.id, model.name)}</div>` : detailsButton("data-model", model.id, model.name);
  const copy = `<div class="license-row"><span class="source-badge">${escapeHTML(modelLicenseName(model.source_model))}</span>${declaredLicenseBadge(model)}${terms}</div>
        ${modelDescription(model, { preview: !mixed, mixed })}`;
  return `<article class="project-card model-card${mixed ? " mixed-directory-card" : ""}">
        ${modelCardHeader(model, label, !mixed)}
        ${mixed ? copy : `<div class="model-card-copy">${copy}</div>`}
        ${modelSourceMeta(model)}
        ${mixed ? badges : ""}
        <div class="card-footer">${footer}${actions}</div>
      </article>`;
}

const mixedSystemCard = record => systemCard(record, { mixed: true });

function tableCell(value, kind = "") {
  const text = escapeHTML(value ?? "");
  const content = kind === "score" && text ? `<span>${text}</span>` : text;
  return `<td${kind ? ` class="${kind}-cell"` : ""}>${content}</td>`;
}

function listName(attribute, record, extra = "") {
  const mark = cardMark(record, attribute === "data-model" ? "model" : null);
  return `<th scope="row" class="name-cell"><div class="list-identity">${mark}<div><button type="button" class="link-button" ${attribute}="${escapeHTML(record.id)}">${escapeHTML(record.name)}</button>${extra}</div></div></th>`;
}

function listCompare(kind, record, on) {
  if (!on) return `<td class="compare-cell"></td>`;
  return `<td class="compare-cell"><button class="compare-toggle" data-compare-kind="${kind}" data-compare-id="${escapeHTML(record.id)}" aria-label="Add ${escapeHTML(record.name)} to comparison" aria-pressed="false">Compare</button></td>`;
}

const FIT_HEADERS = new Set(["Local-first", "Reviewed", "Score", "Stars", "Compare", "Released", "Review", "Newest release"]);

function resultsTable(headers, rows) {
  return `<table class="results-table"><thead><tr>${headers.map(header => {
    const classes = [header === "Compare" ? "compare-cell" : "", header === "Score" ? "score-heading" : "", FIT_HEADERS.has(header) ? "fit-cell" : ""].filter(Boolean).join(" ");
    return `<th scope="col"${classes ? ` class="${classes}"` : ""}>${escapeHTML(header)}</th>`;
  }).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table>`;
}

// Narrow screens use a compact version of the same list and comparison controls.
const wantsList = () => $("#layout-filter").value === "list";

function bindResultRows(grid) {
  $$("tbody tr", grid).forEach(row => {
    row.addEventListener("click", event => {
      if (event.target.closest("button, a, details, .card-badge")) return;
      row.querySelector(".link-button")?.click();
    });
  });
}

function systemListHeaders(context) {
  const headers = ["Name", "Role", "Deployment", "Licenses", "Local-first", "Reviewed", "Score", "Stars"];
  if (context.comparable) headers.push("Compare");
  return headers;
}

function listFacts(label, more, badges = "") {
  const text = escapeHTML(label ?? "");
  const facts = more.length ? `<details><summary>${text}</summary>${escapeHTML(more.join(", "))}</details>` : text;
  return `<td class="token-cell">${badges}${facts}</td>`;
}

function systemListRow(project, context) {
  const showScore = !context.mixed && Boolean(context.family);
  // On phones, keep the role directly below the name and let badges
  // share a line with the license disclosure. Each badge appears once.
  const badges = badgeRow(AppCore.cardBadges("system", project));
  const identity = listName("data-project", project, mobileLayout.matches ? "" : badges);
  const licenses = listFacts(sourceModelName(project.source_model), project.licenses || [], mobileLayout.matches ? badges : "");
  const [mode, ...others] = (project.deployment || []).map(value => taxonomyName("deployment_modes", value));
  const deploy = listFacts(others.length ? `${mode} +${others.length}` : mode, others);
  const stars = project.stars == null ? (context.mixed ? "" : "No GitHub metrics") : compactNumber(project.stars);
  const local = project.local_first === true ? "Yes" : project.local_first === false ? "No" : "Not recorded";
  return `<tr>${identity}${tableCell(roleName(project.primary_role), "role")}${deploy}${licenses}${tableCell(local, "fit")}${tableCell(state.systemReviewDates[project.id] || "Not recorded", "fit")}${tableCell(showScore ? String(project.score.overall) : "", "score")}${tableCell(stars, "fit")}${context.comparable ? listCompare("system", project, showScore) : ""}</tr>`;
}

function renderAllDirectoryEntries() {
  // Each collection has its own index. It is absent until the download finishes,
  // and the filter falls back to the boot record for whichever is still missing.
  const entries = AppCore.filterDirectoryEntries(state.projects, state.inferenceServices, state.localRuntimes, state.models, {
    term: currentQuery(),
    searchIndex: searchIndexes.systems,
    serviceSearchIndex: searchIndexes.inference,
    runtimeSearchIndex: searchIndexes.runtimes,
    modelSearchIndex: searchIndexes.models,
    packSearchIndex: searchIndexes.packs,
    robotSearchIndex: searchIndexes.robots,
    labSearchIndex: searchIndexes.labs,
    specSearchIndex: searchIndexes.specifications,
    labelOf: searchLabel,
  }, state.packs, state.robots, state.labs, state.specifications);
  const progress = widening ? "Loading more · " : partial ? "Partial results · " : "";
  renderResultCount("#all-directory-result-count", `${entries.length} ${entries.length === 1 ? "entry" : "entries"}`, "Scores hidden across collections", progress);
  setSearchCount("all", entries.length);
  renderJobHint("all", currentQuery());
  const paged = AppCore.paginate(entries, { page: state.page.all, pageSize: state.pageSize });
  state.page.all = paged.page;
  const grid = $("#all-directory-grid");
  const entryCard = ({ kind, record }) => {
    if (kind === "model") return isReviewedModel(record) ? reviewedModelCard(record, { mixed: true }) : importedModelCard(record, { mixed: true });
    if (kind === "pack") return packCard(record, { mixed: true });
    if (kind === "robot") return robotCard(record, { mixed: true });
    if (kind === "lab") return labCard(record, { mixed: true });
    if (kind === "spec") return specificationCard(record, { mixed: true });
    if (kind === "runtime") return runtimeCard(record, { mixed: true });
    if (kind === "inference") return inferenceCard(record, { mixed: true });
    return systemCard(record, { mixed: true });
  };
  const entryFacts = ({ kind, record }) => {
    if (kind === "model") return ["data-model", "Model", taxonomyName("model_types", record.model_type), isReviewedModel(record) ? record.developer : AppCore.modelCardDeveloperLabel(record, state.labIndex), "model"];
    if (kind === "pack") return ["data-pack", "Agent pack", taxonomyName("pack_types", record.pack_type), record.steward || "", "pack"];
    if (kind === "robot") return ["data-robot", "Robot", taxonomyName("robot_form_factors", record.form_factor), record.manufacturer, "robot"];
    if (kind === "lab") return ["data-lab", "Lab", taxonomyName("lab_types", record.lab_type), taxonomyName("countries", record.headquarters), "lab"];
    if (kind === "spec") return ["data-specification", "Specification", taxonomyName("specification_types", record.specification_type), record.stewards?.[0] || "", "spec"];
    if (kind === "runtime") return ["data-local-runtime", "Local runtime", taxonomyName("local_runtime_types", record.runtime_type), record.maintainer, "runtime"];
    if (kind === "inference") return ["data-inference-service", "Inference service", taxonomyName("inference_service_types", record.service_type), record.operator, "inference"];
    return ["data-project", "System", roleName(record.primary_role), projectLocation(record), "system"];
  };
  if (!paged.items.length) {
    grid.classList.remove("is-list");
    grid.innerHTML = emptyStateMarkup("all", "No systems, model releases, inference services, local runtimes, agent packs, robots, labs, or specifications match this search.");
  } else if (wantsList()) {
    grid.classList.add("is-list");
    grid.innerHTML = resultsTable(["Name", "Collection", "Type", "Maker"], paged.items.map(entry => {
      const [attribute, collection, type, maker, badge] = entryFacts(entry);
      const flags = badge === "model" && isReviewedModel(entry.record) ? AppCore.cardFlags("model", entry.record) : [];
      return `<tr>${listName(attribute, entry.record, badgeRow(AppCore.cardBadges(badge, entry.record), flags, entry.record))}${tableCell(collection)}${tableCell(type)}${tableCell(maker)}</tr>`;
    }));
  } else {
    grid.classList.remove("is-list");
    grid.innerHTML = paged.items.map(entryCard).join("");
  }
  $$('[data-project]', $("#all-directory-grid")).forEach(button => button.addEventListener("click", () => openProject(button.dataset.project)));
  $$('[data-inference-service]', $("#all-directory-grid")).forEach(button => button.addEventListener("click", () => openInferenceService(button.dataset.inferenceService)));
  $$('[data-local-runtime]', $("#all-directory-grid")).forEach(button => button.addEventListener("click", () => openLocalRuntime(button.dataset.localRuntime)));
  $$('[data-model]', $("#all-directory-grid")).forEach(button => button.addEventListener("click", () => openModel(button.dataset.model)));
  $$('[data-pack]', $("#all-directory-grid")).forEach(button => button.addEventListener("click", () => openPack(button.dataset.pack)));
  $$('[data-robot]', $("#all-directory-grid")).forEach(button => button.addEventListener("click", () => openRobot(button.dataset.robot)));
  $$('[data-lab]', $("#all-directory-grid")).forEach(button => button.addEventListener("click", () => openLab(button.dataset.lab)));
  $$('[data-specification]', $("#all-directory-grid")).forEach(button => button.addEventListener("click", () => openSpecification(button.dataset.specification)));
  bindResultRows($("#all-directory-grid"));
  bindLabCardRecords($("#all-directory-grid"));
  hideDetachedBadgeTooltip();
  renderPager("all", paged);
  if (activeScope() === "all") writeScopeURL();
  syncFilterRail();
}

function filteredProjects(term) {
  return AppCore.filterAndSortProjects(state.projects, {
    term,
    searchIndex: searchIndexes.systems,
    labelOf: searchLabel,
    family: $("#family-filter").value,
    role: $("#role-filter").value,
    roles: state.directoryRoles || [],
    agent: $("#agent-filter").value,
    architecture: $("#architecture-filter").value,
    deployment: $("#deployment-filter").value,
    agentInterface: $("#agent-interface-filter").value,
    capability: $("#capability-filter").value,
    retrieval: $("#retrieval-filter").value,
    sourceModel: $("#source-model-filter").value,
    license: $("#license-filter").value,
    status: $("#status-filter").value,
    localOnly: $("#local-filter").value,
    lab: $("#system-lab-filter").value,
    labMembership: state.labMembership,
    sort: $("#sort-filter").value,
    reviewDate: project => state.systemReviewDates[project.id] || "",
  });
}

// One rendering path for every collection. Each entry supplies what actually
// differs — where its records come from, how its cards look, which dialog a
// card opens — and renderCollection owns the shape they all shared: filter,
// count, paginate, paint, bind, page. A fifth collection is a new entry here,
// not a fifth near-identical function. `records(term)` lists an entry for a
// query under its current facets, so an empty result can also ask what the
// facets alone allow.
const COLLECTIONS = {
  systems: {
    grid: "#project-grid",
    resultCount: "#result-count",
    pageKey: "systems",
    dataset: "project",
    noun: ["project", "projects"],
    empty: "No projects match these filters.",
    open: id => openProject(id),
    context() {
      const family = $("#family-filter").value;
      const finderContext = state.directoryRoles ? " · Finder match" : "";
      const selectedProfile = state.taxonomy.score_profiles.find(profile => profile.family === family);
      const suffix = family
        ? `${scoreProfileName(selectedProfile?.id)}${finderContext}`
        : "Scores hidden across families";
      for (const node of $$("[data-family-score]")) node.hidden = (node.dataset.familyScore === "ready") !== Boolean(family);
      const chip = $("#finder-roles-chip");
      chip.hidden = !state.directoryRolesLabel;
      chip.innerHTML = state.directoryRolesLabel
        ? `Finder: ${escapeHTML(state.directoryRolesLabel)}<span aria-hidden="true"> ×</span><span class="visually-hidden">, remove</span>`
        : "";
      // Scores are never comparable across families, so the compare control
      // only exists once a family narrows the grid to one score profile.
      return { family, role: $("#role-filter").value, suffix, comparable: Boolean(family) };
    },
    records: term => filteredProjects(term),
    card: systemCard,
    listHeaders: systemListHeaders,
    listRow: systemListRow,
  },
  specifications: {
    grid: "#specification-grid",
    resultCount: "#specification-result-count",
    pageKey: "specifications",
    dataset: "specification",
    noun: ["artifact", "artifacts"],
    empty: "No specifications match these filters.",
    open: id => openSpecification(id),
    context() {
      $("#specifications-kicker").textContent = `${state.specifications.length} reviewed specifications`;
      return { suffix: "Unscored", comparable: false };
    },
    records: term => AppCore.filterSpecifications(state.specifications, {
      term,
      searchIndex: searchIndexes.specifications,
      labelOf: searchLabel,
      type: $("#specification-type-filter").value,
      scope: $("#specification-scope-filter").value,
      status: $("#specification-status-filter").value,
      license: $("#specification-license-filter").value,
      lab: $("#specification-lab-filter").value,
      labMembership: state.labMembership,
    }),
    card: specification => specificationCard(specification),
    listHeaders: () => ["Name", "Type", "Status", "Steward"],
    listRow: specification => `<tr>${listName("data-specification", specification, badgeRow(AppCore.cardBadges("spec", specification)))}${tableCell(taxonomyName("specification_types", specification.specification_type))}${tableCell(taxonomyName("specification_statuses", specification.status))}${tableCell(specification.stewards?.[0] || "")}</tr>`,
  },
  labs: {
    grid: "#lab-grid",
    resultCount: "#lab-result-count",
    pageKey: "labs",
    dataset: "lab",
    noun: ["lab", "labs"],
    empty: "No labs match these filters.",
    open: id => openLab(id),
    context() {
      const covered = home.summary.covered;
      $("#labs-kicker").textContent = `${state.labs.length} labs · developers of ${covered} of ${home.summary.reviewed} reviewed releases`;
      return { suffix: "Unscored", comparable: false };
    },
    records: term => AppCore.filterLabs(state.labs, {
      term,
      searchIndex: searchIndexes.labs,
      labelOf: searchLabel,
      type: $("#lab-type-filter").value,
      headquarters: $("#lab-country-filter").value,
      distribution: $("#lab-distribution-filter").value,
      labMembership: state.labMembership,
    }),
    card: lab => labCard(lab),
    listHeaders: () => ["Name", "Type", "Headquarters", "Newest release"],
    listRow: lab => {
      const releases = AppCore.releasesNewestFirst(labRelationsFor(lab).models);
      return `<tr>${listName("data-lab", lab, badgeRow(AppCore.cardBadges("lab", lab)))}${tableCell(taxonomyName("lab_types", lab.lab_type))}${tableCell(taxonomyName("countries", lab.headquarters))}${tableCell(AppCore.releaseDate(releases[0] || {}), "fit")}</tr>`;
    },
  },
  inference: {
    grid: "#inference-grid",
    resultCount: "#inference-result-count",
    pageKey: "inference",
    dataset: "inferenceService",
    noun: ["service", "services"],
    empty: "No inference services match these filters.",
    open: id => openInferenceService(id),
    context: () => ({
      suffix: `${state.taxonomy.inference_service_score_profile.name}`,
      comparable: true,
    }),
    records: term => AppCore.filterInferenceServices(state.inferenceServices, {
      term,
      searchIndex: searchIndexes.inference,
      labelOf: searchLabel,
      type: $("#inference-type-filter").value,
      delivery: $("#inference-delivery-filter").value,
      modelSource: $("#inference-model-source-filter").value,
      apiStyle: $("#inference-api-filter").value,
      lab: $("#inference-lab-filter").value,
      labMembership: state.labMembership,
      sort: $("#sort-filter").value,
    }),
    card: service => inferenceCard(service),
    listHeaders: () => ["Name", "Operator", "Type", "API", "Score", "Compare"],
    listRow: service => `<tr>${listName("data-inference-service", service, badgeRow(AppCore.cardBadges("inference", service)))}${tableCell(service.operator)}${tableCell(taxonomyName("inference_service_types", service.service_type))}${tableCell(service.api_styles.map(item => taxonomyName("inference_api_styles", item)).join(", "), "token")}${tableCell(String(service.score.overall), "score")}${listCompare("inference", service, true)}</tr>`,
  },
  runtimes: {
    grid: "#runtime-grid",
    resultCount: "#runtime-result-count",
    pageKey: "runtimes",
    dataset: "localRuntime",
    noun: ["runtime", "runtimes"],
    empty: "No local runtimes match these filters.",
    open: id => openLocalRuntime(id),
    context: () => ({
      suffix: `${state.taxonomy.local_runtime_score_profile.name}`,
      comparable: true,
    }),
    records: term => AppCore.filterLocalRuntimes(state.localRuntimes, {
      term,
      searchIndex: searchIndexes.runtimes,
      labelOf: searchLabel,
      type: $("#runtime-type-filter").value,
      accelerator: $("#runtime-accelerator-filter").value,
      modelFormat: $("#runtime-format-filter").value,
      apiStyle: $("#runtime-api-filter").value,
      lab: $("#runtime-lab-filter").value,
      labMembership: state.labMembership,
      sort: $("#sort-filter").value,
    }),
    card: runtime => runtimeCard(runtime),
    listHeaders: () => ["Name", "Maintainer", "Type", "Formats", "Score", "Compare"],
    listRow: runtime => `<tr>${listName("data-local-runtime", runtime, badgeRow(AppCore.cardBadges("runtime", runtime)))}${tableCell(runtime.maintainer)}${tableCell(taxonomyName("local_runtime_types", runtime.runtime_type))}${tableCell(runtime.model_formats.map(item => taxonomyName("runtime_model_formats", item)).join(", "), "token")}${tableCell(String(runtime.score.overall), "score")}${listCompare("runtime", runtime, true)}</tr>`,
  },
  models: {
    grid: "#model-grid",
    resultCount: "#model-result-count",
    pageKey: "models",
    dataset: "model",
    noun: ["model", "models"],
    empty: "No models match these filters.",
    open: id => openModel(id),
    context() {
      $("#models-kicker").textContent = AppCore.modelsKickerText(state.modelSourceCount, state.reviewedModelCount, state.modelUnlistedCount);
      return { comparable: true };
    },
    records: term => AppCore.filterModels(state.models, {
      term,
      type: $("#model-type-filter").value,
      distribution: $("#model-distribution-filter").value,
      modality: $("#model-modality-filter").value,
      sourceModel: $("#model-source-filter").value,
      license: $("#model-license-filter").value,
      sort: $("#sort-filter").value,
      reviewed: $("#reviewed-filter").value,
      searchIndex: searchIndexes.models,
      labelOf: searchLabel,
      lab: $("#model-lab-filter").value,
      labMembership: state.labMembership,
    }),
    card: model => isReviewedModel(model) ? reviewedModelCard(model) : importedModelCard(model),
    listHeaders: () => ["Name", "Developer", "Type", "Released", "Review", "Score", "Compare"],
    listRow: model => {
      const reviewed = isReviewedModel(model);
      const status = reviewed ? "Atlas reviewed" : "Source record";
      const badges = badgeRow(AppCore.cardBadges("model", model), reviewed ? AppCore.cardFlags("model", model) : [], model);
      const identity = listName("data-model", model, `<div class="list-model-meta">${badges}<span>${status}</span></div>`);
      return `<tr>${identity}${tableCell(reviewed ? model.developer : AppCore.modelCardDeveloperLabel(model, state.labIndex))}${tableCell(taxonomyName("model_types", model.model_type))}${tableCell(AppCore.releaseDate(model), "fit")}${tableCell(status, "fit")}${tableCell(reviewed ? String(model.score.overall) : "", "score")}${listCompare("model", model, reviewed)}</tr>`;
    },
  },
  robots: {
    grid: "#robot-grid",
    resultCount: "#robot-result-count",
    pageKey: "robots",
    dataset: "robot",
    noun: ["robot", "robots"],
    empty: "No robots match these filters.",
    open: id => openRobot(id),
    context: () => ({ suffix: "Unscored", comparable: false }),
    records: term => AppCore.filterRobots(state.robots, {
      term,
      searchIndex: searchIndexes.robots,
      labelOf: searchLabel,
      formFactor: $("#robot-form-factor-filter").value,
      aiBasis: $("#robot-ai-basis-filter").value,
      availability: $("#robot-availability-filter").value,
      status: $("#robot-status-filter").value,
    }),
    card: robot => robotCard(robot),
    listHeaders: () => ["Name", "Maker", "Form", "Availability", "Status"],
    listRow: robot => `<tr>${listName("data-robot", robot, badgeRow(AppCore.cardBadges("robot", robot)))}${tableCell(robot.manufacturer)}${tableCell(taxonomyName("robot_form_factors", robot.form_factor))}${tableCell(taxonomyName("robot_availability", robot.availability))}${tableCell(label(robot.status))}</tr>`,
  },
};

function renderCollection(name) {
  const collection = COLLECTIONS[name];
  const context = collection.context();
  const records = collection.records(currentQuery());
  const noun = collection.noun[records.length === 1 ? 0 : 1];
  renderResultCount(collection.resultCount, `${records.length} ${noun}`, context.suffix);
  setSearchCount(name, records.length);
  renderJobHint(name, currentQuery());
  const paged = AppCore.paginate(records, { page: state.page[collection.pageKey], pageSize: state.pageSize });
  state.page[collection.pageKey] = paged.page;
  const grid = $(collection.grid);
  if (!grid) return;
  if (!paged.items.length) {
    grid.classList.remove("is-list");
    grid.innerHTML = emptyStateMarkup(name, collection.empty);
  } else if (wantsList() && collection.listRow) {
    grid.classList.add("is-list");
    grid.innerHTML = resultsTable(collection.listHeaders(context), paged.items.map(record => collection.listRow(record, context)));
  } else {
    grid.classList.remove("is-list");
    grid.innerHTML = paged.items.map(record => collection.card(record, context)).join("");
  }
  $$(`[${AppCore.datasetAttribute(collection.dataset)}]`, grid).forEach(button =>
    button.addEventListener("click", () => collection.open(button.dataset[collection.dataset])));
  bindLabCardRecords(grid);
  bindResultRows(grid);
  if (context.comparable) {
    bindComparisonButtons(grid);
    renderComparisonControls();
  }
  hideDetachedBadgeTooltip();
  renderPager(collection.pageKey, paged);
  if (activeScope() === name) writeScopeURL();
  syncFilterRail();
}

const renderProjects = () => renderCollection("systems");
const renderSpecifications = () => renderCollection("specifications");
const renderInferenceServices = () => renderCollection("inference");
const renderLocalRuntimes = () => renderCollection("runtimes");
const renderModels = () => renderCollection("models");
const renderLabs = () => renderCollection("labs");

// Mount the deferred reports once, before resolving topic links and shared fragments.
function initExplore() {
  const reports = $("#explore-reports");
  reports.replaceWith(reports.content);
  initExploreTopics();
  populateRuntimeMatrixFilters();
  renderModelAccess();
  renderSystemDeployment(datasets.get("explore").dates);
  renderLabRelationships();
  $("#lab-release-order").addEventListener("change", renderLabRelationships);
  $("#matrix-filters").addEventListener("click", event => {
    const button = event.currentTarget;
    button.setAttribute("aria-expanded", String(button.getAttribute("aria-expanded") !== "true"));
  });
  $(".runtime-matrix-summary button").addEventListener("click", event => {
    const note = $("#runtime-matrix-note");
    note.hidden = !note.hidden;
    event.currentTarget.setAttribute("aria-expanded", String(!note.hidden));
  });
  $("#matrix-view").addEventListener("click", event => {
    const button = event.currentTarget;
    button.setAttribute("aria-pressed", String(button.getAttribute("aria-pressed") !== "true"));
    renderRuntimeMatrix();
  });
  $("#runtime-matrix-content").addEventListener("keydown", scrollRuntimeMatrix);
  mobileLayout.addEventListener("change", () => {
    if ($("#explore").classList.contains("is-active")) renderRuntimeMatrix({ resizing: true });
  });
  Object.values(RUNTIME_MATRIX_CONTROLS).forEach(({ selector }) => $(selector).addEventListener("change", updateRuntimeMatrix));
  $("#matrix-reset").addEventListener("click", () => {
    Object.values(RUNTIME_MATRIX_CONTROLS).forEach(({ selector, fallback }) => { $(selector).value = fallback; });
    updateRuntimeMatrix();
  });
}

// The same fragment links serve as a desktop section bar and a phone picker.
// Scrolling changes the highlighted topic without rewriting the reader's URL.
function initExploreTopics() {
  const view = $("#explore");
  const nav = $(".explore-sections");
  const picker = $("button", nav);
  const topics = $$("a", nav).map(link => ({ link, title: $(link.hash) }));
  function highlight() {
    if (!view.classList.contains("is-active")) return;
    const edge = nav.getBoundingClientRect().bottom + 24;
    const current = topics.findLast(topic => topic.title.getBoundingClientRect().top <= edge) || topics[0];
    if (current.link.hasAttribute("aria-current")) return;
    nav.querySelector("[aria-current]").removeAttribute("aria-current");
    current.link.setAttribute("aria-current", "location");
    $("span", picker).textContent = current.link.textContent;
  }
  const close = () => picker.setAttribute("aria-expanded", "false");
  picker.addEventListener("click", () => picker.setAttribute("aria-expanded", String(picker.getAttribute("aria-expanded") !== "true")));
  nav.addEventListener("keydown", event => {
    if (event.key === "Escape" && picker.getAttribute("aria-expanded") === "true") {
      close();
      picker.focus();
    }
  });
  $("#explore-topics").addEventListener("click", close);
  const dismiss = event => { if (!nav.contains(event.target)) close(); };
  document.addEventListener("pointerdown", dismiss);
  document.addEventListener("focusin", dismiss);
  mobileLayout.addEventListener("change", close);
  window.addEventListener("scroll", highlight, { passive: true });
  new ResizeObserver(highlight).observe(view);
}

// Choosing a deployment table leaves the fragment intact. A newer choice
// must still supersede a queued scroll from opening Explore or going Back.
let exploreScrollSerial = 0;
function beginExploreScroll(hash) {
  const serial = ++exploreScrollSerial;
  return () => serial === exploreScrollSerial && location.hash === hash && $("#explore").classList.contains("is-active");
}

// The deferred view is still hidden when the browser first tries the fragment.
// Wait for the long tables to settle and ignore stale navigation requests.
function restoreExploreFragment() {
  const hash = location.hash;
  const target = document.getElementById(hash.slice(1));
  if (!target || !$("#explore").contains(target)) return false;
  alignExploreWhenReady(target, beginExploreScroll(hash));
  return true;
}

function alignExploreWhenReady(target, isCurrent) {
  document.fonts.ready.then(() => {
    if (!isCurrent()) return;
    // Cancel the browser's animated reload scroll. Its last frame can move
    // the page after an instant jump, so align the fragment on the next frame.
    window.scrollTo({ top: window.scrollY, behavior: "instant" });
    requestAnimationFrame(() => {
      if (isCurrent()) target.scrollIntoView({ block: "start", behavior: "instant" });
    });
  });
}

const RUNTIME_MATRIX_CONTROLS = {
  runtimeAccelerator: { selector: "#matrix-accelerator", fallback: "" },
  runtimeFormat: { selector: "#matrix-format", fallback: "" },
  matrix: { selector: "#matrix-columns", fallback: "accelerators" },
};
const RUNTIME_MATRIX_GROUPS = {
  accelerators: { taxonomy: "runtime_accelerators", name: "Hardware" },
  model_formats: { taxonomy: "runtime_model_formats", name: "Model formats" },
  api_styles: { taxonomy: "inference_api_styles", name: "API styles" },
};

function runtimeMatrixColumns(field) {
  return state.taxonomy[RUNTIME_MATRIX_GROUPS[field].taxonomy]
    .filter(item => state.localRuntimes.some(runtime => (runtime[field] || []).includes(item.id)));
}

function populateRuntimeMatrixFilters() {
  for (const [field, selector] of [["accelerators", "#matrix-accelerator"], ["model_formats", "#matrix-format"]]) {
    $(selector).insertAdjacentHTML("beforeend", runtimeMatrixColumns(field)
      .map(item => `<option value="${escapeHTML(item.id)}">${escapeHTML(item.name)}</option>`).join(""));
  }
}

// Matrix parameters belong only to Explore. Ordinary catalog links create a
// history entry, so Back and reload restore this exact hardware/format slice.
function restoreRuntimeMatrix() {
  const params = new URL(window.location.href).searchParams;
  for (const [key, { selector, fallback }] of Object.entries(RUNTIME_MATRIX_CONTROLS)) {
    const value = params.get(key) || fallback;
    const select = $(selector);
    select.value = [...select.options].some(option => option.value === value) ? value : fallback;
  }
  updateRuntimeMatrix();
}

function updateRuntimeMatrix() {
  const url = new URL(window.location.href);
  for (const [key, { selector, fallback }] of Object.entries(RUNTIME_MATRIX_CONTROLS)) {
    const value = $(selector).value;
    if (value === fallback) url.searchParams.delete(key);
    else url.searchParams.set(key, value);
  }
  writeURL(url);
  renderRuntimeMatrix();
}

// Only a genuinely wide table needs a scroll container. Otherwise the sticky
// headings should follow the page, just below Explore's topic navigation.
// Capping a wide table also changes the report's height. Apply resize-driven
// updates outside the observer callback to avoid a resize notification loop.
const runtimeMatrixSize = new ResizeObserver(() => requestAnimationFrame(syncRuntimeMatrixScroll));

function syncRuntimeMatrixScroll() {
  const scroll = $(".runtime-matrix-scroll");
  if (!scroll) return;
  const wide = scroll.scrollWidth > scroll.clientWidth;
  if (wide === scroll.hasAttribute("tabindex")) return;
  $("#runtime-scroll-hint").hidden = !wide;
  if (wide) scroll.tabIndex = 0;
  else scroll.removeAttribute("tabindex");
  scroll.setAttribute("aria-describedby", wide ? "runtime-matrix-note runtime-scroll-hint" : "runtime-matrix-note");
}

// A resize can interrupt the browser's animated arrow scroll before it
// moves. Apply one step immediately when the region itself has focus.
function scrollRuntimeMatrix(event) {
  const region = event.target;
  if (!region.matches(".runtime-matrix-scroll[tabindex]") || event.defaultPrevented || event.isComposing
    || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  const before = region.scrollLeft;
  region.scrollBy({ left: event.key === "ArrowLeft" ? -40 : 40, behavior: "instant" });
  if (region.scrollLeft !== before) event.preventDefault();
}

function runtimeFeatureCells(columns, traits, list) {
  if (list) {
    const items = columns.filter(column => traits.includes(column.id))
      .map(column => `<li>${escapeHTML(column.name)}</li>`).join("");
    return `<td>${items ? `<ul>${items}</ul>` : "Not recorded"}</td>`;
  }
  return columns.map(column => {
    const recorded = traits.includes(column.id);
    return `<td${recorded ? ' class="is-recorded"' : ""}><span aria-hidden="true">${recorded ? "●" : "—"}</span><span class="visually-hidden">${recorded ? "Recorded" : "Not recorded"}</span></td>`;
  }).join("");
}

function renderRuntimeMatrix({ resizing = false } = {}) {
  const accelerator = $("#matrix-accelerator").value;
  const modelFormat = $("#matrix-format").value;
  const field = $("#matrix-columns").value;
  const rows = AppCore.filterLocalRuntimes(state.localRuntimes, { accelerator, modelFormat, sort: "name" });
  const columns = runtimeMatrixColumns(field);
  const group = RUNTIME_MATRIX_GROUPS[field].name;
  const list = mobileLayout.matches && $("#matrix-view").getAttribute("aria-pressed") !== "true";
  const params = new URLSearchParams({ collection: "runtimes", sort: "name" });
  if (accelerator) params.set("accelerator", accelerator);
  if (modelFormat) params.set("modelFormat", modelFormat);
  $("#runtime-matrix-browse").href = `?${params}`;
  const date = `Catalog review date ${state.runtimesVerifiedAt || "not recorded"}`;
  $("#runtime-matrix-date").textContent = date;
  $("#runtime-matrix-note .explore-compact").textContent = date;
  const filters = [accelerator, modelFormat].filter(Boolean).length;
  $("#matrix-filters span").textContent = filters ? `(${filters})` : "";
  const count = `${rows.length} of ${state.localRuntimes.length}`;
  $("#runtime-matrix-count").textContent = mobileLayout.matches
    ? `${filters ? count : rows.length} runtimes` : `${count} reviewed runtimes`;
  $(".runtime-matrix-key").hidden = list || !rows.length;
  // When the phone also shows the full matrix, keep focus and scroll
  // position on the existing table across the layout breakpoint.
  if (resizing && !list && $(".runtime-matrix:not(.runtime-list)")) {
    syncRuntimeMatrixScroll();
    return;
  }
  runtimeMatrixSize.disconnect();
  $("#runtime-scroll-hint").hidden = true;
  if (!rows.length) {
    $("#runtime-matrix-content").innerHTML = '<p class="notice">No reviewed runtimes match both filters. Change a filter or reset the matrix.</p>';
    return;
  }
  const body = rows.map(runtime => {
    const recordParams = new URLSearchParams(params);
    recordParams.set("record", `runtime:${runtime.id}`);
    const cells = runtimeFeatureCells(columns, runtime[field] || [], list);
    return `<tr><th scope="row"><a href="?${escapeHTML(recordParams.toString())}">${escapeHTML(runtime.name)}</a></th>${cells}</tr>`;
  }).join("");
  const headings = list ? [`Recorded ${group === "API styles" ? group : group.toLowerCase()}`] : columns.map(column => column.name);
  $("#runtime-matrix-content").innerHTML = `<div class="runtime-matrix-scroll" role="region" aria-label="Runtime ${escapeHTML(group)} table" aria-describedby="runtime-matrix-note">
    <table class="runtime-matrix${list ? " runtime-list" : ""}"><caption class="visually-hidden">${escapeHTML(group)} recorded for the selected runtimes. Names open reviewed details.</caption>
    <thead><tr><th scope="col">Runtime</th>${headings.map(name => `<th scope="col">${escapeHTML(name)}</th>`).join("")}</tr></thead>
    <tbody>${body}</tbody></table></div>`;
  syncRuntimeMatrixScroll();
  runtimeMatrixSize.observe($(".runtime-matrix-scroll"));
  runtimeMatrixSize.observe($(".runtime-matrix"));
}

function systemAnalysisCell(cell, row, facet, rowFacet) {
  const share = accessPercent(cell.count, row.count);
  const content = `<strong>${cell.count}</strong><span>${share}%</span>`;
  const style = `--access-share: ${share}%`;
  if (!cell.count || !row.id) return `<td><span class="deployment-cell" style="${style}">${content}</span></td>`;
  const params = new URLSearchParams({ collection: "systems", [rowFacet]: row.id, [facet]: cell.id, sort: "name" });
  const name = `${row.name}, ${cell.name}: ${cell.count} of ${row.count} active systems (${share}%). Browse systems`;
  return `<td><a class="deployment-cell" style="${style}" href="?${escapeHTML(params.toString())}" aria-label="${escapeHTML(name)}">${content}</a></td>`;
}

// Captions live outside the scrolling surface so even the widest trait table
// keeps its denominator and interpretation in view at phone widths.
function deploymentReport(id, title, note, heading, columns, rows, choice = title) {
  const label = escapeHTML(title);
  return `<div class="deployment-report" data-choice="${escapeHTML(choice)}">
    <p id="${id}-caption" tabindex="-1"><strong>${label}</strong> ${escapeHTML(note)}</p>
    <p class="runtime-scroll-hint" id="${id}-hint" hidden><span aria-hidden="true">↔</span> Scroll horizontally to see all columns.</p>
    <div class="deployment-scroll" role="region" aria-label="${label}">
      <table id="${id}" class="deployment-table" aria-describedby="${id}-caption" aria-label="${label}">
        <thead><tr><th scope="col">${escapeHTML(heading)}</th>${columns}</tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  </div>`;
}

function deploymentColumns(columns) {
  return columns.map(column => `<th scope="col">${escapeHTML(column.name)}</th>`).join("");
}

function deploymentRowHeading(name, count) {
  return `<th scope="row">${escapeHTML(name)}<small>${count} active ${count === 1 ? "system" : "systems"}</small></th>`;
}

function systemAnalysisTable(id, title, note, heading, rows, columns, facet, rowFacet) {
  // Rotate only the presentation. Both layouts use the original row's
  // denominator and the same filter link, including unknown classifications.
  if (rowFacet === "family" && mobileLayout.matches) {
    const heads = rows.map(row => `<th scope="col">${escapeHTML(AppCore.FAMILY_SHORT_NAMES[row.id] || row.name)}<small>${row.count}<span class="visually-hidden"> active</span></small></th>`).join("");
    const body = columns.map((column, index) => `<tr><th scope="row">${escapeHTML(column.name)}</th>${rows.map(row => systemAnalysisCell(row.cells[index], row, facet, rowFacet)).join("")}</tr>`).join("");
    return deploymentReport(id, title, note, "Deployment", heads, body);
  }
  const body = rows.map(row => `<tr>${deploymentRowHeading(row.name, row.count)}${row.cells.map(cell => systemAnalysisCell(cell, row, facet, rowFacet)).join("")}</tr>`).join("");
  return deploymentReport(id, title, note, heading, deploymentColumns(columns), body, rowFacet === "family" ? title : "License × local-first");
}

function syncDeploymentScroll() {
  for (const region of $$(".deployment-scroll")) {
    if (!region.clientWidth) continue;
    const wide = region.scrollWidth > region.clientWidth;
    if (wide === region.hasAttribute("tabindex")) continue;
    const hint = region.previousElementSibling;
    hint.hidden = !wide;
    if (wide) {
      region.tabIndex = 0;
      region.setAttribute("aria-describedby", hint.id);
    } else {
      region.removeAttribute("tabindex");
      region.removeAttribute("aria-describedby");
    }
  }
}

function initDeploymentPicker() {
  const select = $("#deployment-jump");
  const reports = $$(".deployment-report");
  const picker = select.parentElement;
  picker.hidden = false;
  const counter = $("#deployment-index span");
  const dock = $("#mobile-nav");
  reports.forEach(report => select.add(new Option(report.dataset.choice, $("table", report).id)));
  function highlight() {
    const top = picker.getBoundingClientRect().bottom;
    const bottom = window.innerHeight - dock.offsetHeight;
    if (top <= 0) return;

    // Compare the outgoing table's visible tail with the incoming report.
    // Keep a short table while at least half of it is still in view, even
    // when a taller table also fits below it.
    let index = 0;
    let mostVisible = 0;
    for (const [i, report] of reports.entries()) {
      const box = report.getBoundingClientRect();
      if (box.top >= bottom) break;
      if (box.bottom <= top) {
        index = i;
        continue;
      }
      const visible = Math.min(box.bottom, bottom) - Math.max(box.top, top);
      if (visible > mostVisible) {
        index = i;
        mostVisible = visible;
      }
      if (visible >= box.height / 2) break;
    }
    if (select.selectedIndex !== index) select.selectedIndex = index;
    const count = `${index + 1} / ${reports.length}`;
    if (counter.textContent !== count) counter.textContent = count;
  }
  select.addEventListener("change", () => {
    const isCurrent = beginExploreScroll(location.hash);
    const target = reports[select.selectedIndex];
    $("p", target).focus({ preventScroll: true });
    target.scrollIntoView({ block: "start", behavior: "instant" });
    // Native reload scrolling can resume when the last font arrives.
    if (document.fonts.status === "loading" || document.readyState !== "complete") alignExploreWhenReady(target, isCurrent);
    highlight();
  });
  window.addEventListener("scroll", highlight, { passive: true });
  window.addEventListener("resize", highlight);
  const size = new ResizeObserver(() => requestAnimationFrame(() => {
    syncDeploymentScroll();
    highlight();
  }));
  size.observe($("#system-deployment"));
  reports.forEach(report => size.observe($(".deployment-scroll", report)));
}

function initDeploymentMembers(groups) {
  const sheet = $("#deployment-sheet");
  const panel = $("#deployment-members");
  const list = $("ul", panel);
  const closeButton = $("button", panel);
  let selected;
  const close = () => {
    if (!selected) return;
    if (sheet.open) sheet.close();
    if (!sheet.contains(panel)) {
      const row = panel.closest("tr");
      sheet.append(panel);
      row.remove();
    }
    selected.setAttribute("aria-expanded", "false");
    if (!$("#record-dialog").open) selected.focus({ preventScroll: true });
    selected = null;
  };
  closeButton.addEventListener("click", close);
  sheet.addEventListener("cancel", close);
  sheet.addEventListener("click", event => { if (event.target === sheet) close(); });
  panel.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  });
  list.addEventListener("click", event => {
    const button = event.target.closest("[data-project]");
    if (button) openProject(button.dataset.project);
  });
  mobileLayout.addEventListener("change", close);
  $("#system-deployment-content").addEventListener("click", event => {
    const button = event.target.closest("[data-cooccur-members]");
    if (!button) return;
    const collapse = selected === button;
    close();
    if (collapse) return;
    selected = button;
    selected.setAttribute("aria-expanded", "true");
    const { family, provider, axis, members } = groups[button.dataset.cooccurMembers];
    $("#deployment-selection").textContent = `${family} / ${provider}`;
    $("#deployment-members-title").innerHTML = `${escapeHTML(axis)} <span>${members.length} ${members.length === 1 ? "system" : "systems"}</span>`;
    list.innerHTML = members.map(member => `<li><button type="button" data-project="${escapeHTML(member.id)}">${escapeHTML(member.name)}</button></li>`).join("");
    list.scrollTop = 0;
    if (mobileLayout.matches) {
      sheet.showModal();
    } else {
      const row = button.closest("tr");
      const slot = document.createElement("tr");
      const cell = slot.insertCell();
      cell.colSpan = row.cells.length;
      cell.className = "deployment-slot";
      cell.append(panel);
      row.after(slot);
      closeButton.focus({ preventScroll: true });
      panel.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    }
  });
}

function renderSystemDeployment(dates) {
  const summary = datasets.get("explore").deployment;
  const dated = dates?.first ? `Editorial review dates ${dates.first} to ${dates.last}` : "No editorial review dates recorded";
  $("#deployment-total").textContent = `${summary.total} active systems · ${summary.families.length} ${summary.families.length === 1 ? "family" : "families"}`;
  $("#deployment-data-note").textContent = `${summary.total} active reviewed systems · ${summary.excluded} inactive records excluded · ${dated} · ${dates?.missing ?? summary.total} without a recorded review date · ${summary.missingDeployment} active systems have no recorded deployment mode.`;
  if (!summary.total) {
    $("#system-deployment-content").innerHTML = '<p class="notice">No active reviewed systems are available.</p>';
    return;
  }
  const groups = [];
  const familyTable = () => systemAnalysisTable("deployment-heatmap", "Deployment by family",
    "Systems can use several modes. Percentages are within each family.",
    "System family", summary.families, summary.deployments, "deployment", "family");
  $("#system-deployment-content").innerHTML = familyTable()
    + '<div class="explore-section-heading access-matrix-section"><h3>Is local-first tied to licensing?</h3></div>'
    + systemAnalysisTable("local-license-table", "Local-first by license classification", "Each system counts once. Percentages are within each license group.",
      "License classification", summary.licensing, summary.localStates, "localOnly", "sourceModel")
    + renderTraitCooccurrence(groups);
  mobileLayout.addEventListener("change", () => {
    const current = $("#deployment-heatmap");
    const focus = document.activeElement;
    const next = document.createElement("template");
    next.innerHTML = familyTable();
    current.replaceWith($("table", next.content));
    if (current.contains(focus)) $$("#deployment-heatmap a").find(link => link.href === focus.href)?.focus();
    syncDeploymentScroll();
  });
  initDeploymentPicker();
  initDeploymentMembers(groups);
}

// Trait co-occurrence within each system family: local-first by deployment
// links to the exact filtered Systems list, while provider cells disclose
// their member systems in place — provider relationships have no catalog
// facet, so no filter link could name exactly the cell's records.
function renderTraitCooccurrence(groups) {
  const cooccur = datasets.get("explore").traits;
  const linkedCell = (count, total, params, name) => {
    const share = accessPercent(count, total);
    const contents = `<strong>${count}</strong><span>${share}%</span>`;
    const style = `--access-share: ${share}%`;
    if (!count) return `<td><span class="deployment-cell" style="${style}">${contents}</span></td>`;
    return `<td><a class="deployment-cell" style="${style}" href="?${escapeHTML(params.toString())}" aria-label="${escapeHTML(name)}">${contents}</a></td>`;
  };
  const memberCell = (cell, family, provider, axis) => {
    const share = accessPercent(cell.count, family.count);
    const contents = `<strong>${cell.count}</strong><span>${share}%</span>`;
    const style = `--access-share: ${share}%`;
    if (!cell.count) return `<td><span class="deployment-cell" style="${style}">${contents}</span></td>`;
    const index = groups.push({ family: family.name, provider, axis, members: cell.members }) - 1;
    const name = `Show ${cell.count} ${cell.count === 1 ? "system" : "systems"} · ${family.name}, ${provider}, ${axis} (${share}%)`;
    return `<td><button type="button" class="deployment-cell" style="${style}" aria-label="${escapeHTML(name)}" aria-expanded="false" aria-controls="deployment-members" data-cooccur-members="${index}">${contents}</button></td>`;
  };
  const sections = cooccur.families.map(family => {
    const name = AppCore.FAMILY_SHORT_NAMES[family.id] || family.name;
    const params = values => new URLSearchParams({ collection: "systems", family: family.id, sort: "name", ...values });
    const ldRows = family.localDeployment.map(row => `<tr>${deploymentRowHeading(row.name, row.total)}${row.cells.map((cell, index) => {
      const mode = cooccur.deployments[index];
      return linkedCell(cell.count, family.count, params({ localOnly: row.id, deployment: mode.id }),
        `${family.name}, local-first ${row.name}, ${mode.name}: ${cell.count} of ${family.count} active systems. Browse systems`);
    }).join("")}</tr>`).join("");
    const memberRows = (rows, columns, prefix) => rows.map(row => `<tr>${deploymentRowHeading(row.name, row.total)}${row.cells.map((cell, index) => memberCell(cell, family, row.name, prefix + columns[index].name)).join("")}</tr>`).join("");
    const plRows = memberRows(family.providerLocal, cooccur.localStates, "Local-first · ");
    const pdRows = memberRows(family.providerDeployment, cooccur.deployments, "");
    return `<h4>${escapeHTML(family.name)}: trait co-occurrence</h4>`
      + deploymentReport(`cooccur-local-deployment-${family.id}`, `Local-first by deployment for ${family.name}`, `Percentages of ${family.count} active systems. Deployment columns overlap.`,
        "Local-first", deploymentColumns(cooccur.deployments), ldRows, `${name} · Local-first × mode`)
      + deploymentReport(`cooccur-provider-local-${family.id}`, `Provider relationship by local-first for ${family.name}`, `Percentages of ${family.count} active systems. Each system belongs to one row.`,
        "Provider relationship", deploymentColumns(cooccur.localStates), plRows, `${name} · Provider × local-first`)
      + deploymentReport(`cooccur-provider-deployment-${family.id}`, `Provider relationship by deployment for ${family.name}`, `Percentages of ${family.count} active systems. Deployment columns overlap. Not recorded includes systems with no reviewed relationship.`,
        "Provider relationship", deploymentColumns(cooccur.deployments), pdRows, `${name} · Provider × mode`);
  }).join("");
  return `<div class="explore-section-heading access-matrix-section"><h3>How traits combine within families</h3><p>Percentages use each family's full active total. Local-first and provider relationship each have a “Not recorded” group for missing values. Deployment columns overlap. Follow a linked count to browse matching systems or expand a provider cell to open its records here.</p></div>${sections}`;
}

function modelAccessURL(distribution, sourceModel = "") {
  const params = new URLSearchParams({ collection: "models", distribution, sort: "name" });
  if (sourceModel) params.set("sourceModel", sourceModel);
  return `?${params}`;
}

const accessPercent = (count, total) => total ? Math.round(count / total * 1000) / 10 : 0;

function modelAccessCell(mode, row) {
  const share = accessPercent(mode.count, row.count);
  const contents = `<strong>${mode.count}</strong><span>${share}%</span><span class="access-cell-bar" style="--access-share: ${share}%" aria-hidden="true"></span>`;
  // Unknown classifications have no catalog facet; never link to a broader
  // set than the count describes. Zero cells are plain text as well.
  if (!mode.count || !row.id) return `<td><span class="access-cell">${contents}</span></td>`;
  const name = `${row.name}, ${mode.name}: ${mode.count} of ${row.count} releases (${share}%). Browse models`;
  return `<td><a class="access-cell" href="${escapeHTML(modelAccessURL(mode.id, row.id))}" aria-label="${escapeHTML(name)}">${contents}</a></td>`;
}

function accessCombinationRow(group, total, index) {
  const share = accessPercent(group.count, total);
  const label = escapeHTML(group.label);
  const count = `<strong>${group.count}</strong>`;
  const id = `combo-members-${index}`;
  const expandable = group.members?.length;
  const disclosure = expandable
    ? `<button type="button" class="link-button" data-combo-members="${escapeHTML(group.key)}" aria-expanded="false" aria-controls="${id}" aria-label="${group.count} ${group.count === 1 ? "release" : "releases"} · ${label}">${count}</button>`
    : count;
  const row = `<tr><th scope="row">${label}</th><td class="combo-total">${disclosure}</td>
    <td><div class="combo-share"><span class="access-route-track" aria-hidden="true"><span style="--access-share: ${share}%"></span></span>${share}%</div></td></tr>`;
  if (!expandable) return row;
  // Give the member list the full table width, independent of the count column.
  const members = group.members.map(member => `<li><button type="button" class="link-button" data-model="${escapeHTML(member.id)}">${escapeHTML(member.name)}</button></li>`).join("");
  return `${row}<tr id="${id}" hidden><td colspan="3"><ul class="access-combo-members" aria-label="${label}">${members}</ul></td></tr>`;
}

function renderModelAccess() {
  const summary = datasets.get("explore").access;
  const date = datasets.get("explore").verified ? ` · Catalog review date ${datasets.get("explore").verified}` : "";
  $("#explore-data-note").textContent = `${summary.total} reviewed releases · ${summary.excluded} imported records excluded${date}`;
  $(".explore-method .explore-compact").textContent = $("#explore-data-note").textContent;
  if (!summary.total) {
    $("#model-access-content").innerHTML = '<p class="notice">No reviewed model releases are available for this view.</p>';
    return;
  }
  const bars = summary.modes.map(mode => {
    const share = accessPercent(mode.count, summary.total);
    const contents = `<span class="access-route-label">${escapeHTML(mode.name)}</span><span class="access-route-value"><strong>${mode.count}</strong><span class="route-total"> / ${summary.total}</span> <span>(${share}%)</span></span><span class="access-route-track" aria-hidden="true"><span style="--access-share: ${share}%"></span></span>`;
    const name = `${mode.name}: ${mode.count} of ${summary.total} reviewed releases (${share}%). Browse models`;
    return `<li>${mode.count ? `<a href="${escapeHTML(modelAccessURL(mode.id))}" aria-label="${escapeHTML(name)}">${contents}</a>` : `<div>${contents}</div>`}</li>`;
  }).join("");
  const rows = summary.rows.map(row => `<tr><th scope="row">${escapeHTML(row.name)}<small>${row.count} ${row.count === 1 ? "release" : "releases"}</small></th>${row.modes.map(mode => modelAccessCell(mode, row)).join("")}</tr>`).join("");
  const combos = datasets.get("explore").combinations;
  const comboRows = [...combos.groups, { label: "No recorded distribution", count: combos.missing }]
    .map((group, index) => accessCombinationRow(group, combos.total, index)).join("");
  $("#model-access-content").innerHTML = `
    <section class="access-routes" aria-labelledby="access-routes-title">
      <div class="explore-section-heading"><h2 id="access-routes-title">Access routes</h2><p>A release can offer more than one route. Select a bar to browse its models.</p></div>
      <p class="explore-compact"><strong>${summary.total} reviewed releases.</strong> Some offer several routes. Select a bar to see those models.</p>
      <ul class="access-route-list">${bars}</ul>
      <div class="access-scale" aria-hidden="true"><span>0%</span><span>100% of reviewed releases</span></div>
    </section>
    <section class="access-combos-section" aria-labelledby="access-combos-title">
      <div class="explore-section-heading"><h2 id="access-combos-title">Exact combinations</h2><p id="access-combos-note">Each of the ${combos.total.toLocaleString("en-US")} reviewed releases appears once. Select a count to see the releases.</p></div>
      <table class="access-matrix access-combos" aria-labelledby="access-combos-title" aria-describedby="access-combos-note">
        <thead><tr><th scope="col">Combination</th><th scope="col">Releases</th><th scope="col">Share</th></tr></thead>
        <tbody>${comboRows}</tbody>
      </table>
    </section>
    <section class="access-matrix-section" aria-labelledby="access-matrix-title">
      <div class="explore-section-heading"><h2 id="access-matrix-title">Access meets licensing</h2><p>Artifact licensing does not assess training code or training data openness. Downloadable weights alone do not establish open-source AI. Select a count to inspect the matching releases and their terms.</p></div>
      <table class="access-matrix">
        <caption>Reviewed releases by license classification and access route. Percentages are of each row; routes overlap.</caption>
        <thead><tr><th scope="col">License classification</th>${summary.modes.map(mode => `<th scope="col">${escapeHTML(mode.name)}</th>`).join("")}</tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </section>
    ${summary.missingDistribution ? `<p class="notice">${summary.missingDistribution} reviewed releases have no recorded distribution mode; they remain in the denominators.</p>` : ""}`;
  const content = $("#model-access-content");
  $(".access-routes", content).after($(".explore-method"));
  content.querySelectorAll("[data-combo-members]").forEach(toggle => toggle.addEventListener("click", () => {
    const row = document.getElementById(toggle.getAttribute("aria-controls"));
    row.hidden = !row.hidden;
    toggle.setAttribute("aria-expanded", String(!row.hidden));
  }));
  content.querySelectorAll('[data-model]').forEach(button => button.addEventListener("click", () => openModel(button.dataset.model)));
}

// Labs as developers: every lab with its reviewed releases, plus the
// developer strings matching no lab or several kept visible as unknown
// coverage. Counts link to the lab's Models list; labs with no releases
// disclose in place and open record dialogs.
function renderLabRelationships() {
  const summary = datasets.get("explore").developers;
  if (!summary.rows.length) {
    $(".lab-sort").hidden = true;
    $(".lab-counts").hidden = true;
    $("#lab-relationships-content").innerHTML = '<p class="notice">No labs are available for this view.</p>';
    return;
  }
  $("#lab-relationships-data-note").textContent = `${summary.rows.length.toLocaleString("en-US")} labs cover ${summary.covered.toLocaleString("en-US")} of ${summary.total.toLocaleString("en-US")} reviewed releases.`;
  // Keep the shared A–Z projection intact, including tie order for counts.
  const order = $("#lab-release-order").value;
  const byCount = order === "most" || order === "fewest";
  const descending = order === "most" || order === "reverse";
  const sort = `aria-sort="${descending ? "descending" : "ascending"}"`;
  const ordered = [...summary.rows];
  if (byCount) ordered.sort((a, b) => descending ? b.count - a.count : a.count - b.count);
  else if (descending) ordered.reverse();
  const maximum = Math.max(...ordered.map(row => row.count));
  const rows = ordered.map(row => {
    const contents = `<strong>${row.count}</strong><span class="access-route-track" aria-hidden="true"><span style="--access-share: ${accessPercent(row.count, maximum)}%"></span></span>`;
    const cell = row.count
      ? `<a class="access-cell" href="?collection=models&lab=${escapeHTML(row.id)}&sort=name" aria-label="${escapeHTML(row.name)}: ${row.count} reviewed releases. Browse models including imports">${contents}</a>`
      : `<span class="access-cell">${contents}</span>`;
    const namespaces = row.namespaces.length ? escapeHTML(row.namespaces.join(", ")) : "None recorded";
    return `<tr role="row"><th scope="row" role="rowheader">${escapeHTML(row.name)}</th><td role="cell">${cell}</td><td role="cell">${namespaces}</td></tr>`;
  }).join("");
  const labless = summary.labless.length
    ? `<p>${summary.labless.length} labs have no reviewed releases: ${summary.labless.map(row => `<button type="button" class="link-button" data-open-lab="${escapeHTML(row.id)}">${escapeHTML(row.name)}</button>`).join(" · ")}</p>`
    : "";
  const unmatched = summary.unmatched.length
    ? `<p>Developer names matching no lab: ${summary.unmatched.map(escapeHTML).join(", ")}.</p>`
    : "";
  const shared = summary.shared.length
    ? `<p>Developer names matching several labs: ${summary.shared.map(escapeHTML).join(", ")}.</p>`
    : "";
  const completeCoverage = !summary.unmatched.length && !summary.shared.length
    ? "<p>Every reviewed developer name matches exactly one lab.</p>"
    : "";
  // Keep the table semantics when the phone layout groups each namespace under its lab.
  $("#lab-relationships-content").innerHTML = `
    <table class="access-matrix lab-releases" role="table">
      <caption class="visually-hidden">Reviewed releases by exact match to the developing lab's catalog names.</caption>
      <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader" ${byCount ? "" : sort}>Lab</th><th scope="col" role="columnheader" ${byCount ? sort : ""}>Reviewed releases</th><th scope="col" role="columnheader">Models.dev namespaces</th></tr></thead>
      <tbody role="rowgroup">${rows}</tbody>
    </table>${labless}${unmatched}${shared}${completeCoverage}`;
}

// One grid of installables: unscored packs beside scored host-installed
// systems (ADR 035). Pack facets narrow only packs; the search term narrows
// both. Scores stay hidden and comparison stays off, as the scope requires.
function packScope(term) {
  const packs = AppCore.filterPacks(state.packs, {
    term,
    searchIndex: searchIndexes.packs,
    labelOf: searchLabel,
    type: $("#pack-type-filter").value,
    host: $("#pack-host-filter").value,
    install: $("#pack-install-filter").value,
    license: $("#pack-license-filter").value,
  });
  const systems = AppCore.packShapedSystems(state.projects, {
    term,
    searchIndex: searchIndexes.systems,
    labelOf: searchLabel,
  });
  const entries = AppCore.mergePackScopeEntries(packs, systems, {
    term, packIndex: searchIndexes.packs, systemIndex: searchIndexes.systems, labelOf: searchLabel,
  });
  return { packs, systems, entries };
}

function renderPacks() {
  const { packs, systems, entries } = packScope(currentQuery());
  const packNoun = packs.length === 1 ? "pack" : "packs";
  const systemNoun = systems.length === 1 ? "installed system" : "installed systems";
  $("#pack-result-count").textContent = `${packs.length} ${packNoun} · ${systems.length} ${systemNoun} · Scores hidden`;
  setSearchCount("packs", entries.length);
  const paged = AppCore.paginate(entries, { page: state.page.packs, pageSize: state.pageSize });
  state.page.packs = paged.page;
  const grid = $("#pack-grid");
  const packRow = pack => `<tr>${listName("data-pack", pack, badgeRow(AppCore.cardBadges("pack", pack)))}${tableCell("Pack")}${tableCell(taxonomyName("pack_types", pack.pack_type))}${tableCell(pack.steward || "")}</tr>`;
  const systemRow = record => `<tr>${listName("data-project", record, badgeRow(AppCore.cardBadges("system", record)))}${tableCell("Installed system")}${tableCell(roleName(record.primary_role))}${tableCell(record.repo || "")}</tr>`;
  if (!paged.items.length) {
    grid.classList.remove("is-list");
    grid.innerHTML = emptyStateMarkup("packs", "No agent packs match these filters.");
  } else if (wantsList()) {
    grid.classList.add("is-list");
    grid.innerHTML = resultsTable(["Name", "Kind", "Type", "Steward"], paged.items.map(({ kind, record }) => kind === "pack" ? packRow(record) : systemRow(record)));
  } else {
    grid.classList.remove("is-list");
    grid.innerHTML = paged.items.map(({ kind, record }) => kind === "pack" ? packCard(record) : mixedSystemCard(record)).join("");
  }
  $$('[data-pack]', grid).forEach(button => button.addEventListener("click", () => openPack(button.dataset.pack)));
  $$('[data-project]', grid).forEach(button => button.addEventListener("click", () => openProject(button.dataset.project)));
  bindResultRows(grid);
  paintMarks(grid);
  hideDetachedBadgeTooltip();
  renderPager("packs", paged);
  if (activeScope() === "packs") writeScopeURL();
  syncFilterRail();
}

// Repaint whatever a search index could have widened. A search box may have a
// term in it already when its index lands, so this runs for the collection on
// screen, and the strip's counts. The others are painted when they open
// (setDirectoryCollection), so a hidden grid is not repainted here. While the
// reader is still typing, the repaint that waits for the pause reads the
// index instead, so an index landing mid-word paints nothing (CR-21).
function renderSearchSurfaces(changed) {
  const scope = state.directoryCollection;
  const complete = !widening && !catalogIndexesPending();
  if ((complete || !isSearching()) && activeScope()) loadMarks(scope);
  if (restoredSearch && (restoredSearch.url !== location.href || scope !== restoredSearch.scope)) restoredSearch = null;
  if (!resultsTimer) {
    // An unrelated index only changes the strip, except when the empty
    // state needs to point the reader to matches in other collections.
    if (!changed || scope === "all" || scope === changed || (scope === "packs" && changed === "systems")
        || !state.resultCounts[scope] || restoredSearch) {
      if (restoredSearch) state.page[scope] = restoredSearch.page;
      // An index or the exclusions list can replace the empty panel
      // while the reader is tabbing through its actions.
      const focused = document.activeElement;
      const inActions = focused?.closest(".empty-actions");
      pageRenderer(scope)?.();
      if (inActions && document.activeElement === document.body) {
        const button = focused === clearResults ? clearResults : $("[data-empty-finder]");
        (button || $("#results-search")).focus({ preventScroll: true });
      }
      if (restoredSearch) restoredSearch.url = location.href;
    }
    syncScopeStrip();
  }
  if (complete) restoredSearch = null;
  if (state.directoryRoles) renderFinder();
}

function bindComparisonButtons(root) {
  $$('[data-compare-kind]', root).forEach(button => button.addEventListener("click", () => {
    toggleComparison(button.dataset.compareKind, button.dataset.compareId);
  }));
}

const finderDetailAwaited = new Set();
const FINDER_SHORTLIST_SIZE = 3;

function stickyRowHeight(element) {
  return element && getComputedStyle(element).position === "sticky" ? element.getBoundingClientRect().height : 0;
}

// On wide lists the collection strip and toolbar share a single grid row.
function stripHeight() {
  return !compactResults.matches && $("#directory").classList.contains("is-list-view") ? 0 : stickyRowHeight($("#scope-strip"));
}

function stickyHeight() {
  return stickyRowHeight($(".site-header")) + stripHeight() + stickyRowHeight($("#results-bar"));
}

// The sticky height plus the reading margin a scroll correction leaves beneath
// it, measured once so the two never disagree.
function headerClearance() {
  return stickyHeight() + 12;
}

// The collections the Finder ranks over, handed to AppCore so its counts and
// its candidate set come from one predicate and can be tested without state.
function finderCollections() {
  return { projects: state.projects, inferenceServices: state.inferenceServices, localRuntimes: state.localRuntimes };
}

// The records a Finder goal can draw on: active systems in its family and role
// set, or services or runtimes of its type (docs/WEB.md).
function finderGoalRecords(direction, goalConfig) {
  return AppCore.finderGoalRecords(direction, goalConfig, finderCollections());
}

function finderCandidates() {
  const { direction, goal } = state.finder;
  const goalConfig = AppCore.FINDER_GOALS[direction]?.find(item => item.id === goal);
  return goalConfig ? finderGoalRecords(direction, goalConfig) : [];
}

let finderGoalList = null;
function finderGoalEntries() {
  finderGoalList ||= AppCore.finderGoalEntries(finderCollections());
  return finderGoalList;
}

// A goal carries the direction that offers it, so a URL's `job` alone is
// enough to restore both and `direction` is only ever written to make the
// link legible.
function finderGoalEntry(goalId, direction = "") {
  const entries = finderGoalEntries();
  return entries.find(item => item.id === goalId && (!direction || item.direction === direction)) || null;
}

// Choosing a goal settles the direction with it. A priority carries over only
// when the new direction offers it, so a shared link's preference cannot rank
// against a profile it was never written for.
function chooseFinderGoal(goalId, direction = "") {
  const entry = finderGoalEntry(goalId, direction);
  if (!entry) return false;
  expandedFinderDirections.add(entry.direction);
  state.finder = {
    direction: entry.direction,
    goal: entry.id,
    priority: finderPriorityFor(entry.direction, state.finder.priority),
  };
  renderFinder();
  return true;
}

// Each answer is one history entry, so Back steps from priority to job to the
// bare tiles and Forward replays them.
function writeFinderURL({ push = false } = {}) {
  const url = new URL(window.location.href);
  url.searchParams.delete("direction");
  url.searchParams.delete("job");
  url.searchParams.delete("prefer");
  if (state.finder.goal) {
    url.searchParams.set("direction", state.finder.direction);
    url.searchParams.set("job", state.finder.goal);
    url.searchParams.set("prefer", state.finder.priority);
  }
  writeURL(url, { push });
}

// Leave the page in place when the new ranking controls and shortlist heading
// fit below the goals. Otherwise bring them under the header, allowing for the
// phone's bottom bar. Only a goal choice scrolls, never a re-ranking or fetch.
// `fromTop` is for a Finder that was just opened: activateView has started a
// smooth scroll to the top, so the row is judged from a scroll position of 0,
// where the page is heading, and an explicit scroll supersedes the one in flight.
// The scroll is instant, as revealDirectoryResults is: it never animates, so it
// honours prefers-reduced-motion by construction. A short page may stop short
// of the target, as a shortlist still reading its scores can; the row then rests
// lower, still in view.
function revealFinderPriorities({ fromTop = false } = {}) {
  const row = $(".finder-priorities");
  if (!row || !$("#finder").classList.contains("is-active")) return;
  const offset = $(".finder-result-heading").getBoundingClientRect().top + window.scrollY;
  const top = offset - (fromTop ? 0 : window.scrollY);
  const bar = $("#mobile-nav");
  const screenBottom = bar && getComputedStyle(bar).display !== "none" ? bar.getBoundingClientRect().top : window.innerHeight;
  const end = row.getBoundingClientRect().bottom + (fromTop ? window.scrollY : 0);
  if (top >= stickyHeight() && end <= screenBottom) return;
  window.scrollTo({ top: offset - headerClearance(), behavior: "instant" });
}

// The job is already chosen, so the screen opens with its shortlist rather
// than with a question standing between the reader and it.
function openFinderAt(direction, goal) {
  if (deferScope("finder", () => openFinderAt(direction, goal))) return;
  chooseFinderGoal(goal, direction);
  writeFinderURL();
  activateView("finder");
  revealFinderPriorities({ fromTop: true });
}

function finderPriorityFor(direction, priority) {
  return AppCore.FINDER_PRIORITIES[direction].some(item => item.id === priority) ? priority : "balanced";
}

// The goal's own tile, sharing the front door's element tile so the Finder's
// density is the door's rather than a parallel rule that can drift from it.
function finderGoalTile(entry) {
  const selected = state.finder.goal === entry.id;
  return `<button type="button" class="finder-goal" data-finder-goal="${escapeHTML(entry.id)}" data-finder-dir="${escapeHTML(entry.direction)}" aria-pressed="${selected}"${entry.eligible ? "" : " disabled"} aria-label="${escapeHTML(entry.label)}, ${entry.eligible} active ${entry.eligible === 1 ? "record" : "records"}"><span class="element-count">${entry.eligible}</span><span class="element-name">${escapeHTML(entry.label)}</span></button>`;
}

// Disclosure is local presentation state. Keep open groups through the
// repaint when scores arrive or a priority changes, without adding URL keys.
const expandedFinderDirections = new Set();
const FINDER_EXAMPLES = {
  memory_system: "Notes, document search, agent memory",
  agent_system: "Coding, research, browser automation",
  assistant_system: "Workspaces, teams, multiple models",
  inference_service: "Developer APIs, hosting, routing",
  local_runtime: "Run a model on your own hardware",
};

function toggleFinderDirection(button) {
  const group = button.closest(".finder-group");
  const direction = group.dataset.finderDirection;
  const expand = !expandedFinderDirections.has(direction);
  if (expand) expandedFinderDirections.add(direction);
  else expandedFinderDirections.delete(direction);
  button.setAttribute("aria-expanded", String(expand));
  // The last direction opens right above the phone navigation. Expose its
  // tasks immediately, leaving groups that already fit where they are.
  if (expand) group.scrollIntoView({ block: "nearest", behavior: "instant" });
}

function renderFinderGroups() {
  return `<div class="finder-groups">${AppCore.FINDER_DIRECTIONS.map(direction => {
    const total = AppCore.finderDirectionTotal(direction.id, finderCollections());
    const goals = AppCore.FINDER_GOALS[direction.id].map(goal => finderGoalEntry(goal.id)).filter(Boolean);
    const tasks = `${goals.length} ${goals.length === 1 ? "task" : "tasks"}`;
    const id = escapeHTML(direction.id);
    const name = escapeHTML(finderDirectionName(direction.id));
    return `<section class="finder-group" data-finder-direction="${id}" aria-labelledby="finder-group-${id}">
      <div class="element-family-heading">
        <h3 id="finder-group-${id}">
          <span>${name}</span>
          <button type="button" class="finder-disclosure" aria-expanded="${expandedFinderDirections.has(direction.id)}" aria-controls="finder-goals-${id}">
            ${name}<span>${tasks}</span>
            <small>${escapeHTML(FINDER_EXAMPLES[direction.id] || direction.label)}</small>
          </button>
        </h3>
        <span><span class="finder-task-count">${tasks} · </span>${total} active</span>
      </div>
      <div class="finder-goals" id="finder-goals-${id}">${goals.map(finderGoalTile).join("")}</div>
    </section>`;
  }).join("")}</div>`;
}

// The priority is a soft ranking signal inside one score profile, never an
// eligibility filter (docs/TAXONOMY.md "Guided finder"), so it reads as a row
// of toggles beside the shortlist rather than a question that gates it.
function renderFinderPriorities() {
  const { direction, priority } = state.finder;
  const options = AppCore.FINDER_PRIORITIES[direction];
  return `<div class="finder-priorities">
    <span class="finder-priorities-label" id="finder-rank-label">Rank by</span>
    <div class="finder-radios" role="radiogroup" aria-labelledby="finder-rank-label">
      ${options.map(item => `<button type="button" class="finder-priority" role="radio" tabindex="${priority === item.id ? 0 : -1}" aria-checked="${priority === item.id}" data-finder-priority="${escapeHTML(item.id)}" title="${escapeHTML(item.description)}">${escapeHTML(item.label)}</button>`).join("")}
    </div>
    <select id="finder-rank" aria-labelledby="finder-rank-label">
      ${options.map(item => `<option value="${escapeHTML(item.id)}"${priority === item.id ? " selected" : ""} title="${escapeHTML(item.description)}">${escapeHTML(item.label)}</option>`).join("")}
    </select>
  </div>`;
}

function focusFinderPriority() {
  const picker = $("#finder-rank");
  const active = picker?.getClientRects().length ? picker : $('.finder-priority[aria-checked="true"]');
  active?.focus({ preventScroll: true });
}

function chooseFinderPriority(priority) {
  state.finder.priority = priority;
  renderFinder();
  writeFinderURL({ push: true });
}

function renderFinderStatus() {
  const { goal, priority } = state.finder;
  const entry = goal ? finderGoalEntry(goal) : null;
  const label = AppCore.FINDER_PRIORITIES[entry?.direction]?.find(item => item.id === priority)?.label;
  // Counted from the tables and the records, never transcribed: both figures
  // move as the catalog does, and a stale one would misstate the screen.
  const collections = finderCollections();
  const directions = AppCore.FINDER_DIRECTIONS.length;
  const jobs = AppCore.FINDER_DIRECTIONS.reduce((sum, direction) => sum + AppCore.FINDER_GOALS[direction.id].length, 0);
  const records = AppCore.FINDER_DIRECTIONS.reduce((sum, direction) => sum + AppCore.finderDirectionTotal(direction.id, collections), 0);
  const intro = mobileLayout.matches
    ? `Choose a task to see up to three top matches across ${records} active records.`
    : `${jobs} jobs in ${directions} directions, across ${records} active records. Choose one to see its three strongest reviewed matches.`;
  $("#finder-status").textContent = entry
    ? `${entry.label}: ${entry.eligible} active ${entry.eligible === 1 ? "record" : "records"} match, ranked for “${label}”.`
    : intro;
}

// The three answers, on the Finder's own keys. A goal the tables no longer
// offer, or one whose direction contradicts the `direction` beside it, leaves
// the URL as any value a control cannot take, and leaves the tiles. `reveal` is
// the page loading on a link that names a job, which opens like any other
// Finder with a job set; Back and Forward leave the scroll to the browser.
function restoreFinderFromURL(params, { reveal = false } = {}) {
  const goal = params.get("job") || "";
  if (!goal) {
    // Only a Finder URL with no job clears the screen. The tab and the
    // mobile bar open the view without writing, so returning to it keeps the
    // shortlist the reader had.
    if (params.get("view") !== "finder") return;
    expandedFinderDirections.clear();
    state.finder = { direction: "", goal: "", priority: "balanced" };
    renderFinder();
    return;
  }
  const entry = finderGoalEntry(goal, params.get("direction") || "");
  if (!entry) {
    const current = new URL(window.location.href);
    current.searchParams.delete("direction");
    current.searchParams.delete("job");
    current.searchParams.delete("prefer");
    writeURL(current);
    expandedFinderDirections.clear();
    state.finder = { direction: "", goal: "", priority: "balanced" };
    renderFinder();
    return;
  }
  expandedFinderDirections.add(entry.direction);
  state.finder = { direction: entry.direction, goal: entry.id, priority: finderPriorityFor(entry.direction, params.get("prefer") || "") };
  renderFinder();
  if (reveal) revealFinderPriorities({ fromTop: true });
}

function renderFinder() {
  const restorePriority = document.activeElement?.matches("[data-finder-priority], #finder-rank");
  $("#finder-content").innerHTML = renderFinderGroups() + (state.finder.goal ? renderFinderShortlist() : "");
  renderFinderStatus();
  if (restorePriority) focusFinderPriority();
}

function renderFinderShortlist() {
  const { direction, goal, priority } = state.finder;
  const entry = finderGoalEntry(goal, direction);
  const ranking = AppCore.FINDER_PRIORITIES[direction].find(item => item.id === priority);
  const count = Math.min(entry.eligible, FINDER_SHORTLIST_SIZE);
  const pending = ensureFinderDetail();
  const results = pending ? [] : recommendedFinderRecords();
  const compare = comparableShortlist(results)
    ? `<button type="button" class="primary-button" data-finder-compare aria-haspopup="dialog">Compare all ${count}</button>`
    : "";
  const heading = `<div class="finder-result-heading">
    <p class="eyebrow">Finder / Top ${count} of ${entry.eligible}<span class="visually-hidden"> active ${entry.eligible === 1 ? "record" : "records"}, ranked for “${escapeHTML(ranking.label)}”.</span></p>
    <h2>${escapeHTML(entry.label)}</h2>
    <div class="finder-actions">
      <button type="button" class="link-button" data-finder-directory>Browse matches →</button>
      ${compare}
    </div>
  </div>${renderFinderPriorities()}`;
  // Ranking needs each candidate's full score, which boot does not carry, so
  // the fetches start as soon as the goal is chosen and the shortlist waits
  // for them rather than ranking on an overall alone.
  if (pending) {
    const chosen = state.finder.goal;
    pending.then(() => {
      if (state.finder.goal === chosen) renderFinder();
    });
    return `${heading}<div class="finder-loading" role="status"><h3>Reading the reviewed scores…</h3><p>Ranking these matches needs the full score for each candidate.</p></div>`;
  }
  return `${heading}${renderFinderResults(results)}<p class="finder-disclaimer">${escapeHTML(entry.description)} Check each match against your own workload.</p>`;
}

function renderJobHint(scope, term) {
  const hint = $(`[data-job-hint="${scope}"]`);
  if (!hint) return;
  const goal = term.trim() ? AppCore.matchFinderGoal(finderGoalEntries(), term) : null;
  hint.hidden = !goal;
  hint.innerHTML = goal
    ? `<span>Looks like a job: <strong>${escapeHTML(goal.label)}</strong>. The Finder can shortlist from ${goal.eligible} reviewed ${goal.eligible === 1 ? "record" : "records"}.</span><button type="button" class="link-button" data-open-finder-goal="${escapeHTML(`${goal.direction}:${goal.id}`)}">Open shortlist →</button>`
    : "";
}

// What each scope searches before any facet applies, as [kind, records, index]
// groups: the kind searchFields reads a record as, and the search index the
// scope's own filter widens it with once that index has loaded.
const SCOPE_RECORDS = {
  all: () => [
    ["system", state.projects, searchIndexes.systems], ["inference", state.inferenceServices, searchIndexes.inference],
    ["runtime", state.localRuntimes, searchIndexes.runtimes], ["model", state.models, searchIndexes.models],
    ["pack", state.packs, searchIndexes.packs], ["robot", state.robots, searchIndexes.robots],
  ],
  systems: () => [["system", state.projects, searchIndexes.systems]],
  inference: () => [["inference", state.inferenceServices, searchIndexes.inference]],
  runtimes: () => [["runtime", state.localRuntimes, searchIndexes.runtimes]],
  packs: () => [["pack", state.packs, searchIndexes.packs], ["system", AppCore.packShapedSystems(state.projects, {}), searchIndexes.systems]],
  robots: () => [["robot", state.robots, searchIndexes.robots]],
  models: () => [["model", state.models, searchIndexes.models]],
  labs: () => [["lab", state.labs, searchIndexes.labs]],
  specifications: () => [["spec", state.specifications, searchIndexes.specifications]],
};

// What a query still finds when a scope lists nothing for it:
// - `hidden`: this scope's own matches, which its facets hide. All has no
//   facets, so it hides nothing.
// - `elsewhere`: every other collection whose default view lists matches,
//   with its count, in registry order. From All that is Labs and
//   Specifications, which All leaves out (Phase 3 spec, section 2).
// - `searchAll`: whether All lists matches this scope does not.
// - `found`: whether anything in the catalog matches at all.
function emptyResultMatches(scope, term) {
  const query = AppCore.parseSearchQuery(term);
  const ownGroups = SCOPE_RECORDS[scope]?.() || [];
  const hidden = scope === "all" ? [] : ownGroups.flatMap(([kind, records, index]) => records
    .filter(record => AppCore.recordMatch(query, AppCore.searchFields(kind, record, { index, labelOf: searchLabel })) > 0)
    .map(record => ({ kind, record })));
  const counts = AppCore.collectionMatchCounts(currentMatches(term), collectionPayloads());
  const elsewhere = AppCore.COLLECTIONS
    .filter(entry => entry.id !== scope && entry.id !== "all" && counts[entry.id] > 0)
    .map(entry => ({ id: entry.id, name: entry.name, count: counts[entry.id] }));
  // Everything holds every collection, so the count to compare against is hidden.length
  // whole: the two lines this replaced subtracted labs and specifications from the
  // numerator and added them back to the denominator, which was correct only while
  // collectionEntries("all") left them out.
  return {
    hidden,
    elsewhere,
    searchAll: scope !== "all" && counts.all > hidden.length,
    found: counts.all > 0,
  };
}

// The records a scope lists under its current facets with no query: what its
// did-you-mean draws from, so a suggestion always matches something in the
// scope as filtered.
function facetedRecords(scope) {
  if (scope === "packs") return packScope("").entries.map(entry => entry.record);
  if (COLLECTIONS[scope]) return COLLECTIONS[scope].records("");
  return (SCOPE_RECORDS[scope]?.() || []).flatMap(([, records]) => records);
}

// "Show it" under an empty result: clears every facet the scope's URL
// carries, keeping its query and sort, then repaints once, so the page, the
// counts, and the URL follow. Systems also drops a Finder role set, a facet
// no control holds, and a family change clears what the family decided: the
// comparison, the roles on offer, and the score sort. Its search box takes
// focus, as the button that asked sits in the grid it repaints;
// openCollection clears a panel still hidden and places focus itself.
function clearScopeFacets(scope, { focus = true } = {}) {
  if (!SCOPE_CONTROLS[scope]) return;
  const controls = Object.entries(SCOPE_CONTROLS[scope])
    .filter(([key]) => key !== "q" && key !== "sort" && key !== "layout")
    .map(([, selector]) => $(selector));
  const familyChanged = scope === "systems" && $("#family-filter").value !== "";
  if (scope === "systems") {
    state.directoryRoles = null;
    state.directoryRolesLabel = null;
  }
  controls.forEach(control => { control.value = ""; });
  state.page[scope] = 1;
  if (familyChanged) {
    clearComparison();
    populateRoleFilter();
    updateScoreSortAvailability();
  }
  // One paint, and none for a collection the panel is not wearing:
  // openCollection paints it when it opens.
  if (showsCollection(scope)) {
    if (familyChanged) renderScopeStrip();
    RESULT_VIEWS[scope].render();
  }
  if (focus) $("#results-search").focus();
}

// "Search all" under an empty result lists the one query in All, opening
// the Directory first when another view is active, and hands the search box
// focus. The query stays: every collection reads the same one.
function searchAllCollections() {
  if ($(".view.is-active")?.id !== "directory") activateView("directory");
  state.page.all = 1;
  setDirectoryCollection("all", { carryQuery: false });
  $("#results-search").focus();
}

// Names compared the way search and suggestNames compare them: a hyphen reads
// as a space, so "claude squad" names claude-squad.
const comparableName = text => AppCore.comparableText(text);

// The list lands once, and every search surface repaints, since the suggestion
// form under any empty result waits for it.
let exclusionsRequest = null;
function excludedEntry(term) {
  if (!state.exclusions) {
    exclusionsRequest ||= loadJSON("exclusions.json")
      .then(data => { state.exclusions = data.entries || []; })
      .catch(() => { state.exclusions = []; })
      .then(renderSearchSurfaces);
    return null;
  }
  const wanted = comparableName(term);
  return state.exclusions.find(entry => comparableName(entry.name) === wanted) || null;
}

function suggestionURL(term) {
  return `https://github.com/katagun/ai-systems-atlas/issues/new?template=system-suggestion.yml&name=${encodeURIComponent(term.trim())}`;
}

// Every search index an empty result reads: All's six kinds, then Labs and
// Specifications (emptyResultMatches).
const CATALOG_INDEXES = ["systems", "inference", "runtimes", "models", "packs", "robots", "labs", "specifications"];
// The scheduler owns requests. Rendering an empty result must not bypass
// the selected collection or repeatedly request an unavailable index.
function catalogIndexesPending() {
  return CATALOG_INDEXES.some(key => !searchIndexes[key] && !searchIndexFailed.has(key));
}

// renderFilterChips places the shared reset button beside the Finder.
function emptyPanel(title, guidance, suggest = "") {
  return `<div class="empty-search">
    <span class="empty-icon" aria-hidden="true"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="10" cy="10" r="7.5"></circle><path d="m15 15 6 6M7.5 10h5"></path></svg></span>
    <div class="empty-message">
      <h2>${escapeHTML(title)}</h2>
      ${guidance}
      <div class="empty-actions"><button type="button" class="ghost-button" data-empty-finder>Try the Finder</button></div>
    </div>
    ${suggest ? `<div class="empty-suggest">Missing from the catalog? <a href="${escapeHTML(suggestionURL(suggest))}" target="_blank" rel="noreferrer">Suggest it for review<span aria-hidden="true"> ↗</span></a></div>` : ""}
  </div>`;
}

// Wait for the full indexes before reporting hidden or cross-collection
// matches. Imported models.dev rows cannot be described as reviewed.
// Name suggestions and the Finder are available during that wait.
function emptyStateMarkup(scope, fallback) {
  if (scope === "all" && widening) return '<p class="notice">Loading the remaining collections…</p>';
  const selector = SCOPE_CONTROLS[scope]?.q;
  const term = selector ? $(selector).value : "";
  if (!isSearching(term)) return emptyPanel(fallback, "<p>Try removing a filter to see more results.</p>");
  if (partial && !widening) return '<p class="notice">Some collections are unavailable. Retry to check the entire catalog.</p>';
  const settled = !catalogIndexesPending() && !widening;
  const { hidden, elsewhere, searchAll, found } = settled ? emptyResultMatches(scope, term) : { hidden: [], elsewhere: [], searchAll: false, found: false };
  // A match may be in a deferred description. Avoid offering a submission
  // until the reader has had a chance to retry from the results bar.
  if (settled && !found && searchIndexes.models && !modelDescriptions) {
    return '<p class="notice">Some model descriptions are unavailable. Retry to check the entire catalog.</p>';
  }
  const typed = comparableName(term);
  const names = AppCore.suggestNames(facetedRecords(scope), term).filter(name => comparableName(name) !== typed);
  const excluded = settled ? excludedEntry(term) : null;
  // The form also waits for the exclusions list, so it never invites review
  // of a name the review already left out.
  const suggest = settled && !found && !excluded && Array.isArray(state.exclusions);
  const reviewed = hidden.every(({ kind, record }) => kind !== "model" || isReviewedModel(record)) ? "reviewed " : "";
  const title = `No matches for “${term.trim()}”${hidden.length ? " with these filters" : ""}.`;
  const guidance = `
    ${hidden.length ? `<p>It matches ${hidden.length} ${reviewed}${hidden.length === 1 ? "record" : "records"} your filters hide. <button type="button" class="link-button" data-empty-unfilter>${hidden.length === 1 ? "Show it" : "Show them"}</button></p>` : ""}
    ${elsewhere.length || searchAll ? `<p>It matches records in other collections: ${[
      ...elsewhere.map(entry => `<button type="button" class="link-button" data-empty-open-collection="${escapeHTML(entry.id)}">${escapeHTML(entry.name)} ${entry.count}</button>`),
      ...(searchAll ? ['<button type="button" class="link-button" data-empty-search-all>Search all</button>'] : []),
    ].join(" · ")}</p>` : ""}
    ${names.length ? `<p>Did you mean ${names.map(name => `<button type="button" class="link-button" data-suggest-query="${escapeHTML(name)}">${escapeHTML(name)}</button>`).join(", ")}?</p>` : ""}
    ${excluded ? `<p><strong>Reviewed and left out:</strong> ${escapeHTML(excluded.name)}. ${escapeHTML(excluded.reason)}</p>` : ""}
  `.trim();
  return emptyPanel(title, guidance || "<p>Try a shorter name or check the spelling.</p>", suggest ? term : "");
}

// Null once this goal's candidates have been waited on, so a detail file that
// never arrives costs one wait and then a shortlist built from what landed —
// never an endless retry.
function ensureFinderDetail() {
  const { direction, goal } = state.finder;
  const key = `${direction}:${goal}`;
  if (finderDetailAwaited.has(key)) return null;
  const kind = AppCore.FINDER_DETAIL_KINDS[direction] || "system";
  const pending = finderCandidates().map(record => loadDetail(kind, record)).filter(Boolean);
  if (!pending.length) {
    finderDetailAwaited.add(key);
    return null;
  }
  return Promise.all(pending).then(() => { finderDetailAwaited.add(key); });
}

function recommendedFinderRecords() {
  const { direction, goal, priority } = state.finder;
  const goalConfig = AppCore.FINDER_GOALS[direction].find(item => item.id === goal);
  return finderCandidates()
    .map(project => {
      const classificationIndex = direction === "inference_service" ? goalConfig.serviceTypes.indexOf(project.service_type)
        : direction === "local_runtime" ? goalConfig.runtimeTypes.indexOf(project.runtime_type)
        : goalConfig.roles.indexOf(project.primary_role);
      const match = 6 - classificationIndex * 0.4 + project.score.overall * 0.2 + AppCore.priorityBoost(project, priority);
      return { project, match, reasons: AppCore.recommendationReasons(project, priority, taxonomyName) };
    })
    .sort((a, b) => b.match - a.match || b.project.score.overall - a.project.score.overall || a.project.name.localeCompare(b.project.name))
    .slice(0, FINDER_SHORTLIST_SIZE);
}

function finderTerms(record, kind) {
  if (kind === "inference") return `<span class="source-badge">${escapeHTML(record.operator)}</span><span class="license-badge finder-pick-term">${escapeHTML(record.terms.label)}</span>`;
  const badge = kind === "runtime" ? record.maintainer : sourceModelName(record.source_model);
  const terms = record.licenses.map(license => `<span class="license-badge" title="${escapeHTML(licenseName(license))}">${escapeHTML(license)}</span>`);
  const labels = terms.length > 1
    ? `<details class="finder-terms"><summary class="license-badge">${terms.length} terms</summary>${terms.join("")}</details>`
    : terms.join("");
  return `<span class="source-badge${kind === "system" ? " finder-pick-term" : ""}">${escapeHTML(badge)}</span>${labels}${kind === "system" ? evidenceReviewLabel(record) : ""}`;
}

function finderResult({ project, reasons }, index, shared, kind, active) {
  const attribute = kind === "system" ? "data-finder-project" : `data-finder-${kind}`;
  // The first reason always names the role, runtime type or service type.
  const distinct = reasons.slice(1).filter(reason => !shared.includes(reason));
  return `<article id="finder-result-${index}" class="finder-result ${escapeHTML(project.system_family || state.finder.direction)}${active ? " is-current" : ""}">
    <div class="finder-summary">
      <div class="finder-result-top">${cardMark(project)}
        <div><p class="family-label" data-rank="0${index + 1}">${escapeHTML(reasons[0])}</p><h3>${escapeHTML(project.name)}</h3></div>
        <span class="finder-score"><small>${escapeHTML(finderScoreLabel(project))}</small><span>${escapeHTML(project.score.overall)}</span><span class="visually-hidden"> / 10</span></span>
      </div>
      <div class="license-row">${finderTerms(project, kind)}</div>
    </div>
    <div>
      ${cardDescription(project, { className: "finder-description" })}
      ${distinct.length ? `<div class="finder-why"><strong>Why it matches</strong>${distinct.map(reason => `<span>${escapeHTML(reason)}</span>`).join("")}</div>` : ""}
    </div>
    <p class="finder-tradeoff"><strong>Watch for:</strong> ${detailText(kind === "system" ? project.weaknesses?.[0] : project.tradeoffs?.[0])}</p>
    ${badgeRow(AppCore.cardBadges(kind, project))}
    <div class="finder-result-footer">${starCount(project)}${detailsButton(attribute, project.id, project.name)}</div>
  </article>`;
}

function finderScoreLabel(record) {
  return `${record.score_profile.replace("_", "-")} score`;
}

function finderPick(project, index, kind, active) {
  const terms = kind === "inference" ? project.terms.label : sourceModelName(project.source_model);
  return `<button type="button" class="finder-pick" aria-pressed="${active}" aria-controls="finder-result-${index}" data-finder-pick="${escapeHTML(project.id)}">
    <span class="finder-rank">0${index + 1}</span>${cardMark(project)}
    <span><strong>${escapeHTML(project.name)}</strong><small>${escapeHTML(terms)}</small></span>
    <span class="finder-score">${escapeHTML(project.score.overall)}</span>
  </button>`;
}

function selectFinderPick(button) {
  for (const pick of $$("[data-finder-pick]")) {
    pick.setAttribute("aria-pressed", String(pick === button));
    document.getElementById(pick.getAttribute("aria-controls")).classList.toggle("is-current", pick === button);
  }
}

function renderFinderResults(results) {
  const kind = AppCore.FINDER_DETAIL_KINDS[state.finder.direction] || "system";
  // A phone selection belongs to this ranking only. Preserve it on Back
  // from a record or a repaint, but start at the top of a new shortlist.
  const key = `${state.finder.goal}:${state.finder.priority}`;
  const last = $(".finder-picks")?.dataset.ranking === key ? $('.finder-pick[aria-pressed="true"]')?.dataset.finderPick : null;
  const selected = Math.max(0, results.findIndex(({ project }) => project.id === last));
  const picks = results.length > 1 ? `<div class="finder-picks" data-ranking="${escapeHTML(key)}" role="group" aria-label="Ranked matches">
    <div><span>Ranked matches</span><span>${escapeHTML(finderScoreLabel(results[0].project))} / 10</span></div>
    ${results.map(({ project }, index) => finderPick(project, index, kind, index === selected)).join("")}
  </div>` : "";
  // Different orders can describe the same traits. Only summarize what is
  // present on every card, and never present a missing score as a match.
  const shared = results.length > 1
    ? results[0].reasons.slice(1).filter(reason => !reason.includes("—/10") && results.every(item => item.reasons.includes(reason)))
    : [];
  const common = shared.length ? `<div class="finder-why finder-shared"><strong>Shared by all</strong>${shared.map(reason => `<span>${escapeHTML(reason)}</span>`).join("")}</div>` : "";
  return `${common}${picks}<div class="finder-results">${results.map((result, index) => finderResult(result, index, shared, kind, index === selected)).join("")}</div>`;
}

function comparableShortlist(results) {
  const profile = results[0]?.project.score_profile;
  return results.length >= 2 && profile && results.every(({ project }) => project.score_profile === profile);
}

// Finder has already fetched the ranked records' details. Share the table
// and the standard comparison link without replacing the catalog's picks.
function compareFinderResults() {
  const results = recommendedFinderRecords();
  if (!comparableShortlist(results)) return;
  const kind = AppCore.FINDER_DETAIL_KINDS[state.finder.direction] || "system";
  const records = results.map(result => result.project);
  const link = new URL(location.pathname, location.origin);
  link.searchParams.set("compare", `${kind}:${records.map(record => record.id).join(",")}`);
  showComparison(records, kind, link.href);
}

// Each branch lands on the first page of its matches: a page kept from
// earlier browsing, or restored from the URL, belongs to another list.
function applyFinderToDirectory() {
  const { direction, goal } = state.finder;
  const goalConfig = AppCore.FINDER_GOALS[direction].find(item => item.id === goal);
  // The three answers belong to the Finder's own view. Leaving them on a
  // Directory URL would make them outlive the screen that gives them meaning
  // and would re-apply themselves if the reader came back by tab.
  const url = new URL(window.location.href);
  url.searchParams.delete("direction");
  url.searchParams.delete("job");
  url.searchParams.delete("prefer");
  writeURL(url);
  clearComparison();
  if (direction === "local_runtime") {
    clearQuery();
    $("#runtime-type-filter").value = goalConfig.runtimeTypes[0];
    $("#runtime-accelerator-filter").value = "";
    $("#runtime-format-filter").value = "";
    $("#runtime-api-filter").value = "";
    $("#runtime-lab-filter").value = "";
    ensureSortOptions("runtimes");
    $("#sort-filter").value = "score";
    sortValue.runtimes = "score";
    syncMatchSort("runtimes");
    state.page.runtimes = 1;
    setDirectoryCollection("runtimes", { carryQuery: false });
    activateView("directory");
    revealDirectoryResults();
    return;
  }
  if (direction === "inference_service") {
    clearQuery();
    $("#inference-type-filter").value = goalConfig.serviceTypes[0];
    $("#inference-delivery-filter").value = "";
    $("#inference-model-source-filter").value = "";
    $("#inference-api-filter").value = "";
    $("#inference-lab-filter").value = "";
    ensureSortOptions("inference");
    $("#sort-filter").value = "score";
    sortValue.inference = "score";
    syncMatchSort("inference");
    state.page.inference = 1;
    setDirectoryCollection("inference", { carryQuery: false });
    activateView("directory");
    revealDirectoryResults();
    return;
  }
  clearQuery();
  $("#family-filter").value = direction;
  populateRoleFilter();
  state.directoryRoles = goalConfig.roles.length > 1 ? [...goalConfig.roles] : null;
  state.directoryRolesLabel = state.directoryRoles ? goalConfig.label : null;
  $("#role-filter").value = goalConfig.roles.length === 1 ? goalConfig.roles[0] : "";
  $("#agent-filter").value = "";
  $("#architecture-filter").value = "";
  $("#deployment-filter").value = "";
  $("#agent-interface-filter").value = "";
  $("#capability-filter").value = "";
  $("#retrieval-filter").value = "";
  $("#source-model-filter").value = "";
  $("#license-filter").value = "";
  $("#status-filter").value = "active";
  $("#local-filter").value = "";
  $("#system-lab-filter").value = "";
  $("#sort-filter").value = "score";
  sortValue.systems = "score";
  syncMatchSort("systems");
  updateScoreSortAvailability();
  state.page.systems = 1;
  setDirectoryCollection("systems", { carryQuery: false });
  activateView("directory");
  revealDirectoryResults();
}

// The handoff lands on the results the Finder chose, not on the page top above them:
// on the chips row while it holds anything, since a Finder chip there is the only
// sign the Finder's roles narrow the list, and otherwise on the collection's panel
// (ruling R-T3-4). The Finder view hides the button that asked for this, so focus
// moves to the count of what the Finder chose rather than falling to the page, as
// it does when the Finder chip removes itself. It moves without scrolling, since
// the scroll above has already placed the results.
function revealDirectoryResults() {
  const panel = $(".collection-panel:not([hidden])");
  if (!panel) return;
  const chips = $("#filter-chips");
  const target = chips.hidden ? panel : chips;
  window.scrollTo({ top: target.getBoundingClientRect().top + window.scrollY - headerClearance(), behavior: "instant" });
  $(COLLECTIONS[state.directoryCollection].resultCount).focus({ preventScroll: true });
}

function taxonomyTopics() {
  const roleGroups = state.taxonomy.system_families.map(family => [
    `${family.name} roles`,
    state.taxonomy.primary_roles.filter(item => item.family === family.id),
  ]);
  const glossary = AppCore.cardBadgeGlossary();
  // Reviewed flags are not badges; they have their own Taxonomy group.
  const badgeGroups = Object.entries(AppCore.BADGE_FAMILIES).filter(([id]) => id !== AppCore.FLAG_FAMILY).map(([id, family]) => [
    `Card badges · ${family.name}`,
    glossary.filter(entry => entry.family === id).map(entry => ({
      name: entry.name,
      definition: `${entry.definition} Shown on: ${entry.scopes.join(", ")}.`,
      emblem: AppCore.badgeEmblem(entry.id),
      family: id,
    })),
    { lede: family.meaning, badgeFamily: id },
  ]);
  // Reviewed flags (ADR 042): the kind with its emblem, then the vocabularies a
  // flag entry uses. "Not examined" is a state, not a stored value.
  const flagGroups = [
    ["Reviewed flags", (state.taxonomy.flag_kinds || []).map(kind => ({
      name: kind.name,
      definition: kind.definition,
      emblem: Object.hasOwn(AppCore.REVIEWED_FLAGS, kind.id) ? AppCore.badgeEmblem(kind.id) : "",
      family: AppCore.FLAG_FAMILY,
    })), { lede: AppCore.BADGE_FAMILIES[AppCore.FLAG_FAMILY].meaning, reviewedFlags: true }],
    ["Reviewed flag states", [...(state.taxonomy.flag_statuses || []), { name: "Not examined", definition: "Nobody has checked this release's developer pages yet. Its record says “Not yet examined.”" }]],
    ["Risk areas", state.taxonomy.flag_domains || []],
    ["What the developer states", state.taxonomy.flag_determinations || []],
    ["What a statement covers", state.taxonomy.flag_scopes || []],
  ];
  const scoreGroup = (profile, lede) => [
    profile.name,
    profile.dimensions.map(item => ({ name: `${label(item.id)} · ${Math.round(item.weight * 100)}%`, definition: item.definition })),
    { lede },
  ];
  return {
    "Families and roles": [["System families", state.taxonomy.system_families], ...roleGroups],
    "Symbols and badges": [
      ["Collection symbols", AppCore.COLLECTIONS.map(entry => ({ name: entry.name, definition: entry.meaning, emblem: AppCore.collectionEmblem(entry), family: "type" })), { lede: "Navigation symbols identify collections. Card badges describe individual records; shared artwork does not imply the same record type." }],
      ...badgeGroups,
    ],
    "Model licensing": [["Model artifact licensing", AppCore.modelLicenseCategories(state.taxonomy.source_models), { lede: "These labels describe reviewed release artifacts and mandatory terms, not training code or training data openness. Downloadable weights are a separate access fact. Imported records have reported licenses only." }]],
    "System traits": [
      ["AI relationship", state.taxonomy.agent_relations], ["Provider relationships", state.taxonomy.provider_relationships],
      ["Model backends", state.taxonomy.model_backends], ["Architecture", state.taxonomy.architectures],
      ["Retrieval modes", state.taxonomy.retrieval_modes], ["Capture modes", state.taxonomy.capture_modes],
      ["Memory lifecycle", state.taxonomy.memory_lifecycle], ["Agent interfaces", state.taxonomy.agent_interfaces],
      ["Execution boundaries", state.taxonomy.execution_boundaries], ["Agent capabilities", state.taxonomy.agent_capabilities],
      ["Deployment modes", state.taxonomy.deployment_modes],
      ["Memory concepts", [
        { name: "External agent memory", definition: "A separate library or service persists memory outside the agent runtime. Another agent can reuse that store if it has compatible access and the data has been retained." },
        { name: "Ambient capture", definition: "Passive collection of activity such as screenshots, audio, active apps, window titles, or events. The record’s privacy and data controls describe what the system captures, keeps, and lets users change." },
        { name: "Vector retrieval", definition: "Search by similarity between embeddings. Note-taking tools, retrieval-augmented apps, memory services, and agents can all use this technique." },
      ]],
    ],
    "Review standards": [
      ["Project statuses", state.taxonomy.project_statuses],
      ["Provenance levels", state.taxonomy.provenance_levels], ["Research confidence", state.taxonomy.research_confidence_levels],
      ["Source models", state.taxonomy.source_models, { lede: "This classification describes the software and terms within the reviewed product boundary. For model releases, see Model artifact licensing." }],
      ["License review statuses", state.taxonomy.license_review_statuses.map(item => ({
        ...item,
        definition: {
          verified: "Reviewed evidence supports the recorded license.",
          declared: "At least one material model license rests on the publisher’s declaration. Check the record for its scope.",
          review_required: "Evidence needs review. The record keeps its reviewed classification while the evidence is checked.",
        }[item.id],
      }))],
    ],
    "System scores": state.taxonomy.score_profiles.map(profile => scoreGroup(profile)),
    "Inference services": [
      ["Inference service types", state.taxonomy.inference_service_types],
      ["Inference delivery modes", state.taxonomy.inference_delivery_modes], ["Inference model sources", state.taxonomy.inference_model_sources],
      ["Inference API styles", state.taxonomy.inference_api_styles],
      ["Trust property statuses", state.taxonomy.trust_property_statuses],
      scoreGroup(state.taxonomy.inference_service_score_profile, "This profile evaluates the documented serving operation and its controls. Model quality, current price, and transient performance are outside its scope."),
    ],
    "Local runtimes": [
      ["Local runtime types", state.taxonomy.local_runtime_types],
      ["Runtime accelerators", state.taxonomy.runtime_accelerators],
      ["Runtime model formats", state.taxonomy.runtime_model_formats],
      ["Runtime serving modes", state.taxonomy.runtime_serving_modes],
      ["Runtime deployment surfaces", state.taxonomy.runtime_deployment_surfaces],
      scoreGroup(state.taxonomy.local_runtime_score_profile, "This profile evaluates documented self-operated inference. Throughput, latency, and hardware cost are outside its scope."),
    ],
    "Models": [
      ["Model types", state.taxonomy.model_types],
      ["Model modalities", state.taxonomy.model_modalities],
      ["Model distribution modes", state.taxonomy.model_distribution_modes],
      scoreGroup(state.taxonomy.model_score_profile, "This profile evaluates how you can obtain and deploy a release. Quality, benchmarks, price, performance, and safety rankings are outside its scope."),
    ],
    "Risk statements": flagGroups,
    "Specifications": [
      ["Specification types", state.taxonomy.specification_types],
      ["Specification scopes", state.taxonomy.specification_scopes], ["Specification statuses", state.taxonomy.specification_statuses],
    ],
    "Agent packs": [
      ["Pack types", state.taxonomy.pack_types], ["Pack hosts", state.taxonomy.pack_hosts],
      ["Pack install mechanisms", state.taxonomy.pack_install_mechanisms],
    ],
    "Labs": [
      ["Lab types", state.taxonomy.lab_types], ["Lab admission bases", state.taxonomy.lab_admission_bases],
      ["Lab channels", state.taxonomy.lab_channel_kinds],
    ],
    "Robots": [
      ["Robot forms", state.taxonomy.robot_form_factors], ["How a robot uses AI", state.taxonomy.robot_ai_bases], ["Robot availability", state.taxonomy.robot_availability],
      ["Kinds of model a robot maker names", state.taxonomy.robot_model_kinds], ["Robot terms", state.taxonomy.robot_terms_kinds],
    ],
    "Licenses and terms": [["Licenses and terms", state.taxonomy.licenses]],
  };
}

function taxonomyItem(item) {
  const definition = item.definition || item.note;
  return `<article class="taxonomy-item"${item.family ? ` data-family="${escapeHTML(item.family)}"` : ""}>
    <div>${item.emblem || ""}<strong>${escapeHTML(item.name)}</strong></div>
    ${definition ? `<p>${escapeHTML(definition)}</p>` : ""}
  </article>`;
}

function taxonomyGroup([name, items, extra = {}]) {
  const family = extra.badgeFamily ? ` data-badge-family="${escapeHTML(extra.badgeFamily)}"` : "";
  return `<section class="taxonomy-group"${family}${extra.reviewedFlags ? " data-reviewed-flags" : ""}>
    <h2>${escapeHTML(name)}</h2>
    ${extra.lede ? `<p class="taxonomy-lede">${escapeHTML(extra.lede)}</p>` : ""}
    <div class="taxonomy-grid">${items.map(taxonomyItem).join("")}</div>
  </section>`;
}

// Keep the entire glossary available to browser Find on first open. Topic and
// text filters are local to this view and never reuse the Directory query.
function renderTaxonomy() {
  const topics = taxonomyTopics();
  const input = $("#taxonomy-search");
  const picker = $("#taxonomy-topic");
  const rail = $("#taxonomy-topics");
  const reset = $("#taxonomy-reset");
  const names = ["", ...Object.keys(topics)];
  picker.innerHTML = names.map(name => `<option value="${escapeHTML(name)}"></option>`).join("");
  rail.innerHTML = names.map(name => `<button type="button" value="${escapeHTML(name)}" aria-controls="taxonomy-content">${escapeHTML(name || "All topics")} <span></span></button>`).join("");
  $("#taxonomy-content").innerHTML = Object.entries(topics).map(([name, groups]) =>
    `<div data-topic="${escapeHTML(name)}">${groups.map(taxonomyGroup).join("")}</div>`
  ).join("");

  // Cache searchable text once, including the group for queries such as
  // “runtime accelerators”. Keep the original headings, emblems and order.
  const groups = $$("#taxonomy-content .taxonomy-group").map(group => {
    const topic = group.parentElement.dataset.topic;
    const heading = $("h2", group).textContent;
    const rows = $$(".taxonomy-item", group).map(row => ({
      row, text: AppCore.comparableText(`${heading} ${row.textContent}`),
    }));
    return { group, topic, rows };
  });
  const buttons = $$("button", rail);
  function filter() {
    const query = input.value.trim();
    const words = (AppCore.comparableText(query) || query).split(" ");
    const counts = new Map(names.map(name => [name, 0]));
    for (const { group, topic, rows } of groups) {
      let count = 0;
      for (const { row, text } of rows) {
        row.hidden = !words.every(word => text.includes(word));
        if (!row.hidden) count++;
      }
      group.hidden = !count || (picker.value !== "" && picker.value !== topic);
      counts.set(topic, counts.get(topic) + count);
      counts.set("", counts.get("") + count);
    }
    buttons.forEach((button, i) => {
      const count = counts.get(button.value);
      button.setAttribute("aria-pressed", String(button.value === picker.value));
      $("span", button).textContent = count;
      picker.options[i].textContent = `${button.value || "All topics"} (${count})`;
    });
    const visible = counts.get(picker.value);
    reset.hidden = !query && !picker.value;
    $("#taxonomy-status").textContent = reset.hidden ? "" : visible
      ? `${visible} ${visible === 1 ? "definition" : "definitions"}`
      : counts.get("") ? "No matches in this topic. Try All topics." : "No matching definitions.";
  }
  function update() {
    filter();
    if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: "instant" });
  }
  input.placeholder = `Search ${groups.reduce((sum, group) => sum + group.rows.length, 0)} terms and definitions`;
  input.addEventListener("input", update);
  picker.addEventListener("change", update);
  for (const button of buttons) button.addEventListener("click", () => {
    picker.value = button.value;
    update();
  });
  function clearFilters() {
    input.value = "";
    picker.value = "";
    update();
  }
  reset.addEventListener("click", () => {
    clearFilters();
    input.focus({ preventScroll: true });
  });
  // Contextual help always opens the full glossary, even after an earlier
  // search. The regular Concepts menu item keeps the reader's filters.
  for (const link of $$('#badge-legend-more, [data-open-tab="taxonomy"]')) {
    link.addEventListener("click", clearFilters);
  }
  filter();
}

// Every record dialog is the same frame — find the record, paint one content
// element, register the open record for deep links and the back button — around
// markup that is genuinely per-collection. The frame lives here once; the
// entries below hold only what differs.
//
// Each of these paints twice on a first open: once from the boot record, once
// when that record's detail lands — and only once, on the boot record, when
// that fetch fails. So nothing a detail file carries is printed raw: prose goes
// through detailText, bulleted lists through detailList, and a list joined into
// one line through detailText as well, so a heading or a bold label that has
// nothing under it yet shows the em dash rather than a blank. The score table
// renders its Overall row first, then the dimensions on the repaint.
function systemDialogMarkup(project) {
  const proof = state.licenses.get(project.id);
  const dimensions = Object.entries(project.score).filter(([key]) => key !== "overall");
  let familyDetail;
  if (project.system_family === "agent_system") {
    familyDetail = `<section class="detail-block"><h3>Agent operation</h3><p><strong>Interfaces:</strong> ${detailText(traitNames("agent_interfaces", project.agent_interfaces))}</p><p><strong>Execution:</strong> ${detailText(traitNames("execution_boundaries", project.execution_boundaries))}</p><p><strong>Capabilities:</strong> ${detailText(traitNames("agent_capabilities", project.agent_capabilities))}</p></section>`;
  } else if (project.system_family === "memory_system") {
    familyDetail = `<section class="detail-block"><h3>Capture & lifecycle</h3><p><strong>Capture:</strong> ${detailText((project.capture_modes || []).map(label).join(" · "))}</p><p><strong>Lifecycle:</strong> ${detailText((project.memory_lifecycle || []).map(label).join(" · "))}</p></section>`;
  } else {
    familyDetail = `<section class="detail-block"><h3>Context & continuity</h3><p><strong>Inputs:</strong> ${detailText((project.capture_modes || []).map(label).join(" · "))}</p><p><strong>Continuity:</strong> ${detailText((project.memory_lifecycle || []).map(label).join(" · "))}</p></section>`;
  }
  const licenseLinks = licenseEvidence(proof?.items, specificationEvidenceLink);
  // Evidence entries carry the exact identifiers. Show those here too
  // when evidence is unavailable, otherwise prefer the readable names.
  const licenses = licenseLinks ? project.licenses.map(licenseName) : project.licenses;
  const providerDetail = project.provider_relationship && project.model_backends
    ? `<section class="detail-block"><h3>Model provider support</h3><p><strong>Relationship:</strong> ${escapeHTML(taxonomyName("provider_relationships", project.provider_relationship))}</p><p><strong>Reviewed backends:</strong> ${escapeHTML(project.model_backends.map(item => taxonomyName("model_backends", item)).join(" · "))}</p><p class="unscored-note">These traits describe reviewed support, not an inference-service score. Missing traits mean not reviewed.</p></section>`
    : "";
  const successor = AppCore.successorSystem(project, state.projects);
  const statusNotice = project.status === "superseded"
    ? `<section class="detail-block status-notice"><h3>Superseded</h3><p>The maintainer designates ${successor ? `<button class="link-button" data-successor="${escapeHTML(successor.id)}">${escapeHTML(successor.name)}</button>` : "a named successor"} as this project's successor. The review below stands; the record is kept as a historical reference rather than a current recommendation.</p></section>`
    : "";
  const predecessors = AppCore.predecessorSystems(project, state.projects);
  const predecessorNotice = predecessors.length
    ? `<section class="detail-block status-notice"><h3>Superseded predecessor</h3><p>The maintainer superseded ${predecessors.map(item => `<button class="link-button" data-open-project="${escapeHTML(item.id)}">${escapeHTML(item.name)}</button>`).join(" · ")} with this record. Their reviews stand as historical references.</p></section>`
    : "";
  const related = AppCore.relatedSystems(project, state.projects);
  const moreFromLab = AppCore.moreFromLabSystems(project, { index: state.labIndex, projects: state.projects });
  const relatedMarkup = `<section class="detail-block"><h3>Related in ${escapeHTML(roleName(project.primary_role))}</h3>${related.length ? `<p>${related.map(item => `<button type="button" class="ghost-button" data-open-project="${escapeHTML(item.id)}">${escapeHTML(item.name)}</button>`).join(" ")}</p>` : "<p>None recorded.</p>"}</section>`;
  const moreFromLabMarkup = moreFromLab
    ? `<section class="detail-block"><h3>More from ${escapeHTML(moreFromLab.lab.name)}</h3><p>${moreFromLab.systems.map(item => `<button type="button" class="ghost-button" data-open-project="${escapeHTML(item.id)}">${escapeHTML(item.name)}</button>`).join(" ")} <button type="button" class="link-button" data-open-lab="${escapeHTML(moreFromLab.lab.id)}">All from ${escapeHTML(moreFromLab.lab.name)} →</button></p></section>`
    : "";
  // Earlier reviews can put the same trailing notice on the summary, the
  // product boundary or just the directory description. Show it once.
  const notice = reviewNotice(project.why_it_matters) || reviewNotice(project.current_repo_note) || reviewNotice(project.description);
  const withoutNotice = text => notice && text?.endsWith(notice.text) ? text.slice(0, -notice.text.length) : text;
  const boundaryNote = project.current_repo_note
    ? `<section class="detail-block system-boundary"><h3>Product boundary</h3><p>${detailText(withoutNotice(project.current_repo_note))}</p></section>`
    : "";
  const identity = `<section class="detail-block system-identity">
      <div class="system-heading"><h3>System identity</h3><a href="${escapeHTML(project.url)}" target="_blank" rel="noreferrer">${project.repo ? "Open repository" : "Open official product"} ↗</a></div>
      <p><strong>AI relationship:</strong> ${escapeHTML(relationName(project.agent_relation))}</p>
      <p><strong>Canonical data:</strong> ${detailText(project.canonical_data)}</p>
      <p><strong>Deployment:</strong> ${escapeHTML(project.deployment.map(item => taxonomyName("deployment_modes", item)).join(", "))}</p>
      ${labLinksMarkup("system", project)}
    </section>`;
  const scoreRows = dimensions.map(([name, value]) => `<tr><td>${escapeHTML(label(name))}</td><td><span aria-hidden="true" style="--score: ${value * 10}%"></span>${escapeHTML(value)}</td></tr>`).join("");
  const profile = escapeHTML(scoreProfileName(project.score_profile));
  return `<div class="system-summary">
      <p class="eyebrow">${escapeHTML(familyName(project.system_family))} · ${escapeHTML(roleName(project.primary_role))}</p>
      <dl>
        <div><dt>${profile}</dt><dd>${escapeHTML(project.score.overall)} <small>/ 10</small></dd></div>
        <div><dt>Source model</dt><dd>${escapeHTML(sourceModelName(project.source_model))}</dd></div>
        <div><dt>Local-first</dt><dd>${project.local_first ? "Yes" : "No"}</dd></div>
      </dl>
      <p>${detailText(withoutNotice(project.why_it_matters))}</p>
      ${reviewDisclosure(project.name, notice)}
    </div>
    <div class="detail-grid system-detail">
      ${statusNotice}
      ${predecessorNotice}
      ${boundaryNote}
      ${identity}
      <section class="detail-block detail-terms"><h3>Licenses and terms</h3>${detailList(licenses)}${licenseLinks}${project.license_review_status === "review_required" ? '<p class="notice">The license evidence may be out of date. Review is pending.</p>' : ""}</section>
      <section class="detail-block">
        <div class="system-heading"><h3>${profile}</h3><span>Out of 10</span></div>
        <table class="score-table">${scoreRows}<tr><td><strong>Overall</strong></td><td>${escapeHTML(project.score.overall)}</td></tr></table>
      </section>
      <div>
        <section class="detail-block"><h3>Strengths</h3>${detailList(project.strengths)}</section>
        <section class="detail-block"><h3>Weaknesses</h3>${detailList(project.weaknesses)}</section>
      </div>
      <section class="detail-block"><h3>Architecture</h3><p>${project.architectures.map(architectureName).map(escapeHTML).join(" · ")}</p><h3>Retrieval</h3><p>${detailText((project.retrieval_modes || []).map(label).join(" · "))}</p></section>
      ${providerDetail}
      ${familyDetail}
      ${relatedMarkup}
      ${moreFromLabMarkup}
    </div>`;
}

function specificationDialogMarkup(specification) {
  const related = specification.related_specifications.map(relatedId => state.specifications.find(item => item.id === relatedId)).filter(Boolean);
  return `<p class="eyebrow">${escapeHTML(taxonomyName("specification_types", specification.specification_type))} · ${escapeHTML(taxonomyName("specification_scopes", specification.scope))}</p>${cardDescription(specification)}
    <div class="detail-grid">
      <section class="detail-block"><h3>Artifact identity</h3><p><strong>Status:</strong> ${escapeHTML(taxonomyName("specification_statuses", specification.status))}</p><p><strong>Version:</strong> ${escapeHTML(specification.current_version || "Rolling / unversioned")}</p><p><strong>Steward:</strong> ${escapeHTML(specification.stewards.join(" · "))}</p>${labLinksMarkup("spec", specification)}<p><a href="${escapeHTML(specification.url)}" target="_blank" rel="noreferrer">Open official specification ↗</a></p>${specification.repo ? `<p><a href="https://github.com/${escapeHTML(specification.repo)}" target="_blank" rel="noreferrer">Open repository ↗</a></p>` : ""}</section>
      <section class="detail-block detail-terms"><h3>Licenses and terms</h3><p>${detailText(specification.license_note)}</p>${licenseEvidence(specification.license_evidence, specificationEvidenceLink)}</section>
      <section class="detail-block"><h3>What it standardizes</h3><p>${detailText(specification.standardizes)}</p></section>
      <section class="detail-block"><h3>What it does not standardize</h3><p>${detailText(specification.does_not_standardize)}</p></section>
      <section class="detail-block"><h3>Reviewed sources</h3>${(specification.evidence || []).map(specificationEvidenceLink).join("") || "<p>—</p>"}</section>
      <section class="detail-block"><h3>Related artifacts</h3>${related.length ? `<p>${related.map(item => escapeHTML(item.short_name)).join(" · ")}</p>` : "<p>None recorded.</p>"}<p class="unscored-note">Specifications are classified, not scored. Their value depends on the integration boundary you need.</p></section>
    </div>`;
}

function packDialogMarkup(pack) {
  const formats = (pack.packaging_formats || []).map(id => state.specifications.find(item => item.id === id)).filter(Boolean);
  const relatedPacks = (pack.related_packs || []).map(id => state.packs.find(item => item.id === id)).filter(Boolean);
  const relatedSystems = (pack.related_systems || []).map(id => state.projects.find(item => item.id === id)).filter(Boolean);
  return `<p class="eyebrow">Agent pack · ${escapeHTML(taxonomyName("pack_types", pack.pack_type))} · Unscored</p>${cardDescription(pack)}
    <div class="detail-grid">
      <section class="detail-block"><h3>Pack identity</h3><p><strong>Steward:</strong> ${escapeHTML(pack.steward)}</p>${labLinksMarkup("pack", pack)}<p><strong>Status:</strong> ${escapeHTML(label(pack.status))}</p><p><strong>Hosts:</strong> ${escapeHTML(packHosts(pack))}</p><p><strong>Install:</strong> ${escapeHTML(taxonomyName("pack_install_mechanisms", pack.install_mechanism))}</p><p><a href="${escapeHTML(pack.url)}" target="_blank" rel="noreferrer">Open official page ↗</a></p><p><a href="https://github.com/${escapeHTML(pack.repo)}" target="_blank" rel="noreferrer">Open repository ↗</a></p></section>
      <section class="detail-block detail-terms"><h3>Licenses and terms</h3><p>${detailText(pack.license_note)}</p>${licenseEvidence(pack.license_evidence, specificationEvidenceLink)}</section>
      <section class="detail-block"><h3>What it installs</h3><p>${detailText(pack.installs)}</p>${pack.distribution_machinery ? `<p><strong>Distribution machinery:</strong> ${escapeHTML(pack.distribution_machinery)}</p>` : ""}</section>
      <section class="detail-block"><h3>Why it is not a scored system</h3><p>${detailText(pack.not_a_system)}</p><p class="unscored-note">Packs are recorded for what they install, never for what they do. A pack that owns state or does enforced work is a scored system instead (ADR 031, ADR 032).</p></section>
      <section class="detail-block"><h3>Packaging formats</h3>${formats.length ? `<p>${formats.map(item => `<button type="button" class="ghost-button" data-open-spec="${escapeHTML(item.id)}">${escapeHTML(item.short_name)}</button>`).join(" ")}</p>` : "<p>No packaging format recorded; the pack installs by script or clone.</p>"}</section>
      <section class="detail-block"><h3>Reviewed sources</h3>${(pack.evidence || []).map(specificationEvidenceLink).join("") || "<p>—</p>"}</section>
      <section class="detail-block"><h3>Related records</h3>${relatedPacks.length || relatedSystems.length ? `<p>${[...relatedPacks.map(item => `<button type="button" class="ghost-button" data-open-pack="${escapeHTML(item.id)}">${escapeHTML(item.name)}</button>`), ...relatedSystems.map(item => `<button type="button" class="ghost-button" data-open-project="${escapeHTML(item.id)}">${escapeHTML(item.name)}</button>`)].join(" ")}</p>` : "<p>None recorded.</p>"}</section>
    </div>`;
}

function robotTermsLink(item) {
  return `<p><strong>${escapeHTML(taxonomyName("robot_terms_kinds", item.terms_kind))}:</strong> ${escapeHTML(item.scope)} · <a href="${escapeHTML(item.url)}" target="_blank" rel="noreferrer">reviewed source ↗</a></p>` + (item.unpinnable ? '<p class="unscored-note">This page changes between visits, so the Atlas cannot pin what it said.</p>' : "");
}

// An evidence entry a maker can change without notice (a live pricing or
// availability page, not a dated document) is marked unpinnable at review
// time. The reader sees the same source link everyone else gets, plus a note
// that the Atlas cannot pin what the page said when it was reviewed.
function robotEvidenceLink(item) {
  return specificationEvidenceLink(item) + (item.unpinnable ? '<p class="unscored-note">This page changes between visits, so the Atlas cannot pin what it said.</p>' : "");
}

// named_models, terms_evidence, not_verified, verified_at, terms_note,
// hardware, developer_access, and availability_note only arrive with detail;
// the boot record carries only id, name, short_name, manufacturer, url,
// description, form_factor, ai_basis, availability, and status. Asserting an
// absence — "the maker names no model", "no terms were published" — off a
// field that has simply not loaded yet would be a false claim, so each one
// renders the detailText em dash (lines ~31-37) until robotDetailLoaded is
// true, exactly as the other three record dialogs already do for their own
// detail-only fields.
function robotDialogMarkup(robot) {
  const relatedSystems = (robot.related_systems || []).map(id => state.projects.find(item => item.id === id)).filter(Boolean);
  const relatedRobots = (robot.related_robots || []).map(id => state.robots.find(item => item.id === id)).filter(Boolean);
  const hardware = robot.hardware || {};
  const detailLoaded = robotDetailLoaded(robot);
  const namedModelsMarkup = (robot.named_models || []).map(model => `<p><strong>${escapeHTML(model.name)}</strong> · ${escapeHTML(taxonomyName("robot_model_kinds", model.kind))} · <em>vendor-stated</em></p><p>${detailText(model.role_note)}</p>`).join("");
  const modelsSection = detailLoaded && !(robot.ai_basis || []).includes("vendor_named_model")
    ? "<p>The maker names no model for this robot.</p>"
    : namedModelsMarkup || "<p>—</p>";
  const notVerifiedMarkup = robot.not_verified ? `<p class="unscored-note">${escapeHTML(robot.not_verified)}</p>` : "";
  const termsMarkup = (robot.terms_evidence || []).map(robotTermsLink).join("");
  const termsSection = detailLoaded
    ? termsMarkup || "<p>No terms were published on the maker's pages at review time.</p>"
    : "<p>—</p>";
  const reviewedLine = robot.verified_at ? `<p>Reviewed ${escapeHTML(robot.verified_at)}.</p>` : "";
  return `<p class="eyebrow">Robot · ${escapeHTML(taxonomyName("robot_form_factors", robot.form_factor))} · Unscored</p>${cardDescription(robot)}
    <div class="detail-grid">
      <section class="detail-block"><h3>What it is</h3><p><strong>Maker:</strong> ${escapeHTML(robot.manufacturer)}</p>${labLinksMarkup("robot", robot)}<p><strong>Status:</strong> ${escapeHTML(label(robot.status))}</p>${robot.variants ? `<p><strong>Variants:</strong> ${escapeHTML(robot.variants)}</p>` : ""}<p><a href="${escapeHTML(robot.url)}" target="_blank" rel="noreferrer">Open official page ↗</a></p>${robot.repo ? `<p><a href="https://github.com/${escapeHTML(robot.repo)}" target="_blank" rel="noreferrer">Open repository ↗</a></p>` : ""}</section>
      <section class="detail-block detail-terms"><h3>Terms</h3><p>${detailText(robot.terms_note || "")}</p>${termsSection}</section>
      <section class="detail-block"><h3>Models the vendor names</h3>${modelsSection}${notVerifiedMarkup}</section>
      ${(robot.ai_basis || []).includes("open_model_interface") ? `<section class="detail-block"><h3>Running your own models</h3><p>${detailText(robot.developer_access || "")}</p></section>` : ""}
      <section class="detail-block"><h3>Hardware</h3><p><strong>Compute:</strong> ${detailText(hardware.compute || "—")}</p><p><strong>Sensors:</strong> ${detailText(hardware.sensors || "—")}</p><p><strong>Actuation:</strong> ${detailText(hardware.actuation || "—")}</p><p><strong>Power:</strong> ${detailText(hardware.power || "—")}</p></section>
      ${(robot.ai_basis || []).includes("open_model_interface") ? "" : `<section class="detail-block"><h3>Developer access</h3><p>${detailText(robot.developer_access || "—")}</p></section>`}
      <section class="detail-block"><h3>Availability</h3><p><strong>${escapeHTML(taxonomyName("robot_availability", robot.availability))}</strong></p><p>${detailText(robot.availability_note || "")}</p></section>
      <section class="detail-block"><h3>Reviewed sources</h3>${(robot.evidence || []).map(robotEvidenceLink).join("") || "<p>—</p>"}${reviewedLine}</section>
      <section class="detail-block"><h3>Related records</h3>${relatedSystems.length || relatedRobots.length ? `<p>${[...relatedSystems.map(item => `<button type="button" class="ghost-button" data-open-project="${escapeHTML(item.id)}">${escapeHTML(item.name)}</button>`), ...relatedRobots.map(item => `<button type="button" class="ghost-button" data-open-robot="${escapeHTML(item.id)}">${escapeHTML(item.name)}</button>`)].join(" ")}</p>` : "<p>None recorded.</p>"}</section>
    </div>`;
}

// A trust record is unscored. Each status says whether the operator
// publishes a statement about a property, never what the service does; the note
// carries every exception. Nothing rendered here enters a score. See ADR 029.
const TRUST_PROPERTY_LABELS = {
  response_integrity: "Response integrity",
  upstream_disclosure: "Upstream disclosure",
  credential_handling: "Credential handling",
  cache_isolation: "Cache isolation",
  vulnerability_disclosure: "Vulnerability disclosure",
  independent_audit: "Independent audit",
};
const TRUST_PROPERTY_ORDER = Object.keys(TRUST_PROPERTY_LABELS);

function trustStatusName(status) {
  return taxonomyName("trust_property_statuses", status);
}

function trustSourceLink(item, text) {
  return `<a href="${escapeHTML(item.url)}" target="_blank" rel="noreferrer">${escapeHTML(text)} ↗</a>`;
}

function trustResponseMarkup(label, response, absent) {
  if (!response) return `<p><strong>${escapeHTML(label)}:</strong> ${escapeHTML(absent)}</p>`;
  return `<p><strong>${escapeHTML(label)}:</strong> ${escapeHTML(response.summary)} ${trustSourceLink(response, "source")} <span class="evidence-date">${escapeHTML(response.verified_at)}</span></p>`;
}

function trustFindingMarkup(finding) {
  const source = `<p>${trustSourceLink(finding.source, finding.source.label)} <span class="evidence-date">published ${escapeHTML(finding.published_at)} · read ${escapeHTML(finding.source.fetched_at)}</span></p>`;
  return `<li><p>${escapeHTML(finding.claim)}</p>${source}${trustResponseMarkup("Operator response", finding.operator_response, "none recorded.")}${finding.resolved ? trustResponseMarkup("Closed", finding.resolved, "") : "<p><strong>Open.</strong></p>"}</li>`;
}

function trustBlockMarkup(service) {
  const heading = "<h3>Trust record · unscored</h3>";
  // The dialog paints from boot data and repaints when the detail file lands;
  // until the detail file has loaded, whether trust is present or absent is
  // unknown, which must not read as "not examined".
  if (!inferenceDetailLoaded(service)) {
    return `<section class="detail-block" data-trust="pending">${heading}<p>—</p></section>`;
  }
  const trust = service.trust;
  if (!trust) {
    return `<section class="detail-block" data-trust="absent">${heading}<p>Not yet examined for trust properties.</p></section>`;
  }
  const rows = TRUST_PROPERTY_ORDER.map(name => {
    const item = trust.properties[name];
    // The status cell repeats the property name for a screen reader, because the phone
    // layout stacks the row into blocks (catalog.css, the trust-table rules in the 720px
    // query) and a stacked cell has no column header left to announce it against.
    const label = TRUST_PROPERTY_LABELS[name];
    return `<tr><td>${escapeHTML(label)}</td><td><span class="visually-hidden">${escapeHTML(label)}: </span>${escapeHTML(trustStatusName(item.status))}</td><td>${escapeHTML(item.note)} ${trustSourceLink(item, "source")} <span class="evidence-date">${escapeHTML(item.verified_at)}</span></td></tr>`;
  }).join("");
  const findings = trust.findings.length
    ? `<ul>${trust.findings.map(trustFindingMarkup).join("")}</ul>`
    : `<p>Reviewed on ${escapeHTML(trust.verified_at)}; no admissible third-party finding recorded. Absence of a finding is not evidence of safety.</p>`;
  const trustState = trust.findings.length ? "findings" : "reviewed";
  return `<section class="detail-block" data-trust="${trustState}">${heading}<table class="trust-table">${rows}</table><h4>Third-party findings</h4>${findings}<p class="unscored-note">Each status says whether the operator publishes a statement, never what the service does. Nothing here enters the score. Reviewed ${escapeHTML(trust.verified_at)}.</p></section>`;
}

function operationalSummary(record, type, profile) {
  return `<div class="operational-summary">
      <div class="eyebrow">${escapeHTML(type)}<b>${escapeHTML(profile.name)}</b></div>
      <strong>${escapeHTML(record.score.overall)} <small>/ 10</small></strong>
    </div>${cardDescription(record)}`;
}

function operationalScoreTable(score, profile) {
  const rows = profile.dimensions.map(dimension =>
    `<tr><td title="${escapeHTML(dimension.definition)}"><div>${escapeHTML(label(dimension.id))} <small>${Math.round(dimension.weight * 100)}%</small></div></td><td>${detailScore(score[dimension.id])}</td></tr>`).join("");
  return `<table class="score-table operational-score" aria-label="${escapeHTML(profile.name)}">${rows}<tr><td><strong>Overall</strong></td><td>${escapeHTML(score.overall)}</td></tr></table>`;
}

function inferenceDialogMarkup(service) {
  const profile = state.taxonomy.inference_service_score_profile;
  return `${operationalSummary(service, taxonomyName("inference_service_types", service.service_type), profile)}
    <div class="detail-grid">
      <section class="detail-block"><h3>Service identity</h3><p><strong>Operator:</strong> ${escapeHTML(service.operator)}</p>${labLinksMarkup("inference", service)}<p><strong>Type:</strong> ${escapeHTML(taxonomyName("inference_service_types", service.service_type))}</p><p><a href="${escapeHTML(service.url)}" target="_blank" rel="noreferrer">Open official service documentation ↗</a></p></section>
      <section class="detail-block detail-terms"><h3>Governing terms</h3>${inferenceEvidenceLink(service.terms)}</section>
      <section class="detail-block"><h3>${escapeHTML(profile.name)}</h3>${operationalScoreTable(service.score, profile)}<p class="unscored-note">Operational service score only. It excludes model quality, current price, and transient latency or throughput.</p></section>
      <section class="detail-block"><h3>Service boundary</h3><p>${detailText(service.service_boundary)}</p><p class="unscored-note">Companies, models, local runtimes, and system-family scores remain separate boundaries.</p></section>
      <section class="detail-block"><h3>Delivery and model sources</h3><p><strong>Delivery:</strong> ${escapeHTML(service.delivery_modes.map(item => taxonomyName("inference_delivery_modes", item)).join(" · "))}</p><p><strong>Model sources:</strong> ${escapeHTML(service.model_sources.map(item => taxonomyName("inference_model_sources", item)).join(" · "))}</p><p><strong>API styles:</strong> ${escapeHTML(service.api_styles.map(item => taxonomyName("inference_api_styles", item)).join(" · "))}</p></section>
      <section class="detail-block"><h3>Regional controls</h3><p>${detailText(service.regional_controls)}</p></section>
      <section class="detail-block"><h3>Retention controls</h3><p>${detailText(service.retention_controls)}</p></section>
      <section class="detail-block"><h3>Routing and customization</h3><p><strong>Routing:</strong> ${detailText(service.routing)}</p><p><strong>Customization:</strong> ${detailText(service.customization)}</p></section>
      ${trustBlockMarkup(service)}
      <section class="detail-block"><h3>Strengths</h3>${detailList(service.strengths)}</section>
      <section class="detail-block"><h3>Tradeoffs</h3>${detailList(service.tradeoffs)}</section>
      <section class="detail-block"><h3>Reviewed sources</h3>${(service.evidence || []).map(inferenceEvidenceLink).join("") || "<p>—</p>"}</section>
    </div>`;
}

function runtimeDialogMarkup(runtime) {
  const profile = state.taxonomy.local_runtime_score_profile;
  return `${operationalSummary(runtime, taxonomyName("local_runtime_types", runtime.runtime_type), profile)}
    <div class="detail-grid">
      <section class="detail-block"><h3>Runtime identity</h3><p><strong>Maintainer:</strong> ${escapeHTML(runtime.maintainer)}</p>${labLinksMarkup("runtime", runtime)}<p><strong>Type:</strong> ${escapeHTML(taxonomyName("local_runtime_types", runtime.runtime_type))}</p>${runtime.repo ? `<p><strong>Repository:</strong> ${escapeHTML(runtime.repo)}</p>` : ""}<p><a href="${escapeHTML(runtime.url)}" target="_blank" rel="noreferrer">Open official documentation ↗</a></p></section>
      <section class="detail-block detail-terms"><h3>Licensing</h3><p><strong>Source model:</strong> ${escapeHTML(sourceModelName(runtime.source_model))}</p><p>${detailText(runtime.license_note)}</p>${licenseEvidence(runtime.license_evidence, runtimeLicenseEvidenceLink)}</section>
      <section class="detail-block"><h3>${escapeHTML(profile.name)}</h3>${operationalScoreTable(runtime.score, profile)}<p class="unscored-note">Documented execution capability only. It excludes model quality, throughput, latency, benchmark rank, and hardware cost.</p></section>
      <section class="detail-block"><h3>Runtime boundary</h3><p>${detailText(runtime.runtime_boundary)}</p><p class="unscored-note">Managed inference services, models, and system-family scores remain separate boundaries.</p></section>
      <section class="detail-block"><h3>Execution</h3><p><strong>Accelerators:</strong> ${escapeHTML(runtime.accelerators.map(item => taxonomyName("runtime_accelerators", item)).join(" · "))}</p><p><strong>Model formats:</strong> ${escapeHTML(runtime.model_formats.map(item => taxonomyName("runtime_model_formats", item)).join(" · "))}</p><p><strong>Serving:</strong> ${escapeHTML(runtime.serving_modes.map(item => taxonomyName("runtime_serving_modes", item)).join(" · "))}</p></section>
      <section class="detail-block"><h3>Interfaces and deployment</h3><p><strong>API styles:</strong> ${escapeHTML(runtime.api_styles.map(item => taxonomyName("inference_api_styles", item)).join(" · "))}</p><p><strong>Deployment:</strong> ${escapeHTML(runtime.deployment_surfaces.map(item => taxonomyName("runtime_deployment_surfaces", item)).join(" · "))}</p></section>
      <section class="detail-block"><h3>Hardware requirements</h3><p>${detailText(runtime.hardware_requirements)}</p></section>
      <section class="detail-block"><h3>Model management</h3><p>${detailText(runtime.model_management)}</p></section>
      <section class="detail-block"><h3>Operational controls</h3><p>${detailText(runtime.operational_controls)}</p></section>
      <section class="detail-block"><h3>Strengths</h3>${detailList(runtime.strengths)}</section>
      <section class="detail-block"><h3>Tradeoffs</h3>${detailList(runtime.tradeoffs)}</section>
      <section class="detail-block"><h3>Reviewed sources</h3>${(runtime.evidence || []).map(inferenceEvidenceLink).join("") || "<p>—</p>"}</section>
    </div>`;
}

// The reviewed license evidence is read in one place — the system dialog —
// so it is fetched the first time a record is opened rather than at boot. A
// failed fetch clears the request so the next open retries; until it lands the
// dialog shows the license ids the record already carries.
let licenseEvidenceRequest = null;

function ensureLicenseEvidence() {
  if (state.licenses.size) return null;
  if (!licenseEvidenceRequest) {
    licenseEvidenceRequest = loadJSON("license-evidence.json")
      .then(evidence => { state.licenses = new Map(evidence.entries.map(item => [item.project_id, item])); })
      .catch(() => { licenseEvidenceRequest = null; });
  }
  return licenseEvidenceRequest;
}

// A record's detail is merged into the boot record in place, so every existing
// reference to it — the dialog, the comparison table, the finder shortlist —
// sees the full record afterwards without being handed a new object. A failed
// fetch clears the request so the next reader retries.
const loadedDetail = new Set();
// The trust dialog block and the trust comparison cell both need to tell
// "detail hasn't loaded yet" apart from "reviewed, and trust is absent" —
// this is the one predicate for that, keyed the same way loadDetail keys
// loadedDetail. Safe to reference from functions defined earlier in this
// file: none of them run until the whole script has finished loading.
const inferenceDetailLoaded = service => loadedDetail.has(`inference:${service.id}`);
// robotDialogMarkup's own version of the same predicate, keyed the way
// loadDetail keys loadedDetail for a robot: `robot:<id>`.
const robotDetailLoaded = robot => loadedDetail.has(`robot:${robot.id}`);
const detailRequests = new Map();
let modelSourceDetails = null;
let modelSourceDetailsRequest = null;

function loadModelSourceDetail(record) {
  const key = `model:${record.id}`;
  if (loadedDetail.has(key)) return null;
  if (modelSourceDetails) {
    Object.assign(record, modelSourceDetails[record.id]);
    loadedDetail.add(key);
    return Promise.resolve();
  }
  if (!modelSourceDetailsRequest) {
    modelSourceDetailsRequest = loadJSON("app/model-source-details.json")
      .then(details => { modelSourceDetails = details; return details; })
      .catch(() => { modelSourceDetailsRequest = null; return null; });
  }
  return modelSourceDetailsRequest.then(details => {
    if (!details?.[record.id]) return;
    Object.assign(record, details[record.id]);
    loadedDetail.add(key);
  });
}

function loadDetail(kind, record) {
  if (kind === "model" && !isReviewedModel(record)) return loadModelSourceDetail(record);
  const key = `${kind}:${record.id}`;
  if (loadedDetail.has(key)) return null;
  if (!detailRequests.has(key)) {
    detailRequests.set(key, loadJSON(`app/detail/${kind}/${record.id}.json`)
      .then(detail => { Object.assign(record, detail); loadedDetail.add(key); })
      .catch(() => { detailRequests.delete(key); }));
  }
  return detailRequests.get(key);
}

// A collection's search index is the editorial prose its filter matches on,
// keyed by record id. It is worth a fetch only once someone means to search,
// and every filter falls back to the boot record until it lands. Only a JSON
// object is stored, so an index is loaded exactly when its entry is truthy.
const searchIndexes = {};
const positionalIndexes = new Set(["models", "systems", "labs"]);
const searchIndexRequests = {};
// Indexes whose last fetch failed. An empty result counts one as settled, so
// it never waits on it or asks for it again; a focused search box still does.
const searchIndexFailed = new Set();

// A body that is not a JSON object, such as null, is a failed load too.
// Stored, it would stay falsy, so an empty result would wait on it for ever,
// re-arming its own repaint in a loop the page never leaves.
function loadSearchIndex(collection) {
  if (searchIndexes[collection]) return null;
  if (!searchIndexRequests[collection]) {
    // Description matches have their own search weight. Settle both
    // together so a restored page is ranked exactly like a typed query.
    searchIndexRequests[collection] = Promise.all([
      loadJSON(`app/search/${collection}.json`),
      collection === "models" ? loadModelDescriptions() : null,
      // Only the catalog loader should initiate or retry a card request.
      positionalIndexes.has(collection) ? pendingDatasets.get(collection) : null,
    ]).then(([payload]) => {
      searchIndexes[collection] = AppCore.decodeSearchIndex(payload, datasets.get(collection));
      searchIndexFailed.delete(collection);
    }).catch(() => { delete searchIndexRequests[collection]; searchIndexFailed.add(collection); });
  }
  return searchIndexRequests[collection];
}

// Starts one index's fetch and repaints once it lands, but only for a fetch
// this call starts: a keystroke that finds the index already on its way adds
// no second repaint to it (CR-21). A failed index waits for a focused search
// box, the one caller that passes `retry`, as an empty result leaves it.
function fetchSearchIndex(collection, { retry = false } = {}) {
  if (retry && collection === "models" && searchIndexes.models && !descriptionRequest) {
    loadModelDescriptions();
  }
  if (searchIndexes[collection] || searchIndexRequests[collection]) return;
  if (searchIndexFailed.has(collection) && !retry) return;
  loadSearchIndex(collection).then(() => renderSearchSurfaces(collection));
}

const reportedCapability = value => value == null ? "Not reported" : value ? "Yes" : "No";
const reportedTokenLimit = value => value == null ? "Not reported" : Intl.NumberFormat("en").format(value);

function modelSourceLinks(metadata, noLinksText) {
  if (!metadata.links && !metadata.weights) return "<p>Loading source details…</p>";
  return [...(metadata.links || []), ...(metadata.weights || [])].map(item =>
    `<p><strong>${escapeHTML(item.label || "Source")}</strong>: <a href="${escapeHTML(item.url)}" target="_blank" rel="noreferrer">open source ↗</a></p>`
  ).join("") || `<p>${escapeHTML(noLinksText)}</p>`;
}

function importedModelDialogMarkup(model) {
  const metadata = model.source_metadata;
  const capabilities = metadata.capabilities || {};
  const limits = metadata.limits || {};
  return `<p class="eyebrow">models.dev source record · Not Atlas reviewed</p><p>${escapeHTML(model.description || "Loading the models.dev source description…")}</p>
    <div class="detail-grid">
      <section class="detail-block"><h3>Source identity</h3><p><strong>models.dev namespace:</strong> ${escapeHTML(model.developer)}</p>${labLinksMarkup("model", model)}<p><strong>models.dev ID:</strong> ${escapeHTML(model.source_id)}</p>${model.source_url ? `<p><a href="${escapeHTML(model.source_url)}" target="_blank" rel="noreferrer">Open commit-pinned source record ↗</a></p>` : ""}</section>
      <section class="detail-block"><h3>Review status</h3><p>This is attributed metadata imported directly from models.dev. Atlas has not reviewed its identity boundary, licensing, distribution, evidence, or access score.</p><p class="unscored-note">Reported license and open-weight fields are source claims, not Atlas conclusions.</p></section>
      <section class="detail-block"><h3>Modalities and limits</h3><p><strong>Input:</strong> ${escapeHTML(metadata.modalities.input.map(item => taxonomyName("model_modalities", item)).join(" · "))}</p><p><strong>Output:</strong> ${escapeHTML(metadata.modalities.output.map(item => taxonomyName("model_modalities", item)).join(" · "))}</p><p><strong>Context:</strong> ${escapeHTML(reportedTokenLimit(limits.context))}</p><p><strong>Input limit:</strong> ${escapeHTML(reportedTokenLimit(limits.input))}</p><p><strong>Output limit:</strong> ${escapeHTML(reportedTokenLimit(limits.output))}</p></section>
      <section class="detail-block"><h3>Reported capabilities</h3>${Object.entries(capabilities).map(([name, value]) => `<p><strong>${escapeHTML(label(name))}:</strong> ${escapeHTML(reportedCapability(value))}</p>`).join("") || "<p>Loading source details…</p>"}<p class="unscored-note">These values are imported discovery metadata, not an Atlas capability test.</p></section>
      <section class="detail-block"><h3>Release metadata</h3><p><strong>Family:</strong> ${escapeHTML(metadata.family || "Not reported")}</p><p><strong>Released:</strong> ${escapeHTML(metadata.release_date || "Not reported")}</p><p><strong>Last updated:</strong> ${escapeHTML(metadata.last_updated || "Not reported")}</p><p><strong>Knowledge cutoff:</strong> ${escapeHTML(metadata.knowledge_cutoff || "Not reported")}</p><p><strong>Open weights reported:</strong> ${escapeHTML(reportedCapability(metadata.reported_open_weights))}</p><p><strong>License reported:</strong> ${escapeHTML(metadata.reported_license || "Not reported")}</p></section>
      <section class="detail-block"><h3>Source links from models.dev</h3>${modelSourceLinks(metadata, "No source links reported by models.dev.")}</section>
    </div>`;
}

// The three states of ADR 042's maker-risk flag, in the developer's own words.
// Boot knows the state and, for a found statement, its term, domains,
// determination, and scope; the quote, link, date, and confidence arrive with
// detail. Until then the section says what boot knows, so a found statement
// never reads as "not examined". The term is an <h4>, not a bold paragraph,
// which would read as a label left without its value.
function riskStatementsMarkup(model) {
  const view = AppCore.riskStatementView(model, state.taxonomy);
  if (!view) return "";
  const heading = "<h3>Risk statements</h3>";
  if (view.state === "not_examined") return `<section class="detail-block" data-risk="not_examined">${heading}<p>${escapeHTML(view.text)}</p></section>`;
  const source = view.url
    ? `<p><a href="${escapeHTML(view.url)}" target="_blank" rel="noreferrer">${view.state === "statement_found" ? "Read the developer's statement" : "Page the reviewer checked"} ↗</a> <span class="evidence-date">${escapeHTML(view.verifiedAt)}</span> · Research confidence: ${escapeHTML(view.confidence)}</p>`
    : "";
  if (view.state === "no_statement_found") return `<section class="detail-block" data-risk="no_statement_found">${heading}<p>${escapeHTML(view.text)}</p>${source}</section>`;
  const quote = view.pending ? "" : `<blockquote class="risk-quote">${escapeHTML(view.statement)}</blockquote>`;
  return `<section class="detail-block" data-risk="${view.pending ? "pending" : "statement_found"}">${heading}<h4>${escapeHTML(view.heading)}</h4>${quote}<p><strong>Risk areas:</strong> ${escapeHTML(view.domains)}</p><p><strong>Covers:</strong> ${escapeHTML(view.scope)}</p>${source}<p class="unscored-note">${escapeHTML(view.sentence)}</p></section>`;
}

function modelTerms(model) {
  const [first, ...others] = model.license_evidence || [];
  const notice = reviewNotice(model.license_note || "");
  const badges = model.licenses.map(id => `<span class="license-badge">${escapeHTML(id)}</span>`).join("");
  // The badge identifies a single license. Scope the evidence explicitly
  // when different licenses cover different parts of a release.
  const label = first && model.licenses.length > 1 ? `<strong>${escapeHTML(first.license_id)}:</strong> ` : "";
  const evidence = first ? `<p>${label}${escapeHTML(first.scope)}</p><p class="model-evidence">${licenseSourceLinks(first)}</p>` : "<p>—</p>";
  const more = others.length ? `<details class="license-evidence"><summary>${others.length} more ${others.length === 1 ? "source" : "sources"}</summary>${others.map(runtimeLicenseEvidenceLink).join("")}</details>` : "";
  return `<section class="detail-block detail-terms"><h3>Licenses and terms</h3>
    <div class="license-row"><span class="source-badge"><span class="visually-hidden">Artifact licensing: </span>${escapeHTML(modelLicenseName(model.source_model))}</span>${declaredLicenseBadge(model)}${badges}</div>
    ${evidence}${more}
    <details class="model-method"><summary>Review scope and rationale${notice ? ` · ${escapeHTML(notice.policy)}` : ""}</summary>
      <p>These labels describe the reviewed release artifacts and mandatory terms; they do not assess training code or training data openness.</p>
      <p>${detailText(model.license_note)}</p>
    </details>
  </section>`;
}

function modelScoreMarkup(model, profile) {
  const rows = profile.dimensions.map(dimension => {
    const value = model.score[dimension.id];
    const bar = Number.isFinite(value) ? `<span aria-hidden="true" style="--score: ${value * 10}%"></span>` : "";
    return `<tr><td title="${escapeHTML(dimension.definition)}">${escapeHTML(label(dimension.id))} · ${Math.round(dimension.weight * 100)}%</td><td>${bar}${detailScore(value)}</td></tr>`;
  }).join("");
  return `<section class="detail-block"><h3 data-model-jump="Score breakdown">${escapeHTML(profile.name)}</h3>
    <table class="score-table">${rows}<tr><td><strong>Overall</strong></td><td>${escapeHTML(model.score.overall)}</td></tr></table>
    <p class="unscored-note">Access and deployability only. This score excludes output quality, benchmark rank, parameter count, price, latency, and throughput.</p>
  </section>`;
}

// Like the other record dialogs, this paints from the boot record the
// moment it opens and repaints when app/detail/model/<id>.json lands. Only
// the card metadata, the identity fields and the overall score
// are on the boot record; the reviewed prose, the licence note and evidence,
// the official model page link and every score dimension come from detail,
// so each of those goes through detailText, detailList or detailScore.
function modelDialogMarkup(model) {
  if (!isReviewedModel(model)) return importedModelDialogMarkup(model);
  const profile = state.taxonomy.model_score_profile;
  const metadata = model.source_metadata;
  // Missing fields await detail. Explicit nulls mean the source has no value.
  const limits = metadata.limits || {};
  const attribution = AppCore.modelMetadataAttribution(model);
  const openWeightsLabel = attribution.listed ? "Open weights reported" : "Open weights";
  const licenseLabel = attribution.listed ? "License reported" : "License named by the developer";
  const openWeights = metadata.reported_open_weights === undefined ? "—" : reportedCapability(metadata.reported_open_weights);
  const license = metadata.reported_license === undefined ? "—" : metadata.reported_license || "Not reported";
  return `<div class="model-summary">
      <div><span class="eyebrow">${escapeHTML(taxonomyName("model_types", model.model_type))}</span> Access and deployability</div>
      <strong>${escapeHTML(model.score.overall)} <small>/ 10</small></strong>
    </div>
    ${modelDescription(model)}
    <nav class="model-jumps" aria-label="Model review"></nav>
    <div class="detail-grid model-detail">
      <div class="model-column">
        <section class="detail-block model-identity">
          <h3>Model identity</h3>
          <p><strong>Developer:</strong> ${escapeHTML(model.developer)}</p>
          ${labLinksMarkup("model", model)}
          <p>${attribution.listed ? `<strong>models.dev ID:</strong> ${escapeHTML(model.source_id)}` : escapeHTML(AppCore.UNLISTED_MODEL_LABEL)}</p>
          <p><strong>Distribution:</strong> ${escapeHTML(model.distribution_modes.map(item => taxonomyName("model_distribution_modes", item)).join(" · "))}</p>
          <p>${model.url ? `<a href="${escapeHTML(model.url)}" target="_blank" rel="noreferrer">Open official model page ↗</a>` : "—"}</p>
        </section>
        ${modelScoreMarkup(model, profile)}
      </div>
      <div class="model-column">
        ${modelTerms(model)}
        <section class="detail-block"><h3 data-model-jump="Strengths">Strengths</h3>${detailList(model.strengths)}</section>
        <section class="detail-block"><h3 data-model-jump="Tradeoffs">Tradeoffs</h3>${detailList(model.tradeoffs)}</section>
      </div>
      <section class="detail-block"><h3>Model boundary</h3><p>${detailText(model.access_boundary)}</p><p class="unscored-note">Hosted endpoints, inference services, runtimes, repackagings, fine-tunes, and applications remain separate boundaries.</p></section>
      ${riskStatementsMarkup(model)}
      <section class="detail-block"><h3>Reviewed sources</h3>${(model.evidence || []).map(inferenceEvidenceLink).join("") || "<p>—</p>"}</section>
      <section class="detail-block"><h3>Modalities and limits</h3><p><strong>Input:</strong> ${escapeHTML(metadata.modalities.input.map(item => taxonomyName("model_modalities", item)).join(" · "))}</p><p><strong>Output:</strong> ${escapeHTML(metadata.modalities.output.map(item => taxonomyName("model_modalities", item)).join(" · "))}</p><p><strong>Context:</strong> ${escapeHTML(reportedTokenLimit(limits.context))}</p><p><strong>Input limit:</strong> ${escapeHTML(reportedTokenLimit(limits.input))}</p><p><strong>Output limit:</strong> ${escapeHTML(reportedTokenLimit(limits.output))}</p></section>
      <section class="detail-block"><h3>Reported capabilities</h3>${Object.entries(metadata.capabilities || {}).map(([name, value]) => `<p><strong>${escapeHTML(label(name))}:</strong> ${escapeHTML(reportedCapability(value))}</p>`).join("") || "<p>Loading source details…</p>"}<p class="unscored-note">${escapeHTML(attribution.capabilityNote)}</p></section>
      <section class="detail-block"><h3>Release metadata</h3><p><strong>Family:</strong> ${escapeHTML(metadata.family || "Not reported")}</p><p><strong>Released:</strong> ${escapeHTML(metadata.release_date || "Not reported")}</p><p><strong>Last updated:</strong> ${escapeHTML(metadata.last_updated || "Not reported")}</p><p><strong>Knowledge cutoff:</strong> ${escapeHTML(metadata.knowledge_cutoff || "Not reported")}</p><p><strong>${escapeHTML(openWeightsLabel)}:</strong> ${escapeHTML(openWeights)}</p><p><strong>${escapeHTML(licenseLabel)}:</strong> ${escapeHTML(license)}</p></section>
      <section class="detail-block"><h3>${escapeHTML(attribution.linksHeading)}</h3>${modelSourceLinks(metadata, attribution.noLinksText)}</section>
    </div>`;
}

// How many of a lab's reviewed releases its dialog lists before handing off to
// the Models view's Lab facet for the rest.
const LAB_RECENT_RELEASES = 8;

function labRecordButtons(records, attribute) {
  return records.map(item => `<button type="button" class="ghost-button" ${attribute}="${escapeHTML(item.id)}">${escapeHTML(item.short_name || item.name)}</button>`).join(" ");
}

function labChannelMarkup(channel) {
  const shown = channel.url.replace(/^https:\/\//, "").replace(/\/$/, "");
  return `<p><strong>${escapeHTML(taxonomyName("lab_channel_kinds", channel.kind))}:</strong> <a class="lab-channel-link" href="${escapeHTML(channel.url)}" target="_blank" rel="noreferrer">${escapeHTML(shown)} ↗</a></p>`;
}

// The framework field says only that the lab publishes one. Until the detail
// file lands, presence is unknown, which must not read as "none found".
function labSafetyFrameworkMarkup(lab) {
  if (!loadedDetail.has(`lab:${lab.id}`)) return "<p>—</p>";
  const framework = lab.safety_framework;
  if (!framework) {
    return '<p>None found on the lab\'s own pages.</p><p class="unscored-note">Absence here is not a finding that the lab has no framework.</p>';
  }
  return `<p><a href="${escapeHTML(framework.url)}" target="_blank" rel="noreferrer">${escapeHTML(framework.title)} ↗</a> <span class="evidence-date">read ${escapeHTML(framework.verified_at)}</span></p><p class="unscored-note">Recorded because the lab publishes it. The Atlas does not assess whether or how it is followed.</p>`;
}

// Like the other record dialogs, this paints from the boot record and repaints
// when app/detail/lab/<id>.json lands with the note, channels, framework, and
// sources. Every joined list is computed from records the page already holds.
function labDialogMarkup(lab) {
  const relations = labRelationsFor(lab);
  const releases = AppCore.releasesNewestFirst(relations.models);
  const modes = AppCore.labDistributionModes(relations.models, labDistributionOrder());
  const modeCounts = modes.map(mode => `${escapeHTML(taxonomyName("model_distribution_modes", mode))}: ${relations.models.filter(model => (model.distribution_modes || []).includes(mode)).length}`).join(" · ");
  const recent = releases.slice(0, LAB_RECENT_RELEASES).map(model => `<li><button type="button" class="link-button" data-open-model="${escapeHTML(model.id)}">${escapeHTML(model.name)}</button><span class="evidence-date">${escapeHTML(AppCore.releaseDate(model) || "release date not reported")}</span></li>`).join("");
  const total = relations.models.length + (relations.sourceCount ?? relations.sourceRows.length);
  const pending = relations.sourceCount
    ? `<p>models.dev also lists ${relations.sourceCount} ${relations.sourceCount === 1 ? "release" : "releases"} under ${escapeHTML(relations.namespaces.join(", "))} that the Atlas has not reviewed.</p>`
    : "";
  const others = [
    ["Local runtimes it maintains", relations.runtimes, "data-open-runtime"],
    ["Specifications it stewards", relations.specifications, "data-open-spec"],
    ["Agent packs it publishes", relations.packs, "data-open-pack"],
  ].filter(([, records]) => records.length).map(([title, records, attribute]) =>
    `<section class="detail-block"><h3>${title}</h3><p>${labRecordButtons(records, attribute)}</p></section>`).join("");
  const basis = {
    reviewed_service: "an inference service it operates",
    reviewed_robot: "a robot it makes",
    reviewed_system: "a system it built",
  }[lab.admission_basis];
  const releaseBlock = !relations.models.length
    ? `<section class="detail-block"><h3>Reviewed model releases · 0</h3><p>This lab is recorded on ${basis}. Atlas has yet to review a model release by this organization.</p></section>`
    : `<section class="detail-block"><h3>Reviewed model releases · ${relations.models.length}</h3><p>${modeCounts}</p><ul class="lab-release-list">${recent}</ul>${pending}<p><button type="button" class="ghost-button" data-browse-lab-models="${escapeHTML(lab.id)}">Browse all ${total} in Models →</button></p></section>`;
  return `<p class="eyebrow">Lab · ${escapeHTML(taxonomyName("lab_types", lab.lab_type))} · Unscored</p>${cardDescription(lab)}
    <div class="detail-grid">
      <section class="detail-block"><h3>Organization</h3><p><strong>Type:</strong> ${escapeHTML(taxonomyName("lab_types", lab.lab_type))}</p><p><strong>Headquarters:</strong> ${escapeHTML(taxonomyName("countries", lab.headquarters))}</p>${(lab.research_locations || []).length ? `<p><strong>Work also happens in:</strong> ${escapeHTML((lab.research_locations || []).map(country => taxonomyName("countries", country)).join(" · "))}</p>` : ""}${lab.parent_organization ? `<p><strong>Parent organization:</strong> ${escapeHTML(lab.parent_organization)}</p>` : ""}<p><strong>Recorded because:</strong> ${escapeHTML(taxonomyName("lab_admission_bases", lab.admission_basis))}</p>${lab.catalog_names.length ? `<p><strong>Named in the catalog as:</strong> ${escapeHTML(lab.catalog_names.join(" · "))}</p>` : ""}<p><a href="${escapeHTML(lab.url)}" target="_blank" rel="noreferrer">Open official site ↗</a></p></section>
      <section class="detail-block"><h3>How it is organized</h3><p>${detailText(lab.organization_note)}</p></section>
      ${releaseBlock}
      <section class="detail-block"><h3>Systems it builds</h3>${relations.systems.length ? `<p>${labRecordButtons(relations.systems, "data-open-project")}</p>` : "<p>None recorded in the catalog.</p>"}</section>
      <section class="detail-block"><h3>Robots it makes</h3>${relations.robots.length ? `<p>${labRecordButtons(relations.robots, "data-open-robot")}</p>` : "<p>None recorded in the catalog.</p>"}</section>
      <section class="detail-block"><h3>Inference services it operates</h3>${relations.services.length ? `<p>${labRecordButtons(relations.services, "data-open-inference")}</p>` : "<p>None recorded in the catalog.</p>"}</section>
      ${others}
      <section class="detail-block"><h3>Where it publishes</h3>${(lab.channels || []).map(labChannelMarkup).join("") || "<p>—</p>"}</section>
      <section class="detail-block"><h3>Safety framework</h3>${labSafetyFrameworkMarkup(lab)}</section>
      <section class="detail-block"><h3>Reviewed sources</h3>${(lab.evidence || []).map(inferenceEvidenceLink).join("") || "<p>—</p>"}<p class="unscored-note">Labs are recorded, never scored or ranked. Every count here is joined from the catalog's own reviewed records.</p></section>
    </div>`;
}

// A lab dialog opens the records it lists over the current view, and hands its
// full release list to the Models view's Lab facet.
function bindLabDialogLinks() {
  const root = $("#record-dialog-content");
  for (const [attribute, open] of [
    ["data-open-model", openModel], ["data-open-project", openProject],
    ["data-open-inference", openInferenceService], ["data-open-runtime", openLocalRuntime],
    ["data-open-spec", openSpecification], ["data-open-pack", openPack],
    ["data-open-robot", openRobot],
  ]) {
    $$(`[${attribute}]`, root).forEach(button => button.addEventListener("click", () => {
      $("#record-dialog").close();
      open(button.getAttribute(attribute));
    }));
  }
  $$("[data-browse-lab-models]", root).forEach(button => button.addEventListener("click", () => browseLabModels(button.dataset.browseLabModels)));
}

// The grid continues the dialog's newest-first release list rather than
// switching to the access-score order. Its label promises all of the lab's
// releases, so it clears the search first, as the Finder's handoff does, and
// release is then the sort clearing a later query returns to.
function browseLabModels(labId) {
  if (deferScope("models", () => browseLabModels(labId))) return;
  $("#record-dialog").close();
  clearQuery();
  wearResults("models");
  ensureSortOptions("models");
  $("#model-lab-filter").value = labId;
  $("#sort-filter").value = "release";
  sortValue.models = "release";
  $("#layout-filter").value = layoutValue.models || "cards";
  state.page.models = 1;
  setDirectoryCollection("models", { preserveControls: true });
  activateView("directory");
}

const RECORD_DIALOGS = {
  system: {
    dialog: "#record-dialog",
    content: "#record-dialog-content",
    find: id => state.projects.find(item => item.id === id),
    markup: systemDialogMarkup,
    hydrate: ensureLicenseEvidence,
    afterRender: () => {
      $$('[data-successor]', $("#record-dialog-content")).forEach(button =>
        button.addEventListener("click", () => openProject(button.dataset.successor)));
      $$('[data-open-project]', $("#record-dialog-content")).forEach(button =>
        button.addEventListener("click", () => openProject(button.dataset.openProject)));
    },
  },
  spec: {
    dialog: "#record-dialog",
    content: "#record-dialog-content",
    find: id => state.specifications.find(item => item.id === id),
    markup: specificationDialogMarkup,
  },
  inference: {
    dialog: "#record-dialog",
    content: "#record-dialog-content",
    find: id => state.inferenceServices.find(item => item.id === id),
    markup: inferenceDialogMarkup,
  },
  runtime: {
    dialog: "#record-dialog",
    content: "#record-dialog-content",
    find: id => state.localRuntimes.find(item => item.id === id),
    markup: runtimeDialogMarkup,
  },
  pack: {
    dialog: "#record-dialog",
    content: "#record-dialog-content",
    find: id => state.packs.find(item => item.id === id),
    markup: packDialogMarkup,
    afterRender: () => {
      $$('[data-open-spec]', $("#record-dialog-content")).forEach(button => button.addEventListener("click", () => { $("#record-dialog").close(); openSpecification(button.dataset.openSpec); setDirectoryCollection("specifications", { updateURL: false }); activateView("directory"); }));
      $$('[data-open-pack]', $("#record-dialog-content")).forEach(button => button.addEventListener("click", () => openPack(button.dataset.openPack)));
      $$('[data-open-project]', $("#record-dialog-content")).forEach(button => button.addEventListener("click", () => { $("#record-dialog").close(); openProject(button.dataset.openProject); }));
    },
  },
  model: {
    dialog: "#record-dialog",
    content: "#record-dialog-content",
    find: id => state.models.find(item => item.id === id),
    markup: modelDialogMarkup,
  },
  lab: {
    dialog: "#record-dialog",
    content: "#record-dialog-content",
    find: id => state.labs.find(item => item.id === id),
    markup: labDialogMarkup,
    afterRender: bindLabDialogLinks,
  },
  robot: {
    dialog: "#record-dialog",
    content: "#record-dialog-content",
    find: id => state.robots.find(item => item.id === id),
    markup: robotDialogMarkup,
    afterRender: () => {
      $$('[data-open-robot]', $("#record-dialog-content")).forEach(button => button.addEventListener("click", () => openRobot(button.dataset.openRobot)));
      $$('[data-open-project]', $("#record-dialog-content")).forEach(button => button.addEventListener("click", () => { $("#record-dialog").close(); openProject(button.dataset.openProject); }));
    },
  },
};

// Derive the menu from the visible headings. Lazy details can insert sections
// between paints, so keep the reader's place by heading rather than position.
function recordSections(body) {
  const menu = $("#record-sections");
  const nav = $("nav", menu);
  const jumps = $(".model-jumps", body);
  const headings = $$(".detail-block h3", body);
  const active = document.activeElement;
  function sectionButton(heading, text) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = text;
    button.addEventListener("click", () => {
      menu.open = false;
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: "start" });
    });
    return button;
  }
  const buttons = headings.map(heading => sectionButton(heading, heading.textContent));
  if (jumps) {
    for (const heading of headings.filter(item => item.dataset.modelJump)) {
      const button = sectionButton(heading, heading.dataset.modelJump);
      button.className = "link-button";
      jumps.append(button);
    }
  }
  const focused = nav.contains(active) && buttons.find(button => button.textContent === active.textContent);
  nav.replaceChildren(...buttons);
  if (focused) focused.focus();
}

function bindRecordSections() {
  const menu = $("#record-sections");
  const dialog = $("#record-dialog");
  const dismiss = event => {
    if (!menu.contains(event.target)) menu.open = false;
  };
  dialog.addEventListener("focusin", dismiss);
  dialog.addEventListener("click", dismiss);
  dialog.addEventListener("cancel", event => {
    if (!menu.open) return;
    event.preventDefault();
    menu.open = false;
    $("summary", menu).focus();
  });
}

function paintRecordDialog(dialog, record) {
  // Keep the dialog controls and their keyboard focus when detail arrives.
  const body = $(".dialog-body", $(dialog.content));
  const active = document.activeElement;
  body.innerHTML = dialog.markup(record);
  recordSections(body);
  if (active.matches(".detail-block h3")) {
    const heading = $$(".detail-block h3", body).find(item => item.textContent === active.textContent);
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: "nearest" });
    }
  }
  dialog.afterRender?.();
}

function openRecordDialog(kind, id) {
  if (state.urlReady && deferScope(recordScopes[kind], () => openRecordDialog(kind, id))) return true;
  const dialog = RECORD_DIALOGS[kind];
  const record = dialog.find(id);
  if (!record) return false;
  const content = $(dialog.content);
  content.querySelector("h1").textContent = record.name;
  content.querySelector("[data-copy-record-link]").hidden = Boolean(record.review_status && !isReviewedModel(record));
  content.querySelector("[data-record-link-status]").textContent = "";
  $("#record-sections").open = false;
  paintRecordDialog(dialog, record);
  showRecordDialog(dialog.dialog, kind, id);
  content.querySelector(".dialog-body").scrollTop = 0;
  // A dialog that needs a lazily fetched file paints immediately from the
  // record and repaints when the file lands — unless the reader has moved on
  // to a different record by then. The RECORD_DIALOGS key is also the record's
  // detail directory, so one kind names both.
  const repaint = () => {
    const element = $(dialog.dialog);
    if (element.dataset.recordKind !== kind || element.dataset.recordId !== id) return;
    // System evidence may arrive before the rest of the record. Keep an
    // open source list and its focused link when the later request lands.
    const sources = content.querySelector(".license-evidence[open]");
    const methodSelector = ".model-method, .card-review";
    const method = content.querySelector(methodSelector);
    const focused = document.activeElement;
    paintRecordDialog(dialog, record);
    // The model rationale can gain text. Keep both its state and the
    // review disclosure's state when a later request repaints the dialog.
    const updated = content.querySelector(methodSelector);
    if (method && updated) {
      updated.open = method.open;
      if (method.contains(focused)) $("summary", updated).focus({ preventScroll: true });
    }
    if (focused.matches(".model-jumps button")) {
      $$(".model-jumps button", content).find(button => button.textContent === focused.textContent)?.focus({ preventScroll: true });
    }
    if (sources) {
      content.querySelector(".license-evidence")?.replaceWith(sources);
      if (sources.contains(focused)) focused.focus();
    }
  };
  dialog.hydrate?.()?.then(repaint);
  loadDetail(kind, record)?.then(repaint);
  return true;
}

// Kept as declarations: they are referenced before this point in the file and
// openProject recurses through the superseded-by link in its own markup.
function openProject(id) { return openRecordDialog("system", id); }
function openSpecification(id) { return openRecordDialog("spec", id); }
function openInferenceService(id) { return openRecordDialog("inference", id); }
function openLocalRuntime(id) { return openRecordDialog("runtime", id); }
function openPack(id) { return openRecordDialog("pack", id); }
function openModel(id) { return openRecordDialog("model", id); }
function openLab(id) { return openRecordDialog("lab", id); }
function openRobot(id) { return openRecordDialog("robot", id); }

// Keep the classification and every material license visible. A long source
// list can be opened in place without the reader losing their place.
function licenseEvidence(items = [], render) {
  const links = items.map(render).join("");
  return items.length > 1
    ? `<details class="license-evidence"><summary>Review ${items.length} sources</summary>${links}</details>`
    : links;
}

function specificationEvidenceLink(item) {
  if (item.kind === "git_blob" || item.kind === "hub_blob") {
    return `<p><strong>${escapeHTML(item.label || item.license_id)}:</strong> ${escapeHTML(item.scope || "")}<span class="evidence-links">${item.scope ? "<span> · </span>" : ""}<a href="${escapeHTML(item.immutable_url)}" target="_blank" rel="noreferrer">immutable evidence ↗</a> · <a href="${escapeHTML(item.url)}" target="_blank" rel="noreferrer">source path ↗</a></span></p>`;
  }
  return `<p><strong>${escapeHTML(item.label || item.license_id)}:</strong> ${item.scope ? `${escapeHTML(item.scope)} · ` : ""}<a href="${escapeHTML(item.url)}" target="_blank" rel="noreferrer">reviewed source ↗</a></p>`;
}

function inferenceEvidenceLink(item) {
  return `<p class="reviewed-source"><strong>${escapeHTML(item.label)}</strong> <a href="${escapeHTML(item.url)}" target="_blank" rel="noreferrer">reviewed source ↗</a> <span class="evidence-date">${escapeHTML(item.verified_at)}</span></p>`;
}

function licenseSourceLinks(item) {
  return item.kind === "git_blob" || item.kind === "hub_blob"
    ? `<a href="${escapeHTML(item.url)}" target="_blank" rel="noreferrer">${escapeHTML(item.path)} ↗</a> · <a href="${escapeHTML(item.immutable_url)}" target="_blank" rel="noreferrer">immutable blob ↗</a>`
    : `<a href="${escapeHTML(item.url)}" target="_blank" rel="noreferrer">${item.declaration_only ? "publisher declaration" : "reviewed terms"} ↗</a> <span class="evidence-date">${escapeHTML(item.verified_at)}</span>`;
}

function runtimeLicenseEvidenceLink(item) {
  return `<p><strong>${escapeHTML(item.license_id)}:</strong> ${escapeHTML(item.scope)} <span class="evidence-links">${licenseSourceLinks(item)}</span></p>`;
}

// A record dialog is the shareable unit of the site: opening one writes a
// `record=kind:id` URL, so the address bar always links to what is on screen.
// Dispatch is static, as with comparisons, because the kind comes from the URL.
const RECORD_DIALOG_SELECTORS = ["#record-dialog"];

function openRecord(kind, id) {
  if (kind === "system") return openProject(id);
  if (kind === "spec") return openSpecification(id);
  if (kind === "inference") return openInferenceService(id);
  if (kind === "runtime") return openLocalRuntime(id);
  if (kind === "pack") return openPack(id);
  if (kind === "model") return openModel(id);
  if (kind === "lab") return openLab(id);
  if (kind === "robot") return openRobot(id);
  return false;
}

// The dialog opens before its URL is written, so the record is on screen
// whatever the browser makes of the history write that follows.
function showRecordDialog(selector, kind, id) {
  const dialog = $(selector);
  dialog.dataset.recordKind = kind;
  dialog.dataset.recordId = id;
  if (dialog.open) dialog.querySelector(".dialog-close").focus();
  else dialog.showModal();
  writeRecordURL(kind, id);
}

function writeRecordURL(kind, id) {
  const url = new URL(window.location.href);
  const reference = `${kind}:${id}`;
  if (url.searchParams.get("record") === reference) return;
  url.searchParams.set("record", reference);
  writeURL(url, { push: true });
}

function clearRecordURL() {
  // A dialog's close event is queued, not synchronous, so a handler that
  // closes one dialog and opens another (e.g. a pack's packaging-format or
  // related-record buttons) writes the new record's URL before this fires.
  // `.open` still flips to false synchronously on close, so checking it here
  // tells a genuine close (nothing open) from that close-then-open sequence
  // (a different dialog now open) without touching the handlers themselves.
  if (RECORD_DIALOG_SELECTORS.some(selector => $(selector).open)) return;
  const url = new URL(window.location.href);
  if (!url.searchParams.has("record")) return;
  url.searchParams.delete("record");
  writeURL(url);
}

function closeRecordDialogs() {
  RECORD_DIALOG_SELECTORS.forEach(selector => { if ($(selector).open) $(selector).close(); });
}

// Resets one scope's controls to the defaults its URL parameters assume, so
// a URL that leaves a parameter out also clears it from the control (Phase 0
// leftover: Back after closing a record showed older filters than the URL).
// The sort remembered across a query goes too: it belonged to the state the
// URL is replacing. A Finder role set has no URL key yet, so it stays when
// the URL keeps the Systems family it was applied to and names no role of
// its own (ruling R18): a Back that changes nothing there must not widen
// the list the Finder chose. Restoring another collection leaves it alone,
// as a strip switch does.
function resetScopeControls(scope, params) {
  const keepFinderRoles = (params.get("family") || "") === $("#family-filter").value && !params.get("role");
  ensureSortOptions(scope);
  delete sortValue[scope];
  delete layoutValue[scope];
  for (const [key, selector] of Object.entries(SCOPE_CONTROLS[scope] || {})) {
    const control = $(selector);
    const fallback = AppCore.SCOPE_URL_PARAMS[scope][key] ?? "";
    if (control.type === "checkbox") control.checked = fallback === "1";
    else control.value = fallback;
  }
  state.page[scope] = 1;
  delete sortBeforeQuery[scope];
  sortChosenDuringQuery[scope] = false;
  if (scope === "systems" && !keepFinderRoles) {
    state.directoryRoles = null;
    state.directoryRolesLabel = null;
  }
  if (scope === "systems") populateRoleFilter();
  // With the query empty this disables Best match again, so the URL's sort is
  // judged as boot judges it: "match" is never a sort the reader chose.
  syncMatchSort(scope);
}

// One restore for boot and for every popstate. The URL decides, in order:
// the view; the scope, where a comparison or a record names its collection
// before `collection` does (scopeFromURL); that scope's controls, reset
// first; the comparison; the front door or results; the record. The scope
// writer is quiet until the end, so a half-restored state never reaches the
// address bar, and nothing here pushes.
function restoreFromURL({ boot = false } = {}) {
  const url = new URL(window.location.href);
  absorbElementParams(url);
  const params = url.searchParams;
  const rawView = params.get("view");
  let view = rawView === null ? "directory" : AppCore.parseViewId(rawView);
  if (!view) {
    // A legacy sibling-view URL lands on its unified collection; any other
    // unknown view is dropped.
    const alias = AppCore.parseViewAlias(rawView);
    params.delete("view");
    if (alias) params.set("collection", alias);
    writeURL(url);
    view = "directory";
  }
  const scope = AppCore.scopeFromURL(params);
  let restored = {};
  let comparisonRestored;
  let onDoor;
  // A restore that throws still hands the URL back to the page.
  try {
    state.urlReady = false;
    if (scope) {
      resetScopeControls(scope, params);
      restored = restoreScopeFromURL(scope);
      // Beside a query, the URL names every sort but Best match (scopeURLParams,
      // rulings R-P1-2 and R-P1-2b). So a link with a query and no sort lists by
      // match, and a sort it names is one the reader chose, which typing keeps.
      // A sort the scope cannot take was removed on restore, so it counts as none.
      // It is marked before the collection switch below, whose syncMatchSort
      // would otherwise replace it with Best match.
      if (restored.q?.trim() && restored.sort !== undefined) sortChosenDuringQuery[scope] = true;
    }
    comparisonRestored = restoreComparisonFromURL();
    if (!comparisonRestored && state.comparison.ids.length) clearComparison({ updateURL: false });
    onDoor = view === "directory" && AppCore.directoryStageFromURL(params) === "door";
    if (onDoor) showFrontDoor({ updateURL: false });
    else if (scope && !comparisonRestored) setDirectoryCollection(scope, { updateURL: false, preserveControls: true });
    activateView(view);
    restoreFinderFromURL(params, { reveal: boot });
    // The one restored query, or its absence, reaches every collection's
    // sort, so a sort chosen during a query the URL no longer holds ends too.
    if (scope) syncMatchSorts();
    // The record is read from the URL as it arrived; an open dialog names it
    // already, so showRecordDialog writes nothing and nothing pushes.
    const reference = AppCore.parseRecordReference(params.get("record"));
    if (!reference || !openRecord(reference.kind, reference.id)) {
      const backToTopic = view === "explore" && url.hash && $("#record-dialog").open;
      closeRecordDialogs();
      // On Back, the browser follows a shared fragment after popstate, even
      // when the dialog has already returned focus to a row far below it.
      if (backToTopic && $("#explore").contains(document.activeElement)) {
        const control = document.activeElement;
        const top = window.scrollY;
        const isCurrent = beginExploreScroll(url.hash);
        requestAnimationFrame(() => {
          if (!isCurrent()) return;
          window.scrollTo({ top, behavior: "instant" });
          control.focus({ preventScroll: true });
        });
      }
      // A record the page cannot show leaves the URL, as any value a control
      // cannot take does.
      const current = new URL(window.location.href);
      current.searchParams.delete("record");
      writeURL(current);
    }
  } finally {
    state.urlReady = true;
  }
  writeDirectoryURL();
  writeScopeURL();
  if (restored.q) {
    loadRestoredSearch(scope, restored.page);
  }
  // A shared comparison link opens its table; Back to a comparison restores
  // only the selection. It opens last, since its loading notice lives in the
  // tray, which the view switch above repaints.
  if (boot && comparisonRestored) openComparison();
  settledSearch = window.location.search;
}

// The share link is the record's static preview page, which carries its own
// title, description, and card metadata; the address bar stays on the app URL.
async function copyRecordLink(button) {
  const status = button.parentElement.querySelector("[data-record-link-status]");
  const dialog = button.closest("dialog");
  const url = new URL(AppCore.shareRecordPath(dialog.dataset.recordKind, dialog.dataset.recordId), window.location.href).href;
  try {
    await navigator.clipboard.writeText(url);
    status.textContent = "Share link copied.";
  } catch {
    status.textContent = `Share link: ${url}`;
  }
}

// Only numeric scores get a scale. Unknown dimensions use the same dash as
// other missing details, never a zero-length score.
const scoreCell = value => Number.isFinite(value) ? { score: value } : null;
// The same for a list a detail file carries: absent and empty both become "—",
// so a degraded table reads consistently rather than mixing blanks and dashes.
const listCell = values => values?.length ? values : null;
const comparisonLicenses = item => listCell(item.licenses.map(value => `${value} — ${licenseName(value)}`));

function trustComparisonCell(service, name) {
  // Detail not loaded yet (or never arrived) is unknown, not "not examined" —
  // comparisonCell renders null as "—" so a failed fetch reads as missing data
  // rather than a false claim that the service was reviewed and found clean.
  if (!inferenceDetailLoaded(service)) return null;
  const item = service.trust?.properties?.[name];
  if (!item) return "not examined";
  return { text: trustStatusName(item.status), title: `${item.note} (${item.verified_at})` };
}

// Preserve the hover note and let touch and keyboard users read it in place.
// Stacked text repeats the choice visually. Its accessible name already comes
// from the column header, and the extra label never enters the difference test.
function comparisonCell(value, record, narrative, kind) {
  const attrs = `role="cell" data-choice="${escapeHTML(record.name)}"`;
  if (narrative) {
    const name = `<strong class="comparison-choice" aria-hidden="true">${cardMark(record, kind)}${escapeHTML(record.name)}</strong>`;
    return `<td ${attrs}>${name}${Array.isArray(value) ? detailList(value) : detailText(value)}</td>`;
  }
  if (value?.score != null) {
    return `<td ${attrs} class="comparison-score"><span class="comparison-number">${escapeHTML(value.score)}<small> / 10</small></span><span class="comparison-bar" aria-hidden="true" style="--score: ${value.score * 10}%"></span></td>`;
  }
  if (value && typeof value === "object") {
    return `<td ${attrs} title="${escapeHTML(value.title)}"><button type="button" class="trust-note" aria-expanded="false">${escapeHTML(value.text)}</button><span></span></td>`;
  }
  return `<td ${attrs}>${escapeHTML(value ?? "—")}</td>`;
}

function comparisonDimensions(profile, records) {
  return profile.dimensions.map(({ id, weight }) => [
    label(id), records.map(item => scoreCell(item.score[id])), { weight },
  ]);
}

function comparisonRow([name, values, { weight, narrative } = {}], records, kind, rowIndex) {
  // Trust notes include their dated evidence. Equal statuses with different
  // notes must still let the reader examine each operator's documentation.
  const same = new Set(values.map(value => JSON.stringify(value))).size === 1;
  // Keep every cell in the accessible table. On narrow screens, share a
  // repeated fact visually, never a trust control or the opening product list.
  const shared = same && rowIndex > 0 && records.length > 2 && !narrative && !values[0]?.title
    ? ` data-shared="All ${records.length}"` : "";
  const heading = weight == null ? escapeHTML(name)
    : `<span class="comparison-factor">${escapeHTML(name)} <small><span>· </span>${Math.round(weight * 100)}%</small></span>`;
  const cells = values.map((value, index) => comparisonCell(value, records[index], narrative, kind)).join("");
  const classes = [same && "same-factor", narrative && "comparison-detail"].filter(Boolean).join(" ");
  return `<tr role="row" class="${classes}"${shared}><th scope="row" role="rowheader">${heading}</th>${cells}</tr>`;
}

function comparisonTable(records, rows, kind, eyebrow, note) {
  // Explicit roles retain table semantics when phone rows use a CSS grid.
  return `<div class="comparison-intro">
    <div class="comparison-heading"><p class="eyebrow">${escapeHTML(eyebrow)}</p><p>${escapeHTML(note)}</p></div>
    <div class="comparison-mode" role="radiogroup" aria-label="Comparison rows">
      <label><input type="radio" name="comparison-mode" checked>All factors</label>
      <label><input type="radio" name="comparison-mode" id="differences-only">Differences only</label>
    </div>
  </div>
    <div class="comparison-table-wrap"><table class="comparison-table${records.length > 2 ? " comparison-many" : ""}" role="table" aria-labelledby="comparison-title">
    <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Decision factor</th>${records.map(record => `<th scope="col" role="columnheader"><strong>${cardMark(record, kind)}${escapeHTML(record.name)}</strong></th>`).join("")}</tr></thead>
    <tbody role="rowgroup">${rows.map((row, index) => comparisonRow(row, records, kind, index)).join("")}</tbody>
  </table><p class="comparison-empty" role="status">No differences in these factors.</p></div>`;
}

// Every row below a comparison's overall score reads a detail field, and a
// half-filled table is worse than a moment's wait, so a comparison opens whole.
// A selection is waited on at most once, tracked here: a detail file that never
// arrives then costs one beat and a table built from what landed. Without that,
// loadDetail's catch — which clears its request so the next reader retries —
// would turn the re-entry below into an unbounded fetch loop.
const comparisonDetailAwaited = new Set();

// Because the comparison opens whole, pressing Compare can be followed by
// nothing at all on a slow connection — the dialog is waiting on the fetch
// above. The tray's own polite live region says so, and stops saying it the
// moment the wait ends; it is cleared only while it still carries this line,
// so a "four is the maximum" written meanwhile survives.
const COMPARISON_PENDING = "Loading the full details for this comparison.";
const showComparisonPending = () => { const status = $("#comparison-status"); if (status) status.textContent = COMPARISON_PENDING; };
const clearComparisonPending = () => {
  const status = $("#comparison-status");
  if (status && status.textContent === COMPARISON_PENDING) status.textContent = "";
};

function openComparison() {
  const records = comparisonRecords();
  if (records.length < 2) return;
  const selection = `${state.comparison.kind}:${state.comparison.ids.join(",")}`;
  if (!comparisonDetailAwaited.has(selection)) {
    // The selection is capped at four, so this is at most four small fetches.
    const pending = records.map(record => loadDetail(state.comparison.kind, record)).filter(Boolean);
    if (pending.length) {
      showComparisonPending();
      Promise.all(pending).then(() => {
        comparisonDetailAwaited.add(selection);
        clearComparisonPending();
        if (comparisonRecords().length === records.length) openComparison();
      });
      return;
    }
    comparisonDetailAwaited.add(selection);
  }
  clearComparisonPending();
  showComparison(records, state.comparison.kind, location.href);
}

function showComparison(records, kind, link) {
  const narrative = (name, read) => [name, records.map(read), { narrative: true }];
  let profile;
  let rows;
  let eyebrow;
  let note;
  if (kind === "system") {
    profile = state.taxonomy.score_profiles.find(item => item.id === records[0].score_profile);
    eyebrow = `${familyName(records[0].system_family)} · ${profile.name}`;
    note = "Scores and weights are comparable only inside this system family. They are editorial judgments—not workload benchmarks.";
    rows = [
      ["Overall score", records.map(item => scoreCell(item.score.overall))],
      ["Source model", records.map(item => sourceModelName(item.source_model))],
      ["Local-first", records.map(item => item.local_first ? "Yes" : "No")],
      ["Primary role", records.map(item => roleName(item.primary_role))],
      ...comparisonDimensions(profile, records),
      narrative("Licenses / terms", comparisonLicenses),
      ["Deployment", records.map(item => item.deployment.map(value => taxonomyName("deployment_modes", value)).join(" · "))],
      ["Architecture", records.map(item => item.architectures.map(architectureName).join(" · "))],
      narrative("Strengths", item => listCell(item.strengths)),
      narrative("Watchouts", item => listCell(item.weaknesses)),
      ["Editorially verified", records.map(item => item.verified_at)],
    ];
  } else if (kind === "model") {
    profile = state.taxonomy.model_score_profile;
    eyebrow = profile.name;
    note = "This comparison covers model access, distribution, and deployability. Artifact licensing does not assess training code or training data openness. It excludes output quality, benchmarks, parameter count, current price, latency, and throughput.";
    rows = [
      ["Overall score", records.map(item => scoreCell(item.score.overall))],
      ["Developer", records.map(item => item.developer)],
      ["Model type", records.map(item => taxonomyName("model_types", item.model_type))],
      ...comparisonDimensions(profile, records),
      ["Distribution", records.map(item => traitNames("model_distribution_modes", item.distribution_modes) || null)],
      ["Input modalities", records.map(item => traitNames("model_modalities", item.source_metadata?.modalities?.input) || null)],
      ["Output modalities", records.map(item => traitNames("model_modalities", item.source_metadata?.modalities?.output) || null)],
      // Boot carries only card metadata, so `limits` is absent until detail
      // lands: that is unknown ("—"), not a reported absence.
      ["Context limit", records.map(item => {
        const limits = item.source_metadata?.limits;
        if (!limits) return null;
        return limits.context == null ? "Not reported" : Intl.NumberFormat("en").format(limits.context);
      })],
      narrative("Artifact licensing", item => footerFacts(modelLicenseName(item.source_model), declaredLicenseLabel(item))),
      narrative("Licenses", comparisonLicenses),
      narrative("Strengths", item => listCell(item.strengths)),
      narrative("Tradeoffs", item => listCell(item.tradeoffs)),
      ["Editorially verified", records.map(item => item.verified_at)],
    ];
  } else if (kind === "runtime") {
    profile = state.taxonomy.local_runtime_score_profile;
    eyebrow = profile.name;
    note = "This comparison covers documented execution capability on hardware you operate. It excludes model quality, throughput, latency, benchmark rank, and hardware cost.";
    rows = [
      ["Overall score", records.map(item => scoreCell(item.score.overall))],
      ["Maintainer", records.map(item => item.maintainer)],
      ["Runtime type", records.map(item => taxonomyName("local_runtime_types", item.runtime_type))],
      ...comparisonDimensions(profile, records),
      ["Accelerators", records.map(item => item.accelerators.map(value => taxonomyName("runtime_accelerators", value)).join(" · "))],
      ["Model formats", records.map(item => item.model_formats.map(value => taxonomyName("runtime_model_formats", value)).join(" · "))],
      ["Serving", records.map(item => item.serving_modes.map(value => taxonomyName("runtime_serving_modes", value)).join(" · "))],
      ["API styles", records.map(item => item.api_styles.map(value => taxonomyName("inference_api_styles", value)).join(" · "))],
      ["Deployment", records.map(item => item.deployment_surfaces.map(value => taxonomyName("runtime_deployment_surfaces", value)).join(" · "))],
      ["Source model", records.map(item => sourceModelName(item.source_model))],
      narrative("Licenses", comparisonLicenses),
      narrative("Hardware requirements", item => item.hardware_requirements),
      narrative("Model management", item => item.model_management),
      narrative("Strengths", item => listCell(item.strengths)),
      narrative("Tradeoffs", item => listCell(item.tradeoffs)),
      ["Editorially verified", records.map(item => item.verified_at)],
    ];
  } else {
    profile = state.taxonomy.inference_service_score_profile;
    eyebrow = profile.name;
    note = "This comparison covers operational service characteristics. It excludes model quality, current price, and transient latency or throughput. Trust rows record whether the operator documents a property; they are unscored and never ranked.";
    rows = [
      ["Overall score", records.map(item => scoreCell(item.score.overall))],
      ["Operator", records.map(item => item.operator)],
      ["Service type", records.map(item => taxonomyName("inference_service_types", item.service_type))],
      ...comparisonDimensions(profile, records),
      ["Delivery", records.map(item => item.delivery_modes.map(value => taxonomyName("inference_delivery_modes", value)).join(" · "))],
      ["Model sources", records.map(item => item.model_sources.map(value => taxonomyName("inference_model_sources", value)).join(" · "))],
      ["API styles", records.map(item => item.api_styles.map(value => taxonomyName("inference_api_styles", value)).join(" · "))],
      narrative("Regional controls", item => item.regional_controls),
      narrative("Retention controls", item => item.retention_controls),
      narrative("Routing", item => item.routing),
      narrative("Customization", item => item.customization),
      ...TRUST_PROPERTY_ORDER.map(name => [
        `${TRUST_PROPERTY_LABELS[name]} · trust record, unscored`,
        records.map(item => trustComparisonCell(item, name)),
      ]),
      narrative("Strengths", item => listCell(item.strengths)),
      narrative("Tradeoffs", item => listCell(item.tradeoffs)),
      ["Editorially verified", records.map(item => item.verified_at)],
    ];
  }
  $("#comparison-title").textContent = `Compare ${records.length} choices`;
  $("#comparison-copy-link").dataset.link = link;
  $("#comparison-copy-status").textContent = "";
  const body = $("#comparison-dialog-content .dialog-body");
  body.innerHTML = comparisonTable(records, rows, kind, eyebrow, note);
  $("#comparison-dialog").showModal();
  body.scrollTop = 0;
}

// The directory is the default view, so it stays out of the URL; every other
// view names itself so the address bar is the shareable state, as it already is
// for a collection, a comparison, and a record.
function writeViewURL(id) {
  const url = new URL(window.location.href);
  if (id !== "directory") { url.searchParams.delete("element"); url.searchParams.delete("elementRecord"); }
  if (id !== "explore") Object.keys(RUNTIME_MATRIX_CONTROLS).forEach(key => url.searchParams.delete(key));
  if (id === "directory") url.searchParams.delete("view");
  else url.searchParams.set("view", id);
  writeURL(url);
}

// Keep the same file links on phones and desktop. CSS shows both formats
// side by side when there's room, retaining the phone choice on resize.
function initDownloads() {
  // Leave the index out of the landing page DOM until the first visit.
  const files = $("#download-files");
  files.replaceWith(files.content);
  const buttons = $$(".download-formats button");
  const sections = buttons.map(button => document.getElementById(button.getAttribute("aria-controls")));
  function selectFormat(selected) {
    buttons.forEach((button, index) => {
      button.setAttribute("aria-pressed", String(button === selected));
      sections[index].classList.toggle("inactive-format", button !== selected);
    });
  }
  buttons.forEach((button, index) => {
    const section = sections[index];
    const count = $$(".export-link, .endpoint-link", section).length;
    button.append(` · ${count}`);
    const total = document.createElement("small");
    total.textContent = `${count} files`;
    $("h2", section).append(total);
    button.addEventListener("click", () => selectFormat(button));
  });
  selectFormat(buttons[0]);
  $("#reuse-jump").addEventListener("click", () => {
    $("#api-reuse").focus({ preventScroll: true });
    $("#api-reuse").scrollIntoView({ block: "start" });
  });
}

// A switch hides whatever was pressed inside the old view, so focus would fall
// to the page. When focus is leaving another view, it lands on the new view's
// heading instead, or on `focusTarget`, without scrolling. Boot, the header's
// tabs, and dialogs all sit outside every view, so they keep their focus.
const renderedViews = new Set();
function activateView(id, { focusTarget } = {}) {
  if (deferScope(id, () => activateView(id, { focusTarget }))) return;
  if (!renderedViews.has(id)) {
    if (id === "taxonomy") renderTaxonomy();
    if (id === "finder") { loadMarks(); renderFinder(); }
    if (id === "explore") initExplore();
    if (id === "api") initDownloads();
    renderedViews.add(id);
  }
  // Read before anything repaints: a repaint can detach the focused element.
  const leaving = document.activeElement?.closest?.(".view");
  const withinExplore = id === "explore" && $("#explore").classList.contains("is-active");
  const alias = AppCore.parseViewAlias ? AppCore.parseViewAlias(id) : null;
  if (alias) {
    setDirectoryCollection(alias, { updateURL: false });
    id = "directory";
  }
  const comparisonFitsView = (id === "directory" && (
    (state.directoryCollection === "systems" && state.comparison.kind === "system")
    || (state.directoryCollection === "inference" && state.comparison.kind === "inference")
    || (state.directoryCollection === "runtimes" && state.comparison.kind === "runtime")
    || (state.directoryCollection === "models" && state.comparison.kind === "model")
  ));
  if (COMPARISON_VIEWS.includes(id) && state.comparison.ids.length && !comparisonFitsView) {
    clearComparison();
  }
  $$(".tab[data-tab], [data-browse-roles]").forEach(item => {
    const active = item.dataset.tab === id;
    item.classList.toggle("is-active", active);
    if (active) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  });
  const docsButton = $(".docs-button");
  const docsActive = id === "taxonomy" || id === "api" || id === "explore";
  if (docsButton) {
    docsButton.classList.toggle("is-active", docsActive);
    if (docsActive) docsButton.setAttribute("aria-current", "page");
    else docsButton.removeAttribute("aria-current");
  }
  $$('[data-open-view]').forEach(item => {
    const active = item.dataset.openView === id;
    if (active) item.setAttribute("aria-current", "true");
    else item.removeAttribute("aria-current");
  });
  $$(".view").forEach(view => view.classList.toggle("is-active", view.id === id));
  // A strip rendered while its view was hidden measured no height, so the
  // sticky clearance, which places the results bar, is taken again here.
  syncStickyClearance();
  syncMobileNavigation();
  if (id === "explore") {
    restoreRuntimeMatrix();
    syncDeploymentScroll();
  } else if ($("#deployment-sheet")?.open) {
    $("#deployment-sheet button").click();
  }
  if (leaving && leaving.id !== id) {
    const heading = focusTarget || document.getElementById(document.getElementById(id)?.getAttribute("aria-labelledby"));
    heading?.focus({ preventScroll: true });
  }
  // The view is active now, so the tray shows here only in COMPARISON_VIEWS.
  renderComparisonControls();
  syncBadgeLegend();
  writeViewURL(id);
  writeScopeURL();
  // Restoring a dialog within Explore leaves the underlying table in place.
  if (id === "explore" && !state.urlReady && (withinExplore || restoreExploreFragment())) return;
  window.scrollTo({ top: 0 });
}

// Which collections a search box can widen, and so which indexes its focus
// is worth fetching.
const SEARCH_SCOPES = { "#results-search": CATALOG_INDEXES, "#door-search": CATALOG_INDEXES };


// Mobile navigation uses existing views and search state; no parallel catalog.
function syncMobileNavigation() {
  const view = $(".view.is-active")?.id;
  const active = view === "directory"
    ? (state.directoryStage === "door" ? "home" : state.directoryCollection === "all" ? "search" : "")
    : view === "finder" || view === "explore" ? view : "more";
  $$("[data-mobile-nav]").forEach(button => {
    if (button.dataset.mobileNav === active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
}

// Puts the results search under the sticky header and strip, then focuses it.
function focusResultsSearch() {
  const bar = $("#results-bar");
  const stuck = getComputedStyle(bar).position === "sticky" ? bar.getBoundingClientRect().height : 0;
  const top = bar.getBoundingClientRect().top + window.scrollY - (stickyHeight() - stuck);
  window.scrollTo({ top: Math.max(0, top), behavior: "instant" });
  $("#results-search").focus({ preventScroll: true });
}

function openMobileSearch() {
  if (state.directoryStage === "door" && missing(["all"]).length && !partial && !widening) {
    if (!$("#directory").classList.contains("is-active")) {
      try { window.history.pushState(null, "", location.href); } catch {}
      activateView("directory");
    }
    home.beginAll(true);
    if (deferScope("all", openMobileSearch)) return;
  }
  const onDirectory = $("#directory").classList.contains("is-active");
  if (onDirectory && state.directoryStage === "results") {
    focusResultsSearch();
    return;
  }
  if (!onDirectory && state.directoryStage !== "door") {
    try { window.history.pushState(null, "", window.location.href); } catch {}
  }
  openCollection("all");
  activateView("directory");
  $("#results-search").focus();
}

function initMobileNavigation() {
  const more = $("#mobile-more");
  const tools = $(".header-tools");
  function syncLayout() {
    const focused = document.activeElement;
    const toolsFocused = tools.contains(focused);
    const moreFocused = more.contains(focused);
    if (more.open) more.close();
    (mobileLayout.matches ? $("#mobile-tools") : $(".site-header")).append(tools);
    syncStickyClearance();
    if (toolsFocused && !mobileLayout.matches) focused.focus();
    else if (moreFocused && !mobileLayout.matches) $(".docs-button").focus();
    else if (toolsFocused && mobileLayout.matches) $('[data-mobile-nav="more"]').focus();
  }
  syncLayout();
  // The bar wraps differently either side of 1000 px, so the sticky
  // clearances are measured again there.
  compactResults.addEventListener("change", syncStickyClearance);
  mobileLayout.addEventListener("change", () => {
    syncLayout();
    syncLayoutButtons();
    if (renderedViews.has("finder")) renderFinderStatus();
    if (state.directoryStage === "results") RESULT_VIEWS[state.directoryCollection]?.render();
  });
  $("#mobile-nav").addEventListener("click", event => {
    const button = event.target.closest("[data-mobile-nav]");
    if (!button) return;
    const target = button.dataset.mobileNav;
    if (target === "more") { more.showModal(); return; }
    if (target === "search") { openMobileSearch(); return; }
    // A destination switch gets its own history entry, just like catalog links.
    try { window.history.pushState(null, "", window.location.href); } catch {}
    if (target === "home") {
      activateView("directory");
      showFrontDoor();
    } else activateView(target);
    document.getElementById($(".view.is-active").getAttribute("aria-labelledby"))?.focus({ preventScroll: true });
  });
  $("#mobile-more-close").addEventListener("click", () => more.close());
  more.addEventListener("click", event => {
    if (event.target === more) more.close();
    const button = event.target.closest("[data-mobile-view]");
    if (!button) return;
    more.close();
    try { window.history.pushState(null, "", window.location.href); } catch {}
    activateView(button.dataset.mobileView);
    document.getElementById($(".view.is-active").getAttribute("aria-labelledby"))?.focus({ preventScroll: true });
  });
}

function bindEvents() {
  // A cached destination also supersedes a slow earlier request.
  document.addEventListener("click", event => {
    if (home.startingAll() && event.target.closest('[data-mobile-nav="search"]')) {
      event.stopPropagation();
      $("#results-search").focus();
      return;
    }
    if (event.target.closest("[data-tab], [data-browse-roles], [data-mobile-nav], [data-open-view], [data-open-tab], [data-open-collection], [data-open-stage], [data-element], [data-door-goal], .brand-link, .card-open")) cancelPendingRoute();
  }, true);
  syncStickyClearance();
  window.addEventListener("resize", syncStickyClearance);
  // The summary and toolbar can wrap. The grid changes when a table
  // replaces the cards, or when its headings resize.
  const stickyRows = new ResizeObserver(() => syncStickyClearance());
  ["#scope-strip", "#results-bar", ".result-summary", ".collection-panel .project-grid", ".explore-sections"].forEach(selector => stickyRows.observe($(selector)));
  initScopePickers();
  $("#model-method-toggle").addEventListener("click", event => {
    const button = event.currentTarget;
    button.setAttribute("aria-expanded", String(button.getAttribute("aria-expanded") === "false"));
  });
  $("#scope-info").addEventListener("click", event => {
    const button = event.currentTarget;
    const expand = button.getAttribute("aria-expanded") === "false";
    button.setAttribute("aria-expanded", String(expand));
    if (expand) $("#scope-notes").scrollIntoView({ block: "nearest" });
  });
  const bottomOverlays = new ResizeObserver(syncBottomClearance);
  BOTTOM_OVERLAYS.forEach(selector => bottomOverlays.observe($(selector)));
  window.addEventListener("resize", syncBottomClearance);
  $("#sort-filter").addEventListener("input", () => {
    const scope = state.directoryCollection;
    if (isSearching()) sortChosenDuringQuery[scope] = true;
    sortValue[scope] = $("#sort-filter").value;
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target.closest?.("input, textarea, select, [contenteditable]")) return;
    // A modal dialog makes the search box inert, so the key would only be
    // swallowed; leave it to the browser.
    if (document.querySelector("dialog[open]")) return;
    const onDoor = $("#directory").classList.contains("is-active") && state.directoryStage === "door";
    const selector = onDoor ? "#door-search" : SCOPE_CONTROLS[activeScope()]?.q;
    if (!selector) return;
    event.preventDefault();
    if (onDoor && mobileLayout.matches) { openMobileSearch(); return; }
    $(selector).focus();
  });
  // The Docs menu button carries .tab styling but no data-tab, so the primary
  // tabs bind on [data-tab] and the menu wires separately below.
  $$(".tab[data-tab]").forEach(button => button.addEventListener("click", () => {
    activateView(button.dataset.tab);
    if (button.dataset.tab === "directory") showFrontDoor();
  }));
  $("[data-browse-roles]").addEventListener("click", () => {
    activateView("directory");
    showFrontDoor();
    $("#stage-elements-tab").click();
  });
  $$('[data-open-tab]').forEach(button => button.addEventListener("click", () => activateView(button.dataset.openTab)));
  $$('[data-open-view]').forEach(button => button.addEventListener("click", () => { closeDocsMenu(); activateView(button.dataset.openView); }));

  initMobileNavigation();
  // The brand mark links home. A plain left click stays in the single-page
  // app on the directory landing view; modified clicks and new tabs follow
  // the href to the site root.
  const brandLink = $(".brand-link");
  if (brandLink) brandLink.addEventListener("click", event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    activateView("directory");
    showFrontDoor();
  });
  // Warm only the current collection on focus. A query searches every scope.
  for (const [selector, collections] of Object.entries(SEARCH_SCOPES)) {
    const input = $(selector);
    const loadIndexes = () => {
      const focused = state.directoryCollection;
      for (const collection of collections) {
        if (collection === focused || searchIndexFailed.has(collection)
            || (collection === "models" && searchIndexes.models && !descriptionRequest)) {
          fetchSearchIndex(collection, { retry: true });
        }
      }
    };
    input.addEventListener("focus", loadIndexes);
    // Boot data can take longer to parse as catalogs grow. If someone focuses
    // a search field before bootstrap binds events, honor that existing focus
    // instead of waiting for a second focus cycle.
    if (document.activeElement === input) loadIndexes();
  }
  $("#results-search").addEventListener("input", onQueryInput);
  initBadgeTooltip();
  initBadgeLegend();
  // The front door's search hands its text to the results search and lands in
  // results, so the first character is the search; the caret follows.
  $("#front-door").addEventListener("click", event => {
    const stage = event.target.closest("[data-open-stage]");
    if (stage) openNewest(stage.dataset.openStage);
  });
  $("#element-groups").addEventListener("click", event => {
    const button = event.target.closest("[data-element]");
    if (button && !button.disabled) openRole(button.dataset.element);
  });
  $("#door-submit").addEventListener("click", () => {
    if ($("#door-search").value) $("#door-search").dispatchEvent(new Event("input"));
    else openMobileSearch();
  });
  $("#door-search").addEventListener("input", event => {
    const value = event.target.value;
    if (!value) return;
    if (deferScope("all", () => $("#door-search").dispatchEvent(new Event("input")))) return;
    event.target.value = "";
    state.page.all = 1;
    const target = $("#results-search");
    target.value = value;
    openCollection("all");
    target.dispatchEvent(new Event("input", { bubbles: true }));
    target.focus({ preventScroll: true });
    target.setSelectionRange(value.length, value.length);
  });
  document.addEventListener("click", event => {
    const family = event.target.closest("[data-family-entry]");
    if (family) {
      jumpToDirectoryFamily(family.dataset.familyEntry);
      return;
    }
    const category = event.target.closest("[data-facet-key]");
    if (category) {
      openCollection(category.dataset.openCollection, { facet: { key: category.dataset.facetKey, value: category.dataset.facetValue } });
      return;
    }
    const entry = event.target.closest("[data-open-collection]");
    if (entry) {
      openCollection(entry.dataset.openCollection);
      return;
    }
    const job = event.target.closest("[data-door-goal]");
    if (job) openFinderAt(job.dataset.doorDirection, job.dataset.doorGoal);
  });
  $("#family-filter").addEventListener("input", () => {
    clearComparison();
    state.directoryRoles = null;
    state.directoryRolesLabel = null;
    $("#role-filter").value = "";
    populateRoleFilter();
    updateScoreSortAvailability();
    state.page.systems = 1;
    renderProjects();
    syncBadgeLegend();
    renderScopeStrip();
  });
  $("#role-filter").addEventListener("input", () => { state.directoryRoles = null; state.directoryRolesLabel = null; state.page.systems = 1; renderProjects(); });
  ["#source-model-filter", "#license-filter", "#agent-filter", "#architecture-filter", "#deployment-filter", "#agent-interface-filter", "#capability-filter", "#retrieval-filter", "#status-filter", "#local-filter", "#system-lab-filter"].forEach(selector => $(selector).addEventListener("input", () => { state.page.systems = 1; renderProjects(); }));
  ["#specification-type-filter", "#specification-scope-filter", "#specification-status-filter", "#specification-license-filter", "#specification-lab-filter"].forEach(selector => $(selector).addEventListener("input", () => { state.page.specifications = 1; renderSpecifications(); }));
  ["#inference-type-filter", "#inference-delivery-filter", "#inference-model-source-filter", "#inference-api-filter", "#inference-lab-filter"].forEach(selector => $(selector).addEventListener("input", () => { state.page.inference = 1; renderInferenceServices(); }));
  ["#runtime-type-filter", "#runtime-accelerator-filter", "#runtime-format-filter", "#runtime-api-filter", "#runtime-lab-filter"].forEach(selector => $(selector).addEventListener("input", () => { state.page.runtimes = 1; renderLocalRuntimes(); }));
  ["#model-type-filter", "#model-distribution-filter", "#model-modality-filter", "#model-source-filter", "#model-license-filter", "#model-lab-filter", "#reviewed-filter"].forEach(selector => $(selector).addEventListener("input", () => { state.page.models = 1; renderModels(); }));
  ["#lab-type-filter", "#lab-country-filter", "#lab-distribution-filter"].forEach(selector => $(selector).addEventListener("input", () => { state.page.labs = 1; renderLabs(); }));
  ["#pack-type-filter", "#pack-host-filter", "#pack-install-filter", "#pack-license-filter"].forEach(selector => $(selector).addEventListener("input", () => { state.page.packs = 1; renderPacks(); }));
  ["#robot-form-factor-filter", "#robot-ai-basis-filter", "#robot-availability-filter", "#robot-status-filter"].forEach(selector => $(selector).addEventListener("input", () => { state.page.robots = 1; renderCollection("robots"); }));
  $("#sort-filter").addEventListener("input", () => {
    const scope = state.directoryCollection;
    state.page[scope] = 1;
    RESULT_VIEWS[scope].render();
  });
  $("#layout-filter").addEventListener("input", () => {
    layoutValue[state.directoryCollection] = $("#layout-filter").value;
    syncLayoutButtons();
    syncResultsHint(state.directoryCollection);
    RESULT_VIEWS[state.directoryCollection].render();
  });
  $$("[data-set-layout]").forEach(button => button.addEventListener("click", () => {
    $("#layout-filter").value = button.dataset.setLayout;
    $("#layout-filter").dispatchEvent(new Event("input", { bubbles: true }));
  }));
  for (const container of $$("#filter-rail, #filter-sheet")) {
    container.addEventListener("change", event => {
      const input = event.target.closest('input[type="radio"]');
      if (input) chooseFilter(input.closest("[data-filter-group]").dataset.filterGroup, input.value);
    });
    container.addEventListener("click", event => {
      const more = event.target.closest("[data-filter-more]");
      if (!more) return;
      const key = more.dataset.filterMore;
      const group = `#${container.id} [data-filter-group="${key}"] input`;
      const shown = new Set($$(group).map(input => input.value));
      expandedGroups.add(`${state.directoryCollection}:${key}`);
      // Update only these options, keeping the sheet's active groups first
      // and preserving open groups and scroll positions in both views.
      for (const prefix of ["rail", "sheet"]) {
        const fieldset = $(`#filter-${prefix} [data-filter-group="${key}"]`);
        if (!fieldset) continue;
        fieldset.replaceChildren(fieldset.querySelector("legend"));
        fieldset.insertAdjacentHTML("beforeend", filterOptionsMarkup(state.directoryCollection, prefix, key));
      }
      syncFilterRail();
      // Focus goes to the first value the group did not show before, so a
      // keyboard reader need not arrow past the eight already read, or to
      // the checked one if every new value lists nothing.
      const inputs = $$(group);
      (inputs.find(input => !shown.has(input.value) && !input.disabled) || inputs.find(input => input.checked))?.focus();
    });
  }
  // A chip and Clear filters each take themselves off the row, so focus
  // lands on the count they changed, as the Finder chip's does.
  $("#filter-chips").addEventListener("click", event => {
    const chip = event.target.closest("[data-chip-key]");
    if (!chip) return;
    chooseFilter(chip.dataset.chipKey, AppCore.SCOPE_URL_PARAMS[state.directoryCollection][chip.dataset.chipKey] ?? "");
    $(RESULT_VIEWS[state.directoryCollection].count).focus();
  });
  clearResults.addEventListener("click", () => {
    const fromEmpty = clearResults.closest(".empty-actions");
    resetCollection(state.directoryCollection);
    (fromEmpty ? $("#results-search") : $(RESULT_VIEWS[state.directoryCollection].count)).focus();
  });
  // An expanded group can start at the very bottom of the rail. Bring its
  // options into view without scrolling the results or hiding the summary.
  $("#filter-rail").addEventListener("toggle", event => {
    if (!event.target.open || !event.target.contains(document.activeElement)) return;
    const rail = event.currentTarget.getBoundingClientRect();
    const group = event.target.getBoundingClientRect();
    const offset = Math.min(group.top - rail.top - 8, group.bottom - rail.bottom + 8);
    if (offset > 0) event.currentTarget.scrollTop += offset;
  }, true);
  // At the footer the rail stops sticking before the collection menu.
  // Bring it back below that menu if Tab would land behind it.
  $("#filter-rail").addEventListener("focusin", event => {
    const nav = $(".scope-caption").getClientRects().length ? $(".scope-caption") : $(".scope-row");
    // Moving the whole rail on pointer focus would shift a visible radio
    // between pointerdown and pointerup as the last page gets shorter.
    const overlap = nav.getBoundingClientRect().bottom + 6 - event.target.getBoundingClientRect().top;
    if (overlap > 0) window.scrollBy({ top: -Math.ceil(overlap), behavior: "instant" });
  });
  // The rail sits before the results, a tab stop per group, so its first
  // stop skips to the result count, which every collection lets take focus.
  $("#skip-to-results").addEventListener("click", () => $(RESULT_VIEWS[state.directoryCollection].count).focus());
  $("#filters-button").addEventListener("click", openFilterSheet);
  $("#more-filters").addEventListener("click", openFilterSheet);
  $("#sheet-clear").addEventListener("click", clearSheetFilters);
  $("#filter-sheet-done").addEventListener("click", () => $("#filter-sheet").close());
  $("#finder-roles-chip").addEventListener("click", () => {
    state.directoryRoles = null;
    state.directoryRolesLabel = null;
    state.page.systems = 1;
    renderProjects();
    renderScopeStrip();
    // The chip removes itself, so keyboard and screen-reader focus would
    // otherwise fall off the page; land it on the count the chip affected.
    $("#result-count").focus();
  });
  $("#finder-content").addEventListener("change", event => {
    if (event.target.id === "finder-rank") chooseFinderPriority(event.target.value);
  });
  $("#finder-content").addEventListener("keydown", event => {
    if (!event.target.matches("[data-finder-priority]")) return;
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const buttons = $$("[data-finder-priority]");
    buttons[(buttons.indexOf(event.target) + step + buttons.length) % buttons.length].click();
  });
  $("#finder-content").addEventListener("click", event => {
    const pick = event.target.closest("[data-finder-pick]");
    if (pick) return selectFinderPick(pick);
    if (event.target.closest("[data-finder-compare]")) return compareFinderResults();
    const disclosure = event.target.closest(".finder-disclosure");
    if (disclosure) return toggleFinderDirection(disclosure);
    const goalButton = event.target.closest("[data-finder-goal]");
    if (goalButton) {
      if (chooseFinderGoal(goalButton.dataset.finderGoal, goalButton.dataset.finderDir)) {
        writeFinderURL({ push: true });
        revealFinderPriorities();
        if (!event.detail) focusFinderPriority();
      }
      return;
    }
    const priorityButton = event.target.closest("[data-finder-priority]");
    if (priorityButton) {
      chooseFinderPriority(priorityButton.dataset.finderPriority);
      return;
    }
    const projectButton = event.target.closest("[data-finder-project]");
    if (projectButton) {
      openProject(projectButton.dataset.finderProject);
      return;
    }
    const inferenceButton = event.target.closest("[data-finder-inference]");
    if (inferenceButton) {
      openInferenceService(inferenceButton.dataset.finderInference);
      return;
    }
    const runtimeButton = event.target.closest("[data-finder-runtime]");
    if (runtimeButton) {
      openLocalRuntime(runtimeButton.dataset.finderRuntime);
      return;
    }
    if (event.target.closest("[data-finder-directory]")) applyFinderToDirectory();
  });
  bindRecordSections();
  $("#record-dialog .dialog-close").addEventListener("click", () => $("#record-dialog").close());
  $("#record-dialog").addEventListener("click", event => { if (event.target === $("#record-dialog")) $("#record-dialog").close(); });
  RECORD_DIALOG_SELECTORS.forEach(selector => $(selector).addEventListener("close", clearRecordURL));
  window.addEventListener("popstate", function restoreHistory() {
    cancelPendingRoute();
    if (window.location.search === settledSearch) return;
    if ($("#finder").classList.contains("is-active")) $("#comparison-dialog").close();
    if (!missing(urlScopes()).length) { installData(); restoreFromURL(); return; }
    prepare(urlScopes(), restoreHistory).then(ok => { if (ok) restoreFromURL(); });
  });
  document.addEventListener("click", event => {
    const button = event.target.closest("[data-copy-record-link]");
    if (button) copyRecordLink(button);
    // Every record dialog links a lab-claimed record to its lab (ADR 041).
    const labLink = event.target.closest("[data-open-lab]");
    if (labLink) {
      labLink.closest("dialog")?.close();
      openLab(labLink.dataset.openLab);
    }
  });
  document.addEventListener("click", event => {
    const suggestion = event.target.closest("[data-suggest-query]");
    if (suggestion) {
      const selector = SCOPE_CONTROLS[activeScope()]?.q;
      if (!selector) return;
      const input = $(selector);
      input.value = suggestion.dataset.suggestQuery;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.focus();
      return;
    }
    // Only the search banner's button, whose value is `direction:id`. A Finder
    // tile carries a bare goal id on `data-finder-goal` and is answered by the
    // Finder's own handler; reading that attribute here as well ran
    // openFinderAt on every tile click, which asks the page for its top.
    const goal = event.target.closest("[data-open-finder-goal]");
    if (goal) {
      const [direction, id] = goal.dataset.openFinderGoal.split(":");
      openFinderAt(direction, id);
      return;
    }
    if (event.target.closest("[data-retry-descriptions]")) {
      loadModelDescriptions();
      return;
    }
    if (event.target.closest("[data-empty-unfilter]")) {
      clearScopeFacets(activeScope());
      return;
    }
    if (event.target.closest("[data-empty-search-all]")) {
      searchAllCollections();
      return;
    }
    const collectionButton = event.target.closest("[data-empty-open-collection]");
    if (collectionButton) {
      openCollection(collectionButton.dataset.emptyOpenCollection);
      $("#results-search").focus();
      return;
    }
    if (event.target.closest("[data-empty-finder]")) activateView("finder");
  });
  initComparisonTray();
  $("#comparison-dialog .dialog-close").addEventListener("click", () => $("#comparison-dialog").close());
  $("#comparison-dialog").addEventListener("click", event => {
    if (event.target === $("#comparison-dialog")) $("#comparison-dialog").close();
    const button = event.target.closest(".trust-note");
    if (button) {
      const expanded = button.getAttribute("aria-expanded") === "true";
      button.setAttribute("aria-expanded", String(!expanded));
      button.nextElementSibling.textContent = expanded ? "" : button.parentElement.title;
    }
  });
  $("#comparison-copy-link").addEventListener("click", async event => {
    const link = event.currentTarget.dataset.link;
    try {
      await navigator.clipboard.writeText(link);
      $("#comparison-copy-status").textContent = "Comparison link copied.";
    } catch {
      if (link === location.href) $("#comparison-copy-status").textContent = "Copy the current browser URL to share this comparison.";
      else $("#comparison-copy-status").innerHTML = `<a href="${escapeHTML(link)}" target="_blank" rel="noreferrer">Open shareable comparison ↗</a>`;
    }
  });
}
