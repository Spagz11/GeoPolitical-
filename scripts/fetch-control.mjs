// Areas whose de facto control on 1 October 2026 differs from the recognised border.
// Writes .cache/control.geojson, which build-geometry.mjs adds to the globe as overlay units.
//
// Sources:
//  - Ukraine: DeepStateMap.Live, last snapshot before the start date (30 Sep 2026). Only the
//    layers for occupied territory (incl. Crimea and the areas held since 2014) and areas of
//    unknown status (the contested grey zone) are used; its other annotations are ignored.
//  - Breakaway and administered areas: Natural Earth 1:50m breakaway & disputed areas.
//  - Sudan: state-level judgement from news reports, see data-overrides/control-2026-10.json.
import fs from 'node:fs';
import path from 'node:path';
import pc from 'polygon-clipping';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const CACHE = path.join(ROOT, '.cache');
const START = '2026-10-01T00:00:00';
const UA = { 'User-Agent': 'GeoPoliticalDataBuild/0.1 (open-source game data build)' };
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'data-overrides/control-2026-10.json'), 'utf8'));

async function getJSON(url, file) {
  const f = path.join(CACHE, file);
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(r.status + ' ' + url);
  const j = await r.json();
  fs.writeFileSync(f, JSON.stringify(j));
  return j;
}
const flat2d = (g) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).map((poly) => poly.map((ring) => ring.map((c) => [c[0], c[1]])));
const features = [];
const add = (geometry, props) => features.push({ type: 'Feature', properties: props, geometry: { type: 'MultiPolygon', coordinates: geometry } });

// ---- Ukraine (DeepStateMap) ------------------------------------------------------------------
const history = await getJSON('https://deepstatemap.live/api/history/public', 'ds-history.json');
const snap = history.filter((h) => h.createdAt < START).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1);
const ds = await getJSON(`https://deepstatemap.live/api/history/${snap.id}/geojson`, `ds-${snap.id}.json`);
const occ = [], unk = [];
for (const f of ds.features) {
  if (!f.geometry || !/Polygon/.test(f.geometry.type)) continue;
  const n = f.properties.name || '';
  if (/geoJSON\.status\.occupied|geoJSON\.territories\.ordlo|geoJSON\.territories\.crimea|Tuzla/i.test(n)) occ.push(...flat2d(f.geometry));
  else if (/geoJSON\.status\.unknown/.test(n)) unk.push(...flat2d(f.geometry));
}
const occupied = pc.union(...occ.map((p) => [p]));
const contested = pc.difference(pc.union(...unk.map((p) => [p])), occupied);
const dsDate = snap.createdAt.slice(0, 10);
const dsSrc = { source: `DeepStateMap.Live, snapshot of ${dsDate}`, sourceUrl: 'https://deepstatemap.live/' };
add(occupied, { id: 'UKR-occupied', name: 'Russian-occupied Ukraine', kind: 'occupied', controller: 'RUS', claimant: 'UKR', note: 'Areas of Ukraine held by Russian forces, including Crimea and parts of Donetsk and Luhansk held since 2014.', ...dsSrc });
add(contested, { id: 'UKR-contested', name: 'Contested front-line areas', kind: 'contested', controller: null, claimant: 'UKR', note: 'Grey zone along the front where control is unclear.', ...dsSrc });

// ---- Natural Earth breakaway & disputed areas -----------------------------------------------
const ne = JSON.parse(fs.readFileSync(path.join(CACHE, 'ne50_disputed.geojson'), 'utf8')).features;
for (const f of ne) {
  const c = cfg.naturalEarth[f.properties.BRK_NAME];
  if (!c || c.skip) continue;
  add(flat2d(f.geometry), { id: 'NE-' + f.properties.BRK_A3, name: f.properties.BRK_NAME.replace('W. Sahara', 'Western Sahara'), kind: c.kind, controller: c.controller, claimant: c.claimant, note: c.note, source: 'Natural Earth 1:50m breakaway & disputed areas', sourceUrl: 'https://www.naturalearthdata.com/' });
}

// ---- Sudan (state level) ----------------------------------------------------------------------
const adm1 = JSON.parse(fs.readFileSync(path.join(CACHE, 'ne10_admin1.geojson'), 'utf8')).features.filter((f) => f.properties.adm0_a3 === 'SDN');
const sd = cfg.sudanStates;
for (const f of adm1) {
  const name = f.properties.name;
  const kind = sd.rsf.includes(name) ? 'non-state' : sd.contested.includes(name) ? 'contested' : null;
  if (!kind) continue;
  add(flat2d(f.geometry), { id: f.properties.adm1_code, name: `${name} (${kind === 'contested' ? 'contested' : 'RSF-held'})`, kind, controller: kind === 'non-state' ? 'RSF' : null, claimant: 'SDN', note: sd.details[name] + (/Kordufan/.test(name) ? ' ' + sd._note : ''), source: 'News reports, September–October 2026', sourceUrl: sd.sources[0], sources: sd.sources });
}

fs.writeFileSync(path.join(CACHE, 'control.geojson'), JSON.stringify({ type: 'FeatureCollection', features }));
fs.writeFileSync(path.join(ROOT, 'public/data/situation.json'), JSON.stringify({ briefing: cfg.briefing, notMapped: cfg.notMapped, actors: { RSF: { name: 'Rapid Support Forces', short: 'RSF', color: '#7a2e2e' } } }));
console.log('control areas:', features.length, features.map((f) => f.properties.id).join(' '));
