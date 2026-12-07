// Builds the globe geometry from Natural Earth 1:10m admin-0 map units, simplified with mapshaper
// (shared borders kept identical) so coastlines follow the satellite imagery closely.
//
// Output:
//   public/data/globe.bin   binary buffers (see layout below)
//   public/data/units.json  one record per map unit (country, territory or disputed area)
//
// Each polygon is clipped to a 2.5° longitude/latitude grid before triangulation, so that
// no triangle is large enough to cut through the sphere when projected, and neighbouring
// cells share their edge vertices (no cracks).
//
// Source: Natural Earth (public domain), https://www.naturalearthdata.com
import fs from 'node:fs';
import path from 'node:path';
import earcut, { flatten } from 'earcut';
import pc from 'polygon-clipping';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const CACHE = path.join(ROOT, '.cache');
const OUT = path.join(ROOT, 'public', 'data');
const NE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/';
const CELL = 2.5;
/** Share of the 1:10m points kept (Visvalingam, topology kept). */
const KEEP = '30%';

fs.mkdirSync(CACHE, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });
async function cached(name) {
  const f = path.join(CACHE, name);
  if (!fs.existsSync(f)) {
    console.log('Downloading ' + name + '…');
    const r = await fetch(NE + name);
    if (!r.ok) throw new Error('Download failed: ' + r.status);
    fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
  }
  return JSON.parse(fs.readFileSync(f, 'utf8')).features;
}
const raw = await cached('ne_10m_admin_0_countries.geojson');

// ---- Recognised borders ------------------------------------------------------------------------
// Natural Earth's default layer draws some areas with the country that holds them. The game's
// base map uses internationally recognised borders instead, and shows who holds an area with
// the control overlays. These areas are moved back to the country most states recognise.
const RECOGNISED = [
  { area: 'Crimea', from: 'RUS', to: 'UKR' },
  { area: 'Golan Heights', from: 'ISR', to: 'SYR' },
];
{
  const disputed = await cached('ne_10m_admin_0_disputed_areas.geojson');
  const asMulti = (g) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates);
  for (const t of RECOGNISED) {
    const area = disputed.find((f) => f.properties.BRK_NAME === t.area);
    const from = raw.find((f) => f.properties.ADM0_A3 === t.from);
    const to = raw.find((f) => f.properties.ADM0_A3 === t.to);
    if (!area || !from || !to) throw new Error('Recognised-border fix failed for ' + t.area);
    from.geometry = { type: 'MultiPolygon', coordinates: pc.difference(asMulti(from.geometry), asMulti(area.geometry)) };
    to.geometry = { type: 'MultiPolygon', coordinates: pc.union(asMulti(to.geometry), asMulti(area.geometry)) };
  }
}
// Tiny map units of the 1:10m layer that are disputed reefs, banks or unclaimed land with no
// government in the game: left undrawn.
const SKIP = new Set(['PGA', 'SCR', 'BJN', 'SER', 'SPI', 'BRT']);
const fixedFile = path.join(CACHE, 'ne10-fixed.geojson'), simpleFile = path.join(CACHE, 'ne10-simplified.geojson');
fs.writeFileSync(fixedFile, JSON.stringify({ type: 'FeatureCollection', features: raw.filter((f) => !SKIP.has(f.properties.ADM0_A3)) }));
execFileSync('npx', ['mapshaper', fixedFile, '-filter-fields', 'ADM0_A3,SOV_A3,ISO_A3_EH,NAME,NAME_LONG,TYPE,ADMIN,SOVEREIGNT,WIKIDATAID', '-simplify', KEEP, 'keep-shapes', '-o', simpleFile, 'format=geojson', 'precision=0.0001'], { stdio: 'inherit' });
const features = JSON.parse(fs.readFileSync(simpleFile, 'utf8')).features.filter((f) => f.geometry);

// ---- Which country each map unit belongs to -------------------------------------------
// Natural Earth groups units by sovereign (SOV_A3). We key countries by ISO 3166 alpha-3
// where one exists. Explicit exceptions are listed here so every judgement call is visible.
const UNIT_OVERRIDES = {
  // Palestine is listed under Israel's sovereignty in Natural Earth; it is treated as its own entity.
  PSX: { country: 'PSE', status: 'partially-recognised' },
  // De facto states with limited recognition.
  TWN: { country: 'TWN', status: 'partially-recognised' },
  KOS: { country: 'XKX', status: 'partially-recognised' },
  SOL: { country: 'SOL', status: 'unrecognised' },
  CYN: { country: 'CYN', status: 'unrecognised' },
  // Disputed areas with no single government in the game yet.
  SAH: { country: 'ESH', status: 'disputed' },
  KAS: { country: 'KAS', status: 'disputed' },
  ATA: { country: 'ATA', status: 'antarctica' },
  // 1:10m only: Brazilian Island (claimed by Uruguay, administered by Brazil); the UN buffer zone in Cyprus.
  BRI: { country: 'BRA', status: 'territory' },
  CNM: { country: 'CYP', status: 'territory' },
};
const valid = (c) => c && c !== '-99';

const bySov = new Map();
for (const f of features) {
  const p = f.properties;
  if (!bySov.has(p.SOV_A3)) bySov.set(p.SOV_A3, []);
  bySov.get(p.SOV_A3).push(p);
}
const sovCountry = new Map();
for (const [sov, list] of bySov) {
  const main = list.find((p) => p.ADMIN === p.SOVEREIGNT) || list[0];
  sovCountry.set(sov, valid(main.ISO_A3_EH) ? main.ISO_A3_EH : main.ADM0_A3);
}

// ---- Geometry helpers --------------------------------------------------------------------
function clipRing(ring, x0, y0, x1, y1) {
  // Sutherland–Hodgman against an axis-aligned rectangle.
  const planes = [
    (p) => p[0] >= x0, (p) => p[0] <= x1, (p) => p[1] >= y0, (p) => p[1] <= y1,
  ];
  const cut = [
    (a, b) => { const t = (x0 - a[0]) / (b[0] - a[0]); return [x0, a[1] + t * (b[1] - a[1])]; },
    (a, b) => { const t = (x1 - a[0]) / (b[0] - a[0]); return [x1, a[1] + t * (b[1] - a[1])]; },
    (a, b) => { const t = (y0 - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), y0]; },
    (a, b) => { const t = (y1 - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), y1]; },
  ];
  let out = ring;
  for (let k = 0; k < 4; k++) {
    const inp = out; out = [];
    if (!inp.length) break;
    for (let i = 0; i < inp.length; i++) {
      const a = inp[i], b = inp[(i + 1) % inp.length];
      const ina = planes[k](a), inb = planes[k](b);
      if (ina) out.push(a);
      if (ina !== inb) out.push(cut[k](a, b));
    }
  }
  return out;
}
function ringArea(r) { // signed, in degree² (planar; used only for ordering and labels)
  let s = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]);
  return s / 2;
}
function sphericalArea(r) { // km², spherical-excess approximation (as in Turf.js ringArea)
  const R = 6371.0088, rad = Math.PI / 180, n = r.length;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const a = r[i], b = r[(i + 1) % n], c = r[(i + 2) % n];
    s += (c[0] - a[0]) * rad * Math.sin(b[1] * rad);
  }
  return Math.abs((s * R * R) / 2);
}
function polylabel(ring) { // cheap interior label point: centroid nudged to nearest interior grid sample
  let cx = 0, cy = 0, a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const f = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
    cx += (ring[j][0] + ring[i][0]) * f; cy += (ring[j][1] + ring[i][1]) * f; a += f;
  }
  if (Math.abs(a) < 1e-9) return ring[0];
  cx /= 3 * a; cy /= 3 * a;
  if (inside([cx, cy], ring)) return [cx, cy];
  let best = ring[0], bd = Infinity;
  const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
  const minx = Math.min(...xs), maxx = Math.max(...xs), miny = Math.min(...ys), maxy = Math.max(...ys);
  for (let i = 1; i < 20; i++) for (let j = 1; j < 20; j++) {
    const p = [minx + (maxx - minx) * i / 20, miny + (maxy - miny) * j / 20];
    if (!inside(p, ring)) continue;
    const d = (p[0] - cx) ** 2 + (p[1] - cy) ** 2;
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}
function inside(p, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}

// ---- Build ---------------------------------------------------------------------------------
const units = [];
const ringCoords = []; // flat lon,lat
const ringTable = []; // [start(pair index), count, unitIndex]
const meshPos = []; // flat lon,lat
const meshUnit = [];
const meshIdx = [];

features.forEach((f) => {
  const p = f.properties;
  const ov = UNIT_OVERRIDES[p.ADM0_A3] || {};
  const country = ov.country || sovCountry.get(p.SOV_A3);
  const ui = units.length;
  const polys = f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [f.geometry.coordinates];
  let area = 0, bestRing = null, bestA = 0;
  let bx0 = 180, by0 = 90, bx1 = -180, by1 = -90;
  for (const poly of polys) {
    poly.forEach((ring, ri) => {
      const r = ring.slice(0, -1); // drop closing point
      ringTable.push([ringCoords.length / 2, r.length, ui, ri > 0 ? 1 : 0]);
      for (const c of r) { ringCoords.push(c[0], c[1]); bx0 = Math.min(bx0, c[0]); bx1 = Math.max(bx1, c[0]); by0 = Math.min(by0, c[1]); by1 = Math.max(by1, c[1]); }
    });
    const outer = poly[0].slice(0, -1);
    const a = sphericalArea(outer);
    area += a;
    if (a > bestA) { bestA = a; bestRing = outer; }
    // Triangulate the outer ring, cell by cell. Holes are ignored: enclaves (Lesotho, San
    // Marino, Vatican) are drawn on top of their surrounding country instead.
    const xs = outer.map((c) => c[0]), ys = outer.map((c) => c[1]);
    const cx0 = Math.floor(Math.min(...xs) / CELL), cx1 = Math.ceil(Math.max(...xs) / CELL);
    const cy0 = Math.floor(Math.min(...ys) / CELL), cy1 = Math.ceil(Math.max(...ys) / CELL);
    const ccw = ringArea(outer) > 0;
    for (let gx = cx0; gx < cx1; gx++) for (let gy = cy0; gy < cy1; gy++) {
      const piece = clipRing(outer, gx * CELL, gy * CELL, (gx + 1) * CELL, (gy + 1) * CELL);
      if (piece.length < 3 || Math.abs(ringArea(piece)) < 1e-10) continue;
      const flat = piece.flat();
      const tris = earcut(flat);
      const base = meshPos.length / 2;
      for (let i = 0; i < flat.length; i++) meshPos.push(Math.round(flat[i] * 1e4) / 1e4);
      for (let i = 0; i < piece.length; i++) meshUnit.push(ui);
      for (let t = 0; t < tris.length; t += 3) {
        // Consistent winding is not required (double-sided material), kept for tidiness.
        if (ccw) meshIdx.push(base + tris[t], base + tris[t + 1], base + tris[t + 2]);
        else meshIdx.push(base + tris[t], base + tris[t + 2], base + tris[t + 1]);
      }
    }
  }
  units.push({
    id: p.ADM0_A3,
    name: p.NAME,
    longName: p.NAME_LONG,
    country,
    type: p.TYPE,
    status: ov.status || (p.ADMIN === p.SOVEREIGNT ? 'sovereign' : 'territory'),
    wikidata: p.WIKIDATAID,
    areaKm2: Math.round(area),
    bbox: [bx0, by0, bx1, by1].map((v) => Math.round(v * 100) / 100),
    label: polylabel(bestRing).map((v) => Math.round(v * 100) / 100),
  });
});

const countryUnits = units.length;

// ---- Control overlays (occupied, contested, breakaway areas) — see fetch-control.mjs -------
// These can contain holes, so each grid cell is cut with a proper polygon intersection.
const controlFile = path.join(CACHE, 'control.geojson');
if (fs.existsSync(controlFile)) {
  for (const f of JSON.parse(fs.readFileSync(controlFile, 'utf8')).features) {
    const p = f.properties;
    const ui = units.length;
    let area = 0, bestRing = null, bestA = 0;
    let bx0 = 180, by0 = 90, bx1 = -180, by1 = -90;
    for (const poly of f.geometry.coordinates) {
      poly.forEach((ring, ri) => {
        const r = ring.slice(0, -1);
        ringTable.push([ringCoords.length / 2, r.length, ui, ri > 0 ? 1 : 0]);
        for (const c of r) { ringCoords.push(c[0], c[1]); bx0 = Math.min(bx0, c[0]); bx1 = Math.max(bx1, c[0]); by0 = Math.min(by0, c[1]); by1 = Math.max(by1, c[1]); }
      });
      const outer = poly[0].slice(0, -1);
      const a = sphericalArea(outer) - poly.slice(1).reduce((s, h) => s + sphericalArea(h.slice(0, -1)), 0);
      area += a;
      if (a > bestA) { bestA = a; bestRing = outer; }
      const xs = outer.map((c) => c[0]), ys = outer.map((c) => c[1]);
      const cx0 = Math.floor(Math.min(...xs) / CELL), cx1 = Math.ceil(Math.max(...xs) / CELL);
      const cy0 = Math.floor(Math.min(...ys) / CELL), cy1 = Math.ceil(Math.max(...ys) / CELL);
      for (let gx = cx0; gx < cx1; gx++) for (let gy = cy0; gy < cy1; gy++) {
        const x0 = gx * CELL, y0 = gy * CELL, x1 = x0 + CELL, y1 = y0 + CELL;
        const cut = pc.intersection(poly, [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]]);
        for (const piece of cut) {
          const data = flatten(piece.map((ring) => ring.slice(0, -1)));
          const tris = earcut(data.vertices, data.holes, 2);
          const base = meshPos.length / 2;
          for (let i = 0; i < data.vertices.length; i++) meshPos.push(Math.round(data.vertices[i] * 1e4) / 1e4);
          for (let i = 0; i < data.vertices.length / 2; i++) meshUnit.push(ui);
          for (const t of tris) meshIdx.push(base + t);
        }
      }
    }
    units.push({
      id: p.id,
      name: p.name,
      longName: p.name,
      country: p.claimant,
      status: 'control',
      control: { kind: p.kind, controller: p.controller, claimant: p.claimant, note: p.note, source: p.source, sourceUrl: p.sourceUrl, sources: p.sources || null },
      areaKm2: Math.round(area),
      bbox: [bx0, by0, bx1, by1].map((v) => Math.round(v * 100) / 100),
      label: polylabel(bestRing).map((v) => Math.round(v * 100) / 100),
    });
  }
}

// Land neighbours: two units are neighbours when their rings share a vertex (Natural Earth
// borders are topologically consistent, so shared borders use identical points). Control
// overlays are left out: they sit on top of countries rather than beside them.
const vertexUnits = new Map();
for (const [start, count, ui] of ringTable) {
  if (ui >= countryUnits) continue;
  for (let k = start; k < start + count; k++) {
    const key = ringCoords[2 * k].toFixed(4) + ',' + ringCoords[2 * k + 1].toFixed(4);
    let set = vertexUnits.get(key);
    if (!set) vertexUnits.set(key, (set = new Set()));
    set.add(ui);
  }
}
const nb = units.map(() => new Map());
for (const set of vertexUnits.values()) {
  if (set.size < 2) continue;
  for (const a of set) for (const b of set) if (a !== b) nb[a].set(b, (nb[a].get(b) || 0) + 1);
}
// Require at least two shared points so a single touching corner does not count.
units.forEach((u, i) => { u.neighbors = [...nb[i]].filter(([, n]) => n >= 2).map(([j]) => units[j].id); });

// Smaller units are drawn slightly above larger ones so enclaves and islands stay visible;
// control overlays are always drawn above every country.
const order = units.map((u, i) => i).filter((i) => i < countryUnits).sort((a, b) => units[b].areaKm2 - units[a].areaKm2);
order.forEach((ui, rank) => { units[ui].layer = rank; });
for (let i = countryUnits; i < units.length; i++) { units[i].layer = 1000 + i; units[i].neighbors = []; }

// ---- Binary layout -----------------------------------------------------------------------
// Header (Uint32 x 8): magic 'GEO1', ringCoordPairs, rings, meshVerts, meshIndices, units, 0, 0
// Float32 ringCoords[ringCoordPairs*2]
// Uint32  ringTable[rings*4]   (start, count, unit, isHole)
// Float32 meshPos[meshVerts*2]
// Uint16  meshUnit[meshVerts]  (padded to 4 bytes)
// Uint32  meshIdx[meshIndices]
const header = new Uint32Array([0x31454f47, ringCoords.length / 2, ringTable.length, meshPos.length / 2, meshIdx.length, units.length, 0, 0]);
const parts = [
  header,
  new Float32Array(ringCoords),
  new Uint32Array(ringTable.flat()),
  new Float32Array(meshPos),
];
const mu = new Uint16Array(meshUnit.length + (meshUnit.length % 2));
mu.set(meshUnit);
parts.push(mu, new Uint32Array(meshIdx));
const buf = Buffer.concat(parts.map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength)));
fs.writeFileSync(path.join(OUT, 'globe.bin'), buf);
fs.writeFileSync(path.join(OUT, 'units.json'), JSON.stringify(units));
console.log(`units ${units.length}, ring points ${ringCoords.length / 2}, rings ${ringTable.length}, mesh verts ${meshPos.length / 2}, triangles ${meshIdx.length / 3}`);
console.log(`globe.bin ${(buf.length / 1e6).toFixed(2)} MB`);
