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

  // Search can open the keyboard before the catalog loads. Keep these
  // listeners across the handoff, even if the focused input never changes.
  function bindMobileKeyboard() {
    const viewport = window.visualViewport;
    const syncKeyboard = () => {
      const editing = document.activeElement?.matches("input, textarea, select");
      document.body.classList.toggle("mobile-keyboard", Boolean(editing && viewport && viewport.scale === 1 && window.innerHeight - viewport.height > 120));
    };
    viewport?.addEventListener("resize", syncKeyboard);
    document.addEventListener("focusin", syncKeyboard);
    document.addEventListener("focusout", () => requestAnimationFrame(syncKeyboard));
    syncKeyboard();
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
  const api = { loadJSON, closeDocsMenu, syncFamily, modelHeader, family: "agent_system" };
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
    input.value = term;
    window.scrollTo({ top: 0 });
    if (focus) input.focus({ preventScroll: true });
    showEarlyMatches();
  };
  function showEarlyMatches() {
    if (!api.startingAll()) return;
    const input = $("#results-search");
    const progress = $("#all-progress");
    const links = $("#all-start nav");
    links.hidden = Boolean(input.value.trim());
    progress.textContent = links.hidden ? "Searching the catalog…" : "Loading the full A–Z list…";
    if (links.hidden) return preview(input, progress);
    firstEntries ??= loadJSON("app/views/all-start.json");
    firstEntries.then(rows => {
      if (!api.startingAll() || links.hidden || links.childElementCount) return;
      links.innerHTML = rows.map(row => `<a class="project-card" href="?collection=all&amp;record=${encodeURIComponent(row.ref)}" data-first-entry="${escapeHTML(row.ref)}">
        <span class="family-label">${escapeHTML(row.label)}</span><h2>${escapeHTML(row.name)}</h2><p>${escapeHTML(row.description)}</p></a>`).join("");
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
      $("#results-bar").hidden = true;
      $("#results-search").value = "";
    }
  };
  const assets = new Map();
  const attempts = new Map();
  function loadAsset(file) {
    if (!assets.has(file)) {
      assets.set(file, new Promise((resolve, reject) => {
        const css = file.endsWith(".css");
        const tag = document.createElement(css ? "link" : "script");
        if (css) tag.rel = "stylesheet";
        else tag.async = false;
        // WebKit can reuse a failed preload for the same URL. Keep the
        // deploy hash but give each explicit retry a fresh request.
        const attempt = attempts.get(file) || 0;
        attempts.set(file, attempt + 1);
        const url = stampedURL(file);
        tag[css ? "href" : "src"] = attempt ? url + (url.includes("?") ? "&" : "?") + "retry=" + attempt : url;
        tag.onload = resolve;
        tag.onerror = () => { assets.delete(file); tag.remove(); reject(new Error(file)); };
        document.head.append(tag);
      }));
    }
    return assets.get(file);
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
    return Promise.all([
      loadAsset("catalog.css"),
      loadAsset("app-core.js").then(() => loadAsset("app.js")),
    ]);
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
  // The initial linked cards and the full catalog share a heading. Only
  // the full catalog has release dates and the joined developer marks.
  function modelHeader({ name, developer, type, mark, score, date }) {
    const scoreMarkup = score == null ? "" : `<div class="score-ring" aria-label="Model-access score ${escapeHTML(score)} out of 10">${escapeHTML(score)}</div>`;
    const released = date ? ` · <span class="visually-hidden">Released </span><time>${escapeHTML(date)}</time>` : "";
    return `<div class="card-top"><div class="card-identity">${mark}<p class="family-label">${escapeHTML(type)}</p></div>${scoreMarkup}</div>
      <div class="model-title"><h2>${escapeHTML(name)}</h2><div class="repo">${escapeHTML(developer)}${released}</div></div>`;
  }

  function showFirstModels(data, order) {
    const rows = data[order];
    if (!rows?.length || $("#door-search").value) return;
    const newest = order === "release";
    const query = newest ? "?collection=models&reviewed=1&sort=release" : "?collection=models";
    const cards = rows.map(row => {
      const href = query + "&record=" + encodeURIComponent("model:" + row.id);
      return `<article class="project-card model-card">
        ${modelHeader({ ...row, mark: `<span class="card-mark card-monogram" aria-hidden="true">${escapeHTML(row.glyph)}</span>` })}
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
        Promise.all([firstModels, loadAsset("catalog.css")]).then(([data]) => {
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

  function syncFamily(family = api.family) {
    api.family = family;
    $$("[data-element-family-tab]").forEach(el => el.setAttribute("aria-pressed", String(el.dataset.elementFamilyTab === api.family)));
    $$("[data-element-family]").forEach(el => el.classList.toggle("mobile-family-active", el.dataset.elementFamily === api.family));
  }

  // Decorative terrain, independent of counts or rankings. Draw it once,
  // only on the landing page. CSS supplies the colours in either theme.
  function drawTerrain() {
    const terrain = $(".door-terrain");
    if (terrain.childElementCount) return;
    const peaks = [
      [-.44, .04, .33, .21, .58, "cyan"],
      [.13, -.27, .32, .32, 1.14, "coral"],
      [.58, .32, .25, .23, .55, "violet"],
    ];
    function point(x, z) {
      let height = .075 * Math.cos(7 * x + 4 * z) * Math.sin(5 * z - x);
      for (const [cx, cz, w, d, h] of peaks) {
        height += h * Math.exp(-(((x - cx) / w) ** 2 + ((z - cz) / d) ** 2));
      }
      return `${(257 + x * 201 + z * 67).toFixed(1)},${(201 + z * 60 - x * 32 - height * 128).toFixed(1)}`;
    }
    // Paint from back to front, hiding the mesh behind each ridge.
    let previous;
    const rows = Array.from({ length: 41 }, (_, i) => {
      const row = Array.from({ length: 101 }, (_, j) => point(j / 50 - 1, i / 20 - 1));
      const line = "M" + row.join("L");
      const depth = previous ? row.map((p, j) => j % 2 ? "" : `M${p}L${previous[j]}`).join("") : "";
      previous = row;
      return `<path class="terrain-fill" d="${line}V340H-50Z"/><path class="terrain-line" d="${line}${depth}"/>`;
    });
    const pins = peaks.map(([x, z, , , , ink], index) => {
      const y = [-46, -24, -48][index];
      return `<g transform="translate(${point(x, z)})" color="var(--${ink})" fill="currentColor">
        <path d="M0 0V${y}" stroke="currentColor" stroke-width="1.6" stroke-dasharray="3 3"/>
        <circle r="4" stroke="var(--panel)" stroke-width="2"/>
        <circle cy="${y}" r="11" opacity=".16"/><circle cy="${y}" r="6" stroke="var(--panel)" stroke-width="2"/>
      </g>`;
    });
    terrain.innerHTML = `<svg viewBox="0 0 490 315">${rows.join("")}${pins.join("")}</svg>`;
  }

  // Line illustrations give the role tiles distinct silhouettes. The name,
  // symbol and count still come from the catalog.
  const roleGraphics = (() => {
    // Each motif repeats a shape. Combine strokes into a single path where
    // possible to keep the initial DOM small.
    const repeat = draw => Array.from({ length: 9 }, (_, i) => draw(i, i * 2.8)).join("");
    const path = draw => `<path d="${repeat(draw)}"/>`;
    return [
      repeat((i, u) => `<rect x="20" y="15" width="40" height="50" rx="6" transform="rotate(${u - 12} 40 72)"/>`),
      path((i, u) => `M${12 + u} 13L${u} 40l12 27M${68 - u} 13l12 27-12 27`),
      repeat(i => `<circle cx="40" cy="40" r="${32 - i * 2.4}"/>`),
      repeat(i => `<ellipse cx="40" cy="40" rx="34" ry="15" transform="rotate(${20 * i} 40 40)"/>`),
      path((i, u) => `M8 ${66 - u}Q36 ${52 - u} 42 ${47 - u * .8}T72 ${35 - u}`),
      path((i, u) => `M9 ${25 + u}l31-16 31 16-31 16Z`),
      repeat(i => `<rect x="16" y="16" width="48" height="48" rx="4" transform="rotate(${10 * i} 40 40)"/>`),
      repeat(i => `<circle cx="40" cy="23" r="16" transform="rotate(${40 * i} 40 40)"/>`),
      path((i, u) => `M${8 + u} ${28 + u * .6}v23l35-18V${10 + u * .6}Z`),
    ].map(motif => `<svg class="element-graphic" viewBox="0 0 80 80" aria-hidden="true">${motif}</svg>`);
  })();

  function roleTile(role, index) {
    const marks = role.owners.length ? `<span class="element-marks" data-element-marks="${escapeHTML(role.id)}" aria-hidden="true"></span>` : "";
    const unit = role.count === 1 ? "system" : "systems";
    return `<button type="button" class="element-tile" data-element="${escapeHTML(role.id)}"${role.count ? "" : " disabled"} aria-label="${escapeHTML(role.name)}, ${role.count} active ${unit}. Show these systems">
      <span class="element-name">${escapeHTML(role.name)}</span>${roleGraphics[index % roleGraphics.length]}
      <span class="element-symbol visually-hidden" aria-hidden="true">${escapeHTML(role.symbol)}</span>
      <span class="element-facts"><span><span class="element-count">${role.count}</span> ${unit}</span>${marks}</span>
    </button>`;
  }

  // By role is a section of the landing page. Track it under the sticky
  // header through scrolling and history restoration without another URL.
  function bindRoleNavigation() {
    const roles = $("[data-browse-roles]");
    const catalog = $('[data-tab="directory"]');
    const update = ([entry]) => {
      if (!$("#directory").classList.contains("is-active")) return;
      const current = entry.isIntersecting ? roles : catalog;
      for (const tab of [catalog, roles]) {
        tab.classList.toggle("is-active", tab === current);
        if (tab === current) tab.setAttribute("aria-current", tab === roles ? "location" : "page");
        else tab.removeAttribute("aria-current");
      }
    };
    let observer;
    const observe = () => {
      observer?.disconnect();
      const bottom = Math.max(0, innerHeight - Math.max(140, innerHeight / 3));
      observer = new IntersectionObserver(update, { rootMargin: `-68px 0px -${bottom}px` });
      observer.observe($("#elements"));
    };
    observe();
    window.addEventListener("resize", observe);
  }

  const tileHints = {
    inference: "APIs, cloud hosts and routers",
    runtimes: "Run on your own hardware",
    robots: "Hardware and AI software",
    labs: "Developers and publishers",
    specifications: "Protocols and conventions",
  };

  function render(data) {
    const elementGroups = data.groups;
    const families = ["agent_system", "memory_system", "assistant_system"];
    $("#data-date").textContent = "Data updated " + data.date;
    const total = data.tiles.find(item => item.id === "all").count;
    const records = total.toLocaleString("en-US") + " records";
    $("#directory-count").textContent = records;
    const wideSearch = matchMedia("(min-width: 1024px)");
    const searchHint = () => {
      $("#door-search").placeholder = "Search " + records + (wideSearch.matches ? " by tool, model or lab" : "");
    };
    searchHint();
    wideSearch.addEventListener("change", searchHint);
    $("#door-all").innerHTML = `<div data-tile="all"><button type="button" class="tile-open" data-open-collection="all">View all<span class="tile-count visually-hidden"><strong>${total.toLocaleString("en-US")}</strong> records</span> →</button></div>`;
    $("#door-jobs").innerHTML = data.jobs.map(goal => {
      return `<li><button type="button" class="door-job" data-door-direction="${escapeHTML(goal.direction)}" data-door-goal="${escapeHTML(goal.id)}">${escapeHTML(goal.label)}</button></li>`;
    }).join("");
    const roles = elementGroups.reduce((sum, group) => sum + group.roles.length, 0);
    $("#elements-count").textContent = `${elementGroups.reduce((sum, group) => sum + group.count, 0)} active systems · ${roles} roles`;
    const tabGroups = families
      .map(id => elementGroups.find(group => group.id === id))
      .filter(Boolean)
      .concat(elementGroups.filter(group => !families.includes(group.id)));
    $("#element-family-tabs").innerHTML = tabGroups.map(group => `<button type="button" data-element-family-tab="${escapeHTML(group.id)}" aria-pressed="false" aria-controls="element-group-${escapeHTML(group.id)}">${escapeHTML(group.short)} <small>${group.count}</small></button>`).join("");
    $("#element-groups").innerHTML = elementGroups.map(group => `<section class="element-group" id="element-group-${escapeHTML(group.id)}" data-element-family="${escapeHTML(group.id)}" aria-labelledby="element-family-${escapeHTML(group.id)}">
      <h3 class="visually-hidden" id="element-family-${escapeHTML(group.id)}">${escapeHTML(group.name)}</h3>
      <div class="element-overview">
        <span>${group.roles.length} ${group.roles.length === 1 ? "role" : "roles"}</span>
        <button type="button" data-open-collection="systems" data-facet-key="family" data-facet-value="${escapeHTML(group.id)}">All ${group.count} ${escapeHTML(group.name.toLowerCase())} →</button>
      </div>
      <div class="element-tiles">${group.roles.map(roleTile).join("")}</div>
      <p class="element-note">Marks identify the labs behind each role.</p></section>`).join("");

    syncFamily();
    $("#collection-tiles").innerHTML = data.tiles.filter(entry => entry.id !== "all").map(entry => {
      const { count, categories } = entry;
      const note = entry.id === "systems" ? `Active systems in ${roles} roles` : entry.note || tileHints[entry.id];
      const recent = entry.recent.map(row => `<span class="card-mark card-monogram" data-mark="${escapeHTML(row.id)}" aria-hidden="true">${escapeHTML(row.glyph)}</span>`).join("");
      const marks = recent ? `<span class="tile-marks" aria-hidden="true">${recent}</span>` : "";
      const links = categories.map(category => `<li><button type="button" class="tile-category" data-open-collection="${escapeHTML(entry.id)}" data-facet-key="${escapeHTML(category.key)}" data-facet-value="${escapeHTML(category.value)}">${escapeHTML(category.label)} <strong>${category.count}</strong></button></li>`);
      // These shortcuts explicitly restore Cards, even after a visit in List.
      const cards = { labs: "lab", robots: "robot" }[entry.id];
      if (cards) links.push(`<li><button type="button" class="tile-category" data-open-stage="${cards}">All ${escapeHTML(entry.name)} as cards →</button></li>`);
      const listId = `tile-categories-${escapeHTML(entry.id)}`;
      const categoryList = links.length ? `
        <button type="button" class="tile-toggle" aria-label="${escapeHTML(entry.name)} categories" aria-controls="${listId}" aria-expanded="${entry.id === "systems"}"></button>
        <ul id="${listId}" class="tile-categories" role="list">${links.join("")}</ul>` : "";
      return `<article class="tile" data-tile="${escapeHTML(entry.id)}">
        <button type="button" class="tile-open" data-open-collection="${escapeHTML(entry.id)}">${entry.emblem}<span class="tile-name">${escapeHTML(entry.name)}</span><span class="tile-count"><strong>${count.toLocaleString("en-US")}</strong>${note ? `<small>${escapeHTML(note)}</small>` : ""}</span></button>
        ${categoryList}${marks}
      </article>`;
    }).join("");
    syncRecentMarks();
  }
  // Recent records can share an initial or a lab's logo. Keep their order
  // while showing each distinct mark once, including before the SVGs arrive.
  function syncRecentMarks() {
    for (const strip of $$(".tile-marks")) {
      const seen = new Set();
      for (const icon of strip.children) {
        const key = icon.innerHTML;
        icon.hidden = seen.has(key);
        seen.add(key);
      }
    }
  }
  function paintHomeMarks(marks) {
    for (const role of api.summary.groups.flatMap(group => group.roles)) {
      const strip = $(`[data-element-marks="${CSS.escape(role.id)}"]`);
      if (!strip) continue;
      const labs = role.owners;
      const remaining = limit => labs.length > limit ? `+${labs.length - limit}` : "";
      strip.title = `Organizations in this role: ${labs.map(lab => lab.name).join(", ")}`;
      const icons = labs.slice(0, 3).map(lab => `<span class="card-mark" data-mark="${escapeHTML(lab.id)}" aria-hidden="true"></span>`);
      strip.innerHTML = `<span class="element-labs">Labs</span>${icons.join("")}<span class="element-more-desktop">${remaining(3)}</span><span class="element-more-mobile">${remaining(2)}</span>`;
    }
    for (const el of $$("#front-door [data-mark]")) {
      const body = marks[el.dataset.mark];
      if (!body) continue;
      el.classList.remove("card-monogram");
      el.innerHTML = `<svg viewBox="0 0 24 24">${body}</svg>`;
    }
    syncRecentMarks();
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
    drawTerrain();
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
    if (more.open) more.close();
    (mobile.matches ? $("#mobile-tools") : $(".site-header")).append(tools);
    if (inTools && !mobile.matches) focused.focus();
    else if (inMenu && !mobile.matches) $(".docs-button").focus();
    else if (inTools && mobile.matches) $('[data-mobile-nav="more"]').focus();
  }
  bindTheme();
  bindRoleNavigation();
  // These landing-only controls work before and after catalog handoff.
  $("#element-family-tabs").addEventListener("click", event => {
    const button = event.target.closest("[data-element-family-tab]");
    if (button) syncFamily(button.dataset.elementFamilyTab);
  });
  $("#stage-elements-tab").addEventListener("click", () => {
    $("#elements-title").focus({ preventScroll: true });
    $("#elements").scrollIntoView({ behavior: "instant" });
  });
  $("#door-categories").addEventListener("click", event => {
    const button = event.currentTarget;
    const show = button.getAttribute("aria-expanded") !== "true";
    button.setAttribute("aria-expanded", String(show));
  });
  $("#collection-tiles").addEventListener("click", event => {
    const button = event.target.closest(".tile-toggle");
    if (!button) return;
    const expand = button.getAttribute("aria-expanded") !== "true";
    button.setAttribute("aria-expanded", String(expand));
    if (expand) button.closest(".tile").scrollIntoView({ block: "nearest", behavior: "instant" });
  });
  bindMobileKeyboard();
  initDocsMenu();
  syncLayout();
  listen(mobile, "change", syncLayout);
  $('[data-mobile-nav="home"]').setAttribute("aria-current", "page");
  listen(document, "click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    const d = button.dataset;
    if (d.mobileNav === "search" && api.startingAll()) { $("#results-search").focus(); return; }
    if (d.mobileNav === "more") { $("#mobile-more").showModal(); return; }
    if (button.id === "mobile-more-close") { $("#mobile-more").close(); return; }
    if (d.mobileView) $("#mobile-more").close();
    if (d.openView) closeDocsMenu();
    if (d.mobileNav === "home" || d.tab === "directory" || button.hasAttribute("data-browse-roles")) {
      if (api.startingAll() && location.search) {
        try { history.pushState(null, "", location.pathname); } catch {}
        api.marks();
      }
      ++intent;
      api.endAll(true);
      toggleFirstModels(false);
      $("#name-preview").hidden = true;
      $("#load-status").hidden = true;
      if (button.hasAttribute("data-browse-roles")) $("#stage-elements-tab").click();
      else window.scrollTo({ top: 0 });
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
  listen($("#door-submit"), "click", () => start($("#door-search").value ? { query: true } : { mobileNav: "search" }));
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
