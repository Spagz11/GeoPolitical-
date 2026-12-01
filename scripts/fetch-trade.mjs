// Bilateral trade in goods from UN Comtrade (public preview API, annual totals by partner).
// For each country: the latest of 2025, 2024 or 2023 that it has reported. Countries that do not
// report are filled from their partners' reports ("mirror" data), and marked as such.
// Writes public/data/trade.json:  { year by reporter, flows: { A: { B: [exportsA→B, importsA←B] } } } in $bn.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const CACHE = path.join(ROOT, '.cache', 'comtrade');
fs.mkdirSync(CACHE, { recursive: true });
const UA = { 'User-Agent': 'GeoPoliticalDataBuild/0.1 (open-source game data build)' };
const YEARS = [2025, 2024, 2023];

// M49 numeric codes from Natural Earth, keyed to the game's country codes.
const ne = JSON.parse(fs.readFileSync(path.join(ROOT, '.cache/ne50.geojson'), 'utf8')).features;
const { countries } = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/countries.json'), 'utf8'));
const m49ToCode = new Map();
const codeToM49 = new Map();
for (const f of ne) {
  const p = f.properties;
  const n = Number(p.ISO_N3_EH !== '-99' ? p.ISO_N3_EH : p.ISO_N3);
  const iso = p.ISO_A3_EH !== '-99' ? p.ISO_A3_EH : p.ADM0_A3;
  if (!n || n < 0 || !countries[iso]) continue;
  m49ToCode.set(n, iso);
  if (!codeToM49.has(iso)) codeToM49.set(iso, n);
}
// Comtrade-specific codes: Taiwan is reported as "Other Asia, nes" (490); USA 842; France 251;
// Switzerland 757; Norway 579; India 699; Italy 381 (customs areas).
const EXTRA = { 490: 'TWN', 842: 'USA', 251: 'FRA', 757: 'CHE', 579: 'NOR', 699: 'IND', 381: 'ITA', 711: 'ZAF', 58: 'BEL' };
for (const [k, v] of Object.entries(EXTRA)) { m49ToCode.set(Number(k), v); }
const REPORTER_CODE = { USA: 842, FRA: 251, CHE: 757, NOR: 579, IND: 699, ITA: 381, TWN: 490 };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function fetchYear(code, year) {
  const file = path.join(CACHE, `${code}-${year}.json`);
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const rc = REPORTER_CODE[code] ?? codeToM49.get(code);
  const url = `https://comtradeapi.un.org/public/v1/preview/C/A/HS?reporterCode=${rc}&period=${year}&cmdCode=TOTAL&flowCode=X,M&customsCode=C00&motCode=0&partner2Code=0`;
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      const r = await fetch(url, { headers: UA });
      if (r.status === 429) { await sleep(5000 * attempt); continue; }
      if (!r.ok) throw new Error(String(r.status));
      const j = await r.json();
      const rows = (j.data || []).map((x) => [x.flowCode, x.partnerCode, x.primaryValue]);
      fs.writeFileSync(file, JSON.stringify(rows));
      await sleep(300);
      return rows;
    } catch (e) {
      if (attempt === 5) { console.log('failed', code, year, e.message); return null; }
      await sleep(2000 * attempt);
    }
  }
  return null;
}

const reported = {}; // code -> { year, X: Map, M: Map }
const codes = Object.keys(countries).filter((c) => countries[c].playable || c === 'TWN' || c === 'CUB' || c === 'PRK');
let done = 0;
async function load(code) {
  if (!REPORTER_CODE[code] && !codeToM49.has(code)) return;
  for (const y of YEARS) {
    const rows = await fetchYear(code, y);
    if (rows && rows.some((r) => r[1] !== 0)) {
      const X = new Map(), M = new Map();
      for (const [flow, partner, v] of rows) {
        const p = m49ToCode.get(partner);
        if (!p || p === code || !v) continue;
        (flow === 'X' ? X : M).set(p, ((flow === 'X' ? X : M).get(p) || 0) + v / 1e9);
      }
      reported[code] = { year: y, X, M };
      break;
    }
  }
  if (++done % 20 === 0) console.log(`${done}/${codes.length} reporters…`);
}
// A small pool of parallel requests keeps the run short without hammering the API.
const queue = [...codes];
await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) await load(queue.shift()); }));

// Assemble: own reports first; mirror from partners' reports where a country has none.
const flows = {};
const source = {};
const set = (a, b, x, m) => { ((flows[a] ||= {})[b] = [Math.round(x * 1000) / 1000, Math.round(m * 1000) / 1000]); };
for (const a of codes) {
  const own = reported[a];
  const partners = new Set();
  if (own) { own.X.forEach((_, p) => partners.add(p)); own.M.forEach((_, p) => partners.add(p)); }
  for (const b of codes) if (reported[b] && (reported[b].X.has(a) || reported[b].M.has(a))) partners.add(b);
  for (const b of partners) {
    const x = own?.X.get(b) ?? reported[b]?.M.get(a) ?? 0; // A's exports to B, or B's imports from A
    const m = own?.M.get(b) ?? reported[b]?.X.get(a) ?? 0;
    if (x + m > 0.001) set(a, b, x, m);
  }
  source[a] = own ? { year: own.year, mirror: false } : { year: Math.max(...Object.keys(flows[a] || {}).map((b) => reported[b]?.year || 0), 0) || null, mirror: true };
}
fs.writeFileSync(path.join(ROOT, 'public/data/trade.json'), JSON.stringify({
  source: 'UN Comtrade, merchandise trade by partner (annual totals, latest of 2025/2024/2023 reported); countries that do not report are filled from partners\' reports',
  sourceUrl: 'https://comtradeplus.un.org/',
  reporters: source,
  flows,
}));
const n = Object.values(source);
console.log('countries', n.length, '| own reports', n.filter((s) => !s.mirror).length, '| 2025', n.filter((s) => s.year === 2025 && !s.mirror).length, '| mirror only', n.filter((s) => s.mirror).length);
