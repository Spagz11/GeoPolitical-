// Population and output of first-level regions (states, provinces) for the game.
//  - Population: Wikidata "population" (P1082), the most recent value with its year, for each
//    Natural Earth admin-1 region (matched by the region's Wikidata ID in Natural Earth).
//  - Output: Wikidata "nominal GDP" (P2131) where Wikidata has it, with its year.
//  - The region's English Wikipedia article (to match rows in Wikipedia's GDP tables).
// Writes .cache/region-stats-wikidata.json (merged into regions.json by build-region-stats.mjs).
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const CACHE = path.join(ROOT, '.cache', 'regionstats');
fs.mkdirSync(CACHE, { recursive: true });
const UA = { 'User-Agent': 'GeoPoliticalDataBuild/0.1 (open-source game data build)' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ne = JSON.parse(fs.readFileSync(path.join(ROOT, '.cache', 'ne10_admin1.geojson'), 'utf8')).features;
const ids = [...new Set(ne.map((f) => f.properties.wikidataid).filter(Boolean))];

async function sparql(q, name) {
  const f = path.join(CACHE, name + '.json');
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  for (let a = 0; a < 6; a++) {
    const r = await fetch('https://query.wikidata.org/sparql', { method: 'POST', headers: { ...UA, Accept: 'application/sparql-results+json', 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'query=' + encodeURIComponent(q) });
    const t = await r.text();
    if (r.ok && t.startsWith('{')) { const d = JSON.parse(t).results.bindings; fs.writeFileSync(f, JSON.stringify(d)); return d; }
    console.warn('  ', r.status, name, 'retrying'); await sleep(10000 * (a + 1));
  }
  throw new Error('failed ' + name);
}
const out = {};
for (let i = 0; i < ids.length; i += 300) {
  const vals = ids.slice(i, i + 300).map((x) => 'wd:' + x).join(' ');
  for (const [prop, key] of [['P1082', 'pop'], ['P2131', 'gdp']]) {
    const rows = await sparql(`SELECT ?i ?v ?t ?unitLabel WHERE { VALUES ?i { ${vals} } ?i p:${prop} ?s. ?s wikibase:rank ?rank. FILTER(?rank != wikibase:DeprecatedRank)
      ?s psv:${prop} ?vn. ?vn wikibase:quantityAmount ?v. OPTIONAL { ?vn wikibase:quantityUnit ?unit. } OPTIONAL { ?s pq:P585 ?t. }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". } }`, `${key}-${i}`);
    for (const r of rows) {
      const id = r.i.value.split('/').pop();
      const year = r.t ? +r.t.value.slice(0, 4) : null;
      if (year && year > 2026) continue;
      const e = (out[id] ||= {});
      const cur = e[key];
      // Most recent dated value wins; undated values only when nothing is dated.
      if (!cur || (year && (!cur.y || year > cur.y))) e[key] = { v: +r.v.value, y: year, unit: r.unitLabel?.value || null };
    }
  }
  const arts = await sparql(`SELECT ?i ?art WHERE { VALUES ?i { ${vals} } ?art schema:about ?i; schema:isPartOf <https://en.wikipedia.org/>. }`, `art-${i}`);
  for (const r of arts) (out[r.i.value.split('/').pop()] ||= {}).article = decodeURIComponent(r.art.value.split('/wiki/')[1]).replace(/_/g, ' ');
  process.stdout.write(`\r  ${Math.min(i + 300, ids.length)} of ${ids.length}`);
}
console.log();
fs.writeFileSync(path.join(ROOT, '.cache', 'region-stats-wikidata.json'), JSON.stringify(out));
const pop = Object.values(out).filter((e) => e.pop).length, gdp = Object.values(out).filter((e) => e.gdp).length;
console.log(`population for ${pop} regions, GDP for ${gdp}`);
