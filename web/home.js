// The landing page owns navigation and the first query even while the catalog
// scripts are in flight. Load the scripts in order and
// hand the latest intent to the catalog once it has bound its event handlers.
window.AtlasHome = (() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

  const escapeHTML = (value = "") => String(value).replace(/[&<>'"]/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;","'":"&#39;",'"':"&quot;"}[char]));
  const dataVersions = (() => {
    try {
      return JSON.parse(document.getElementById("data-versions")?.textContent || "{}");
    } catch {
      return {};
    }
  })();

  function stampedURL(file, version = dataVersions[file]) {
    // The deploy stamper emits 12 hex digits. An invalid stamp must never
    // change the request path or supply extra query parameters.
    if (typeof version !== "string" || !/^(?:BUILD|[a-f0-9]{12})$/.test(version)) return file;
    return file + "?v=" + encodeURIComponent(version);
  }

  // Navigation can change while scripts load. Share in-flight requests,
  // including failures, until the normal dataset loader takes ownership.
  const early = new Map();
  const requested = new Set();
  function warm(path) {
    if (requested.has(path)) return;
    requested.add(path);
    const request = loadJSON(path);
    request.catch(() => {}); // The reader can leave before the handoff.
    early.set(path, request);
  }

  async function loadJSON(path) {
    if (early.has(path)) {
      const request = early.get(path);
      early.delete(path);
      return request;
    }
    // Record detail shares one stamp rather than carrying 271 hashes in the page.
    const version = dataVersions[path] || (path.startsWith("app/detail/") ? dataVersions["app/detail"] : undefined);
    const url = stampedURL(path, version);
    const response = await fetch(url, { signal: AbortSignal.timeout?.(20000) });
    if (!response.ok) throw new Error(`Unable to load ${path}`);
    return response.json();
  }

  // Theme: "system" leaves the root unstamped so the OS preference decides;
  // "light" and "dark" stamp data-theme and persist. The inline script in
  // index.html applies a stored choice before first paint; this keeps the
  // control, the storage, and the browser chrome colour in step afterwards.
  const THEME_STORAGE_KEY = "theme";

  function readThemePreference() {
    try {
      const stored = localStorage.getItem(THEME_STORAGE_KEY);
      return stored === "light" || stored === "dark" ? stored : "system";
    } catch {
      return "system";
    }
  }

  function syncThemeColor() {
    const background = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
    const meta = $('meta[name="theme-color"]');
    if (meta && background) meta.setAttribute("content", background);
  }

  function applyThemePreference(preference) {
    if (preference === "system") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = preference;
    try {
      if (preference === "system") localStorage.removeItem(THEME_STORAGE_KEY);
      else localStorage.setItem(THEME_STORAGE_KEY, preference);
    } catch {
      // Storage may be unavailable; the choice still applies for this page.
    }
    $("#theme-toggle")?.setAttribute("aria-label", `Theme: ${preference}`);
    syncThemeColor();
  }

  function bindTheme() {
    applyThemePreference(readThemePreference());
    $("#theme-toggle")?.addEventListener("click", () => applyThemePreference(({ system: "light", light: "dark", dark: "system" })[readThemePreference()]));
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", syncThemeColor);
  }

  // Docs groups the explanatory views so the primary row stays on the catalog
  // loop. It is a plain menu: toggle on click, close on Escape, outside click,
  // or selection, with focus returned to the button on Escape.
  function closeDocsMenu({ focusButton = false } = {}) {
    const menu = $("#docs-menu-list");
    const button = $(".docs-button");
    if (!menu || !button || menu.hidden) return;
    menu.hidden = true;
    button.setAttribute("aria-expanded", "false");
    if (focusButton) button.focus();
  }

  function initDocsMenu() {
    const button = $(".docs-button");
    const menu = $("#docs-menu-list");
    if (!button || !menu) return;
    button.addEventListener("click", () => {
      const open = menu.hidden;
      menu.hidden = !open;
      button.setAttribute("aria-expanded", String(open));
    });
    menu.addEventListener("keydown", event => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeDocsMenu({ focusButton: true });
      }
    });
    document.addEventListener("click", event => {
      if (!menu.hidden && !event.target.closest(".docs-menu")) closeDocsMenu();
    });
    document.addEventListener("keydown", event => {
      if (event.key === "Escape") closeDocsMenu();
    });
  }

  const mobile = window.matchMedia("(max-width: 767px)");
  const startup = new AbortController();
  const listen = (node, type, fn) => node.addEventListener(type, fn, { signal: startup.signal });
  const api = { loadJSON, closeDocsMenu, family: "agent_system" };
  let names;
  function warmSearch() {
    names ??= loadJSON("app/views/quick-search.json").then(rows => {
      if (!Array.isArray(rows) || !rows.every(row => Array.isArray(row) && row.every(field => typeof field === "string"))) throw new Error("Invalid name index");
      return rows;
    }).catch(() => { names = null; return []; });
    return names;
  }
  // The label preview is provisional. Full matching, ordering and URL updates
  // belong to the results view, which takes over as soon as it can.
  function preview(input = $("#door-search"), line = $("#name-preview")) {
    const query = input.value.trim().toLowerCase();
    if (!query) { line.hidden = true; return; }
    warmSearch().then(rows => {
      if (query !== input.value.trim().toLowerCase() || (line.id === "name-preview" ? startup.signal.aborted : !api.startingAll())) return;
      const matches = rows.filter(row => row.some(field => field.toLowerCase().includes(query)));
      line.textContent = matches.length
        ? "Name matches include " + matches.slice(0, 3).map(row => row[0]).join(", ") + ". Searching the full catalog…"
        : "Searching the full catalog…";
      line.hidden = false;
    });
  }
  // Use the real search field from the first tap, including on phones
  // where a delayed focus call cannot summon the keyboard.
  let firstEntries;
  api.startingAll = () => !$("#all-start").hidden;
  api.beginAll = (focus, term = "") => {
    const input = $("#results-search");
    document.documentElement.classList.remove("loading-route");
    $("#directory").classList.add("starting-all", "is-results");
    $('[data-mobile-nav="home"]').removeAttribute("aria-current");
    $('[data-mobile-nav="search"]').setAttribute("aria-current", "page");
    $("#results-bar").hidden = $("#all-start").hidden = false;
    if (!$("#all-start").dataset.term) input.value = term;
    if (!$("#all-start").dataset.term) window.scrollTo({ top: 0 });
    if (focus) input.focus({ preventScroll: true });
    showEarlyMatches();
  };
  function earlyLink(ref, name, detail, label, term = "") {
    const query = term ? "&amp;q=" + encodeURIComponent(term) : "";
    return `<a class="project-card" href="?collection=all${query}&amp;record=${encodeURIComponent(ref)}" data-first-entry="${escapeHTML(ref)}">
      <span class="family-label">${escapeHTML(label)}</span><h2>${escapeHTML(name)}</h2><p>${escapeHTML(detail)}</p></a>`;
  }
  function showEarlyMatches() {
    if (!api.startingAll()) return;
    const input = $("#results-search");
    const progress = $("#all-progress");
    const links = $("#all-start nav");
    const start = $("#all-start");
    if (start.dataset.term) {
      if (start.dataset.term === input.value) return;
      delete start.dataset.term;
      links.replaceChildren();
    }
    links.hidden = Boolean(input.value.trim());
    progress.textContent = links.hidden ? "Searching the catalog…" : "Loading the full A–Z list…";
    if (links.hidden) {
      const term = input.value;
      const search = window.atlasSearch;
      if (search?.term !== term) return preview(input, progress);
      return search.initial.then(page => {
        if (!api.startingAll() || input.value !== term) return;
        if (!page?.rows?.length) return preview(input, progress);
        start.dataset.term = term;
        start.dataset.count = page.count;
        links.hidden = false;
        links.setAttribute("aria-label", "Search results");
        progress.textContent = page.count + (page.count === 1 ? " entry" : " entries") + " · Loading filters…";
        links.innerHTML = page.rows.map(([ref, name, maker]) =>
          earlyLink(ref, name, maker, ref.split(":")[0], term)).join("");
      });
    }
    firstEntries ??= loadJSON("app/views/all-start.json");
    firstEntries.then(rows => {
      if (!api.startingAll() || links.hidden || links.childElementCount) return;
      links.innerHTML = rows.map(row => earlyLink(row.ref, row.name, row.description, row.label)).join("");
    }).catch(() => { firstEntries = null; });
  }
  $("#results-search").addEventListener("input", showEarlyMatches);
  api.endAll = (cancel = false) => {
    if (!api.startingAll()) return;
    $("#directory").classList.remove("starting-all", "is-results");
    $('[data-mobile-nav="search"]').removeAttribute("aria-current");
    $('[data-mobile-nav="home"]').setAttribute("aria-current", "page");
    $("#all-start").hidden = true;
    if (cancel) {
      delete $("#all-start").dataset.term;
      $("#all-start nav").replaceChildren();
      $("#results-bar").hidden = true;
      $("#results-search").value = "";
    }
  };
  const scripts = new Map();
  const scriptAttempts = new Map();
  function loadScript(file) {
    if (!scripts.has(file)) {
      scripts.set(file, new Promise((resolve, reject) => {
        const tag = document.createElement("script");
        tag.async = false;
        // WebKit can reuse a failed preload for the same URL. Keep the
        // deploy hash but give each explicit retry a fresh request.
        const attempt = scriptAttempts.get(file) || 0;
        scriptAttempts.set(file, attempt + 1);
        const url = stampedURL(file);
        tag.src = attempt ? url + (url.includes("?") ? "&" : "?") + "retry=" + attempt : url;
        tag.onload = resolve;
        tag.onerror = () => { scripts.delete(file); tag.remove(); reject(new Error(file)); };
        document.head.append(tag);
      }));
    }
    return scripts.get(file);
  }
  function catalog() {
    // app.js reads AppCore during evaluation. Only run it after a successful
    // core load, so a failed request can safely be retried in this document.
    if (!document.querySelector('link[data-catalog]')) {
      const link = document.createElement("link");
      link.rel = "preload";
      link.as = "script";
      link.dataset.catalog = "";
      link.href = stampedURL("app.js");
      document.head.append(link);
    }
    return loadScript("app-core.js").then(() => loadScript("app.js"));
  }
  // Only exact, unfiltered entry points have a known first page. A
  // comparison, saved page, query or other facet must restore as-is.
  function startingOrder(action, params) {
    if (action.openStage === "model") return "release";
    if (action.openCollection === "models" && !action.facetKey) return "score";
    if (!action.restore) return null;
    if (params.size === 1 && (params.get("collection") === "models" || params.get("view") === "models")) return "score";
    if (params.size === 3 && params.get("collection") === "models"
        && params.get("reviewed") === "1" && params.get("sort") === "release") return "release";
    return null;
  }

  let firstModels;
  let pendingPreview;
  function showFirstModels(data, order) {
    const rows = data[order];
    if (!rows?.length || $("#door-search").value) return;
    const newest = order === "release";
    const query = newest ? "?collection=models&reviewed=1&sort=release" : "?collection=models";
    const cards = rows.map(row => {
      const href = query + "&record=" + encodeURIComponent("model:" + row.id);
      return `<article class="project-card model-card">
        <div class="card-top"><div class="card-identity"><span class="card-mark card-monogram" aria-hidden="true">${escapeHTML(row.glyph)}</span><div><p class="family-label">${escapeHTML(row.type)}</p><h2>${escapeHTML(row.name)}</h2><div class="repo">${escapeHTML(row.developer)}</div></div></div><div class="score-ring" aria-label="Model-access score ${escapeHTML(row.score)} out of 10">${escapeHTML(row.score)}</div></div>
        <div class="license-row"><span class="source-badge">${escapeHTML(row.source)}</span>${row.licenses.map(id => `<span class="license-badge">${escapeHTML(id)}</span>`).join("")}${row.declared ? '<span class="review-badge">Publisher-declared license</span>' : ""}</div>
        <p>${escapeHTML(row.description)}</p>
        <div class="card-footer"><a class="card-open" data-start-model="${escapeHTML(row.id)}" href="${escapeHTML(href)}">View details<span class="visually-hidden"> for ${escapeHTML(row.name)}</span> →</a></div>
      </article>`;
    }).join("");
    $("#model-start").dataset.order = order;
    $("#model-start-title").textContent = newest ? "Newest reviewed models" : "Models by access score";
    $("#models-kicker").textContent = data.kicker;
    $(".result-count").textContent = (newest ? data.reviewed : data.total) + " models · Loading filters and more results…";
    $(".project-grid").setAttribute("aria-label", $("#model-start-title").textContent);
    $(".project-grid").innerHTML = cards;
    $("#filter-rail .filter-groups").textContent = "Loading filters…";
    toggleFirstModels(true);
    window.scrollTo({ top: 0 });
  }

  function toggleFirstModels(open) {
    document.documentElement.classList.remove("loading-route");
    if (open === $("#directory").classList.contains("starting-models")) return;
    $("#directory").classList.toggle("starting-models", open);
    $("#directory").classList.toggle("is-results", open);
    $("#directory-title").classList.toggle("visually-hidden", open);
    $("#results-frame").classList.toggle("has-rail", open);
    for (const node of $$('#model-start, #results-frame, #filter-rail, .collection-panel, [data-scope-note="models"]')) node.hidden = !open;
    for (const node of $$('#hero-kicker, #front-door, [data-scope-note="all"]')) node.hidden = open;
    if (!open) {
      $(".project-grid").replaceChildren();
      $("#filter-rail .filter-groups").replaceChildren();
      $("#model-start-search").value = "";
    }
  }

  function showError(label, retry, { partial = false } = {}) {
    pendingPreview = null;
    if (!partial) api.endAll(true);
    toggleFirstModels(false);
    const node = $("#load-status");
    node.hidden = false;
    node.textContent = label + " ";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "link-button";
    button.textContent = "Retry";
    button.onclick = () => { node.hidden = true; retry(); };
    node.append(button);
  }
  api.showError = showError;
  let intent = 0;
  async function start(action) {
    const serial = ++intent;
    if (serial > 1) { toggleFirstModels(false); api.endAll(true); }
    const status = $("#load-status");
    status.textContent = "Loading…";
    status.hidden = false;
    try {
      const params = new URLSearchParams(location.search);
      const all = action.restore && (params.get("collection") === "all" || params.has("q"))
        && [...params.keys()].every(key => key === "q" || key === "collection")
        && (!params.has("collection") || params.get("collection") === "all");
      if (all || action.openCollection === "all" || action.mobileNav === "search") {
        api.beginAll(action.mobileNav === "search", all ? params.get("q") || "" : "");
      }
      const order = startingOrder(action, params);
      if (order) {
        pendingPreview = serial;
        firstModels ??= loadJSON("app/views/model-start.json");
        firstModels.then(data => {
          if (serial === intent && serial === pendingPreview && !startup.signal.aborted) showFirstModels(data, order);
        }).catch(() => { firstModels = null; });
      }
      const scriptsReady = catalog();
      warm("taxonomy.json");
      // Start A–Z data before the scripts finish, so the preview hands
      // off to a complete first page on ordinary connections.
      if (action.openCollection === "all" || (all && !params.get("q"))) {
        for (const key of ["systems", "models", "labs", "inference", "runtimes", "robots", "packs", "specifications"]) warm("app/" + key + ".json");
        warm("app/views/lab-links.json");
      }
      const directModels = action.restore && (params.get("view") === "models"
        || (!params.get("view") && (params.get("collection") === "models"
          || params.get("record")?.startsWith("model:") || params.get("compare")?.startsWith("model:"))));
      if (directModels || action.openStage === "model" || action.openCollection === "models") {
        // A restored search or later page can need prose outside either first page.
        warm("app/models.json");
        warm("app/views/lab-map.json");
        if (directModels && (params.has("q") || Number(params.get("page")) > 1)) warm("app/views/model-descriptions.json");
      }
      await Promise.all([scriptsReady, ensureHome()]);
      if (intent !== serial) return;
      await api.open(action, () => serial === intent);
    } catch (error) {
      if (serial === intent) showError("Could not load the directory.", () => start(action));
      console.warn("Directory load failed", error);
    }
  }

  function syncFamily() {
    $$("[data-element-family-tab]").forEach(el => el.setAttribute("aria-pressed", String(el.dataset.elementFamilyTab === api.family)));
    $$("[data-element-family]").forEach(el => el.classList.toggle("mobile-family-active", el.dataset.elementFamily === api.family));
  }
  function render(data) {
    const elementGroups = data.groups;
    const MOBILE_ELEMENT_FAMILIES = ["agent_system", "memory_system", "assistant_system"];
    $("#data-date").textContent = "Data updated " + data.date;
    $("#directory-count").textContent = data.tiles.find(item => item.id === "all").count.toLocaleString("en-US");
    $("#door-jobs").innerHTML = data.jobs.map(goal => {
      return `<li><button type="button" class="door-job" data-door-direction="${escapeHTML(goal.direction)}" data-door-goal="${escapeHTML(goal.id)}">${escapeHTML(goal.label)}</button></li>`;
    }).join("");
    const elementMarks = role => role.owners.length ? `<span class="element-marks" data-element-marks="${escapeHTML(role.id)}" aria-hidden="true"></span>` : "";
    $("#elements-count").textContent = `${elementGroups.reduce((sum, group) => sum + group.count, 0)} active systems · ${elementGroups.reduce((sum, group) => sum + group.roles.length, 0)} operational roles`;
    const tabGroups = MOBILE_ELEMENT_FAMILIES
      .map(id => elementGroups.find(group => group.id === id))
      .filter(Boolean)
      .concat(elementGroups.filter(group => !MOBILE_ELEMENT_FAMILIES.includes(group.id)));
    $("#element-family-tabs").innerHTML = tabGroups.map(group => `<button type="button" data-element-family-tab="${escapeHTML(group.id)}" aria-pressed="false" aria-controls="element-group-${escapeHTML(group.id)}">${escapeHTML(group.short)}</button>`).join("");
    $("#element-groups").innerHTML = elementGroups.map(group => `<section class="element-group" id="element-group-${escapeHTML(group.id)}" data-element-family="${escapeHTML(group.id)}" aria-labelledby="element-family-${escapeHTML(group.id)}">
      <div class="element-family-heading"><h3 id="element-family-${escapeHTML(group.id)}">${escapeHTML(group.name)}</h3><span>${group.count} active</span></div>
      <div class="element-tiles">${group.roles.map(role => `<button type="button" class="element-tile" data-element="${escapeHTML(role.id)}" aria-pressed="false"${role.count ? "" : " disabled"} aria-label="${escapeHTML(role.name)}, ${role.count} active systems. Show these systems"><span class="element-count">${role.count}</span><span class="element-symbol" aria-hidden="true">${escapeHTML(role.symbol)}</span><span class="element-name">${escapeHTML(role.name)}</span>${elementMarks(role)}</button>`).join("")}</div></section>`).join("");

    syncFamily();
    $("#collection-index").innerHTML = data.tiles.map(entry => {
      const { count, note, categories } = entry;
      const recent = entry.recent.map(row => `<span class="card-mark card-monogram" data-mark="${escapeHTML(row.id)}" aria-hidden="true">${escapeHTML(row.glyph)}</span>`).join("");
      const marks = recent ? `<span class="tile-marks" aria-hidden="true">${recent}</span>` : "";
      const categoryList = categories.length
        ? `<ul class="tile-categories" role="list">${categories.map(category => `<li><button type="button" class="tile-category" data-open-collection="${escapeHTML(entry.id)}" data-facet-key="${escapeHTML(category.key)}" data-facet-value="${escapeHTML(category.value)}">${escapeHTML(category.label)} <strong>${category.count}</strong></button></li>`).join("")}</ul>`
        : "";
      return `<article class="tile${entry.id === "all" ? " tile-wide" : ""}" data-tile="${escapeHTML(entry.id)}">
        <button type="button" class="tile-open" data-open-collection="${escapeHTML(entry.id)}">${entry.emblem}<span class="tile-name">${escapeHTML(entry.name)}</span><span class="tile-count"><strong>${count}</strong>${note ? `<small>${escapeHTML(note)}</small>` : ""}</span></button>
        ${categoryList}${marks}
      </article>`;
    }).join("");
  }
  function paintHomeMarks(marks) {
    for (const role of api.summary.groups.flatMap(group => group.roles)) {
      const strip = $(`[data-element-marks="${CSS.escape(role.id)}"]`);
      if (!strip) continue;
      const labs = role.owners;
      const remaining = limit => labs.length > limit ? `+${labs.length - limit}` : "";
      strip.title = `Organizations in this role: ${labs.map(lab => lab.name).join(", ")}`;
      const icons = labs.slice(0, 3).map(lab => `<span class="card-mark" data-mark="${escapeHTML(lab.id)}" aria-hidden="true"></span>`);
      strip.innerHTML = `${icons.join("")}<span class="element-more-desktop">${remaining(3)}</span><span class="element-more-mobile">${remaining(2)}</span>`;
    }
    for (const el of $$("#front-door [data-mark]")) {
      const body = marks[el.dataset.mark];
      if (!body) continue;
      el.classList.remove("card-monogram");
      el.innerHTML = `<svg viewBox="0 0 24 24">${body}</svg>`;
    }
  }
  function ensureHome() {
    if (api.ready) return api.ready;
    api.ready = loadJSON("app/views/home.json").then(data => {
      render(data);
      api.summary = data;
      if (!location.search) api.marks();
      return data;
    }).catch(error => {
      api.ready = null;
      showError("Could not load the catalog overview.", () => ensureHome().catch(() => {}));
      throw error;
    });
    return api.ready;
  }
  let marks;
  api.marks = () => {
    marks ??= loadJSON("app/views/home-marks.json").then(paintHomeMarks).catch(() => { marks = null; });
  };
  api.detach = () => {
    startup.abort();
    $("#name-preview").hidden = true;
    const input = $("#model-start-search");
    const box = $("#results-search");
    const all = api.startingAll() && { value: box.value, focus: document.activeElement === box,
      start: box.selectionStart, end: box.selectionEnd, ref: document.activeElement?.dataset.firstEntry };
    const handoff = { all, query: input.value, search: document.activeElement === input, model: document.activeElement?.dataset.startModel };
    toggleFirstModels(false);
    return handoff;
  };

  function syncLayout() {
    const tools = $(".header-tools");
    const more = $("#mobile-more");
    const focused = document.activeElement;
    const inTools = tools.contains(focused);
    const inMenu = more.contains(focused);
    const family = focused?.closest("[data-element-family]")?.dataset.elementFamily;
    if (family) { api.family = family; syncFamily(); }
    if (more.open) more.close();
    (mobile.matches ? $("#mobile-tools") : $(".site-header")).append(tools);
    if (inTools && !mobile.matches) focused.focus();
    else if (inMenu && !mobile.matches) $(".docs-button").focus();
    else if (inTools && mobile.matches) $('[data-mobile-nav="more"]').focus();
  }
  bindTheme();
  initDocsMenu();
  syncLayout();
  listen(mobile, "change", syncLayout);
  $('[data-mobile-nav="home"]').setAttribute("aria-current", "page");
  listen(document, "click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    const d = button.dataset;
    if (d.elementFamilyTab) { api.family = d.elementFamilyTab; syncFamily(); return; }
    if (d.mobileNav === "search" && api.startingAll()) { $("#results-search").focus(); return; }
    if (d.mobileNav === "more") { $("#mobile-more").showModal(); return; }
    if (button.id === "mobile-more-close") { $("#mobile-more").close(); return; }
    if (d.mobileView) $("#mobile-more").close();
    if (d.openView) closeDocsMenu();
    if (d.mobileNav === "home" || d.tab === "directory") {
      if (api.startingAll() && location.search) {
        try { history.pushState(null, "", location.pathname); } catch {}
        api.marks();
      }
      ++intent;
      api.endAll(true);
      toggleFirstModels(false);
      $("#name-preview").hidden = true;
      $("#load-status").hidden = true;
      window.scrollTo({ top: 0 });
      return;
    }
    if (d.tab || d.openTab || d.openView || d.mobileNav || d.mobileView || d.openStage || d.element || d.openCollection || d.doorGoal) start({ ...d });
  });
  listen($("#mobile-more"), "click", event => { if (event.target === $("#mobile-more")) event.target.close(); });
  listen(document, "keydown", event => {
    if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || event.target.closest("input, textarea, select, dialog")) return;
    event.preventDefault();
    if (api.startingAll()) $("#results-search").focus();
    else if (!$("#model-start").hidden) $("#model-start-search").focus();
    else if (mobile.matches) start({ mobileNav: "search" });
    else $("#door-search").focus();
  });
  listen($("#door-search"), "focus", warmSearch);
  listen(document, "pointerdown", event => {
    if (event.target.closest("[data-element], [data-open-stage], [data-open-collection], [data-door-goal], [data-open-view], [data-tab=finder]")) catalog().catch(() => {});
  });
  listen($("#door-search"), "input", () => {
    preview();
    if ($("#door-search").value) start({ query: true });
    else { ++intent; $("#load-status").hidden = true; }
  });
  listen(window, "popstate", () => start({ restore: true }));
  ensureHome().catch(() => {});
  if (location.search) start({ restore: true });
  return api;
})();
