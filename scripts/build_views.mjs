// Derive small view-specific projections with the same joins and ordering as the
// catalog. build_web_payload.py supplies the new projections in memory, so a
// freshness check never reads the old collection rows from disk.
import { readFileSync } from "node:fs";
import core from "../web/app-core.js";

const { data, taxonomy, logos } = JSON.parse(readFileSync(0, "utf8"));
const catalog = {};
const fields = { systems: "projects", inference: "services", runtimes: "runtimes" };
for (const { id } of core.COLLECTIONS) {
  if (id === "all") continue;
  catalog[fields[id] || id] = data[id][id];
}
const { projects, labs, models } = catalog;
const index = core.buildLabIndex(labs, models);
const marks = {};
function mark(id) {
  const icon = logos.icons[logos.records[id]];
  if (!icon) return;
  // Only the small homepage previews need fewer digits. Keep the decimal
  // points because SVG paths can separate two coordinates as ".245.112".
  marks[id] = icon.body.replace(/\bd="[^"]+"/g, path => path.replace(/(\.\d{2})\d+/g, "$1"));
}
const marked = new Set(Object.keys(logos.records).filter(id => logos.records[id]));
const groups = core.systemElements(projects, taxonomy).map(({ id, name, count, roles }) => ({
  id, name, count, short: core.FAMILY_SHORT_NAMES[id] || name,
  roles: roles.map(({ id, name, symbol, records }) => {
    const owners = core.elementLabs(records, index, marked);
    owners.slice(0, 3).forEach(lab => mark(lab.id));
    return { id, name, symbol, count: records.length, owners: owners.map(({ id, name }) => ({ id, name })) };
  }),
}));
function tile(entry) {
  const { id, name } = entry;
  const records = core.collectionEntries(id, catalog);
  const recent = (data[id]?.recent || []).map(key => records.find(row => row.id === key)).filter(Boolean);
  const kind = id === "models" ? "model" : null;
  return {
    id, name, ...core.collectionCount(id, catalog), emblem: core.collectionEmblem(entry),
    categories: core.collectionCategories(id, catalog),
    recent: recent.map(record => {
      const id = core.markRecordId(kind, record, index, logos.records);
      mark(id);
      return { id, glyph: core.monogramGlyph(core.markMonogramName(kind, record, id, index)) };
    }),
  };
}
const lookup = labs.map(({ id, name, headquarters, research_locations, catalog_names, systems, display_order }) =>
  ({ id, name, headquarters, research_locations, catalog_names, systems, display_order }));
const names = core.collectionEntries("all", catalog).map(record => {
  return [record.short_name || record.name, record.developer || record.manufacturer || record.operator || record.maintainer || ""];
});
// Mixed browsing starts in the same A–Z order as the full Directory.
// Link to the record in its own namespace, with no cross-profile scores.
const firstEntries = core.filterDirectoryEntries(projects, catalog.services, catalog.runtimes, models,
  {}, catalog.packs, catalog.robots, labs, catalog.specifications).slice(0, 6)
  .map(({ kind, record }) => ({
    ref: kind + ":" + record.id, name: record.name,
    label: ({ spec: "Specification", inference: "Inference service", pack: "Agent pack", runtime: "Local runtime" })[kind] || kind,
    description: record.description || record.developer || "",
  }));
const developers = core.labDeveloperSummary(labs, models);
const home = {
  reviewed: data.models.reviewed_count,
  covered: developers.covered,
  date: Object.values(data).flatMap(d => [d.generated_at, d.verified_at, d.source_updated_at]).filter(Boolean).sort().at(-1),
  jobs: core.FINDER_DIRECTIONS.map(({ id: direction }) => {
    const { id, label } = core.FINDER_GOALS[direction][0];
    return { direction, id, label };
  }),
  tiles: core.COLLECTIONS.filter(({ id }) => !core.collectionHidden(id, catalog)).map(tile),
  groups,
};
const explore = {
  dates: data.systems.active_review_dates, verified: data.models.verified_at,
  deployment: core.systemDeploymentSummary(projects, taxonomy),
  traits: core.systemTraitCooccurrence(projects, taxonomy),
  access: core.modelAccessSummary(models, core.modelLicenseCategories(taxonomy.source_models), taxonomy.model_distribution_modes),
  combinations: core.modelAccessCombinations(models, taxonomy.model_distribution_modes),
  developers,
};
for (const family of explore.traits.families) {
  for (const row of [...family.localDeployment, ...family.providerLocal, ...family.providerDeployment]) {
    row.total = row.records.length;
    delete row.records;
  }
}
// Lab cards and dialogs link to records. Keep just the link labels, dates,
// distribution modes and counts, never a second copy of the records.
const relations = Object.fromEntries(labs.map(lab => {
  const joined = core.labRelations(lab, catalog);
  const row = {};
  for (const [key, records] of Object.entries(joined)) {
    if (key === "namespaces") row[key] = records;
    else if (key === "sourceRows") row.sourceCount = records.length;
    else row[key] = records.map(({ id, name, short_name, distribution_modes, source_metadata }) => ({
      id, name, short_name, distribution_modes,
      source_metadata: source_metadata && { release_date: source_metadata.release_date },
    }));
  }
  return [lab.id, row];
}));
// Both Models entry points start with complete cards. Keep every filter,
// sort and comparison field on every row, but move the remaining prose
// out of the initial request. Use the same two orderings as the app.
const firstByScore = core.filterModels(models, { sort: "score" }).slice(0, 24);
const firstByRelease = core.filterModels(models, { sort: "release", reviewed: "1" }).slice(0, 24);
const initialModels = new Set([...firstByScore, ...firstByRelease]);

// The two common landing orders can show linked cards even before the
// application scripts arrive. Never present an import as a scored review.
function firstCards(rows) {
  const lead = rows.slice(0, 6);
  if (lead.some(row => row.review_status !== "reviewed")) return [];
  return lead.map(row => ({
    id: row.id, name: row.name, developer: row.developer, description: row.description,
    score: row.score.overall, licenses: row.licenses,
    type: taxonomy.model_types.find(type => type.id === row.model_type)?.name,
    source: taxonomy.source_models.find(type => type.id === row.source_model)?.model_name,
    declared: row.license_review_status === "declared",
    glyph: core.monogramGlyph(core.markMonogramName("model", row, core.markRecordId("model", row, index, logos.records), index)),
  }));
}
const start = {
  score: firstCards(firstByScore), release: firstCards(firstByRelease),
  total: models.length, reviewed: data.models.reviewed_count,
  kicker: core.modelsKickerText(data.models.source_record_count, data.models.reviewed_count, data.models.unlisted_reviewed_count),
};
const descriptions = Object.fromEntries(models
  .filter(model => !initialModels.has(model) && model.description)
  .map(model => [model.id, model.description]));

// Models uses both direct marks and lab marks. Keep the original icon keys
// so the full catalog can replace this subset without changing the cards.
const modelMarks = { records: {}, icons: {} };
for (const model of models) {
  const id = core.markRecordId("model", model, index, logos.records);
  const key = logos.records[id];
  if (!key) continue;
  modelMarks.records[id] = key;
  modelMarks.icons[key] = logos.icons[key];
}

process.stdout.write(JSON.stringify({
  "all-start": firstEntries,
  "model-start": start, "model-descriptions": descriptions, "model-marks": modelMarks,
  home, "lab-map": lookup, "quick-search": names, "home-marks": marks, explore, "lab-links": relations,
}));
