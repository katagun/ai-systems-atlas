// Generate a disposable Pages artifact from the verified, stamped catalog.
// No network requests, logs of reader searches, or external packages.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import core from "../web/app-core.js";

const bucketCount = 512;
const digest = input => createHash("sha256").update(input).digest("hex").slice(0, 12);
const escape = text => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const groups = {
  systems: "searchIndex", inference: "serviceSearchIndex", runtimes: "runtimeSearchIndex",
  models: "modelSearchIndex", packs: "packSearchIndex", robots: "robotSearchIndex",
  labs: "labSearchIndex", specifications: "specSearchIndex",
};

// In addition to catalog names, cover common families, tasks and abbreviations.
// This is a seed list, not a ranking based on traffic.
export const topics = [
  "Claude", "GPT", "Gemini", "Llama", "Qwen", "Kimi", "DeepSeek", "OpenAI", "Mistral",
  "agent", "coding agent", "MCP", "memory", "local runtime", "inference", "image generation",
  "video generation", "open source", "browser", "robot", "speech", "embeddings",
];

export function searchCatalog(root) {
  const read = name => JSON.parse(readFileSync(join(root, name + ".json"), "utf8"));
  const taxonomy = read("taxonomy");
  const options = { labelOf: (kind, record) => core.searchLabel(kind, record, taxonomy) };
  const names = new Set(topics);
  const collections = {};
  for (const [key, field] of Object.entries(groups)) {
    options[field] = read("app/search/" + key);
    collections[key] = read("app/" + key)[key];
    for (const row of collections[key]) {
      names.add(row.name);
      if (row.short_name) names.add(row.short_name);
    }
  }
  const { systems, inference, runtimes, models, packs, robots, labs, specifications } = collections;
  const descriptions = read("app/views/model-descriptions");
  for (const record of models) {
    if (!record.description && Object.hasOwn(descriptions, record.id)) record.description = descriptions[record.id];
  }
  function matches(term) {
    return core.filterDirectoryEntries(systems, inference, runtimes, models,
      { ...options, term }, packs, robots, labs, specifications);
  }
  return { names, matches };
}

export function searchBucket(key, size = bucketCount) {
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) % size;
  return hash;
}

export function searchPages(catalog) {
  const buckets = Array.from({ length: bucketCount }, () => Object.create(null));
  const routes = new Set();
  for (const name of catalog.names) {
    const term = name.trim();
    const key = term.toLowerCase();
    const bucket = buckets[searchBucket(key, bucketCount)];
    if (bucket[key] || !core.parseSearchQuery(term).tokens.length) continue;
    const results = catalog.matches(term);
    if (!results.length) continue;
    const slug = key.replace(/[^a-z0-9]+/g, "-").slice(0, 50).replace(/^-|-$/g, "") || "query";
    const path = slug + "-" + digest(key);
    if (routes.has(path)) throw new Error("Duplicate search path: " + path);
    routes.add(path);
    const rows = results.slice(0, 24).map(({ kind, record }) => {
      const name = kind === "spec" ? record.short_name : record.name;
      const source = kind === "spec" ? record.name : record.developer || record.operator || record.maintainer || record.repo;
      return [kind + ":" + record.id, name, source || ""];
    });
    bucket[key] = { term, path, count: results.length, rows };
  }
  return buckets;
}

// A named page uses the real input and links from the first paint. Keep the
// small critical style scoped to the interval before the site CSS is ready.
const critical = `*{box-sizing:border-box}html{color-scheme:light dark}body{margin:0;background:#f6f8fc;color:#142337;font:16px/1.45 system-ui}
body>:not(main),main>:not(#directory),#directory>:not(#results-bar,#all-heading,#all-start),#results-bar>:not(label),.visually-hidden{display:none}
main{padding:68px 12px 12px;max-width:1600px;margin:auto}
main:before{content:"peacefulcoexistance";position:absolute;inset:0 0 auto;text-align:center;font-weight:bold;line-height:56px;border-bottom:1px solid #8b99aa66}
#all-heading{margin:0;height:75px;padding-top:8px;font-size:22px}
input{font:inherit;font-size:14px;width:100%;height:43px;padding:11px;border-radius:4px;border:1px solid #8494a655}
#all-progress{font-size:14px;margin:19px 0 0;height:31px}
#all-start nav{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(min(100%,22rem),1fr))}
#all-start a{padding:20px 22px;min-height:146px;border:1px solid #8494a655;border-top:4px solid #2870bd;border-radius:8px;color:inherit;background:white;text-decoration:none;overflow-wrap:anywhere}
#all-start a:hover{text-decoration:underline}#all-start span{font-size:11px;text-transform:uppercase;letter-spacing:.08em}#all-start h2{font-size:23px;margin:6px 0}#all-start a p{margin:0;font-size:14px}
@media(min-width:1001px){main{padding:100px 40px 20px}main:before{text-align:left;padding-left:40px;line-height:76px}}
@media(prefers-color-scheme:dark){html:not([data-theme=light]) body{background:#101822;color:#eef5ff}html:not([data-theme=light]) #all-start a{background:#182334}}
[data-theme=dark] body{background:#101822;color:#eef5ff}[data-theme=dark] #all-start a{background:#182334}`;

export function namedPage(shell, { term, rows, count }) {
  const query = "?collection=all&q=" + encodeURIComponent(term);
  const links = rows.map(([ref, name, maker]) =>
    `<a class="project-card" href="${escape(query)}&amp;record=${encodeURIComponent(ref)}" data-first-entry="${escape(ref)}"><span class="family-label">${ref.split(":")[0]}</span><h2>${escape(name)}</h2><p>${escape(maker)}</p></a>`).join("");
  const head = `<base href="../../"><meta name="robots" content="noindex"><style id="search-critical">${critical}</style>
  <script>history.replaceState(null,"",new URL("${query}",document.baseURI));document.querySelector("base").remove();</script>`;
  const html = shell
    .replace('<meta charset="utf-8">', value => value + head)
    .replace(/<title>.*?<\/title>/, () => `<title>${escape(term)} · Search · peacefulcoexistance</title>`)
    .replace('if (location.search) document.documentElement.classList.add("loading-route");', "")
    .replace('<link rel="stylesheet" href="fonts.css', '<link rel="stylesheet" media="print" onload="this.media=\'all\'" href="fonts.css')
    .replace('<link rel="stylesheet" href="styles.css', '<link rel="stylesheet" media="print" onload="this.media=\'all\';document.getElementById(\'search-critical\')?.remove()" href="styles.css')
    .replace('class="view is-active" aria-labelledby="directory-title"', 'class="view is-active starting-all is-results" aria-labelledby="directory-title"')
    .replace('id="results-bar" class="results-bar" hidden', 'id="results-bar" class="results-bar"')
    .replace('id="results-search"', () => `id="results-search" value="${escape(term)}"`)
    .replace(/<section id="all-start" hidden>[\s\S]*?<\/section>/, () =>
      `<section id="all-start" data-term="${escape(term)}" data-count="${count}"><p id="all-progress" role="status">${count} ${count === 1 ? "entry" : "entries"} · Loading filters…</p><nav aria-label="Search results">${links}</nav></section>`);
  if (!html.includes('id="results-search" value=') || !html.includes('id="all-start" data-term=')
      || !html.includes('id="results-bar" class="results-bar">') || !html.includes('id="search-critical"')
      || !html.includes('starting-all is-results') || html.includes('classList.add("loading-route")')) {
    throw new Error("App shell changed: cannot render search preview");
  }
  return html;
}

// Embed just the bucket selector and revision in the app shell. A reader's
// query is never concatenated into a request path. Every bucket exists.
function loader(version, named = false) {
  return `<script>(()=>{const bucket=${searchBucket};
const lookup=window.atlasSearch=term=>{
 const key=term.trim().toLowerCase();
 return fetch("search/data/"+bucket(key,${bucketCount})+".json?v=${version}",{referrerPolicy:"no-referrer"})
 .then(r=>r.ok?r.json():null).then(data=>{
  const page=data&&Object.hasOwn(data,key)&&data[key];
  return page&&page.term.toLowerCase()===key&&Number.isInteger(page.count)&&Array.isArray(page.rows)
   &&page.rows.every(r=>Array.isArray(r)&&r.length===3&&r.every(v=>typeof v==="string"))?page:null;
 }).catch(()=>null);
};
${named ? "" : `const p=new URLSearchParams(location.search);
if(p.get("q")&&(!p.has("collection")||p.get("collection")==="all")&&[...p.keys()].every(k=>k==="q"||k==="collection")){
 lookup.term=p.get("q");lookup.initial=lookup(lookup.term);
}
`}
})();</script>`;
}

export function searchShell(html, version, named = false) {
  return html.replace("<!-- search pages -->", () => loader(version, named));
}

export function checkSearchPages(root) {
  const index = readFileSync(join(root, "index.html"), "utf8");
  const search = join(root, "search");
  const files = Array.from({ length: bucketCount }, (_, i) => readFileSync(join(search, "data", i + ".json"), "utf8"));
  const version = digest(files.join("\n"));
  const startup = loader(version);
  if (!index.includes(startup)) throw new Error("Search previews do not match the published revision");
  const named = index.replace(startup, () => loader(version, true));
  for (const file of files) {
    for (const page of Object.values(JSON.parse(file))) {
      const path = join(search, page.path, "index.html");
      const html = readFileSync(path, "utf8");
      if (html.includes("?v=BUILD") || html !== namedPage(named, page)) throw new Error("Invalid search page: " + path);
    }
  }
}

export function buildSearchPages(root, buckets = searchPages(searchCatalog(root))) {
  const index = join(root, "index.html");
  const html = readFileSync(index, "utf8");
  const marker = "<!-- search pages -->";
  if (!html.includes(marker)) throw new Error("Missing search page slot");
  const files = buckets.map(data => JSON.stringify(data));
  const version = digest(files.join("\n"));
  const search = join(root, "search");
  mkdirSync(join(search, "data"), { recursive: true });
  const shell = searchShell(html, version);
  writeFileSync(index, shell);
  const named = searchShell(html, version, true);
  let count = 0;
  for (const [i, bucket] of buckets.entries()) {
    writeFileSync(join(search, "data", i + ".json"), files[i]);
    for (const data of Object.values(bucket)) {
      const folder = join(search, data.path);
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, "index.html"), namedPage(named, data));
      count++;
    }
  }
  console.log(`Built ${count} static searches`);
}
