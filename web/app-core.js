(function exposeAppCore(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AppCore = api;
})(typeof globalThis === "undefined" ? this : globalThis, function createAppCore() {
  function directoryDefaults() {
    return {
      term: "",
      family: "",
      role: "",
      roles: [],
      agent: "",
      architecture: "",
      deployment: "",
      agentInterface: "",
      capability: "",
      retrieval: "",
      sourceModel: "",
      license: "",
      status: "active",
      localOnly: false,
      sort: "name",
    };
  }

  function monogramGlyph(name) {
    return (String(name || "").match(/[a-zA-Z0-9]/)?.[0] || "•").toUpperCase();
  }

  // A lab's headquarters country as a flag. The card already prints the country's
  // name in its eyebrow, so the flag repeats what the text says and carries no
  // label of its own. Regional indicator pairs are the flag: they are drawn by the
  // platform's own font rather than by artwork this catalog would have to keep
  // accurate, and a country the taxonomy records but this map does not — and
  // `none_listed`, which is not a country — gets no flag at all. `research_locations`
  // (ADR 052) names the same vocabulary, so one map serves both fields.
  const COUNTRY_FLAGS = {
    ae: "🇦🇪",
    am: "🇦🇲",
    ar: "🇦🇷",
    au: "🇦🇺",
    az: "🇦🇿",
    ba: "🇧🇦",
    bd: "🇧🇩",
    be: "🇧🇪",
    bg: "🇧🇬",
    br: "🇧🇷",
    ca: "🇨🇦",
    ch: "🇨🇭",
    cl: "🇨🇱",
    cn: "🇨🇳",
    cy: "🇨🇾",
    cz: "🇨🇿",
    de: "🇩🇪",
    dk: "🇩🇰",
    ee: "🇪🇪",
    es: "🇪🇸",
    fi: "🇫🇮",
    fr: "🇫🇷",
    gb: "🇬🇧",
    ge: "🇬🇪",
    gh: "🇬🇭",
    gr: "🇬🇷",
    hk: "🇭🇰",
    id: "🇮🇩",
    ie: "🇮🇪",
    il: "🇮🇱",
    in: "🇮🇳",
    ir: "🇮🇷",
    it: "🇮🇹",
    jp: "🇯🇵",
    ke: "🇰🇪",
    kg: "🇰🇬",
    kh: "🇰🇭",
    kr: "🇰🇷",
    kz: "🇰🇿",
    lk: "🇱🇰",
    lt: "🇱🇹",
    lv: "🇱🇻",
    ma: "🇲🇦",
    ml: "🇲🇱",
    mt: "🇲🇹",
    mw: "🇲🇼",
    my: "🇲🇾",
    ng: "🇳🇬",
    no: "🇳🇴",
    np: "🇳🇵",
    pk: "🇵🇰",
    pl: "🇵🇱",
    py: "🇵🇾",
    qa: "🇶🇦",
    ro: "🇷🇴",
    rs: "🇷🇸",
    sa: "🇸🇦",
    se: "🇸🇪",
    sg: "🇸🇬",
    si: "🇸🇮",
    sn: "🇸🇳",
    th: "🇹🇭",
    tr: "🇹🇷",
    tw: "🇹🇼",
    ug: "🇺🇬",
    us: "🇺🇸",
    uz: "🇺🇿",
    vn: "🇻🇳",
    za: "🇿🇦",
  };

  function countryFlag(code) {
    return COUNTRY_FLAGS[String(code || "").toLowerCase()] || "";
  }

  // Search (ADR 040): words, not substrings; results ordered by match, never
  // by score.
  const SEARCH_STOP_WORDS = new Set(["a", "an", "the", "for", "with", "my", "to", "of", "and", "on", "in", "i", "me"]);

  // Lower case with accents dropped; every character other than a letter, a
  // digit, ".", "+", "#", or "-" becomes a space.
  function normalizeSearchText(text) {
    return String(text || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
      .replace(/[^a-z0-9.+#-]+/g, " ").replace(/\s+/g, " ").trim();
  }

  // A text's words. A word joined by ".", "+", "#", or "-" also counts as its
  // parts, so "llama.cpp" is found by "llama" and "self-hosted" by "hosted".
  function searchWords(text) {
    const words = [];
    for (const word of normalizeSearchText(text).split(" ")) {
      if (!word) continue;
      words.push(word);
      if (/[.+#-]/.test(word)) for (const part of word.split(/[.+#-]+/)) if (part) words.push(part);
    }
    return words;
  }

  // Light stemming for query words only: plurals, then -ly, -ing, or -ed when
  // the stem keeps four letters, so "hosted" becomes "host" but "coding" stays.
  function stemQueryWord(word) {
    if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
    let stem = word;
    if (stem.length > 4 && stem.endsWith("s") && !stem.endsWith("ss")) stem = stem.slice(0, -1);
    for (const suffix of ["ly", "ing", "ed"]) {
      if (stem.endsWith(suffix) && stem.length - suffix.length >= 4) return stem.slice(0, -suffix.length);
    }
    return stem;
  }

  // A query or a name as search compares them: a hyphen reads as a space and
  // a period that ends a word is dropped, so "self-hosted" asks what "self
  // hosted" asks and "ollama." what "ollama" asks, while ".net" and
  // "llama.cpp" stay whole.
  function comparableText(text) {
    return normalizeSearchText(text).replace(/-/g, " ").replace(/\.+(?=\s|$)/g, "").replace(/\s+/g, " ").trim();
  }

  // A short reviewed synonym list: a phrase readers type that the catalog's
  // own words never say, mapped to the catalog words that answer it. Every
  // entry is pinned by a real-catalog probe in tests/test_web.js, so an
  // entry that stops matching anything fails the suite rather than rotting.
  // Matching stays word-based (ADR 040): a synonym replaces whole query
  // words, never substrings. Expansions carry no stop words, which the
  // parser would have dropped from a typed query anyway.
  const SEARCH_SYNONYMS = [
    { match: ["note", "taking"], expand: ["notes"] },
    { match: ["chatbot"], expand: ["chat"] },
    { match: ["sso"], expand: ["single", "sign"] },
    { match: ["k8s"], expand: ["kubernetes"] },
  ];

  // Alternate word sequences for a parsed query: each synonym whose match
  // words appear as one contiguous run is tried with that run replaced by
  // its expansion. Callers take the best variant, so a synonym widens a
  // query without adding required words.
  function queryVariants(query) {
    const variants = [];
    for (const synonym of SEARCH_SYNONYMS) {
      const span = synonym.match.length;
      for (let i = 0; i + span <= query.words.length; i += 1) {
        if (synonym.match.every((word, j) => query.words[i + j] === word)) {
          const words = [...query.words.slice(0, i), ...synonym.expand, ...query.words.slice(i + span)];
          const tokens = words.map(stemQueryWord);
          variants.push({ words, tokens, text: tokens.join(" ") });
        }
      }
    }
    return variants;
  }

  // `words` holds each query word as typed, index for index with its stem in
  // `tokens`, because a stem is not always a prefix of its own spelling:
  // "series" stems to "sery".
  function parseSearchQuery(raw) {
    const words = comparableText(raw).split(" ")
      .filter(word => word && !SEARCH_STOP_WORDS.has(word));
    const tokens = words.map(stemQueryWord);
    const query = { raw: String(raw || ""), text: tokens.join(" "), tokens, words };
    query.alternates = queryVariants(query);
    return query;
  }

  // How one query word hits one field's words: 1 for a whole word, 0.8 for a
  // word's start, 0.6 for the inside of a word in a name, otherwise 0. Short
  // words are strict outside names, so "pi" never finds API and "rag" never
  // finds storage, while "gpt" still finds ChatGPT (docs/WEB.md).
  function tokenHit(words, token, inName) {
    if (token.length === 1) return inName && words.some(word => word.startsWith(token)) ? 0.8 : 0;
    if (words.includes(token)) return 1;
    if (words.some(word => word.startsWith(token)) && (inName || token.length >= 4)) return 0.8;
    if (inName && token.length >= 3 && words.some(word => word.includes(token))) return 0.6;
    return 0;
  }

  // One convention for a trait list on a system record: read it through here, never
  // bare and never with an inline `|| []`. A record that omits the field (a boot
  // record, or a future one) then counts as holding no values and ranks low,
  // instead of throwing a TypeError inside filtering or ranking.
  const traitList = (project, field) => project[field] || [];

  // Keep localOnly=1 links valid while exposing false separately from missing.
  function matchesLocalFirst(project, value) {
    if (value === true || value === "1") return project.local_first === true;
    if (value === "0") return project.local_first === false;
    if (value === "unknown") return typeof project.local_first !== "boolean";
    return true;
  }

  // Display notation only: canonical role ids and names remain taxonomy-owned.
  const ELEMENT_SYMBOLS = {
    human_pkm: "Pk", ai_knowledge_app: "Kb", agent_memory_service: "Ms",
    context_graph_engine: "Kg", memory_bridge: "Mb", ambient_capture: "Ac",
    retrieval_infrastructure: "Ri", general_work_agent: "Ga", coding_agent: "Ca",
    research_agent: "Ra", browser_computer_agent: "Bc", data_analysis_agent: "Da",
    stateful_agent_runtime: "Hr", coding_agent_workflow: "Cw", multi_agent_orchestrator: "Mo",
    agent_framework_sdk: "Fw", general_ai_assistant: "As", enterprise_work_assistant: "Ea",
    multi_model_chat_client: "Mc",
  };

  function systemElements(projects, taxonomy) {
    return taxonomy.system_families.map(family => {
      const roles = taxonomy.primary_roles.filter(role => role.family === family.id).map(role => {
        const records = projects.filter(project => project.status === "active"
          && project.system_family === family.id && project.primary_role === role.id)
          .sort((a, b) => a.name.localeCompare(b.name));
        return { ...role, symbol: ELEMENT_SYMBOLS[role.id] || role.name.slice(0, 2), records };
      });
      return { ...family, roles, count: roles.reduce((sum, role) => sum + role.records.length, 0) };
    });
  }

  // A role tile previews the organizations behind its systems, not the systems
  // themselves, so a tile carries company marks and never a monogram
  // placeholder. A lab qualifies by owning one of the role's systems and by
  // having a mark; `markedLabIds` is the page's loaded mark map, because whether
  // a logo exists is a rendering fact rather than a catalog one. Preview
  // precedence is the reviewed `display_order`, then the name (ADR 049).
  function elementLabs(records, index, markedLabIds = null) {
    const owners = new Map();
    for (const record of records) {
      const lab = index && index.bySystem.get(record.id);
      if (lab) owners.set(lab.id, lab);
    }
    return [...owners.values()]
      .filter(lab => !markedLabIds || markedLabIds.has(lab.id))
      .sort((a, b) => (a.display_order - b.display_order) || a.name.localeCompare(b.name));
  }

  function systemDeploymentSummary(projects, taxonomy) {
    const active = projects.filter(project => project.status === "active");
    const groupRows = (field, groups, columns, matches) => {
      const known = new Set(groups.map(group => group.id));
      return [...groups, { id: "", name: "Not classified" }].map(group => {
        const records = active.filter(project => (known.has(project[field]) ? project[field] : "") === group.id);
        return { ...group, count: records.length, cells: columns.map(column => ({
          ...column, count: records.filter(project => matches(project, column.id)).length,
        })) };
      }).filter(row => row.count);
    };
    const deployments = taxonomy.deployment_modes;
    const localStates = [{ id: "1", name: "Yes" }, { id: "0", name: "No" }, { id: "unknown", name: "Not recorded" }];
    return {
      total: active.length,
      excluded: projects.length - active.length,
      deployments,
      localStates,
      families: groupRows("system_family", taxonomy.system_families, deployments,
        (project, id) => traitList(project, "deployment").includes(id)),
      licensing: groupRows("source_model", taxonomy.source_models, localStates, matchesLocalFirst),
      missingDeployment: active.filter(project => !deployments.some(mode => traitList(project, "deployment").includes(mode.id))).length,
    };
  }

  // Trait co-occurrence within system families: local-first, deployment, and
  // provider relationships, pairwise. Provider states are exclusive — a
  // record carries at most one reviewed relationship, and records without
  // one stay visible as Not recorded rather than being inferred into a
  // group. Local-first states are exclusive. Deployment modes overlap: one
  // record counts once per mode it carries, as in the deployment heatmap.
  // Every percentage below divides by the family's active total.
  function systemTraitCooccurrence(projects, taxonomy) {
    const active = projects.filter(project => project.status === "active");
    const knownProviders = new Set(taxonomy.provider_relationships.map(item => item.id));
    const providerStates = [...taxonomy.provider_relationships, { id: "", name: "Not recorded" }];
    const localStates = [{ id: "1", name: "Yes" }, { id: "0", name: "No" }, { id: "unknown", name: "Not recorded" }];
    const memberOf = project => ({ id: project.id, name: project.name });
    const providerOf = project => (knownProviders.has(project.provider_relationship) ? project.provider_relationship : "");
    const cell = records => ({
      count: records.length,
      members: records.map(memberOf).sort((a, b) => a.name.localeCompare(b.name)),
    });
    const families = taxonomy.system_families.map(family => {
      const records = active.filter(project => project.system_family === family.id);
      const byProvider = providerStates.map(state => ({
        ...state, records: records.filter(project => providerOf(project) === state.id),
      })).filter(group => group.records.length);
      const byLocal = localStates.map(state => ({
        ...state, records: records.filter(project => matchesLocalFirst(project, state.id)),
      })).filter(group => group.records.length);
      const localDeployment = byLocal.map(row => ({
        ...row,
        cells: taxonomy.deployment_modes.map(mode => cell(row.records.filter(project => traitList(project, "deployment").includes(mode.id)))),
      }));
      const providerLocal = byProvider.map(row => ({
        ...row,
        cells: localStates.map(state => cell(row.records.filter(project => matchesLocalFirst(project, state.id)))),
      }));
      const providerDeployment = byProvider.map(row => ({
        ...row,
        cells: taxonomy.deployment_modes.map(mode => cell(row.records.filter(project => traitList(project, "deployment").includes(mode.id)))),
      }));
      return {
        ...family,
        count: records.length,
        providers: byProvider.map(group => ({ id: group.id, name: group.name, count: group.records.length })),
        localDeployment,
        providerLocal,
        providerDeployment,
      };
    }).filter(family => family.count);
    return {
      total: active.length,
      excluded: projects.length - active.length,
      deployments: taxonomy.deployment_modes,
      localStates,
      families,
    };
  }

  // The rail's filter groups per collection, in rail order (Phase 3 spec,
  // section 3). Each reads one URL key; `values(record, ctx)` lists what a
  // record carries for it, and a record matches a chosen value when that
  // list holds it. The results and the rail's counts both read these, so
  // they never disagree. `ctx.labs` is buildLabMembership's result; Family
  // is the strip's row, so Systems has no family group.
  const listOf = value => (Array.isArray(value) ? value : value === undefined || value === null || value === "" ? [] : [value]);
  const fieldValues = field => record => listOf(record[field]).map(String);
  const labValues = (record, ctx = {}) => ctx.labs?.labsOf.get(record) || [];
  const FILTER_GROUPS = {
    all: [],
    systems: [
      { key: "role", name: "Role", values: fieldValues("primary_role") },
      { key: "sourceModel", name: "Source model", values: fieldValues("source_model") },
      { key: "license", name: "License", values: fieldValues("licenses") },
      { key: "agent", name: "AI relationship", values: fieldValues("agent_relation") },
      { key: "architecture", name: "Architecture", values: fieldValues("architectures") },
      { key: "deployment", name: "Deployment", values: fieldValues("deployment") },
      { key: "agentInterface", name: "Interface", values: fieldValues("agent_interfaces") },
      { key: "capability", name: "Capability", values: fieldValues("agent_capabilities") },
      { key: "retrieval", name: "Retrieval", values: fieldValues("retrieval_modes") },
      { key: "status", name: "Status", values: fieldValues("status") },
      { key: "localOnly", name: "Local-first", values: project => [project.local_first === true ? "1" : project.local_first === false ? "0" : "unknown"] },
      { key: "lab", name: "Lab", values: labValues },
    ],
    inference: [
      { key: "type", name: "Type", values: fieldValues("service_type") },
      { key: "delivery", name: "Delivery", values: fieldValues("delivery_modes") },
      { key: "modelSource", name: "Model source", values: fieldValues("model_sources") },
      { key: "apiStyle", name: "API style", values: fieldValues("api_styles") },
      { key: "lab", name: "Lab", values: labValues },
    ],
    runtimes: [
      { key: "type", name: "Type", values: fieldValues("runtime_type") },
      { key: "accelerator", name: "Accelerator", values: fieldValues("accelerators") },
      { key: "modelFormat", name: "Model format", values: fieldValues("model_formats") },
      { key: "apiStyle", name: "API style", values: fieldValues("api_styles") },
      { key: "lab", name: "Lab", values: labValues },
    ],
    models: [
      { key: "type", name: "Type", values: fieldValues("model_type") },
      { key: "distribution", name: "Distribution", values: fieldValues("distribution_modes") },
      { key: "modality", name: "Modality", values: model => [...new Set([...(model.source_metadata?.modalities?.input || []), ...(model.source_metadata?.modalities?.output || [])])] },
      // A model's licensing speaks of its release artifacts (ADR 047).
      { key: "sourceModel", name: "Artifact licensing", values: fieldValues("source_model") },
      { key: "license", name: "License", values: fieldValues("licenses") },
      { key: "lab", name: "Lab", values: labValues },
      // Atlas-reviewed or imported from models.dev: two states, of which the
      // filter offers the reviewed one (#471, the door's Models entry).
      { key: "reviewed", name: "Review", values: model => [model.review_status === "reviewed" ? "1" : "0"] },
    ],
    packs: [
      { key: "type", name: "Type", values: fieldValues("pack_type") },
      { key: "host", name: "Host", values: fieldValues("hosts") },
      { key: "install", name: "Install", values: fieldValues("install_mechanism") },
      { key: "license", name: "License", values: fieldValues("licenses") },
    ],
    robots: [
      { key: "formFactor", name: "Form", values: fieldValues("form_factor") },
      { key: "aiBasis", name: "AI", values: fieldValues("ai_basis") },
      { key: "availability", name: "Availability", values: fieldValues("availability") },
      { key: "status", name: "Status", values: fieldValues("status") },
    ],
    labs: [
      { key: "type", name: "Type", values: fieldValues("lab_type") },
      { key: "headquarters", name: "Headquarters", values: fieldValues("headquarters") },
      { key: "distribution", name: "Releases", values: (lab, ctx = {}) => ctx.labs?.distributionsOf.get(lab.id) || [] },
    ],
    specifications: [
      { key: "type", name: "Type", values: fieldValues("specification_type") },
      { key: "scope", name: "Scope", values: fieldValues("scope") },
      { key: "status", name: "Status", values: fieldValues("status") },
      { key: "license", name: "License", values: fieldValues("licenses") },
      { key: "lab", name: "Lab", values: labValues },
    ],
  };

  // Whether a record passes every chosen group. `except` leaves one group
  // aside, as that group's own counts need. An empty choice, and the legacy
  // `localOnly: false`, choose nothing; `localOnly: true` reads as "1".
  function matchesFilterGroups(record, filters = {}, groups = [], ctx = {}, except = null) {
    return groups.every(group => {
      if (group.key === except) return true;
      const chosen = filters[group.key];
      if (chosen === undefined || chosen === null || chosen === "" || chosen === false) return true;
      return group.values(record, ctx).includes(chosen === true ? "1" : String(chosen));
    });
  }

  // For each group, how many records each value would list given every other
  // group's choice: a group's own choice aside, so the reader sees what each
  // alternative gives (Phase 3 spec, section 3). A value no record carries
  // has no entry.
  function filterGroupCounts(records, filters = {}, groups = [], ctx = {}) {
    return Object.fromEntries(groups.map(group => {
      const counts = new Map();
      for (const record of records) {
        if (!matchesFilterGroups(record, filters, groups, ctx, group.key)) continue;
        for (const value of new Set(group.values(record, ctx))) counts.set(value, (counts.get(value) || 0) + 1);
      }
      return [group.key, counts];
    }));
  }

  // Systems' constraints that no rail group holds: the family, which the
  // strip's second row chooses, and the Finder's role set. The results and
  // the rail's counts both read this, as they read the groups.
  function matchesFamilyAndRoles(project, { family = "", roles = [] } = {}) {
    const set = roles || [];
    return (!family || project.system_family === family) && (!set.length || set.includes(project.primary_role));
  }

  function matchesProjectFacets(project, filters) {
    return matchesFamilyAndRoles(project, filters) &&
      matchesFilterGroups(project, filters, FILTER_GROUPS.systems, { labs: filters.labMembership });
  }

  function matchesProject(project, filters) {
    const query = parseSearchQuery(filters.term);
    return matchesProjectFacets(project, filters) && (!query.tokens.length
      || recordMatch(query, searchFields("system", project, { index: filters.searchIndex, labelOf: filters.labelOf })) > 0);
  }

  function compareProjects(sort, reviewDate = () => "") {
    if (sort === "stars") return (a, b) => (b.stars ?? -1) - (a.stars ?? -1);
    if (sort === "name") return (a, b) => a.name.localeCompare(b.name);
    // Review dates are catalog metadata, newest first. A record with no date
    // sorts last, then by name, so the order stays total.
    if (sort === "reviewed") return (a, b) => (reviewDate(b) || "").localeCompare(reviewDate(a) || "") || a.name.localeCompare(b.name);
    return (a, b) => b.score.overall - a.score.overall || a.name.localeCompare(b.name);
  }

  function filterAndSortProjects(projects, filters) {
    const query = parseSearchQuery(filters.term);
    const byMatch = filters.sort === "match" && query.tokens.length > 0;
    return orderBySearch(
      projects.filter(project => matchesProjectFacets(project, filters)),
      query,
      project => searchFields("system", project, { index: filters.searchIndex, labelOf: filters.labelOf }),
      compareProjects(filters.sort === "match" ? "name" : filters.sort, filters.reviewDate),
      byMatch,
    );
  }

  function filterSpecifications(specifications, filters = {}) {
    const faceted = specifications.filter(specification =>
      matchesFilterGroups(specification, filters, FILTER_GROUPS.specifications, { labs: filters.labMembership }));
    return orderBySearch(
      faceted,
      parseSearchQuery(filters.term),
      specification => searchFields("spec", specification, { index: filters.searchIndex, labelOf: filters.labelOf }),
      (a, b) => a.name.localeCompare(b.name),
      true,
    );
  }

  function filterScoredCollection(records, filters = {}, options = {}) {
    const groups = options.collection
      ? FILTER_GROUPS[options.collection]
      : Object.entries(options.facets || {}).map(([key, field]) => ({ key, values: fieldValues(field) }));
    const faceted = records.filter(record => matchesFilterGroups(record, filters, groups, { labs: filters.labMembership }));
    const byScore = (a, b) => (b.score?.overall ?? -1) - (a.score?.overall ?? -1) || a.name.localeCompare(b.name);
    const byName = (a, b) => a.name.localeCompare(b.name);
    return orderBySearch(
      faceted,
      parseSearchQuery(filters.term),
      record => searchFields(options.kind, record, { index: filters.searchIndex, labelOf: filters.labelOf, textFields: options.searchFields }),
      filters.sort === "score" ? byScore : byName,
      filters.sort === "match",
    );
  }

  const INFERENCE_SERVICE_VIEW = {
    kind: "inference",
    searchFields: [
      "id", "name", "operator", "description", "service_boundary", "regional_controls",
      "retention_controls", "routing", "customization", "strengths", "tradeoffs",
    ],
    collection: "inference",
  };

  const LOCAL_RUNTIME_VIEW = {
    kind: "runtime",
    searchFields: [
      "id", "name", "maintainer", "description", "runtime_boundary", "model_management",
      "hardware_requirements", "operational_controls", "strengths", "tradeoffs",
    ],
    collection: "runtimes",
  };

  const MODEL_VIEW = {
    kind: "model",
    searchFields: [
      "id", "source_id", "name", "developer", "description", "access_boundary",
      "strengths", "tradeoffs",
    ],
    collection: "models",
  };

  // Packs are unscored (ADR 032): the shared collection filter is reused for its
  // facets and search, and unscoredSort pins the sort so no caller can ask for a
  // score order that does not exist.
  const PACK_VIEW = {
    kind: "pack",
    searchFields: ["id", "name", "short_name", "steward", "repo", "description", "installs"],
    collection: "packs",
  };

  // Unscored collections are A–Z while browsing and ordered by match while
  // searching (ADR 032, ADR 037, ADR 040, ADR 041).
  const unscoredSort = filters => (String(filters.term || "").trim() ? "match" : "name");

  function filterPacks(packs, filters = {}) {
    return filterScoredCollection(packs, { ...filters, sort: unscoredSort(filters) }, PACK_VIEW);
  }

  // Labs are unscored organizations (ADR 041). A lab stores the names the other
  // collections use for it and the ids of the systems it builds; everything else
  // is joined here by the rules scripts/lab_relations.py states for the validator
  // and share pages. `models` is the page's overlaid list, so a reviewed release
  // carries review_status "reviewed" and an imported models.dev row "imported".
  const LAB_VIEW = {
    kind: "lab",
    searchFields: ["id", "name", "description", "catalog_names", "parent_organization"],
    collection: "labs",
  };

  function sourceNamespace(sourceId) {
    if (typeof sourceId !== "string") return null;
    const separator = sourceId.indexOf("/");
    return separator > 0 ? sourceId.slice(0, separator) : null;
  }

  function labRelations(lab, catalog = {}) {
    const names = new Set(lab.catalog_names || []);
    const systemIds = new Set(lab.systems || []);
    const models = catalog.models || [];
    const reviewed = models.filter(model => model.review_status !== "imported" && names.has(model.developer));
    const namespaces = [...new Set(reviewed.map(model => sourceNamespace(model.source_id)).filter(Boolean))].sort();
    return {
      models: reviewed,
      namespaces,
      sourceRows: models.filter(model => model.review_status === "imported" && namespaces.includes(sourceNamespace(model.source_id))),
      services: (catalog.services || []).filter(item => names.has(item.operator)),
      runtimes: (catalog.runtimes || []).filter(item => names.has(item.maintainer)),
      specifications: (catalog.specifications || []).filter(item => (item.stewards || []).some(name => names.has(name))),
      packs: (catalog.packs || []).filter(item => names.has(item.steward)),
      systems: (catalog.projects || []).filter(item => systemIds.has(item.id)),
      // A robot joins by the organization that makes it, the way a model joins by
      // its developer (ADR 053).
      robots: (catalog.robots || []).filter(item => names.has(item.manufacturer)),
    };
  }

  // Which labs join each record, by labRelations' rules, and the release
  // distributions of each lab's reviewed releases: the Lab filter's values
  // and Labs' "Releases" filter. Built once, since the joins read every
  // collection; labs go A–Z, never by size (ADR 041).
  function buildLabMembership(labs = [], catalog = {}) {
    const labsOf = new Map();
    const distributionsOf = new Map();
    for (const lab of [...labs].sort((a, b) => a.name.localeCompare(b.name))) {
      const relations = labRelations(lab, catalog);
      const joined = [...relations.models, ...relations.sourceRows, ...relations.services, ...relations.runtimes, ...relations.specifications, ...relations.packs, ...relations.systems];
      for (const record of joined) {
        if (!labsOf.has(record)) labsOf.set(record, []);
        labsOf.get(record).push(lab.id);
      }
      distributionsOf.set(lab.id, [...new Set(relations.models.flatMap(model => model.distribution_modes || []))]);
    }
    return { labsOf, distributionsOf };
  }

  // Labs as developers: each lab with the reviewed releases naming it,
  // A–Z, never by size (ADR 041). Developer strings matching no lab and
  // strings matching several labs stay visible. Count each matched release
  // once for coverage, even when its developer appears in multiple rows.
  function labDeveloperSummary(labs = [], models = []) {
    const reviewed = models.filter(model => model.review_status === "reviewed");
    const namesOf = new Map();
    for (const lab of labs) {
      for (const name of lab.catalog_names || []) {
        if (!namesOf.has(name)) namesOf.set(name, []);
        namesOf.get(name).push(lab.id);
      }
    }
    const unmatched = [...new Set(reviewed.map(model => model.developer).filter(name => !namesOf.has(name)))].sort();
    const shared = [...namesOf].filter(([_name, ids]) => ids.length > 1).map(([name]) => name).sort();
    const rows = [...labs]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(lab => {
        const relations = labRelations(lab, { models });
        return {
          id: lab.id,
          name: lab.name,
          count: relations.models.length,
          namespaces: relations.namespaces,
        };
      });
    return {
      total: reviewed.length,
      covered: reviewed.filter(model => namesOf.has(model.developer)).length,
      rows,
      labless: rows.filter(row => !row.count),
      unmatched,
      shared,
    };
  }

  // The labs a collection's Lab filter offers: those that join at least one
  // of its records by buildLabMembership's joins, A–Z, never by size
  // (ADR 041). A lab that joins none would only ever list nothing.
  function joinedLabs(labs = [], records = [], labMembership) {
    const ids = new Set(records.flatMap(record => labMembership?.labsOf.get(record) || []));
    return labs.filter(lab => ids.has(lab.id)).sort((a, b) => a.name.localeCompare(b.name));
  }

  // Release dates are models.dev metadata (or Atlas-authored for a release it
  // does not list), partial as YYYY-MM or full as YYYY-MM-DD; both sort as text.
  function releaseDate(model) {
    return model.source_metadata?.release_date || "";
  }

  function releasesNewestFirst(models) {
    return [...models].sort((a, b) => releaseDate(b).localeCompare(releaseDate(a)) || a.name.localeCompare(b.name));
  }

  // The front-door stage: dated records only, newest date first, a shared
  // date broken by name. Undated records are left out rather than sorted last.
  function newestDated(records, dateOf) {
    return [...(records || [])].filter(record => dateOf(record)).sort((a, b) => dateOf(b).localeCompare(dateOf(a)) || a.name.localeCompare(b.name));
  }

  // The union of the distribution modes the lab's reviewed releases carry, in
  // taxonomy order: each release keeps its own conclusion (ADR 025), and the
  // lab only shows which ones occur.
  function labDistributionModes(models, order = []) {
    const present = new Set(models.flatMap(model => model.distribution_modes || []));
    return [...order.filter(mode => present.has(mode)), ...[...present].filter(mode => !order.includes(mode)).sort()];
  }

  // Labs sort as the other unscored collections do; the distribution filter
  // keeps a lab with at least one reviewed release distributed that way, so
  // it needs `labMembership` (buildLabMembership).
  function filterLabs(labs, filters = {}) {
    return filterScoredCollection(labs, { ...filters, sort: unscoredSort(filters) }, LAB_VIEW);
  }

  // Related navigation inside a system dialog, from data the boot payload
  // already carries: the same primary role for siblings, superseded_by links
  // for previous and next. Active records come first, then names A–Z, and the
  // record itself is never listed.
  function relatedSystems(project, projects = [], limit = 5) {
    return (projects || [])
      .filter(item => item.id !== project.id && item.primary_role === project.primary_role)
      .sort((a, b) => Number(isActiveRecord(b)) - Number(isActiveRecord(a)) || a.name.localeCompare(b.name))
      .slice(0, limit);
  }
  function successorSystem(project, projects = []) {
    return (projects || []).find(item => item.id === project.superseded_by) || null;
  }
  function predecessorSystems(project, projects = [], limit = 3) {
    return (projects || [])
      .filter(item => item.superseded_by === project.id)
      .sort((a, b) => Number(isActiveRecord(b)) - Number(isActiveRecord(a)) || a.name.localeCompare(b.name))
      .slice(0, limit);
  }

  // "More from this lab" for a system dialog: sibling systems joined through
  // the same lab index the Lab line uses, excluding the record itself. The
  // lab dialog remains the full list across every collection; this is the
  // short way across inside one role.
  function moreFromLabSystems(project, { index = null, projects = [], limit = 4 } = {}) {
    const lab = labsForRecord("system", project, index)[0];
    if (!lab) return null;
    const systems = (projects || [])
      .filter(item => item.id !== project.id && (lab.systems || []).includes(item.id))
      .sort((a, b) => Number(isActiveRecord(b)) - Number(isActiveRecord(a)) || a.name.localeCompare(b.name));
    if (!systems.length) return null;
    return { lab, systems: systems.slice(0, limit), total: systems.length };
  }

  // Which lab claims each name, system, and models.dev namespace, so a record
  // dialog can link to its lab without re-joining every lab on every paint.
  function buildLabIndex(labs = [], models = []) {
    const byName = new Map();
    const bySystem = new Map();
    const byNamespace = new Map();
    for (const lab of labs) {
      for (const name of lab.catalog_names || []) byName.set(name, lab);
      for (const id of lab.systems || []) bySystem.set(id, lab);
    }
    for (const model of models) {
      if (model.review_status === "imported") continue;
      const lab = byName.get(model.developer);
      const namespace = sourceNamespace(model.source_id);
      if (lab && namespace && !byNamespace.has(namespace)) byNamespace.set(namespace, lab);
    }
    return { byName, bySystem, byNamespace };
  }

  // The labs a record belongs to by its collection's join rule; a specification
  // with several stewards can belong to more than one.
  function labsForRecord(kind, record, index) {
    if (!index || !record) return [];
    let labs;
    if (kind === "system") labs = [index.bySystem.get(record.id)];
    else if (kind === "model") {
      labs = [record.review_status === "imported"
        ? index.byNamespace.get(sourceNamespace(record.source_id))
        : index.byName.get(record.developer)];
    } else if (kind === "inference") labs = [index.byName.get(record.operator)];
    else if (kind === "runtime") labs = [index.byName.get(record.maintainer)];
    else if (kind === "spec") labs = (record.stewards || []).map(name => index.byName.get(name));
    else if (kind === "pack") labs = [index.byName.get(record.steward)];
    // A robot joins by the organization that makes it, the way a model joins by
    // its developer (ADR 053).
    else if (kind === "robot") labs = [index.byName.get(record.manufacturer)];
    else labs = [];
    return [...new Set(labs.filter(Boolean))];
  }

  // Model cards prefer a mark mapped to the release id, then to a joined lab's
  // operator mark. The returned id is what logos.json keys and data-mark carry.
  function markRecordId(kind, record, index, recordMarks = {}) {
    if (recordMarks[record.id]) return record.id;
    if (kind !== "model" || !index) return record.id;
    const labs = labsForRecord(kind, record, index);
    const marked = labs.find(lab => recordMarks[lab.id]);
    if (marked) return marked.id;
    if (labs.length) return labs[0].id;
    return record.id;
  }

  function markMonogramName(kind, record, markId, index) {
    if (markId === record.id) return record.name;
    if (kind === "model" && index) {
      const lab = labsForRecord(kind, record, index).find(item => item.id === markId);
      if (lab) return lab.name;
    }
    return record.name;
  }

  // Imported models.dev rows store a namespace slug in developer; prefer the
  // joined lab's catalog name on cards when one exists.
  function modelCardDeveloperLabel(model, index) {
    const labs = labsForRecord("model", model, index);
    if (labs.length) return labs[0].name;
    return model.developer || "";
  }

  // Robots are unscored (ADR 037): the shared collection filter supplies the
  // facets and search, and unscoredSort pins the sort so no caller can ask for
  // a score order that does not exist.
  const ROBOT_VIEW = {
    kind: "robot",
    searchFields: ["id", "name", "short_name", "manufacturer", "description"],
    collection: "robots",
  };

  // The fields each collection searches until its index arrives, so a missing
  // index narrows a search, never widens it (for systems, the mixed
  // directory's old list).
  const SEARCH_TEXT_FIELDS = {
    system: ["id", "name", "description", "repo", "url", "why_it_matters", "strengths", "weaknesses", "retrieval_modes"],
    spec: ["id", "name", "short_name", "description", "standardizes", "does_not_standardize", "repo", "stewards"],
    inference: INFERENCE_SERVICE_VIEW.searchFields,
    runtime: LOCAL_RUNTIME_VIEW.searchFields,
    model: MODEL_VIEW.searchFields,
    pack: PACK_VIEW.searchFields,
    lab: LAB_VIEW.searchFields,
    robot: ROBOT_VIEW.searchFields,
  };
  const SEARCH_FIELD_WEIGHTS = { name: 50, label: 30, maker: 20, description: 10, text: 3 };
  // A field that holds the query as a phrase adds this many times its weight,
  // so a phrase in a label (150) still stays below a name that holds every
  // query word (200).
  const PHRASE_FACTOR = 5;

  const searchWordCache = new Map();
  function cachedSearchWords(text) {
    const key = String(text || "");
    let words = searchWordCache.get(key);
    if (!words) {
      words = searchWords(key);
      searchWordCache.set(key, words);
    }
    return words;
  }

  // A field's words in order for the phrase test: its comparable words, with
  // stop words left out as they are from a query.
  const phraseWordCache = new Map();
  function cachedPhraseWords(text) {
    const key = String(text || "");
    let words = phraseWordCache.get(key);
    if (!words) {
      words = comparableText(key).split(" ").filter(word => word && !SEARCH_STOP_WORDS.has(word));
      phraseWordCache.set(key, words);
    }
    return words;
  }

  // Whether a text holds the query's words one after another, each matched by
  // the rules for words outside a name (as typed or by its stem, whole, or by
  // its start from four letters), with stop words skipped on both sides. So
  // "self host" and "the self hosted" both find "a self-hosted agent".
  function holdsPhrase(text, query) {
    const words = cachedPhraseWords(text);
    for (let k = 0; k + query.tokens.length <= words.length; k += 1) {
      if (query.tokens.every((_, j) => queryWordHit([words[k + j]], query, j, false) > 0)) return true;
    }
    return false;
  }

  // Large indexes encode common words as uppercase runs in otherwise
  // lowercase text. Expand once per fetch, before filters or phrase matching.
  // Smaller indexes and older deployments serve the plain id-to-text map.
  function decodeSearchIndex(payload, cards) {
    const isMap = value => value && typeof value === "object" && !Array.isArray(value);
    if (!isMap(payload)) throw new Error("Invalid search index");
    const punctuationSpaces = payload.punctuationSpaces === true;
    // Positional indexes share the card payload's ID order. Older indexes
    // already include the IDs and can be used on their own.
    let labs;
    if (Array.isArray(payload.runs)) {
      const [collection, order] = payload.lab_order ? ["labs", "lab_order"]
        : payload.system_order ? ["systems", "system_order"] : ["models", "model_order"];
      const rows = cards?.[collection];
      if (!payload[order] || payload[order] !== cards?.[order]
          || !Array.isArray(rows) || rows.length !== payload.runs.length
          || typeof payload.words !== "string" || rows.some(row => !row?.id)) {
        throw new Error("Mismatched search index");
      }
      if (collection === "labs") labs = rows;
      const runs = Object.fromEntries(rows.map((row, i) => [row.id, payload.runs[i]]));
      payload = { words: payload.words, runs };
    }
    let index = payload;
    const packed = isMap(payload.runs) && typeof payload.words === "string";
    const entries = packed ? payload.runs : payload.entries;
    if (isMap(entries) && (typeof payload.words === "string" || isMap(payload.words))) {
      // New tables imply codes by position. Keep reading older explicit maps.
      const words = typeof payload.words === "string"
        ? (payload.words ? payload.words.split(" ") : [])
        : payload.words;
      if (Object.values(words).some(word => typeof word !== "string" || !/^[a-z]+$/.test(word))) {
        throw new Error("Invalid search word");
      }
      const expand = code => {
        let key = code;
        if (Array.isArray(words)) {
          // Bijective base 26, like spreadsheet columns. A = 1, AA = 27.
          let position = 0;
          for (const letter of code) position = position * 26 + letter.charCodeAt(0) - 64;
          key = position - 1;
        }
        if (!Object.hasOwn(words, key)) throw new Error("Unknown search code");
        return words[key];
      };
      index = Object.fromEntries(Object.entries(entries).map(([id, text]) => {
        if (typeof text !== "string") throw new Error("Invalid search entry");
        // A code can follow another code or the last letter of a literal.
        // Restore the boundary before expanding so literal words stay intact.
        if (packed) {
          if (punctuationSpaces) {
            text = text.replace(/([.,:;)])(~|(?=[A-Z]))/g,
              (_, mark, escape) => mark + (escape ? "" : " "));
          }
          const spaced = text.replace(/([a-zA-Z])(?=[A-Z])/g, "$1 ");
          return [id, spaced.replace(/[A-Z][a-z]*/g, code => expand(code.toUpperCase()))];
        }
        return [id, text.replace(/[A-Z]+/g, expand)];
      }));
    }
    if (Object.values(index).some(text => typeof text !== "string"
        || (text.startsWith("\t") && !/^\t[a-z_ ]+\t/.test(text)))) throw new Error("Invalid search entry");
    // Restore the fields after organization_note in their original order,
    // including the separator for an empty alias list or an absent parent.
    if (labs) {
      for (const lab of labs) {
        index[lab.id] += (" " + lab.catalog_names.join(" ") + " " + (lab.parent_organization || "")).toLowerCase();
      }
    }
    return index;
  }

  // What a record is matched and ordered by. `labelOf(kind, record)` names its
  // role or type (the caller holds the taxonomy); `text` is the record's search
  // index entry, or its own prose until the index arrives.
  function searchFields(kind, record, { index, labelOf, textFields } = {}) {
    const maker = record.repo || record.operator || record.maintainer || record.developer
      || record.steward || record.manufacturer || (record.stewards || []).join(" ");
    // Restore the exact word sequence, including phrase matches across
    // field boundaries. Plain strings (and absent indexes) still work.
    let text = index?.[record.id];
    if (text?.startsWith("\t")) {
      const end = text.indexOf("\t", 1);
      const prefix = text.slice(1, end).split(" ").map(key => record[key]).join(" ");
      text = prefix.toLowerCase() + " " + text.slice(end + 1);
    }
    if (!text) {
      text = (textFields || SEARCH_TEXT_FIELDS[kind] || ["name", "description"])
        .flatMap(field => Array.isArray(record[field]) ? record[field] : [record[field]])
        .filter(Boolean).join(" ");
    }
    return {
      name: [record.name, record.short_name].filter(Boolean).join(" "),
      // Each whole name on its own, for the name leads: a short name such as
      // "ACP" is as much the record's name as "Agent Client Protocol".
      names: [record.name, record.short_name].filter(Boolean),
      label: labelOf ? labelOf(kind, record) : "",
      maker: maker || "",
      description: record.description || "",
      text,
    };
  }

  // How query word `i` hits one field's words: the better of its stem and the
  // word as typed, so "series" still finds "series" although it stems to
  // "sery".
  function queryWordHit(words, query, i, inName) {
    const token = query.tokens[i];
    const typed = (query.words || query.tokens)[i];
    const hit = tokenHit(words, token, inName);
    return typed === token ? hit : Math.max(hit, tokenHit(words, typed, inName));
  }

  // A record's match weight: 0 when any query word misses every field, since
  // every word must match. Otherwise the number only orders results; it never
  // reads a score, stars, or any other merit (ADR 040). For a query of two or
  // more words, a field other than the name that holds them as a phrase adds
  // a bonus by its weight, so a record described as "self-hosted" leads one
  // whose words "self" and "host" sit apart. The name bonuses read each whole
  // name, a short name included, and also compare the query as typed, since
  // stemming ("Swarms") and stop words ("A-MEM") change the stemmed text.
  function searchMatch(query, fields) {
    if (!query.tokens.length) return 1;
    const words = Object.fromEntries(Object.keys(SEARCH_FIELD_WEIGHTS).map(field => [field, cachedSearchWords(fields[field])]));
    const nameHasAll = query.tokens.every((_, i) => queryWordHit(words.name, query, i, true) > 0);
    let weight = 0;
    for (let i = 0; i < query.tokens.length; i += 1) {
      let best = 0;
      for (const [field, fieldWeight] of Object.entries(SEARCH_FIELD_WEIGHTS)) {
        const inName = field === "name";
        best = Math.max(best, queryWordHit(words[field], query, i, inName) * (inName && !nameHasAll ? 12 : fieldWeight));
      }
      if (!best) return 0;
      weight += best;
    }
    if (query.tokens.length > 1) {
      // The weights run heaviest first, so the first field holding the phrase decides.
      const phraseField = Object.keys(SEARCH_FIELD_WEIGHTS).find(field => field !== "name" && holdsPhrase(fields[field], query));
      if (phraseField) weight += SEARCH_FIELD_WEIGHTS[phraseField] * PHRASE_FACTOR;
    }
    const typed = comparableText(query.raw);
    const names = (fields.names || [fields.name]).map(comparableText);
    if (names.some(name => name === query.text || name === typed)) return weight + 1000;
    if (names.some(name => name.startsWith(query.text) || (typed && name.startsWith(typed)))) return weight + 400;
    return nameHasAll ? weight + 200 : weight;
  }

  // A split product name still comes first: "lang chain" also tries
  // "langchain". The joined word counts where a name holds it by the name
  // rules, or where any field holds it as a whole word; a record whose name
  // holds every joined word counts as a name match. Otherwise the fields that
  // hold the joined word whole hold the phrase, and the heaviest earns its
  // phrase bonus, the name's included, so "lang chain agents" still lists
  // LangChain first. The typed words are joined beside their stems.
  // One query variant matched and ordered: the base weight, plus the
  // split-name join the same variant would earn on its own words.
  function recordMatchVariant(query, fields) {
    let weight = searchMatch(query, fields);
    const nameWords = cachedSearchWords(fields.name);
    const join = (list, i) => [...list.slice(0, i), list[i] + list[i + 1], ...list.slice(i + 2)];
    for (let i = 0; i < query.tokens.length - 1; i += 1) {
      const tokens = join(query.tokens, i);
      const words = join(query.words || query.tokens, i);
      const joined = { raw: query.raw, text: tokens.join(" "), tokens, words };
      // Most joined words match nothing, so this cheap whole-word test runs first.
      const whole = Object.keys(SEARCH_FIELD_WEIGHTS).filter(field => {
        const fieldWords = cachedSearchWords(fields[field]);
        return fieldWords.includes(tokens[i]) || fieldWords.includes(words[i]);
      });
      if (!whole.length && !(queryWordHit(nameWords, joined, i, true) > 0)) continue;
      const joinedWeight = searchMatch(joined, fields);
      if (!joinedWeight) continue;
      const bonus = tokens.every((_, j) => queryWordHit(nameWords, joined, j, true) > 0)
        ? 300
        : Math.max(0, ...whole.map(field => SEARCH_FIELD_WEIGHTS[field] * PHRASE_FACTOR));
      weight = Math.max(weight, joinedWeight + bonus);
    }
    return weight;
  }

  // A record's weight is its best variant's: the query as typed, then each
  // synonym expansion on its own words.
  function recordMatch(query, fields) {
    const variants = [query, ...(query.alternates || []).map(alternate => ({ ...query, words: alternate.words, tokens: alternate.tokens, text: alternate.text }))];
    return Math.max(0, ...variants.map(variant => recordMatchVariant(variant, fields)));
  }

  // Every record status the taxonomy defines that means a record is no longer
  // current, from project_statuses (systems, packs, robots) and
  // specification_statuses; no other kind carries a status. Among equal
  // matches, every other record comes first (ADR 040).
  const INACTIVE_STATUSES = new Set(["archived", "superseded", "removed"]);
  const isActiveRecord = record => !INACTIVE_STATUSES.has(record.status);

  // Keeps the records a query matches and orders them: by match weight when
  // `byMatch` is set and there is a query, otherwise by `compare`. Among equal
  // matches, active records come first, then names A–Z.
  function orderBySearch(records, query, fieldsOf, compare, byMatch) {
    if (!query.tokens.length) return [...records].sort(compare);
    const matched = [];
    for (const record of records) {
      const weight = recordMatch(query, fieldsOf(record));
      if (weight > 0) matched.push({ record, weight });
    }
    if (!byMatch) return matched.map(item => item.record).sort(compare);
    return matched.sort((a, b) => b.weight - a.weight
      || Number(isActiveRecord(b.record)) - Number(isActiveRecord(a.record))
      || a.record.name.localeCompare(b.record.name)).map(item => item.record);
  }

  function filterRobots(robots, filters = {}) {
    return filterScoredCollection(robots, { ...filters, sort: unscoredSort(filters) }, ROBOT_VIEW);
  }

  function filterInferenceServices(services, filters = {}) {
    return filterScoredCollection(services, filters, INFERENCE_SERVICE_VIEW);
  }

  function filterLocalRuntimes(runtimes, filters = {}) {
    return filterScoredCollection(runtimes, filters, LOCAL_RUNTIME_VIEW);
  }

  // A row's layout distinguishes missing fields from explicitly stored nulls.
  // Earlier packed files have inline values and an intact source_metadata object.
  function unpackModelRow(fields, entry, tables) {
    const card = [];
    const source = [];
    const prefix = "source_metadata.";
    fields.forEach((field, index) => {
      let value = entry[index + 1];
      if (Object.hasOwn(tables, field)) {
        const table = tables[field];
        if (!Number.isInteger(value) || value < 0 || value >= table.length) throw new Error("Invalid model value");
        // Hydrating or editing one card must not change any of its siblings.
        const shared = table[value];
        value = shared && typeof shared === "object" ? structuredClone(shared) : shared;
      }
      if (field.startsWith(prefix)) source.push([field.slice(prefix.length), value]);
      else card.push([field, value]);
    });
    if (source.length) card.push(["source_metadata", Object.fromEntries(source)]);
    return Object.fromEntries(card);
  }

  // Mirror stable_model_id for the ASCII inputs selected by the builder.
  function modelSlug(value) {
    const parts = typeof value === "string" && /^\p{ASCII}+$/u.test(value)
      && value.toLowerCase().match(/[a-z0-9]+/g);
    if (!parts) throw new Error("Invalid model source ID");
    return parts.join("-");
  }

  function decodeModelPayload(payload) {
    if (!payload || !Object.hasOwn(payload, "model_fields")) return payload;
    const { model_fields: layouts, model_values: tables = {}, models, ...metadata } = payload;
    if (!Array.isArray(layouts) || !Array.isArray(models)
        || !tables || typeof tables !== "object" || Array.isArray(tables) || !Object.values(tables).every(Array.isArray)
        || layouts.some(fields => !Array.isArray(fields) || fields.some(key => typeof key !== "string")
          || (fields.includes("source_metadata") && fields.some(key => key.startsWith("source_metadata.")))
          || new Set(fields).size !== fields.length)) throw new Error("Invalid model payload");
    const records = models.map(entry => {
      const fields = Array.isArray(entry) && Number.isInteger(entry[0]) && layouts[entry[0]];
      if (!fields || entry.length !== fields.length + 1) throw new Error("Invalid model row");
      const record = unpackModelRow(fields, entry, tables);
      if (Object.hasOwn(record, "source_prefix")) {
        const prefix = record.source_prefix;
        if (Object.hasOwn(record, "id") || Object.hasOwn(record, "source_id")
            || typeof prefix !== "string" || !/^[a-z0-9-]+$/.test(prefix)
            || typeof record.name !== "string" || !/^\p{ASCII}+$/u.test(record.name)) {
          throw new Error("Invalid model source prefix");
        }
        record.source_id = prefix + "/" + record.name.toLowerCase().replaceAll(" ", "-");
        delete record.source_prefix;
      }
      if (Object.hasOwn(record, "id_prefix")) {
        const prefix = record.id_prefix;
        if (Object.hasOwn(record, "id") || record.source_id !== null
            || typeof prefix !== "string" || !/^model-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(prefix)) {
          throw new Error("Invalid model ID prefix");
        }
        record.id = prefix + "-" + modelSlug(record.name);
        delete record.id_prefix;
      } else if (!Object.hasOwn(record, "id")) {
        record.id = "model-" + modelSlug(record.source_id);
      }
      return record;
    });
    return { ...metadata, models: records };
  }

  // The Lab filter narrows to one lab's releases: its reviewed rows and the
  // imported rows in its namespaces, as `labMembership` joins them. The
  // "release" sort orders reviewed and imported rows together, newest first:
  // the release date is models.dev metadata both carry, not a score.
  function filterModels(models, filters = {}) {
    const matches = filterScoredCollection(models, filters, MODEL_VIEW);
    return filters.sort === "release" ? releasesNewestFirst(matches) : matches;
  }

  const DIRECTORY_KINDS = [
    ["system", "searchIndex"], ["inference", "serviceSearchIndex"], ["runtime", "runtimeSearchIndex"],
    ["model", "modelSearchIndex"], ["pack", "packSearchIndex"], ["robot", "robotSearchIndex"],
    ["lab", "labSearchIndex"], ["spec", "specSearchIndex"],
  ];

  // All is A–Z while browsing (ADR 013) and ordered by match while searching,
  // never by score (ADR 040). Each collection reads its own index namespace;
  // a missing one narrows that collection to its boot fields.
  function filterDirectoryEntries(projects, services, runtimes = [], models = [], filters = {}, packs = [], robots = [], labs = [], specifications = []) {
    const query = parseSearchQuery(filters.term);
    const lists = {
      system: projects, inference: services, runtime: runtimes, model: models,
      pack: packs, robot: robots, lab: labs, spec: specifications,
    };
    const entries = [];
    for (const [kind, indexKey] of DIRECTORY_KINDS) {
      for (const record of lists[kind]) {
        const weight = query.tokens.length
          ? recordMatch(query, searchFields(kind, record, { index: filters[indexKey], labelOf: filters.labelOf }))
          : 1;
        if (weight > 0) entries.push({ kind, record, weight });
      }
    }
    const byName = (a, b) => a.record.name.localeCompare(b.record.name) || a.kind.localeCompare(b.kind);
    const ordered = query.tokens.length
      ? entries.sort((a, b) => b.weight - a.weight || Number(isActiveRecord(b.record)) - Number(isActiveRecord(a.record)) || byName(a, b))
      : entries.sort(byName);
    return ordered.map(({ kind, record }) => ({ kind, record }));
  }

  // Scored systems that install into a host agent as a skills bundle, plugin,
  // or vault (deployment mode host_pack, ADR 034). The Packs scope lists them
  // beside the unscored packs; the search term is the only filter that applies,
  // because pack facets describe packs, not systems.
  function packShapedSystems(projects, filters = {}) {
    const query = parseSearchQuery(filters.term);
    return orderBySearch(
      projects.filter(project => traitList(project, "deployment").includes("host_pack")),
      query,
      project => searchFields("system", project, { index: filters.searchIndex, labelOf: filters.labelOf }),
      (a, b) => a.name.localeCompare(b.name),
      query.tokens.length > 0,
    );
  }

  // The Packs scope lists one grid: unscored packs beside scored
  // host-installed systems (ADR 035). It is A–Z while browsing and ordered
  // by match while searching.
  function mergePackScopeEntries(packs, systems, { term = "", packIndex, systemIndex, labelOf } = {}) {
    const entries = [
      ...packs.map(record => ({ kind: "pack", record })),
      ...systems.map(record => ({ kind: "system", record })),
    ];
    const byName = (a, b) => a.record.name.localeCompare(b.record.name) || a.kind.localeCompare(b.kind);
    const query = parseSearchQuery(term);
    if (!query.tokens.length) return entries.sort(byName);
    const weightOf = entry => recordMatch(query, searchFields(entry.kind, entry.record, {
      index: entry.kind === "pack" ? packIndex : systemIndex, labelOf,
    }));
    return entries.map(entry => ({ entry, weight: weightOf(entry) }))
      .sort((a, b) => b.weight - a.weight
        || Number(isActiveRecord(b.entry.record)) - Number(isActiveRecord(a.entry.record))
        || byName(a.entry, b.entry))
      .map(item => item.entry);
  }

  // Edits needed to turn one string into another, counting a swap of two
  // neighbouring letters as one edit ("form" is one edit from "from").
  function editDistance(a, b) {
    const rows = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
    for (let j = 1; j <= b.length; j += 1) rows[0][j] = j;
    for (let i = 1; i <= a.length; i += 1) {
      for (let j = 1; j <= b.length; j += 1) {
        rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
      }
    }
    return rows[a.length][b.length];
  }

  // Record names within one edit (queries up to seven letters) or two (longer)
  // of a query that matched nothing. Whole names come before single words of
  // a name, closer before farther, shorter before longer.
  function suggestNames(records, raw, limit = 3) {
    const query = comparableText(raw);
    if (query.length < 3) return [];
    const most = query.length >= 8 ? 2 : 1;
    const found = [];
    for (const record of records) {
      const name = comparableText(record.name);
      const whole = editDistance(name, query);
      const nearestWord = Math.min(...name.split(" ").map(word => (Math.abs(word.length - query.length) <= most ? editDistance(word, query) : Infinity)));
      const best = Math.min(whole, nearestWord);
      if (best <= most) found.push({ name: record.name, rank: [whole <= most ? 0 : 1, best, record.name.length] });
    }
    found.sort((a, b) => a.rank[0] - b.rank[0] || a.rank[1] - b.rank[1] || a.rank[2] - b.rank[2] || a.name.localeCompare(b.name));
    return [...new Set(found.map(item => item.name))].slice(0, limit);
  }

  // The Finder goal a query most plausibly names: at least 60% of its words of
  // three letters or more, and at least one, appear in the goal's label or
  // description. A goal with nothing eligible never matches. A query of one
  // such word names a goal only when that goal's label holds the word and no
  // other eligible goal holds it anywhere, so "browser" names a goal while a
  // generic word such as "agent" or "model" names none, and neither does a
  // word only a description mentions ("open", in "open-weight"). A goal may
  // carry reviewed `keywords` — catalog words readers type that its label
  // and description never say, such as "sql" for the data-analysis goal —
  // and those count as the label for the one-word rule. The goal matching
  // the most words wins, then the one whose label holds more of them, then
  // the first listed. Each kept position is scored with queryWordHit, the
  // better of its stem and its typed spelling, since a stem is not always a
  // prefix of its own spelling ("libraries" stems to "library"): a stem-only
  // hit test would miss it. A query that matches no goal as typed is retried
  // once per synonym variant, so "note taking" can name the goal "notes"
  // names; the first variant that names a goal wins.
  function matchParsedFinderGoal(goals, query) {
    const positions = [...query.tokens.keys()].filter(i => query.tokens[i].length >= 3);
    if (!positions.length) return null;
    const needed = Math.max(1, Math.ceil(positions.length * 0.6));
    const matched = [];
    for (const goal of goals) {
      if (!goal.eligible) continue;
      const goalWords = cachedSearchWords(`${goal.label} ${goal.description} ${(goal.keywords || []).join(" ")}`);
      const hits = positions.filter(i => queryWordHit(goalWords, query, i, false) > 0).length;
      if (hits < needed) continue;
      const labelWords = cachedSearchWords(`${goal.label} ${(goal.keywords || []).join(" ")}`);
      matched.push({ goal, hits, labelHits: positions.filter(i => queryWordHit(labelWords, query, i, false) > 0).length });
    }
    if (positions.length === 1 && (matched.length !== 1 || !matched[0].labelHits)) return null;
    let best = null;
    for (const item of matched) {
      if (!best || item.hits > best.hits || (item.hits === best.hits && item.labelHits > best.labelHits)) best = item;
    }
    return best ? best.goal : null;
  }
  function matchFinderGoal(goals, raw) {
    const query = parseSearchQuery(raw);
    return matchParsedFinderGoal(goals, query)
      || (query.alternates || []).map(alternate => matchParsedFinderGoal(goals, { ...query, words: alternate.words, tokens: alternate.tokens })).find(Boolean)
      || null;
  }

  // The collections the Directory offers, in the order the front door's index
  // and the results strip list them (Phase 2 spec, section 2). Every entry is
  // a Directory collection since #345; `kind` stays so a future sibling view
  // is one word. `emblem` names the card badge whose emblem the entry shows:
  // the family's own type badge for a system family, else the collection's
  // first type badge in CARD_BADGES order (Agent packs shares the agent head).
  // All shows the type family's empty frame. Systems and Robots have
  // navigation-only glyphs, independent of system-family and form-factor
  // card badges (ADR 037). `field` is what the tile's categories tally; `facet` is the
  // URL key that opens the scope narrowed to one.
  const FAMILY_SHORT_NAMES = { memory_system: "Memory", agent_system: "Agents", assistant_system: "Assistants" };
  const COLLECTIONS = [
    { id: "all", meaning: "Browse systems, models, services, runtimes, packs, robots, labs, and specifications together. The empty circle represents mixed record types.", name: "Everything", short: "All", kind: "scope", emblem: null, field: null, facet: null },
    { id: "systems", meaning: "Browse memory systems, agent systems, and assistants. Connected modules represent the collection, not a database or one system family.", name: "Systems", short: "Systems", kind: "scope", emblem: null, glyph: '<path d="m14.8 12.5-3.1 6M17.2 12.5l3.1 6M13 21h6"/><rect x="13.5" y="7.5" width="5" height="5" rx="1"/><rect x="8" y="18.5" width="5" height="5" rx="1"/><rect x="19" y="18.5" width="5" height="5" rx="1"/>', field: "system_family", facet: "family" },
    { id: "models", meaning: "Browse reviewed model releases and attributed source records. The collection includes more than language-only models.", name: "Models", short: "Models", kind: "scope", emblem: "language-model", field: "model_type", facet: "type" },
    { id: "inference", meaning: "Browse managed inference services, including hosts, cloud platforms, and routers.", name: "Inference services", short: "Services", kind: "scope", emblem: "direct-model-api", field: "service_type", facet: "type" },
    { id: "runtimes", meaning: "Browse software that runs models on hardware you operate, including desktop tools, servers, libraries, and gateways.", name: "Local runtimes", short: "Runtimes", kind: "scope", emblem: "desktop-runner", field: "runtime_type", facet: "type" },
    { id: "packs", meaning: "Browse agent packs and host-installed systems. The bot head indicates the agent ecosystem; individual pack cards retain their own type badges.", name: "Agent packs", short: "Packs", kind: "scope", emblem: "agent-system", field: "pack_type", facet: "type" },
    { id: "robots", meaning: "Browse AI robot hardware. The arm represents the collection; each record has its own form-factor badge.", name: "Robots", short: "Robots", kind: "scope", emblem: null, glyph: '<path d="M10 23h12M13 23v-3.5l4.5-4.5M15.5 12l-3-2M19 13l2-2 2 1M21 11l-1-2"/><circle cx="11" cy="9" r="1.7"/><circle cx="17.5" cy="13.5" r="2"/><path d="m10 10.4 3 7.1"/>', field: "form_factor", facet: "formFactor" },
    { id: "labs", meaning: "Browse organizations that develop AI models and systems. Each organization retains its own lab type.", name: "Labs", short: "Labs", kind: "scope", emblem: "ai-company", field: "lab_type", facet: "type" },
    { id: "specifications", meaning: "Browse protocols, schemas, conventions, and packaging specifications.", name: "Specifications", short: "Specs", kind: "scope", emblem: "protocol", field: "specification_type", facet: "type" },
  ];

  // What a collection's default view lists, so a tile and a strip entry never
  // disagree with the grid.
  function collectionEntries(id, payloads = {}) {
    const { projects = [], services = [], runtimes = [], models = [], packs = [], robots = [], labs = [], specifications = [] } = payloads;
    const { status } = directoryDefaults();
    const listed = projects.filter(project => !status || project.status === status);
    if (id === "all") return [...projects, ...services, ...runtimes, ...models, ...packs, ...robots, ...labs, ...specifications];
    if (id === "systems") return listed;
    if (id === "models") return models;
    if (id === "inference") return services;
    if (id === "runtimes") return runtimes;
    if (id === "packs") return [...packs, ...packShapedSystems(projects, {})];
    if (id === "robots") return robots;
    if (id === "labs") return labs;
    if (id === "specifications") return specifications;
    return [];
  }

  // The count beside a name, and the split where the collection has one:
  // Models reviewed against imported (ADR 027), Agent packs packs against
  // host-installed systems (ADR 035), Systems active, All unscored A–Z.
  function collectionCount(id, payloads = {}) {
    const count = collectionEntries(id, payloads).length;
    if (id === "all") return { count, note: "A–Z, no scores" };
    if (id === "systems") return { count, note: "active" };
    if (id === "models") {
      const reviewed = (payloads.models || []).filter(model => model.review_status === "reviewed").length;
      return { count, note: `${reviewed} reviewed · ${count - reviewed} imported` };
    }
    if (id === "packs") {
      const packs = (payloads.packs || []).length;
      return { count, note: `${packs} ${packs === 1 ? "pack" : "packs"} · ${count - packs} host-installed` };
    }
    return { count, note: "" };
  }

  // An empty collection offers no tile and no strip entry; All always does.
  function collectionHidden(id, payloads = {}) {
    return id !== "all" && collectionCount(id, payloads).count === 0;
  }

  // One match pass over the whole catalog for a query: the set of records
  // any collection's search finds, each kind read through its own search
  // index once that index has landed (Phase 3 spec, section 1). The strip's
  // counts and an empty result's pointers both read it; the results keep
  // their own ranked pass, which also orders them.
  const MATCH_GROUPS = [
    ["system", "projects", "systems"], ["inference", "services", "inference"], ["runtime", "runtimes", "runtimes"],
    ["model", "models", "models"], ["pack", "packs", "packs"], ["robot", "robots", "robots"],
    ["lab", "labs", "labs"], ["spec", "specifications", "specifications"],
  ];
  function queryMatches(term, payloads = {}, indexes = {}, { labelOf } = {}) {
    const query = parseSearchQuery(term);
    const matched = new Set();
    if (!query.tokens.length) return matched;
    for (const [kind, payloadKey, indexKey] of MATCH_GROUPS) {
      for (const record of payloads[payloadKey] || []) {
        if (recordMatch(query, searchFields(kind, record, { index: indexes[indexKey], labelOf })) > 0) matched.add(record);
      }
    }
    return matched;
  }

  // What each collection's default view lists of a query's matches: the
  // strip's counts while searching, in registry order.
  function collectionMatchCounts(matched, payloads = {}) {
    return Object.fromEntries(COLLECTIONS.map(entry => [entry.id, collectionEntries(entry.id, payloads).filter(record => matched.has(record)).length]));
  }

  // The Systems family row: active systems per family, and while a query is
  // present only its matches (`matched` is null without one). "" is All families.
  function familyMatchCounts(matched, payloads = {}) {
    const listed = collectionEntries("systems", payloads).filter(record => !matched || matched.has(record));
    const counts = { "": listed.length };
    for (const record of listed) counts[record.system_family] = (counts[record.system_family] || 0) + 1;
    return counts;
  }

  function humanize(value) {
    return String(value).replaceAll("_", " ").replace(/^./, letter => letter.toUpperCase());
  }

  // A value's reader-facing name is its type badge's name; every type value
  // has one (docs/WEB.md "Card badges"), except Robots' form factors so far.
  function typeName(field, value) {
    const badge = Object.values(CARD_BADGES).find(entry => entry.family === "type" && entry.test && entry.test.field === field && entry.test.equals === value);
    return badge ? badge.name : humanize(value);
  }

  // A collection's largest categories, at most `limit`, each with the facet
  // key and value that opens the scope narrowed to it. Records without the
  // field (imported model rows, host-installed systems) are not tallied.
  function collectionCategories(id, payloads = {}, limit = 4) {
    const collection = COLLECTIONS.find(entry => entry.id === id);
    if (!collection || !collection.field) return [];
    const tally = new Map();
    for (const record of collectionEntries(id, payloads)) {
      const value = record[collection.field];
      if (value === undefined || value === null) continue;
      tally.set(value, (tally.get(value) || 0) + 1);
    }
    // Ties break by value A–Z, so the order never depends on record order.
    return [...tally.entries()]
      .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))
      .slice(0, limit)
      .map(([value, count]) => ({
        key: collection.facet,
        value,
        count,
        label: id === "systems" ? FAMILY_SHORT_NAMES[value] || humanize(value) : typeName(collection.field, value),
      }));
  }

  // Which collection a comparison belongs to, by the comparison's kind.
  const COMPARISON_COLLECTIONS = { system: "systems", inference: "inference", runtime: "runtimes", model: "models" };

  // The state dot on a collection's entry: a comparison in progress there,
  // or the Finder's role set applied to Systems. A comparison wins.
  function collectionState(id, { comparisonKind = null, finderRoles = null } = {}) {
    if (COMPARISON_COLLECTIONS[comparisonKind] === id) return "compare";
    if (id === "systems" && finderRoles) return "finder";
    return null;
  }

  // A bare Directory URL is the front door; anything that names a scope, a
  // filter, a comparison, or a record is results (front-door spec, "URL
  // state and history"). Other views are never the door.
  function directoryStageFromURL(params) {
    const view = params.get("view");
    if (view && view !== "directory") return "results";
    if (params.has("collection") || params.has("compare") || params.has("record")) return "results";
    return SCOPE_URL_KEYS.some(key => params.has(key)) ? "results" : "door";
  }

  // Every URL parameter a scope writes, with its default. The keys are the
  // ones the scope's filter already reads — its FILTER_GROUPS, and Systems'
  // family — so a parameter means the same in the URL and in the code; `q`
  // is the scope's query. A value equal to its default is never written,
  // and while a query is present a sort's default is Best match
  // (scopeURLParams).
  const SCOPE_URL_PARAMS = {
    all: { q: "", layout: "cards" },
    systems: { q: "", family: "", role: "", agent: "", architecture: "", deployment: "", agentInterface: "", capability: "", retrieval: "", lab: "", sourceModel: "", license: "", status: "active", localOnly: "", sort: "name", browseSort: "", layout: "cards" },
    inference: { q: "", type: "", delivery: "", modelSource: "", apiStyle: "", lab: "", sort: "score", browseSort: "", layout: "cards" },
    runtimes: { q: "", type: "", accelerator: "", modelFormat: "", apiStyle: "", lab: "", sort: "score", browseSort: "", layout: "cards" },
    packs: { q: "", type: "", host: "", install: "", license: "", layout: "cards" },
    robots: { q: "", formFactor: "", aiBasis: "", availability: "", status: "", layout: "cards" },
    models: { q: "", type: "", distribution: "", modality: "", sourceModel: "", license: "", lab: "", reviewed: "", sort: "score", browseSort: "", layout: "cards" },
    labs: { q: "", type: "", headquarters: "", distribution: "", layout: "cards" },
    specifications: { q: "", type: "", scope: "", status: "", license: "", lab: "", layout: "cards" },
  };
  const SCOPE_URL_KEYS = [...new Set(Object.values(SCOPE_URL_PARAMS).flatMap(Object.keys)), "page"];

  // A query lists by Best match unless the reader chose another sort, so
  // while one is present the URL leaves out "match" and names any other sort,
  // the browsing default included. A reload or a shared link then restores
  // the sort the reader chose (ruling R-P1-2b). Beside a query still listed
  // by Best match, `browseSort` carries the sort clearing the query returns
  // to, when that is not the default (Phase 3 spec, section 8).
  function scopeURLParams(scope, values = {}) {
    const owned = SCOPE_URL_PARAMS[scope] || {};
    const searching = String(values.q ?? "").trim() !== "";
    return Object.entries(owned)
      .filter(([key, fallback]) => {
        if (values[key] === undefined) return false;
        if (key === "browseSort") return searching && values.sort === "match" && values[key] !== "" && values[key] !== owned.sort;
        return String(values[key]) !== (key === "sort" && searching ? "match" : fallback);
      })
      .map(([key]) => [key, String(values[key])]);
  }

  // `allowed` maps each key to the Set of values its control offers, or to
  // "text" for free text. A present parameter the control cannot take, or one
  // this scope does not own, comes back in `rejected`, so the caller removes it
  // rather than applying part of a state.
  function readScopeURLParams(scope, params, allowed = {}) {
    const owned = SCOPE_URL_PARAMS[scope] || {};
    const values = {};
    const rejected = [];
    for (const key of SCOPE_URL_KEYS) {
      if (key === "page" || !params.has(key)) continue;
      const value = params.get(key);
      const accepts = allowed[key];
      // A browsing sort means something only beside a query the URL lists by
      // Best match, so it is refused without a query or beside a chosen sort.
      if (key === "browseSort") {
        const query = String(params.get("q") || "").trim();
        if (key in owned && query && !params.has("sort") && accepts instanceof Set && accepts.has(value)) values[key] = value;
        else rejected.push(key);
        continue;
      }
      if (key in owned && (accepts === "text" || (accepts instanceof Set && accepts.has(value)))) values[key] = value;
      else rejected.push(key);
    }
    const page = params.get("page");
    if (page !== null) {
      if (/^[1-9]\d*$/.test(page)) values.page = Number(page);
      else rejected.push("page");
    }
    return { values, rejected };
  }

  // Which scope a URL's filters belong to. A legacy sibling-view URL
  // (?view=models|labs|specifications) names its collection, so shared links
  // keep working after the unified catalog move; Finder, Taxonomy, and API
  // own no filters. Otherwise a comparison names its collection, then
  // `collection`, then a record its own, then All (front-door spec, "URL
  // state and history"; ruling R17). A record opened from mixed results
  // keeps the collection it was opened over; a shared record link, which
  // names none, opens over its own. Deciding this before any control is
  // restored is what keeps a hand-edited URL from leaving state in a hidden
  // panel.
  const RECORD_COLLECTIONS = { system: "systems", inference: "inference", runtime: "runtimes", pack: "packs", robot: "robots", spec: "specifications", model: "models", lab: "labs" };
  function scopeFromURL(params) {
    const view = params.get("view");
    if (["models", "labs", "specifications"].includes(view)) return view;
    if (view && view !== "directory") return null;
    // The kind comes from the URL, so it is looked up as an own key only, as
    // record kinds are: "constructor" must not resolve. Without a colon a
    // comparison names no kind.
    const compare = params.get("compare") || "";
    const colon = compare.indexOf(":");
    const kind = colon > 0 ? compare.slice(0, colon) : "";
    if (Object.hasOwn(COMPARISON_COLLECTIONS, kind)) return COMPARISON_COLLECTIONS[kind];
    if (params.has("collection")) {
      const collection = params.get("collection");
      return COLLECTIONS.some(entry => entry.id === collection) ? collection : "all";
    }
    const record = parseRecordReference(params.get("record"));
    return record ? RECORD_COLLECTIONS[record.kind] ?? "all" : "all";
  }

  function paginate(items, { page = 1, pageSize } = {}) {
    const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
    const clampedPage = Math.min(Math.max(1, page), pageCount);
    const start = (clampedPage - 1) * pageSize;
    return { items: items.slice(start, start + pageSize), page: clampedPage, pageCount, totalCount: items.length };
  }

  function updateComparisonSelection(current = {}, candidate, maxItems = 4) {
    const sameProfile = current.kind === candidate.kind && current.profile === candidate.profile;
    const ids = sameProfile ? [...(current.ids || [])] : [];
    const selectedIndex = ids.indexOf(candidate.id);
    if (selectedIndex >= 0) ids.splice(selectedIndex, 1);
    else if (ids.length >= maxItems) return { ...current, limitReached: true };
    else ids.push(candidate.id);
    return {
      kind: ids.length ? candidate.kind : null,
      profile: ids.length ? candidate.profile : null,
      ids,
      limitReached: false,
    };
  }

  // Record references come from the URL. The kind is checked against a static
  // list on purpose: a lookup keyed on user input could resolve inherited names
  // such as "constructor", and an id is a plain slug or it is nothing.
  const RECORD_KINDS = ["system", "spec", "inference", "runtime", "model", "pack", "lab", "robot"];
  const RECORD_ID = /^[\w.-]+$/;
  function parseRecordReference(raw) {
    if (typeof raw !== "string") return null;
    const separator = raw.indexOf(":");
    if (separator < 1) return null;
    const kind = raw.slice(0, separator);
    const id = raw.slice(separator + 1);
    if (!RECORD_KINDS.includes(kind) || !RECORD_ID.test(id)) return null;
    return { kind, id };
  }

  // The view parameter names a primary navigation view. It is matched against a
  // static list for the same reason a record kind is: a lookup keyed on the URL
  // could resolve an inherited name such as "constructor". Models, labs, and
  // specifications are Directory collections; their legacy view values resolve
  // through VIEW_ALIASES so shared links keep landing on the right collection.
  const VIEW_IDS = ["directory", "finder", "explore", "taxonomy", "api"];
  const VIEW_ALIASES = { models: "models", labs: "labs", specifications: "specifications" };
  function parseViewId(raw) {
    return typeof raw === "string" && VIEW_IDS.includes(raw) ? raw : null;
  }
  function parseViewAlias(raw) {
    return typeof raw === "string" && Object.hasOwn(VIEW_ALIASES, raw) ? VIEW_ALIASES[raw] : null;
  }

  // Share pages are generated by scripts/build_share_pages.py under
  // web/records/<collection>/<id>/; this is the one place the two agree on paths.
  function shareRecordPath(kind, id) {
    if (kind === "system") return `records/systems/${id}/`;
    if (kind === "spec") return `records/specifications/${id}/`;
    if (kind === "inference") return `records/inference-services/${id}/`;
    if (kind === "runtime") return `records/local-runtimes/${id}/`;
    if (kind === "model") return `records/models/${id}/`;
    if (kind === "pack") return `records/packs/${id}/`;
    if (kind === "lab") return `records/labs/${id}/`;
    if (kind === "robot") return `records/robots/${id}/`;
    return null;
  }

  // The theme control cycles through three states; anything else, including a
  // value someone typed into storage, restarts at the OS preference.
  const THEME_PREFERENCES = ["system", "light", "dark"];
  function cycleThemePreference(current) {
    return THEME_PREFERENCES[(THEME_PREFERENCES.indexOf(current) + 1) % THEME_PREFERENCES.length];
  }

  // A badge's family decides its frame and accent. Frames are path data on a
  // 32-unit viewBox; styles.css colours each family by its token through
  // [data-family]. A new family is one entry here plus its badges' glyphs.
  // Type comes first: every card leads with exactly one type badge, and the
  // legend and Taxonomy list families in this order. Flags come second because
  // a flag emblem sits directly after the type badge in a card's row.
  const BADGE_FAMILIES = {
    type: {
      name: "Type",
      meaning: "What kind of record it is. Every card carries exactly one.",
      token: "--slate-ink",
      frame: "M16 3a13 13 0 1 1 0 26a13 13 0 1 1 0-26Z",
    },
    // Reviewed flags (ADR 042), not badges: the triangle frame the badge
    // emblems reserved, on a token no other component uses.
    flags: {
      name: "Maker risk statement",
      meaning: "A developer's own statement that names this release against a risk threshold. It is the developer's words, not an Atlas rating.",
      token: "--danger",
      frame: "M16 3.8 29.2 27.2H2.8Z",
    },
    control: {
      name: "Control and privacy",
      meaning: "Where your data lives and who can touch it.",
      token: "--cyan",
      frame: "M16 2.5 27 6.5v8.2c0 7-4.6 12.2-11 14.8C9.6 26.9 5 21.7 5 14.7V6.5Z",
    },
    capability: {
      name: "Capabilities",
      meaning: "What it can do.",
      token: "--violet",
      frame: "M16 2.5 27.7 9.25v13.5L16 29.5 4.3 22.75V9.25Z",
    },
    platform: {
      name: "Platform and hardware",
      meaning: "Where it runs and what it runs on.",
      token: "--amber",
      frame: "M9 4h14a5 5 0 0 1 5 5v14a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V9a5 5 0 0 1 5-5Z",
    },
  };
  const badgeLettering = text => `<text x="16" y="18.3" text-anchor="middle">${text}</text>`;

  // Card badges flag reviewed traits a reader scans a grid for. Each badge is
  // defined once and listed by id wherever it applies, so a name shared across
  // collections always tests the same field and value. A trait badge only
  // asserts presence: a missing, null, false, or empty field never produces
  // one, and a card without a trait badge claims nothing is absent. A trait
  // badge never repeats a fact the card already prints elsewhere (role pill,
  // license row, footer). Each badge also names its family (frame and accent)
  // and owns one glyph. See docs/WEB.md "Card badges".
  //
  // Type badges are the exception on purpose: each tests the one field that
  // says what the record is (`equals` a single value), every card carries
  // exactly one, and it restates the type the card's eyebrow prints so the
  // emblem row always leads with the record's kind.
  const CARD_BADGES = {
    "robot-humanoid": {
      name: "Humanoid",
      definition: "A robot with a torso, two arms, and legs or a wheeled base standing in for them, built to work in spaces made for people.",
      test: { field: "form_factor", equals: "humanoid" },
      family: "type",
      glyph: '<circle cx="16" cy="10" r="2"/><path d="M12 14h8v6h-8ZM12 15l-3 4M20 15l3 4M14 20l-2 4M18 20l2 4"/>',
    },
    "robot-quadruped": {
      name: "Quadruped",
      definition: "A four-legged walking robot.",
      test: { field: "form_factor", equals: "quadruped" },
      family: "type",
      glyph: '<path d="M10 13h11v5H10ZM10 18l-2 5M13 18v5M18 18v5M21 18l2 5M21 13l2-2 1 3"/>',
    },
    "robot-arm": {
      name: "Arm",
      definition: "A fixed or bench-mounted manipulator with no locomotion of its own.",
      test: { field: "form_factor", equals: "arm" },
      family: "type",
      glyph: '<path d="M10 23h12M13 23v-4l5-5M16 12l-4-3M20 12l2-2 2 1M22 10l-1-2"/><circle cx="11" cy="8" r="2"/><circle cx="18" cy="13" r="2"/>',
    },
    "robot-mobile-manipulator": {
      name: "Mobile manipulator",
      definition: "One or more arms on a wheeled or tracked base that moves itself.",
      test: { field: "form_factor", equals: "mobile_manipulator" },
      family: "type",
      glyph: '<path d="M9 19h14v3H9ZM14 19v-5l4-3M18 11l3 2 2-2"/><circle cx="12" cy="23" r="1.5"/><circle cx="20" cy="23" r="1.5"/><circle cx="18" cy="10" r="1.5"/>',
    },
    "robot-other": {
      name: "Other",
      definition: "A robot whose body fits none of the named forms; the record's description says what it is. Never a vehicle, a drone, or a component.",
      test: { field: "form_factor", equals: "other" },
      family: "type",
      glyph: '<path d="m11 9 10 2 2 9-7 4-7-6ZM11 9l5 7 7 4M16 16v8M16 16l5-5"/>',
    },
    "memory-system": {
      name: "Memory system",
      definition: "Its main job is keeping knowledge: capturing, organizing, and recalling what it is given.",
      test: { field: "system_family", equals: "memory_system" },
      family: "type",
      glyph: '<ellipse cx="16" cy="11.6" rx="5" ry="1.9"/><path d="M11 11.6v8.8c0 1.05 2.24 1.9 5 1.9s5-.85 5-1.9v-8.8M11 16c0 1.05 2.24 1.9 5 1.9s5-.85 5-1.9"/>',
    },
    "agent-system": {
      name: "Agent system",
      definition: "Its main job is planning and taking actions with tools on your behalf.",
      test: { field: "system_family", equals: "agent_system" },
      family: "type",
      glyph: '<path d="M12 11.5h8l2 2v6l-2 2h-8l-2-2v-6ZM16 11.5V9M8 15v3M24 15v3M14 19h4"/><path d="M13 15.5h1M18 15.5h1"/>',
    },
    "assistant-system": {
      name: "Assistant system",
      definition: "An assistant you converse with to reason, create, research, and sometimes act across broad tasks.",
      test: { field: "system_family", equals: "assistant_system" },
      family: "type",
      glyph: '<path d="M10.5 12a1.5 1.5 0 0 1 1.5-1.5h8a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-4.5l-3.2 2.3v-2.3H12a1.5 1.5 0 0 1-1.5-1.5Z"/>',
    },
    "direct-model-api": {
      name: "Direct model API",
      definition: "A model developer's own API for its own models.",
      test: { field: "service_type", equals: "direct_model_api" },
      family: "type",
      glyph: '<path d="M10.5 16h6.8M14.6 13.2l2.8 2.8-2.8 2.8"/><circle class="badge-dot" cx="20.4" cy="16" r="1.9"/>',
    },
    "cloud-model-platform": {
      name: "Cloud model platform",
      definition: "A cloud provider's platform that serves models from several publishers alongside its own deployment controls.",
      test: { field: "service_type", equals: "cloud_model_platform" },
      family: "type",
      glyph: '<rect x="10.5" y="10.5" width="4.6" height="4.6" rx="1"/><rect x="16.9" y="10.5" width="4.6" height="4.6" rx="1"/><rect x="10.5" y="16.9" width="4.6" height="4.6" rx="1"/><rect x="16.9" y="16.9" width="4.6" height="4.6" rx="1"/>',
    },
    "managed-inference-host": {
      name: "Managed inference host",
      definition: "An infrastructure company that serves selected third-party or open-weight models through its own API.",
      test: { field: "service_type", equals: "managed_inference_host" },
      family: "type",
      glyph: '<rect x="12" y="12" width="8" height="8" rx="1.2"/><path d="M14.5 9.8V12M17.5 9.8V12M14.5 20v2.2M17.5 20v2.2M9.8 14.5H12M9.8 17.5H12M20 14.5h2.2M20 17.5h2.2"/>',
    },
    "routing-aggregator": {
      name: "Routing aggregator",
      definition: "One API that routes each request among upstream models or providers.",
      test: { field: "service_type", equals: "routing_aggregator" },
      family: "type",
      glyph: '<path d="M10.5 16H15l4.2-4.2h2.3M15 16l4.2 4.2h2.3"/><circle class="badge-dot" cx="15" cy="16" r="1.1"/>',
    },
    "desktop-runner": {
      name: "Desktop runner",
      definition: "An app or command you install on your own machine that downloads, stores, and serves models for you.",
      test: { field: "runtime_type", equals: "desktop_runner" },
      family: "type",
      glyph: '<rect x="10" y="11" width="12" height="10" rx="1.4"/><path d="m14.6 13.8 3.6 2.2-3.6 2.2Z"/>',
    },
    "server-engine": {
      name: "Server engine",
      definition: "An inference server built for sustained, batched serving on hardware you operate.",
      test: { field: "runtime_type", equals: "server_engine" },
      family: "type",
      glyph: '<path d="M14.33 12.25 14.84 10.52 17.16 10.52 17.67 12.25 18.41 12.68 20.16 12.25 21.33 14.27 20.08 15.57 20.08 16.43 21.33 17.73 20.16 19.75 18.41 19.32 17.67 19.75 17.16 21.48 14.84 21.48 14.33 19.75 13.59 19.32 11.84 19.75 10.67 17.73 11.92 16.43 11.92 15.57 10.67 14.27 11.84 12.25 13.59 12.68Z"/><circle cx="16" cy="16" r="1.7"/>',
    },
    "embedded-library": {
      name: "Embedded library",
      definition: "Inference code another application embeds, rather than a service you run.",
      test: { field: "runtime_type", equals: "embedded_library" },
      family: "type",
      glyph: '<path d="M16 12.3c-1.5-1.1-3.2-1.5-5.3-1.3v9.2c2.1-.2 3.8.2 5.3 1.3 1.5-1.1 3.2-1.5 5.3-1.3V11c-2.1-.2-3.8.2-5.3 1.3ZM16 12.3v9.2"/>',
    },
    "compatibility-gateway": {
      name: "Compatibility gateway",
      definition: "A self-hosted server that offers a familiar API over one or more local inference backends.",
      test: { field: "runtime_type", equals: "compatibility_gateway" },
      family: "type",
      glyph: '<path d="M11 13.5h9.3M17.8 11l2.5 2.5-2.5 2.5M21 18.5h-9.3M14.2 16l-2.5 2.5 2.5 2.5"/>',
    },
    "language-model": {
      name: "Language model",
      definition: "A model whose documented input and output are text.",
      test: { field: "model_type", equals: "language_model" },
      family: "type",
      glyph: '<path d="M11 12h10M11 15.3h10M11 18.6h6"/>',
    },
    "multimodal-language-model": {
      name: "Multimodal language model",
      definition: "A model that also takes images, audio, video, or documents, and answers mainly in text.",
      test: { field: "model_type", equals: "multimodal_language_model" },
      family: "type",
      glyph: '<rect x="10.5" y="11" width="11" height="10" rx="1.4"/><path d="m10.8 19.2 3.4-3.4 2.8 2.8 1.9-1.9 2.4 2.4"/><circle class="badge-dot" cx="18.6" cy="13.9" r="1.1"/>',
    },
    "image-generation-model": {
      name: "Image generation model",
      definition: "A model whose documented primary output is images.",
      test: { field: "model_type", equals: "image_generation_model" },
      family: "type",
      glyph: '<rect x="9.5" y="11" width="13" height="10" rx="1.4"/><circle class="badge-dot" cx="12.9" cy="14.4" r="1.1"/><path d="m9.9 20.6 4-4 3.1 3.1 2.2-2.2 2.9 2.9"/>',
    },
    "video-generation-model": {
      name: "Video generation model",
      definition: "A model whose documented primary output is video.",
      test: { field: "model_type", equals: "video_generation_model" },
      family: "type",
      glyph: '<rect x="8.5" y="11.5" width="15" height="9.5" rx="1.4"/><path d="m15.2 14.4 3.7 2.1-3.7 2.1Z"/>',
    },
    "audio-generation-model": {
      name: "Audio generation model",
      definition: "A model whose documented primary output is audio.",
      test: { field: "model_type", equals: "audio_generation_model" },
      family: "type",
      glyph: '<path d="M10.8 13.6v4.8M13.8 11.2v9.6M16.8 13.6v4.8M19.8 15.4v1.2"/>',
    },
    "embedding-model": {
      name: "Embedding model",
      definition: "A model whose documented primary output is dense vector representations.",
      test: { field: "model_type", equals: "embedding_model" },
      family: "type",
      glyph: '<circle class="badge-dot" cx="12.5" cy="12.5" r="1"/><circle class="badge-dot" cx="16" cy="12.5" r="1"/><circle class="badge-dot" cx="19.5" cy="12.5" r="1"/><circle class="badge-dot" cx="12.5" cy="16" r="1"/><circle class="badge-dot" cx="16" cy="16" r="1"/><circle class="badge-dot" cx="19.5" cy="16" r="1"/><circle class="badge-dot" cx="12.5" cy="19.5" r="1"/><circle class="badge-dot" cx="16" cy="19.5" r="1"/><circle class="badge-dot" cx="19.5" cy="19.5" r="1"/>',
    },
    "rerank-model": {
      name: "Rerank model",
      definition: "A model whose documented primary output is relevance scores or rankings expressed as text.",
      test: { field: "model_type", equals: "rerank_model" },
      family: "type",
      glyph: '<path d="M13 11v10M13 11l-2.5 2.5M13 11l2.5 2.5M19 21V11M19 21l-2.5-2.5M19 21l2.5-2.5"/>',
    },
    "judgment-model": {
      name: "Judgment model",
      definition: "A model whose documented primary output is safety, quality, or decision labels expressed as text.",
      test: { field: "model_type", equals: "judgment_model" },
      family: "type",
      glyph: '<path d="M11 16.5l3.5 3.5L21.5 12"/>',
    },
    "source-record": {
      name: "Source record",
      definition: "A release listed in the models.dev catalog, shown as attributed metadata. The Atlas has not reviewed it.",
      test: { field: "review_status", equals: "imported" },
      family: "type",
      glyph: '<circle class="badge-dot" cx="11.6" cy="12" r=".95"/><circle class="badge-dot" cx="11.6" cy="16" r=".95"/><circle class="badge-dot" cx="11.6" cy="20" r=".95"/><path d="M14.3 12h7M14.3 16h7M14.3 20h7"/>',
    },
    protocol: {
      name: "Protocol",
      definition: "A machine-readable contract for exchanging messages or capabilities between independently built components.",
      test: { field: "specification_type", equals: "protocol" },
      family: "type",
      glyph: '<circle class="badge-dot" cx="11.5" cy="16" r="1.7"/><circle class="badge-dot" cx="20.5" cy="16" r="1.7"/><path d="M13.8 14.6h4.4M13.8 17.4h4.4"/>',
    },
    "metadata-schema": {
      name: "Metadata schema",
      definition: "A versioned vocabulary for describing something so other tools can discover it.",
      test: { field: "specification_type", equals: "metadata_schema" },
      family: "type",
      glyph: '<rect x="10.5" y="10.5" width="11" height="11" rx="1.4"/><path d="M10.5 14.5h11M14.8 14.5v7"/>',
    },
    "instruction-convention": {
      name: "Instruction convention",
      definition: "A file an agent looks for to read project guidance, without defining a wire protocol.",
      test: { field: "specification_type", equals: "instruction_convention" },
      family: "type",
      glyph: '<path d="M16 10v1.8M16 15.2v1.7M16 20.3V22M11.5 11.8h7.8l1.7 1.7-1.7 1.7h-7.8ZM20.5 16.9h-7.8L11 18.6l1.7 1.7h7.8Z"/>',
    },
    "capability-format": {
      name: "Capability format",
      definition: "A portable package of instructions, scripts, and resources that teaches an agent a reusable capability.",
      test: { field: "specification_type", equals: "capability_format" },
      family: "type",
      glyph: '<path d="M11 13.5h3.3a1.7 1.7 0 1 1 3.4 0H21v3.3a1.7 1.7 0 1 1 0 3.4V22H11Z"/>',
    },
    "package-format": {
      name: "Package format",
      definition: "A bundle contract that ships commands, agents, hooks, or integrations together.",
      test: { field: "specification_type", equals: "package_format" },
      family: "type",
      glyph: '<rect x="10.5" y="10.5" width="11" height="3.2" rx=".8"/><path d="M11.5 13.7V21a.8.8 0 0 0 .8.8h7.4a.8.8 0 0 0 .8-.8v-7.3M14.4 16.4h3.2"/>',
    },
    "skills-bundle": {
      name: "Skills bundle",
      definition: "A set of skill documents a host agent installs together.",
      test: { field: "pack_type", equals: "skills_bundle" },
      family: "type",
      glyph: '<path d="m16 10.4 1.75 3.55 3.9.57-2.82 2.75.66 3.88L16 19.32l-3.49 1.83.66-3.88-2.82-2.75 3.9-.57Z"/>',
    },
    plugin: {
      name: "Plugin",
      definition: "A host plugin whose manifest declares the commands, agents, skills, or hooks the host loads.",
      test: { field: "pack_type", equals: "plugin" },
      family: "type",
      glyph: '<rect x="10.5" y="10.5" width="11" height="11" rx="2.6"/><path d="M16 13.3v5.4M13.3 16h5.4"/>',
    },
    "process-kit": {
      name: "Process kit",
      definition: "A way of working packaged as prompts, commands, subagents, and templates a host follows.",
      test: { field: "pack_type", equals: "process_kit" },
      family: "type",
      glyph: '<path d="M10.5 21.5h3.7v-3.7h3.6v-3.6h3.7v-3.7"/>',
    },
    "vault-bundle": {
      name: "Vault bundle",
      definition: "A knowledge-vault template with the instructions a host follows to keep it up.",
      test: { field: "pack_type", equals: "vault_bundle" },
      family: "type",
      glyph: '<path d="M10.5 12.2a1.2 1.2 0 0 1 1.2-1.2h2.9l1.5 1.7h4.2a1.2 1.2 0 0 1 1.2 1.2v6.9a1.2 1.2 0 0 1-1.2 1.2h-8.6a1.2 1.2 0 0 1-1.2-1.2Z"/>',
    },
    marketplace: {
      name: "Marketplace",
      definition: "A manifest that lists other packs for a host to install. The Atlas does not review its entries.",
      test: { field: "pack_type", equals: "marketplace" },
      family: "type",
      glyph: '<path d="M10.8 14.3 12 11h8l1.2 3.3M10.8 14.3h10.4M11.8 14.3V21h8.4v-6.7M14.6 21v-3.6h2.8V21"/>',
    },
    "ai-company": {
      name: "AI company",
      definition: "An organization whose main business is developing AI models and what it builds on them.",
      test: { field: "lab_type", equals: "ai_company" },
      family: "type",
      glyph: '<path d="M16 10.3c.4 3.1 2.3 5 5.4 5.4-3.1.4-5 2.3-5.4 5.4-.4-3.1-2.3-5-5.4-5.4 3.1-.4 5-2.3 5.4-5.4Z"/>',
    },
    "technology-company": {
      name: "Technology company",
      definition: "A company whose main business is broader than AI models and which develops models through its own units.",
      test: { field: "lab_type", equals: "technology_company" },
      family: "type",
      glyph: '<rect x="11.5" y="10.5" width="9" height="11" rx="1"/><path d="M14 13.6h1M17 13.6h1M14 16.6h1M17 16.6h1M15 21.5v-2.4h2v2.4"/>',
    },
    "public-research": {
      name: "Public research organization",
      definition: "A government-funded, academic, or nonprofit research organization that develops and releases models.",
      test: { field: "lab_type", equals: "public_research" },
      family: "type",
      glyph: '<path d="M13.8 10.5h4.4M14.6 10.5v4.1l-3.5 5.7c-.5.8.1 1.7 1 1.7h7.8c.9 0 1.5-.9 1-1.7l-3.5-5.7v-4.1M12.6 18.2h6.8"/>',
    },
    "local-first": {
      name: "Local-first",
      definition: "Keeps your data on your own device or servers by default. It may still send requests to an online AI model; cloud storage is opt-in.",
      test: { field: "local_first" },
      family: "control",
      glyph: '<path d="M10.5 16.5 16 11.5l5.5 5M12.3 15.5V21h7.4v-5.5"/>',
    },
    "self-hostable": {
      name: "Self-hostable",
      definition: "Ships a service you can deploy and run on infrastructure you control.",
      test: { field: "deployment", anyOf: ["self_hosted"] },
      family: "control",
      glyph: '<rect x="10.5" y="10.5" width="11" height="4.2" rx="1"/><rect x="10.5" y="16.8" width="11" height="4.2" rx="1"/><circle class="badge-dot" cx="13" cy="12.6" r=".8"/><circle class="badge-dot" cx="13" cy="18.9" r=".8"/>',
    },
    "sandboxed-execution": {
      name: "Sandboxed execution",
      definition: "Can run agent actions in a local container or an external sandbox.",
      test: { field: "execution_boundaries", anyOf: ["container", "external_sandbox"] },
      family: "control",
      glyph: '<path d="M16 10 21.5 12.8v6.4L16 22l-5.5-2.8v-6.4ZM10.5 12.8 16 15.6l5.5-2.8M16 15.6V22"/>',
    },
    "browser-control": {
      name: "Browser control",
      definition: "Can operate a web browser as part of its work.",
      test: { field: "agent_capabilities", anyOf: ["browser_control"] },
      family: "capability",
      glyph: '<path d="m12 10.5 9 4.3-3.9 1.4-1.6 4.3Z"/>',
    },
    mcp: {
      name: "MCP",
      definition: "Can use tools and data sources through the Model Context Protocol.",
      test: { field: "agent_capabilities", anyOf: ["mcp"] },
      family: "capability",
      // Official MCP favicon, scaled uniformly into the emblem. Keep the
      // original paths and stroke proportions; attribution: third_party/mcp-logo-LICENSE.txt.
      glyph: '<g transform="translate(8.35 8.35) scale(.085)" stroke-width="12"><path d="M18 84.8528L85.8822 16.9706C95.2548 7.59798 110.451 7.59798 119.823 16.9706V16.9706C129.196 26.3431 129.196 41.5391 119.823 50.9117L68.5581 102.177"/><path d="M69.2652 101.47L119.823 50.9117C129.196 41.5391 144.392 41.5391 153.765 50.9117L154.118 51.2652C163.491 60.6378 163.491 75.8338 154.118 85.2063L92.7248 146.6C89.6006 149.724 89.6006 154.789 92.7248 157.913L105.331 170.52"/><path d="M102.853 33.9411L52.6482 84.1457C43.2756 93.5183 43.2756 108.714 52.6482 118.087V118.087C62.0208 127.459 77.2167 127.459 86.5893 118.087L136.794 67.8822"/></g>',
    },
    "editable-by-you": {
      name: "Editable by you",
      definition: "You can open and change what it keeps, such as notes, memories, or instructions, directly in files or in the app, not only by chatting.",
      test: { field: "human_editable" },
      family: "control",
      glyph: '<path d="m11.5 20.5.7-3 6.6-6.6 2.3 2.3-6.6 6.6Z"/>',
    },
    "graph-retrieval": {
      name: "Graph retrieval",
      definition: "Can recall related memories by following connections in a graph.",
      test: { field: "retrieval_modes", anyOf: ["graph_traversal"] },
      family: "capability",
      glyph: '<path d="M16 12.5 12.5 19M16 12.5 19.5 19M12.5 19h7"/><circle class="badge-dot" cx="16" cy="11.8" r="1.9"/><circle class="badge-dot" cx="12" cy="19.5" r="1.9"/><circle class="badge-dot" cx="20" cy="19.5" r="1.9"/>',
    },
    "plain-files": {
      name: "Plain files",
      definition: "Keeps data in human-readable files, such as Markdown.",
      test: { field: "architectures", anyOf: ["plain_files"] },
      family: "control",
      glyph: '<path d="M12 10h5.5l2.5 2.5V22h-8ZM14.2 15.5h3.6M14.2 18.5h3.6"/>',
    },
    "time-aware-recall": {
      name: "Time-aware recall",
      definition: "Can recall what was true as of a given point in time.",
      test: { field: "retrieval_modes", anyOf: ["temporal"] },
      family: "capability",
      glyph: '<circle cx="16" cy="16" r="5.8"/><path d="M16 12.8V16l2.3 1.5"/>',
    },
    "desktop-app": {
      name: "Desktop app",
      definition: "Available as a desktop application you install and run.",
      test: { field: "deployment", anyOf: ["desktop"] },
      family: "platform",
      glyph: '<rect x="10" y="10.5" width="12" height="8" rx="1"/><path d="M13.5 22h5M16 18.5V22"/>',
    },
    "mobile-app": {
      name: "Mobile app",
      definition: "Available as a mobile application you install and run.",
      test: { field: "deployment", anyOf: ["mobile"] },
      family: "platform",
      glyph: '<rect x="12.5" y="9.5" width="7" height="13" rx="1.5"/><circle class="badge-dot" cx="16" cy="20" r=".8"/>',
    },
    "dedicated-endpoints": {
      name: "Dedicated endpoints",
      definition: "Customers can get isolated serving resources or an endpoint of their own.",
      test: { field: "delivery_modes", anyOf: ["dedicated_endpoint"] },
      family: "platform",
      glyph: '<circle cx="16" cy="16" r="5.8"/><circle class="badge-dot" cx="16" cy="16" r="1.8"/>',
    },
    "reserved-capacity": {
      name: "Reserved capacity",
      definition: "Customers can reserve a defined throughput tier or capacity allocation.",
      test: { field: "delivery_modes", anyOf: ["reserved_capacity"] },
      family: "platform",
      glyph: '<path d="M11.5 21v-4M16 21V11M20.5 21v-7"/>',
    },
    batch: {
      name: "Batch",
      definition: "Accepts asynchronous jobs that trade an immediate response for separate capacity or pricing.",
      test: { field: "delivery_modes", anyOf: ["batch"] },
      family: "capability",
      glyph: '<path d="m10.5 13 5.5-2.8 5.5 2.8-5.5 2.8ZM10.5 16.2 16 19l5.5-2.8M10.5 19.3 16 22l5.5-2.7"/>',
    },
    "apple-metal": {
      name: "Apple Metal",
      definition: "Documented to run on Apple silicon GPUs through Metal.",
      test: { field: "accelerators", anyOf: ["metal"] },
      family: "platform",
      glyph: badgeLettering("MTL"),
    },
    "amd-rocm": {
      name: "AMD ROCm",
      definition: "Documented to run on AMD GPUs through ROCm.",
      test: { field: "accelerators", anyOf: ["rocm"] },
      family: "platform",
      glyph: badgeLettering("ROC"),
    },
    "distributed-serving": {
      name: "Distributed serving",
      definition: "Can spread a model or its requests across several accelerators or hosts.",
      test: { field: "serving_modes", anyOf: ["distributed_serving"] },
      family: "capability",
      glyph: '<rect x="13.8" y="9.8" width="4.4" height="4.4" rx="1"/><rect x="9.8" y="17.8" width="4.4" height="4.4" rx="1"/><rect x="17.8" y="17.8" width="4.4" height="4.4" rx="1"/><path d="M16 14.2v1.8M12 17.8V16h8v1.8"/>',
    },
    npu: {
      name: "NPU",
      definition: "Documented to run on a dedicated neural processing unit.",
      test: { field: "accelerators", anyOf: ["npu"] },
      family: "platform",
      glyph: badgeLettering("NPU"),
    },
    "downloadable-weights": {
      name: "Downloadable weights",
      definition: "The developer publishes the model's weights, so you can download it and run it on hardware you control, under the licence shown on the card.",
      test: { field: "distribution_modes", anyOf: ["downloadable_weights"] },
      family: "control",
      glyph: '<path d="M16 10v7.5M12.8 14.5 16 17.7l3.2-3.2M10.8 18.8v1.7a1 1 0 0 0 1 1h8.4a1 1 0 0 0 1-1v-1.7"/>',
    },
    "developer-api": {
      name: "Developer API",
      definition: "The developer offers the model through its own managed API.",
      test: { field: "distribution_modes", anyOf: ["developer_api"] },
      family: "platform",
      glyph: '<path d="M14 10.5h-.6c-1.1 0-1.7.6-1.7 1.7v1.9c0 .9-.6 1.6-1.5 1.9.9.3 1.5 1 1.5 1.9v1.9c0 1.1.6 1.7 1.7 1.7h.6M18 10.5h.6c1.1 0 1.7.6 1.7 1.7v1.9c0 .9.6 1.6 1.5 1.9-.9.3-1.5 1-1.5 1.9v1.9c0 1.1-.6 1.7-1.7 1.7h-.6"/>',
    },
    "developer-application": {
      name: "Developer application",
      definition: "The developer offers this model through its own hosted application or tool.",
      test: { field: "distribution_modes", anyOf: ["developer_application"] },
      family: "platform",
      glyph: '<rect x="10" y="10.5" width="12" height="11" rx="1.5"/><path d="M10 14h12M13 12.3h.1"/>',
    },
    "third-party-hosting": {
      name: "Third-party hosting",
      definition: "At least one company other than the developer documents hosting this exact model as a service.",
      test: { field: "distribution_modes", anyOf: ["third_party_hosting"] },
      family: "platform",
      glyph: '<path d="M12.8 20.2h6.9a2.4 2.4 0 0 0 .3-4.8 3.9 3.9 0 0 0-7.4-1 2.9 2.9 0 0 0 .2 5.8Z"/>',
    },
  };

  // Order is priority: show every match. Tests enforce MAX_CARD_BADGES; never
  // silently discard a fact if future data exceeds that design budget. Each
  // set opens with its type badges, which all test one field for one value, so
  // exactly one of them matches a well-formed record and it always leads.
  const CARD_BADGE_SETS = {
    "system:agent_system": ["agent-system", "local-first", "sandboxed-execution", "browser-control", "mcp", "self-hostable"],
    "system:memory_system": ["memory-system", "local-first", "editable-by-you", "graph-retrieval", "plain-files", "time-aware-recall"],
    "system:assistant_system": ["assistant-system", "local-first", "self-hostable", "desktop-app", "mobile-app"],
    inference: ["direct-model-api", "cloud-model-platform", "managed-inference-host", "routing-aggregator", "dedicated-endpoints", "reserved-capacity", "batch"],
    runtime: ["desktop-runner", "server-engine", "embedded-library", "compatibility-gateway", "apple-metal", "amd-rocm", "distributed-serving", "npu"],
    model: ["language-model", "multimodal-language-model", "image-generation-model", "video-generation-model", "audio-generation-model", "embedding-model", "rerank-model", "judgment-model", "downloadable-weights", "developer-api", "developer-application", "third-party-hosting"],
    "model-source": ["source-record"],
    spec: ["protocol", "metadata-schema", "instruction-convention", "capability-format", "package-format"],
    pack: ["skills-bundle", "plugin", "process-kit", "vault-bundle", "marketplace"],
    lab: ["ai-company", "technology-company", "public-research"],
    robot: ["robot-humanoid", "robot-quadruped", "robot-arm", "robot-mobile-manipulator", "robot-other"],
  };
  const CARD_BADGE_SET_NAMES = {
    "system:agent_system": "Agent systems",
    "system:memory_system": "Memory systems",
    "system:assistant_system": "Assistant systems",
    inference: "Inference services",
    runtime: "Local runtimes",
    model: "Model releases",
    "model-source": "models.dev source records",
    spec: "Specifications",
    pack: "Agent packs",
    lab: "Labs",
    robot: "Robots",
  };
  const MAX_CARD_BADGES = 6;

  function cardBadgeSetKey(kind, record) {
    if (kind === "system") return `system:${record.system_family}`;
    // A reviewed model takes the reviewed set; an imported row has no reviewed
    // field, so it takes only the source-record type badge. A malformed record
    // or a future status takes none.
    if (kind === "model") {
      if (record.review_status === "reviewed") return "model";
      return record.review_status === "imported" ? "model-source" : "";
    }
    return kind;
  }

  function matchesBadgeTest(record, test) {
    const value = record[test.field];
    if (test.equals !== undefined) return value === test.equals;
    if (!test.anyOf) return value === true;
    return Array.isArray(value) && value.some(item => test.anyOf.includes(item));
  }

  function cardBadges(kind, record) {
    const key = cardBadgeSetKey(kind, record);
    if (!key || !Object.hasOwn(CARD_BADGE_SETS, key)) return [];
    return CARD_BADGE_SETS[key]
      .filter(id => matchesBadgeTest(record, CARD_BADGES[id].test))
      .map(id => ({ id, name: CARD_BADGES[id].name, definition: CARD_BADGES[id].definition, family: CARD_BADGES[id].family }));
  }

  // One entry per badge, in first-listed order, naming every place it appears.
  function cardBadgeGlossary() {
    const entries = new Map();
    for (const [key, ids] of Object.entries(CARD_BADGE_SETS)) {
      for (const id of ids) {
        if (!entries.has(id)) entries.set(id, { id, name: CARD_BADGES[id].name, definition: CARD_BADGES[id].definition, family: CARD_BADGES[id].family, scopes: [] });
        entries.get(id).scopes.push(CARD_BADGE_SET_NAMES[key]);
      }
    }
    return [...entries.values()];
  }

  // Reviewed flags (ADR 042) are a second tier beside badges. A flag records one
  // kind of first-party statement a record's steward publishes about it, in the
  // steward's own words, never an Atlas verdict. Flags share the emblem drawing
  // but not the badge contract: they are not presence tests, sit directly after
  // the type badge outside MAX_CARD_BADGES, never come from cardBadges, and
  // never affect score, sort, the Finder, or comparison.
  const FLAG_FAMILY = "flags";
  const MAKER_RISK_FLAG = "maker_risk_safeguards";
  const REVIEWED_FLAGS = {
    [MAKER_RISK_FLAG]: {
      name: "Maker risk statement",
      family: FLAG_FAMILY,
      glyph: '<path d="M16 12.4v6"/><circle class="badge-dot" cx="16" cy="22.1" r="1.1"/>',
    },
  };
  const FLAG_DISCLAIMER = "This is the developer's own statement, not an Atlas risk rating.";
  const FLAG_NO_STATEMENT_TEXT = "The developer publishes no risk-threshold statement for this release. Absence is not evidence of safety.";
  const FLAG_NOT_EXAMINED_TEXT = "Not yet examined.";

  // Emblems are decoration: the card, the legend, and Taxonomy print the badge
  // name as text (visible or visually hidden) beside them.
  function emblemSVG(familyId, glyph) {
    const inner = glyph ? `<g class="badge-glyph">${glyph}</g>` : "";
    return `<svg class="badge-emblem" viewBox="0 0 32 32" aria-hidden="true" focusable="false"><path class="badge-frame" d="${BADGE_FAMILIES[familyId].frame}"/>${inner}</svg>`;
  }
  // A badge id or a reviewed flag kind id.
  function badgeEmblem(id) {
    const mark = Object.hasOwn(CARD_BADGES, id) ? CARD_BADGES[id]
      : Object.hasOwn(REVIEWED_FLAGS, id) ? REVIEWED_FLAGS[id]
      : null;
    if (!mark) throw new Error(`no badge or reviewed flag "${id}"`);
    return emblemSVG(mark.family, mark.glyph);
  }
  function familyEmblem(familyId) {
    return emblemSVG(familyId, "");
  }
  function collectionEmblem(entry) {
    if (entry.glyph) return emblemSVG("type", entry.glyph);
    if (entry.id === "all") return familyEmblem("type");
    return entry.emblem ? badgeEmblem(entry.emblem) : "";
  }

  // What the Directory legend shows for a scope: the badges its cards can
  // carry, grouped by family, or only the families where cards of every kind
  // mix. null means the scope shows no badges at all.
  function badgeLegend(collection, systemFamily = "") {
    if (collection === "all" || collection === "packs") {
      // All lists reviewed-model cards, which can carry a flag; Packs never does.
      const families = Object.entries(BADGE_FAMILIES).filter(([id]) => collection === "all" || id !== FLAG_FAMILY);
      return { mode: "families", families: families.map(([id, family]) => ({ id, name: family.name, meaning: family.meaning })) };
    }
    const systemKeys = Object.keys(CARD_BADGE_SETS).filter(key => key.startsWith("system:"));
    const keys = collection === "systems" ? (systemFamily ? [`system:${systemFamily}`] : systemKeys)
      : collection === "inference" ? ["inference"]
      : collection === "runtimes" ? ["runtime"]
      : collection === "models" ? ["model", "model-source"]
      : collection === "specifications" ? ["spec"]
      : collection === "labs" ? ["lab"]
      : collection === "robots" ? ["robot"]
      : [];
    const ids = [...new Set(keys.flatMap(key => (Object.hasOwn(CARD_BADGE_SETS, key) ? CARD_BADGE_SETS[key] : [])))];
    if (!ids.length) return null;
    const badges = ids.map(id => ({ id, name: CARD_BADGES[id].name, family: CARD_BADGES[id].family }));
    // A reviewed model card's flag sits after its type badge, so the Models
    // legend lists it there too; the family sort below puts it in place.
    if (collection === "models") badges.push(...Object.entries(REVIEWED_FLAGS).map(([id, flag]) => ({ id, name: flag.name, family: flag.family })));
    const order = Object.keys(BADGE_FAMILIES);
    badges.sort((a, b) => order.indexOf(a.family) - order.indexOf(b.family));
    return { mode: "badges", badges };
  }

  function makerRiskEntry(record) {
    const flags = Array.isArray(record.flags) ? record.flags : [];
    return flags.find(entry => entry && entry.kind === MAKER_RISK_FLAG) || null;
  }

  // Flags a card paints after its type badge. Only a reviewed model with a
  // found statement carries one; "no statement" and "not examined" are said in
  // the dialog, never as an emblem, so an unflagged card claims nothing.
  function cardFlags(kind, record) {
    if (kind !== "model" || record.review_status !== "reviewed") return [];
    const entry = makerRiskEntry(record);
    // A rule-out ("does not reach High") is shown in the record's Risk statements
    // section, never as a card emblem: a warning mark would say the opposite.
    if (!entry || entry.status !== "statement_found" || entry.determination === "below_threshold") return [];
    return [{ id: MAKER_RISK_FLAG, name: REVIEWED_FLAGS[MAKER_RISK_FLAG].name, family: FLAG_FAMILY, entry }];
  }

  function vocabularyName(taxonomy, group, id) {
    const item = ((taxonomy && taxonomy[group]) || []).find(candidate => candidate.id === id);
    return item ? item.name : id;
  }

  function joinPlain(items) {
    if (items.length < 2) return items.join("");
    if (items.length === 2) return `${items[0]} and ${items[1]}`;
    return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
  }

  // Boot carries a found statement's term, domains, determination, and scope
  // (ADR 042), so the emblem's words never wait for the detail file.
  function flagSentence(entry, developer, taxonomy) {
    const domains = joinPlain(entry.domains.map(id => vocabularyName(taxonomy, "flag_domains", id).toLowerCase()));
    const claims = {
      determined: `${developer} states that this release reached “${entry.tier_term}” in ${domains} capability.`,
      precautionary: `${developer} names this release against “${entry.tier_term}” in ${domains} capability, as a precaution.`,
      safeguard_standard: `${developer} states that this release ships under the “${entry.tier_term}” safeguard standard for ${domains} capability.`,
      below_threshold: `${developer} states that this release did not reach “${entry.tier_term}” in ${domains} capability.`,
    };
    const claim = claims[entry.determination];
    const scope = vocabularyName(taxonomy, "flag_scopes", entry.scope);
    return `${claim} The statement covers ${scope.charAt(0).toLowerCase()}${scope.slice(1)}. ${FLAG_DISCLAIMER}`;
  }

  // The tooltip's name line and sentence; the card's hidden text is the sentence.
  function flagEmblemText(entry, developer, taxonomy) {
    return {
      name: `“${entry.tier_term}” · ${vocabularyName(taxonomy, "flag_determinations", entry.determination)}`,
      sentence: flagSentence(entry, developer, taxonomy),
    };
  }

  // What a reviewed model's "Risk statements" section shows in each of the
  // three states. null for anything but a reviewed model: imported rows carry
  // no Atlas conclusion and show nothing.
  function riskStatementView(record, taxonomy) {
    if (record.review_status !== "reviewed") return null;
    const entry = makerRiskEntry(record);
    if (!entry || !["statement_found", "no_statement_found"].includes(entry.status)) {
      return { state: "not_examined", text: FLAG_NOT_EXAMINED_TEXT };
    }
    const checked = {
      url: entry.url || null,
      verifiedAt: entry.verified_at || null,
      confidence: entry.research_confidence ? vocabularyName(taxonomy, "research_confidence_levels", entry.research_confidence) : null,
    };
    if (entry.status === "no_statement_found") return { state: "no_statement_found", text: FLAG_NO_STATEMENT_TEXT, ...checked };
    // The quote, link, date, and confidence arrive with the detail file; until
    // then the section says what boot knows and never reads as unexamined.
    const text = flagEmblemText(entry, record.developer, taxonomy);
    const quoted = typeof entry.statement === "string";
    return {
      state: "statement_found",
      pending: !quoted,
      heading: text.name,
      sentence: text.sentence,
      statement: quoted ? entry.statement : null,
      domains: entry.domains.map(id => vocabularyName(taxonomy, "flag_domains", id)).join(" · "),
      scope: vocabularyName(taxonomy, "flag_scopes", entry.scope),
      ...checked,
    };
  }

  // ADR 038: Atlas can review a release before models.dev lists it. Such a
  // record has source_id null and metadata written by Atlas, so nothing on
  // the page may credit models.dev for it.
  // Model licensing describes reviewed artifacts/terms, never training openness.
  function modelLicenseCategories(sourceModels) {
    return sourceModels.map(item => ({ ...item, name: item.model_name, definition: item.model_definition }));
  }
  const UNLISTED_MODEL_LABEL = "Not yet listed on models.dev";
  function modelSourceLabel(model) {
    return model.source_id || UNLISTED_MODEL_LABEL;
  }
  function modelMetadataAttribution(model) {
    if (model.source_id) {
      return {
        listed: true,
        cardTitle: "From models.dev source metadata, not Atlas reviewed",
        cardPrefix: "From models.dev: ",
        capabilityNote: "These values are imported discovery metadata, not an Atlas capability test.",
        linksHeading: "Source links from models.dev",
        noLinksText: "No source links reported by models.dev.",
      };
    }
    return {
      listed: false,
      cardTitle: "Reviewed by Atlas from developer documentation",
      cardPrefix: "From developer documentation: ",
      capabilityNote: "Reviewed by Atlas from developer documentation, not an Atlas capability test.",
      linksHeading: "Source links",
      noLinksText: "No source links recorded.",
    };
  }
  function modelsKickerText(sourceCount, reviewedCount, unlistedCount) {
    const base = `${sourceCount} models.dev records · ${reviewedCount} Atlas reviewed`;
    return unlistedCount > 0 ? `${base} · ${unlistedCount} not yet on models.dev` : base;
  }

  // Count reviewed releases, never imported metadata or individual licences.
  // Distribution modes overlap: one release contributes once to each mode.
  // Unknown classifications remain visible rather than shrinking denominators.
  function modelAccessSummary(models, sourceModels, distributionModes) {
    const reviewed = models.filter(model => model.review_status === "reviewed");
    const knownSources = new Set(sourceModels.map(item => item.id));
    const sources = [...sourceModels, { id: "", name: "Not classified" }];
    const countModes = records => distributionModes.map(mode => ({
      id: mode.id, name: mode.name,
      count: records.filter(model => (model.distribution_modes || []).includes(mode.id)).length,
    }));
    const rows = sources.map(source => {
      const records = reviewed.filter(model => (knownSources.has(model.source_model) ? model.source_model : "") === source.id);
      return { id: source.id, name: source.name, count: records.length, modes: countModes(records) };
    }).filter(row => row.count > 0);
    return {
      total: reviewed.length,
      excluded: models.length - reviewed.length,
      modes: countModes(reviewed),
      rows,
      missingDistribution: reviewed.filter(model => !distributionModes.some(mode => (model.distribution_modes || []).includes(mode.id))).length,
    };
  }

  // Exact distribution combinations: every reviewed release belongs to
  // exactly one group, so the groups sum to the reviewed total — unlike the
  // overlapping bars, where one release counts once per mode it carries.
  // Groups cover every nonempty combination of the taxonomy modes, observed
  // or not, so the table keeps its shape as data changes; releases with no
  // recorded mode are reported separately as missing, never folded in.
  function modelAccessCombinations(models, distributionModes) {
    const reviewed = models.filter(model => model.review_status === "reviewed");
    const order = new Map(distributionModes.map((mode, index) => [mode.id, index]));
    const nameOf = id => distributionModes[order.get(id)].name;
    const keyOf = model => [...new Set(model.distribution_modes || [])]
      .filter(id => order.has(id))
      .sort((a, b) => order.get(a) - order.get(b))
      .join("+");
    const membersOf = new Map();
    for (const model of reviewed) {
      const key = keyOf(model);
      if (!membersOf.has(key)) membersOf.set(key, []);
      membersOf.get(key).push(model);
    }
    const combos = [];
    for (let mask = 1; mask < (1 << distributionModes.length); mask++) {
      const ids = distributionModes.map(mode => mode.id).filter((_id, index) => mask & (1 << index));
      const key = ids.join("+");
      const members = (membersOf.get(key) || [])
        .map(model => ({ id: model.id, name: model.name }))
        .sort((a, b) => a.name.localeCompare(b.name));
      combos.push({
        key,
        modes: ids,
        label: ids.length === 1 ? `${nameOf(ids[0])} only` : ids.map(nameOf).join(" + "),
        count: members.length,
        members,
      });
    }
    combos.sort((a, b) => b.count - a.count || (a.key < b.key ? -1 : 1));
    return {
      total: reviewed.length,
      groups: combos,
      missing: (membersOf.get("") || []).length,
    };
  }

  const FINDER_DIRECTIONS = [
    { id: "memory_system", label: "Preserve and use knowledge", description: "Notes, documents, recall, personal knowledge, or durable memory for agents.", cue: "I need a memory system" },
    { id: "agent_system", label: "Plan and take action", description: "Coding, research, data analysis, browser work, or a framework for building tool-using agents.", cue: "I need an agent system" },
    { id: "assistant_system", label: "Help across everyday work", description: "A conversational workspace for research, creation, organizational context, or access to several models.", cue: "I need an assistant" },
    { id: "inference_service", label: "Serve and route models", description: "A managed API, cloud platform, model host, or routing layer for production inference.", cue: "I need an inference service" },
    { id: "local_runtime", label: "Run models on hardware I operate", description: "A desktop runner, server engine, embeddable library, or self-hosted compatible gateway.", cue: "I need a local runtime" }
  ];
  const FINDER_GOALS = {
    memory_system: [
      { id: "personal_knowledge", label: "Keep my own notes and knowledge", description: "A workspace for writing, linking, organizing, and revisiting ideas.", roles: ["human_pkm"] },
      { id: "knowledge_assistant", label: "Ask questions over documents", description: "A ready-to-use AI knowledge app or RAG workspace.", roles: ["ai_knowledge_app"] },
      { id: "agent_memory", label: "Give agents durable memory", description: "Memory services, temporal context, or a bridge to human-owned knowledge.", roles: ["agent_memory_service", "context_graph_engine", "memory_bridge"] },
      { id: "ambient_recall", label: "Automatically remember activity", description: "Passive capture for reconstructing digital work and context.", roles: ["ambient_capture"] },
      { id: "memory_infrastructure", label: "Build a custom memory product", description: "Retrieval or context-graph infrastructure for developers.", roles: ["retrieval_infrastructure", "context_graph_engine"], keywords: ["retrieval"] }
    ],
    agent_system: [
      { id: "general_work", label: "Delegate general knowledge work", description: "An end-user agent that plans and completes broad multi-step work across files, web sources, and applications.", roles: ["general_work_agent"] },
      { id: "coding", label: "Write and maintain software", description: "An interactive coding agent or a repeatable coding-agent workflow.", roles: ["coding_agent", "coding_agent_workflow"] },
      { id: "research", label: "Research and synthesize information", description: "A multi-step researcher that gathers sources and produces reports.", roles: ["research_agent"] },
      { id: "analyze_data", label: "Analyze data with natural language", description: "A text-to-SQL or analytics agent that plans, validates, and explains queries.", roles: ["data_analysis_agent"], keywords: ["sql"] },
      { id: "browser", label: "Operate websites or browsers", description: "An agent specialized in browser and graphical interaction.", roles: ["browser_computer_agent"] },
      { id: "persistent", label: "Run a persistent, stateful agent", description: "Identity, memory, schedules, skills, and long-running state.", roles: ["stateful_agent_runtime"] },
      { id: "build_agents", label: "Build and orchestrate agents", description: "A framework for tools, workflows, state, and multi-agent coordination.", roles: ["agent_framework_sdk", "multi_agent_orchestrator"] }
    ],
    assistant_system: [
      { id: "general_assistance", label: "Use one broad AI workspace", description: "A general assistant for research, files, creation, memory, and connected tools.", roles: ["general_ai_assistant"] },
      { id: "enterprise_work", label: "Work across organizational context", description: "A governed assistant grounded in company data, applications, and business actions.", roles: ["enterprise_work_assistant"] },
      { id: "model_choice", label: "Use several models in one place", description: "A consistent chat workspace with first-class model and provider choice.", roles: ["multi_model_chat_client"] }
    ],
    inference_service: [
      { id: "model_developer_api", label: "Use a model developer's API", description: "Call first-party model families through their developer's managed service.", serviceTypes: ["direct_model_api"] },
      { id: "cloud_governance", label: "Deploy through my cloud platform", description: "Use cloud-native identity, regions, networking, and models from several publishers.", serviceTypes: ["cloud_model_platform"] },
      { id: "host_models", label: "Host selected or custom models", description: "Serve open-weight, third-party, or customer-supplied models on managed infrastructure.", serviceTypes: ["managed_inference_host"] },
      { id: "route_models", label: "Route across models and providers", description: "Use one API with provider selection, fallback, or routing policy.", serviceTypes: ["routing_aggregator"] }
    ],
    local_runtime: [
      { id: "personal_machine", label: "Run models on my own computer", description: "A packaged runner that manages download, storage, and local serving.", runtimeTypes: ["desktop_runner"] },
      { id: "serve_workload", label: "Serve a sustained request load", description: "An engine built for batching, concurrency, and multi-accelerator serving.", runtimeTypes: ["server_engine"] },
      { id: "embed_inference", label: "Embed inference in my own software", description: "A library or binary a host application links rather than operates as a service.", runtimeTypes: ["embedded_library"] },
      { id: "self_host_endpoint", label: "Self-host one compatible endpoint", description: "A gateway presenting familiar APIs over interchangeable local backends.", runtimeTypes: ["compatibility_gateway"], keywords: ["gateway"] }
    ]
  };
  const FINDER_PRIORITIES = {
    memory_system: [
      { id: "local_editable", label: "Local, inspectable knowledge", description: "Prefer local-first systems with data people can directly inspect or edit." },
      { id: "local_control", label: "Self-hosting and privacy", description: "Prefer local execution and strong control over stored data." },
      { id: "easy", label: "Low setup and maintenance", description: "Prefer systems that are easier for an individual to operate." },
      { id: "portable", label: "Open and interoperable", description: "Prefer portable formats, APIs, and provider flexibility." },
      { id: "balanced", label: "Best balanced fit", description: "Use the family-specific editorial score as the main tie-breaker." }
    ],
    agent_system: [
      { id: "direct_use", label: "Ready for me to use", description: "Prefer terminal, IDE, or web interfaces over embedded libraries." },
      { id: "developer", label: "Composable developer framework", description: "Prefer libraries and APIs for building a custom agent product." },
      { id: "local", label: "Local execution and control", description: "Prefer local-first agents that can operate on the host." },
      { id: "control", label: "Human control and recovery", description: "Prefer approvals, observability, checkpoints, and recoverability." },
      { id: "balanced", label: "Best balanced fit", description: "Use the family-specific editorial score as the main tie-breaker." }
    ],
    assistant_system: [
      { id: "tools", label: "Tools and connected apps", description: "Prefer assistants that work across files, search, applications, and actions." },
      { id: "continuity", label: "Context and memory", description: "Prefer durable projects, conversation continuity, memory controls, and provenance." },
      { id: "governance", label: "Control and governance", description: "Prefer strong consent, retention, administration, privacy, and deletion controls." },
      { id: "portable", label: "Model and data portability", description: "Prefer model choice, export, APIs, protocols, and open connectors." },
      { id: "balanced", label: "Best balanced fit", description: "Use the family-specific editorial score as the main tie-breaker." }
    ],
    inference_service: [
      { id: "governance", label: "Data governance", description: "Prefer documented retention, training-use, privacy, deletion, and tenant controls." },
      { id: "regions", label: "Regional deployment control", description: "Prefer explicit processing regions, network boundaries, and isolated placement." },
      { id: "portable", label: "API and serving flexibility", description: "Prefer portable interfaces and several documented capacity or deployment modes." },
      { id: "resilience", label: "Traffic resilience", description: "Prefer documented routing, fallback, recovery, or multi-region traffic controls." },
      { id: "balanced", label: "Best balanced fit", description: "Use the inference-service editorial score as the main tie-breaker." }
    ],
    local_runtime: [
      { id: "hardware", label: "Hardware coverage", description: "Prefer runtimes documenting the widest range of processors and accelerators." },
      { id: "formats", label: "Model format breadth", description: "Prefer runtimes that load the widest range of weight formats and quantizations." },
      { id: "serving", label: "Concurrent serving", description: "Prefer documented batching, parallel requests, and distributed serving." },
      { id: "operability", label: "Deployment and visibility", description: "Prefer documented install paths, orchestration, controls, and metrics." },
      { id: "balanced", label: "Best balanced fit", description: "Use the local-runtime editorial score as the main tie-breaker." }
    ]
  };
  const FINDER_DIRECTION_NAMES = { inference_service: "Inference services", local_runtime: "Local runtimes" };
  // dataset keys are camelCase; the matching attribute is kebab-case.
  const datasetAttribute = key => `data-${key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`;
  // A boot record carries only its overall score, so every other dimension this
  // weighting reads may still be in flight. One undefined turns the whole match
  // into NaN and the shortlist's order into whatever the sort happened to do, so
  // a dimension that has not arrived counts as zero — the ordering stays
  // deterministic, the same way recommendationReasons below stays readable.
  const scoreDimension = (project, name) => project.score?.[name] ?? 0;
  function priorityBoost(project, priority) {
    const dimension = name => scoreDimension(project, name);
    if (project.score_profile === "inference_service") {
      if (priority === "governance") return dimension("data_governance") / 2;
      if (priority === "regions") return dimension("regional_deployment_control") / 2;
      if (priority === "portable") return dimension("api_interoperability") / 2 + dimension("serving_flexibility") / 4;
      if (priority === "resilience") return dimension("traffic_resilience") / 2 + dimension("operational_maturity") / 4;
      return dimension("overall") / 3;
    }
    if (project.score_profile === "local_runtime") {
      if (priority === "hardware") return dimension("hardware_accelerator_coverage") / 2;
      if (priority === "formats") return dimension("model_format_support") / 2;
      if (priority === "serving") return dimension("serving_concurrency") / 2 + dimension("api_interoperability") / 4;
      if (priority === "operability") return dimension("deployment_operations") / 2 + dimension("observability_control") / 4;
      return dimension("overall") / 3;
    }
    if (project.system_family === "memory_system") {
      if (priority === "local_editable") return (project.local_first ? 2.2 : 0) + (project.human_editable ? 2 : 0) + (traitList(project, "architectures").includes("plain_files") ? 0.8 : 0);
      // ADR 030 made local_first a data trait, so the boolean is worth half the
      // sovereignty range: where execution happens (self-hosted) decides first.
      if (priority === "local_control") return (project.local_first ? 1 : 0) + (traitList(project, "deployment").includes("self_hosted") ? 1 : 0) + dimension("data_sovereignty") / 5;
      if (priority === "easy") return dimension("operational_simplicity") / 2;
      if (priority === "portable") return dimension("interoperability") / 1.8 + (traitList(project, "architectures").includes("plain_files") ? 0.6 : 0);
      return dimension("overall") / 3;
    }
    if (project.system_family === "agent_system") {
      if (priority === "direct_use") return traitList(project, "agent_interfaces").some(item => ["terminal", "ide", "web_app"].includes(item)) ? 3 : 0;
      if (priority === "developer") return traitList(project, "agent_interfaces").some(item => ["library", "api_sdk"].includes(item)) ? 3 : 0;
      // Same rebalance as local_control above: the host boundary judges where
      // execution happens, local_first judges the data, and sovereignty decides.
      if (priority === "local") return (project.local_first ? 1 : 0) + (traitList(project, "execution_boundaries").includes("host") ? 1 : 0) + dimension("data_sovereignty") / 5;
      if (priority === "control") return dimension("human_control") / 3 + dimension("observability_recovery") / 4;
      return dimension("overall") / 3;
    }
    if (priority === "tools") return dimension("tools_integrations") / 2;
    if (priority === "continuity") return dimension("context_continuity") / 2;
    if (priority === "governance") return dimension("data_governance") / 3 + dimension("human_control") / 4;
    if (priority === "portable") return dimension("interoperability") / 1.8;
    return dimension("overall") / 3;
  }
  // A reason chip quotes a score dimension, which only a detail file carries. It
  // cannot throw, but it can print "Simplicity undefined/10" at a reader when a
  // detail file never arrived, so every dimension here falls back to an em dash.
  function recommendationReasons(project, priority, labelOf) {
    if (project.score_profile === "local_runtime") {
      const reasons = [labelOf("local_runtime_types", project.runtime_type)];
      if (priority === "hardware") reasons.push(`Accelerator coverage ${project.score.hardware_accelerator_coverage ?? "—"}/10`);
      if (priority === "formats") reasons.push(`Model formats ${project.score.model_format_support ?? "—"}/10`);
      if (priority === "serving") reasons.push(`Serving ${project.score.serving_concurrency ?? "—"}/10`);
      if (priority === "operability") reasons.push(`Deployment ${project.score.deployment_operations ?? "—"}/10`, `Observability ${project.score.observability_control ?? "—"}/10`);
      reasons.push(...project.accelerators.slice(0, 2).map(item => labelOf("runtime_accelerators", item)));
      return [...new Set(reasons)].slice(0, 4);
    }
    if (project.score_profile === "inference_service") {
      const reasons = [labelOf("inference_service_types", project.service_type)];
      if (priority === "governance") reasons.push(`Data governance ${project.score.data_governance ?? "—"}/10`);
      if (priority === "regions") reasons.push(`Regional control ${project.score.regional_deployment_control ?? "—"}/10`);
      if (priority === "portable") reasons.push(`API interoperability ${project.score.api_interoperability ?? "—"}/10`, `Serving flexibility ${project.score.serving_flexibility ?? "—"}/10`);
      if (priority === "resilience") reasons.push(`Traffic resilience ${project.score.traffic_resilience ?? "—"}/10`);
      reasons.push(...project.delivery_modes.slice(0, 2).map(item => labelOf("inference_delivery_modes", item)));
      return [...new Set(reasons)].slice(0, 4);
    }
    const reasons = [labelOf("primary_roles", project.primary_role)];
    if (project.local_first) reasons.push("Local-first");
    if (project.system_family === "memory_system") {
      if (project.human_editable) reasons.push("Human-editable data");
      if (priority === "easy") reasons.push(`Simplicity ${project.score.operational_simplicity ?? "—"}/10`);
      if (priority === "portable") reasons.push(`Interoperability ${project.score.interoperability ?? "—"}/10`);
    } else if (project.system_family === "agent_system") {
      const interfaces = traitList(project, "agent_interfaces").slice(0, 2).map(item => labelOf("agent_interfaces", item));
      reasons.push(...interfaces);
      if (priority === "control") reasons.push(`Human control ${project.score.human_control ?? "—"}/10`);
    } else {
      if (priority === "tools") reasons.push(`Tools & integrations ${project.score.tools_integrations ?? "—"}/10`);
      if (priority === "continuity") reasons.push(`Context continuity ${project.score.context_continuity ?? "—"}/10`);
      if (priority === "governance") reasons.push(`Data governance ${project.score.data_governance ?? "—"}/10`);
      if (priority === "portable") reasons.push(`Interoperability ${project.score.interoperability ?? "—"}/10`);
    }
    return [...new Set(reasons)].slice(0, 4);
  }
  // The shortlist is the one surface that reads detail for records nobody has
  // opened: it ranks on the full score dimensions and quotes a tradeoff, and
  // boot carries neither. So a direction and a goal name a bounded candidate set
  // — one goal's classifications, a few dozen records at most — and that set is
  // hydrated before results paint. The fetches start when the goal is chosen, so
  // the priority question usually covers the wait.
  const FINDER_DETAIL_KINDS = { inference_service: "inference", local_runtime: "runtime" };

  // The records a Finder goal can draw on: active systems in its family and
  // role set, or services or runtimes of its type (docs/WEB.md). Collections
  // are passed in rather than read from app state, so the tile counts and the
  // shortlist's candidate set come from one predicate and this can be tested
  // against the real payloads.
  function finderGoalRecords(direction, goalConfig, collections) {
    const { projects, inferenceServices, localRuntimes } = collections;
    if (direction === "inference_service") return inferenceServices.filter(item => goalConfig.serviceTypes.includes(item.service_type));
    if (direction === "local_runtime") return localRuntimes.filter(item => goalConfig.runtimeTypes.includes(item.runtime_type));
    return projects.filter(item => item.status === "active" && item.system_family === direction && goalConfig.roles.includes(item.primary_role));
  }

  // One entry per goal, carrying the count its tile prints. A goal may claim a
  // role another goal in the same direction also claims — context_graph_engine
  // is both agent_memory's and memory_infrastructure's — so these counts are
  // per goal and a direction's total is never their sum.
  function finderGoalEntries(collections) {
    return Object.entries(FINDER_GOALS).flatMap(([direction, goals]) =>
      goals.map(goal => ({ ...goal, direction, eligible: finderGoalRecords(direction, goal, collections).length })));
  }

  // How many active records a direction holds, which its group heading prints
  // beside goals that may overlap.
  function finderDirectionTotal(direction, collections) {
    const { projects, inferenceServices, localRuntimes } = collections;
    if (direction === "inference_service") return inferenceServices.length;
    if (direction === "local_runtime") return localRuntimes.length;
    return projects.filter(item => item.status === "active" && item.system_family === direction).length;
  }

  return {
    BADGE_FAMILIES,
    MAX_CARD_BADGES,
    CARD_BADGES,
    CARD_BADGE_SETS,
    COLLECTIONS,
    COMPARISON_COLLECTIONS,
    FAMILY_SHORT_NAMES,
    FILTER_GROUPS,
    FINDER_DETAIL_KINDS,
    FINDER_DIRECTIONS,
    FINDER_DIRECTION_NAMES,
    FINDER_GOALS,
    FINDER_PRIORITIES,
    FLAG_FAMILY,
    INACTIVE_STATUSES,
    REVIEWED_FLAGS,
    SCOPE_URL_KEYS,
    SCOPE_URL_PARAMS,
    UNLISTED_MODEL_LABEL,
    badgeEmblem,
    badgeLegend,
    buildLabIndex,
    buildLabMembership,
    cardBadgeGlossary,
    cardBadges,
    cardFlags,
    collectionCategories,
    collectionCount,
    collectionEmblem,
    collectionEntries,
    collectionHidden,
    collectionMatchCounts,
    collectionState,
    comparableText,
    compareProjects,
    cycleThemePreference,
    datasetAttribute,
    directoryDefaults,
    directoryStageFromURL,
    editDistance,
    elementLabs,
    familyEmblem,
    familyMatchCounts,
    filterAndSortProjects,
    filterDirectoryEntries,
    filterGroupCounts,
    filterInferenceServices,
    filterLabs,
    filterLocalRuntimes,
    decodeModelPayload,
    filterModels,
    filterPacks,
    filterRobots,
    filterScoredCollection,
    filterSpecifications,
    finderDirectionTotal,
    finderGoalEntries,
    finderGoalRecords,
    flagEmblemText,
    holdsPhrase,
    joinedLabs,
    labDeveloperSummary,
    labDistributionModes,
    labRelations,
    labsForRecord,
    markMonogramName,
    markRecordId,
    matchFinderGoal,
    matchesFamilyAndRoles,
    matchesFilterGroups,
    modelCardDeveloperLabel,
    matchesProject,
    mergePackScopeEntries,
    modelAccessSummary,
    modelAccessCombinations,
    moreFromLabSystems,
    predecessorSystems,
    relatedSystems,
    systemDeploymentSummary,
    systemTraitCooccurrence,
    systemElements,
    modelMetadataAttribution,
    modelSourceLabel,
    modelLicenseCategories,
    modelsKickerText,
    monogramGlyph,
    countryFlag,
    normalizeSearchText,
    packShapedSystems,
    paginate,
    parseRecordReference,
    parseSearchQuery,
    parseViewAlias,
    parseViewId,
    priorityBoost,
    queryMatches,
    readScopeURLParams,
    recommendationReasons,
    recordMatch,
    releaseDate,
    releasesNewestFirst,
    newestDated,
    riskStatementView,
    scopeFromURL,
    successorSystem,
    scopeURLParams,
    scoreDimension,
    SEARCH_SYNONYMS,
    decodeSearchIndex,
    searchFields,
    searchWords,
    shareRecordPath,
    sourceNamespace,
    stemQueryWord,
    suggestNames,
    tokenHit,
    updateComparisonSelection,
  };
});
