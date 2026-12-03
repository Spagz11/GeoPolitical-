// Adds population and output shares to public/data/regions.json.
//  - Population: Wikidata (P1082, latest value and year) via each region's Wikidata ID in Natural
//    Earth (.cache/region-stats-wikidata.json from fetch-region-stats.mjs). Regions without a value
//    share what the others leave of the country total, by area (marked as estimates).
//  - Output share within the country: Wikipedia "list of … by GDP" tables (fetch-region-gdp.mjs),
//    else Wikidata regional GDP where it covers at least 70% of a country's regions, else the
//    population share (marked as an estimate).
// Shares are of the regions within the country's recognised borders; the game scales them to the
// IMF national population and GDP.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const regions = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'regions.json'), 'utf8'));
const ne = new Map(JSON.parse(fs.readFileSync(path.join(ROOT, '.cache', 'ne10_admin1.geojson'), 'utf8')).features.map((f) => [f.properties.adm1_code, f.properties]));
const wd = JSON.parse(fs.readFileSync(path.join(ROOT, '.cache', 'region-stats-wikidata.json'), 'utf8'));
const wp = JSON.parse(fs.readFileSync(path.join(ROOT, '.cache', 'region-gdp-wikipedia.json'), 'utf8'));
const countries = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'countries.json'), 'utf8')).countries;

const byCountry = new Map();
regions.forEach((r, i) => { const a = byCountry.get(r.country) || []; a.push(i); byCountry.set(r.country, a); });
const sources = {};
let popKnown = 0, outReal = 0;
for (const [code, idx] of byCountry) {
  // Population.
  const pops = idx.map((i) => { const p = ne.get(regions[i].id); const e = p?.wikidataid ? wd[p.wikidataid] : null; return e?.pop && e.pop.v > 0 ? e.pop : null; });
  const known = pops.reduce((s, p) => s + (p ? p.v : 0), 0);
  const national = (countries[code]?.stats?.population?.v || 0) * 1e6;
  const unknownArea = idx.reduce((s, i, k) => s + (pops[k] ? 0 : regions[i].areaKm2), 0);
  const rest = Math.max(0, national - known);
  let tot = 0;
  const pv = idx.map((i, k) => { const v = pops[k] ? pops[k].v : unknownArea ? (rest * regions[i].areaKm2) / unknownArea : 0; tot += v; return v; });
  idx.forEach((i, k) => {
    regions[i].pop = pops[k] ? { v: pops[k].v, y: pops[k].y, src: 'wd' } : null;
    regions[i].popShare = tot ? Math.round((pv[k] / tot) * 1e6) / 1e6 : 1 / idx.length;
    if (pops[k]) popKnown++;
  });
  // Output share.
  let shares = null, src = null;
  if (wp[code]) { shares = wp[code].shares; src = { kind: 'wikipedia', text: wp[code].source, url: wp[code].url }; }
  else {
    const g = idx.map((i) => { const p = ne.get(regions[i].id); const e = p?.wikidataid ? wd[p.wikidataid] : null; return e?.gdp ? e.gdp : null; });
    const units = new Set(g.filter(Boolean).map((x) => x.unit));
    if (g.filter(Boolean).length >= idx.length * 0.7 && units.size === 1) {
      const t = g.reduce((s, x) => s + (x ? x.v : 0), 0);
      shares = {}; idx.forEach((i, k) => { if (g[k]) shares[regions[i].id] = g[k].v / t; });
      src = { kind: 'wikidata', text: 'Wikidata regional nominal GDP (P2131), latest year per region' };
    }
  }
  if (shares) {
    // Regions missing from the table: the matched regions' median output per person (estimate).
    const per = idx.filter((i) => shares[regions[i].id] && regions[i].popShare).map((i) => shares[regions[i].id] / regions[i].popShare).sort((a, b) => a - b);
    const med = per.length ? per[per.length >> 1] : 1;
    const matchedSum = idx.reduce((s, i) => s + (shares[regions[i].id] || 0), 0);
    const missing = idx.filter((i) => !shares[regions[i].id]);
    const fill = missing.reduce((s, i) => s + regions[i].popShare * med, 0);
    const total = matchedSum + fill;
    idx.forEach((i) => {
      const real = shares[regions[i].id];
      regions[i].outShare = Math.round(((real ?? regions[i].popShare * med) / total) * 1e6) / 1e6;
      regions[i].outEst = !real;
      if (real) outReal++;
    });
    sources[code] = src;
  } else idx.forEach((i) => { regions[i].outShare = regions[i].popShare; regions[i].outEst = true; });
}
fs.writeFileSync(path.join(ROOT, 'public', 'data', 'regions.json'), JSON.stringify(regions));
fs.writeFileSync(path.join(ROOT, 'public', 'data', 'region-sources.json'), JSON.stringify({
  population: 'Wikidata "population" (P1082), most recent value per region, matched through Natural Earth\'s Wikidata IDs; regions without a value share the rest of the national total by area (estimate)',
  output: sources,
  outputDefault: 'No regional GDP table available: output assumed proportional to population (estimate)',
}));
console.log(`population from data for ${popKnown} of ${regions.length} regions; output from data for ${outReal} regions in ${Object.keys(sources).length} countries`);

// Self-determination movements (data-overrides/movements-2026-10.json) resolved to region ids.
const mv = JSON.parse(fs.readFileSync(path.join(ROOT, 'data-overrides', 'movements-2026-10.json'), 'utf8'));
const movements = [];
for (const m of mv.movements) {
  const [[field, values]] = Object.entries(m.match);
  const ids = regions.filter((r) => { const p = ne.get(r.id); return p && values.includes(p[field]) && (field === 'adm0_a3' || r.country === m.country); }).map((r) => r.id);
  if (!ids.length) { console.warn('movement without regions:', m.id); continue; }
  const { match, ...rest } = m;
  movements.push({ ...rest, regions: ids });
}
fs.writeFileSync(path.join(ROOT, 'public', 'data', 'movements.json'), JSON.stringify({ note: mv._note, movements }));
console.log(`${movements.length} movements: ${movements.map((m) => `${m.id} ${m.regions.length}`).join(', ')}`);

// Territorial claims between states (data-overrides/disputes-2026-10.json) resolved to region ids.
const dp = JSON.parse(fs.readFileSync(path.join(ROOT, 'data-overrides', 'disputes-2026-10.json'), 'utf8'));
const disputes = dp.disputes.map((d) => {
  const ids = regions.filter((r) => r.country === d.holder && (d.regions.includes('*') || d.regions.includes(r.name))).map((r) => r.id);
  const missing = d.regions.filter((n) => n !== '*' && !regions.some((r) => r.country === d.holder && r.name === n));
  if (missing.length) console.warn('dispute', d.by, d.holder, 'unknown regions', missing);
  const { regions: _r, ...rest } = d;
  return { ...rest, regions: ids };
});
fs.writeFileSync(path.join(ROOT, 'public', 'data', 'disputes.json'), JSON.stringify({ note: dp._note, disputes }));
console.log(`${disputes.length} disputes: ${disputes.map((d) => `${d.by}>${d.holder} ${d.regions.length}`).join(', ')}`);
