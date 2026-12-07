// First-level regions (states, provinces, oblasts) for wars and occupation.
// Source: Natural Earth 1:10m admin-1 (public domain), simplified with mapshaper (topology kept,
// so neighbouring regions share exact border points).
// Writes public/data/regions.bin (same layout as globe.bin) and public/data/regions.json.
// Initial occupation: share of each region inside the occupied areas of .cache/control.geojson
// (DeepStateMap 30 Sep 2026 for Ukraine; Natural Earth breakaway areas; RSF-held Sudanese states).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import earcut, { flatten } from 'earcut';
import pc from 'polygon-clipping';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const CACHE = path.join(ROOT, '.cache');
const OUT = path.join(ROOT, 'public', 'data');
const CELL = 2.5;

const simplified = path.join(CACHE, 'admin1-simplified.json');
if (!fs.existsSync(simplified)) {
  const src = path.join(CACHE, 'ne10_admin1.geojson');
  if (!fs.existsSync(src)) {
    const r = await fetch('https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_1_states_provinces.geojson');
    fs.writeFileSync(src, Buffer.from(await r.arrayBuffer()));
  }
  execFileSync('npx', ['mapshaper', src, '-filter-fields', 'adm1_code,name,adm0_a3,iso_a2,type_en', '-simplify', '10%', 'keep-shapes', '-o', simplified, 'format=geojson', 'precision=0.001'], { stdio: 'inherit' });
}
const features = JSON.parse(fs.readFileSync(simplified, 'utf8')).features.filter((f) => f.geometry);
// Saved games refer to regions by index: regions already in the published regions.json keep their
// place, new ones are added at the end.
{
  const prev = path.join(OUT, 'regions.json');
  const rank = new Map(fs.existsSync(prev) ? JSON.parse(fs.readFileSync(prev, 'utf8')).map((r, i) => [r.id, i]) : []);
  const key = (f) => rank.get(f.properties.adm1_code) ?? 1e9;
  features.sort((a, b) => key(a) - key(b)); // stable: new regions keep source order
}
const units = JSON.parse(fs.readFileSync(path.join(OUT, 'units.json'), 'utf8'));
const unitCountry = new Map(units.filter((u) => u.status !== 'control').map((u) => [u.id, u.country]));
// Recognised borders (as in build-geometry.mjs): regions Natural Earth files under the holder.
const RECOGNISED = { 'Crimea': 'UKR', 'Sevastopol': 'UKR', "Sevastopol'": 'UKR' };

function sphericalArea(r) {
  const R = 6371.0088, rad = Math.PI / 180, n = r.length;
  let s = 0;
  for (let i = 0; i < n; i++) { const a = r[i], b = r[(i + 1) % n], c = r[(i + 2) % n]; s += (c[0] - a[0]) * rad * Math.sin(b[1] * rad); }
  return Math.abs((s * R * R) / 2);
}
const polyArea = (poly) => sphericalArea(poly[0].slice(0, -1)) - poly.slice(1).reduce((s, h) => s + sphericalArea(h.slice(0, -1)), 0);
const multiArea = (mp) => mp.reduce((s, p) => s + polyArea(p), 0);
const asMulti = (g) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates);

// Occupied areas from the control layer, by controller.
const control = JSON.parse(fs.readFileSync(path.join(CACHE, 'control.geojson'), 'utf8')).features
  .filter((f) => ['occupied', 'breakaway', 'non-state'].includes(f.properties.kind) && f.properties.controller);

const regions = [];
const ringCoords = [], ringTable = [], meshPos = [], meshUnit = [], meshIdx = [];
for (const f of features) {
  const p = f.properties;
  let country = RECOGNISED[p.name] || unitCountry.get(p.adm0_a3);
  if (!country) continue;
  const ri = regions.length;
  const polys = asMulti(f.geometry);
  let bx0 = 180, by0 = 90, bx1 = -180, by1 = -90, best = null, bestA = 0;
  for (const poly of polys) {
    poly.forEach((ring, k) => {
      const r = ring.slice(0, -1);
      ringTable.push([ringCoords.length / 2, r.length, ri, k > 0 ? 1 : 0]);
      for (const c of r) { ringCoords.push(c[0], c[1]); bx0 = Math.min(bx0, c[0]); bx1 = Math.max(bx1, c[0]); by0 = Math.min(by0, c[1]); by1 = Math.max(by1, c[1]); }
    });
    const a = polyArea(poly);
    if (a > bestA) { bestA = a; best = poly[0]; }
    const xs = poly[0].map((c) => c[0]), ys = poly[0].map((c) => c[1]);
    for (let gx = Math.floor(Math.min(...xs) / CELL); gx < Math.ceil(Math.max(...xs) / CELL); gx++) for (let gy = Math.floor(Math.min(...ys) / CELL); gy < Math.ceil(Math.max(...ys) / CELL); gy++) {
      const x0 = gx * CELL, y0 = gy * CELL;
      let cut;
      try { cut = pc.intersection(poly, [[[x0, y0], [x0 + CELL, y0], [x0 + CELL, y0 + CELL], [x0, y0 + CELL], [x0, y0]]]); } catch { continue; }
      for (const piece of cut) {
        const data = flatten(piece.map((ring) => ring.slice(0, -1)));
        const tris = earcut(data.vertices, data.holes, 2);
        const base = meshPos.length / 2;
        for (let i = 0; i < data.vertices.length; i++) meshPos.push(Math.round(data.vertices[i] * 1e4) / 1e4);
        for (let i = 0; i < data.vertices.length / 2; i++) meshUnit.push(ri);
        for (const t of tris) meshIdx.push(base + t);
      }
    }
  }
  const area = multiArea(polys);
  // Occupation at the start.
  let occupied = null;
  for (const cf of control) {
    if (cf.properties.claimant !== country) continue;
    let inter;
    try { inter = pc.intersection(polys, cf.geometry.coordinates); } catch { continue; }
    const share = area ? multiArea(inter) / area : 0;
    if (share > 0.02) occupied = { by: cf.properties.controller, share: Math.min(1, Math.round(share * 100) / 100) };
  }
  // Label point: centroid of the largest ring, if inside; otherwise its first vertex.
  let cx = 0, cy = 0;
  for (const c of best) { cx += c[0]; cy += c[1]; }
  cx /= best.length; cy /= best.length;
  regions.push({ id: p.adm1_code, name: p.name, type: p.type_en, country, areaKm2: Math.round(area), bbox: [bx0, by0, bx1, by1].map((v) => Math.round(v * 100) / 100), label: [Math.round(cx * 100) / 100, Math.round(cy * 100) / 100], occupied });
}

// Neighbours by shared border points (mapshaper keeps shared arcs identical).
const vmap = new Map();
for (const [start, count, ri] of ringTable) for (let k = start; k < start + count; k++) {
  const key = ringCoords[2 * k].toFixed(3) + ',' + ringCoords[2 * k + 1].toFixed(3);
  let s = vmap.get(key); if (!s) vmap.set(key, (s = new Set())); s.add(ri);
}
const nb = regions.map(() => new Map());
for (const s of vmap.values()) if (s.size > 1) for (const a of s) for (const b of s) if (a !== b) nb[a].set(b, (nb[a].get(b) || 0) + 1);
regions.forEach((r, i) => { r.neighbors = [...nb[i]].filter(([, n]) => n >= 2).map(([j]) => j); });

const header = new Uint32Array([0x31454f47, ringCoords.length / 2, ringTable.length, meshPos.length / 2, meshIdx.length, regions.length, 0, 0]);
const mu = new Uint16Array(meshUnit.length + (meshUnit.length % 2)); mu.set(meshUnit);
const parts = [header, new Float32Array(ringCoords), new Uint32Array(ringTable.flat()), new Float32Array(meshPos), mu, new Uint32Array(meshIdx)];
fs.writeFileSync(path.join(OUT, 'regions.bin'), Buffer.concat(parts.map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));
fs.writeFileSync(path.join(OUT, 'regions.json'), JSON.stringify(regions));
const occ = regions.filter((r) => r.occupied);
console.log(`regions ${regions.length}, triangles ${meshIdx.length / 3}, bin ${(fs.statSync(path.join(OUT, 'regions.bin')).size / 1e6).toFixed(2)} MB`);
for (const r of occ) console.log(' occupied', r.country, r.name, Math.round(r.occupied.share * 100) + '%', 'by', r.occupied.by);
