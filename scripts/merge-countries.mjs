// Merges geometry units, statistics and leaders into public/data/countries.json, and
// downloads a small PNG of each country's flag into public/flags/.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const CACHE = path.join(ROOT, '.cache');
const units = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/units.json'), 'utf8'));
const { sources, stats } = JSON.parse(fs.readFileSync(path.join(CACHE, 'stats.json'), 'utf8'));
const leaders = JSON.parse(fs.readFileSync(path.join(CACHE, 'leaders.json'), 'utf8'));
const overrides = JSON.parse(fs.readFileSync(path.join(ROOT, 'data-overrides/leaders-2026-10.json'), 'utf8'));

// Continent and UN subregion from Natural Earth (used for eligibility to regional organisations).
const neProps = new Map(JSON.parse(fs.readFileSync(path.join(CACHE, 'ne50.geojson'), 'utf8')).features.map((f) => [f.properties.ADM0_A3, f.properties]));
const byCountry = new Map();
for (const u of units) {
  if (u.status === 'control') continue;
  if (!byCountry.has(u.country)) byCountry.set(u.country, []);
  byCountry.get(u.country).push(u);
}

const DISPUTED_NAMES = { ESH: 'Western Sahara', KAS: 'Kashmir', ATA: 'Antarctica' };
const countries = {};
for (const [code, list] of byCountry) {
  const main = list.find((u) => u.status !== 'territory') || list[0];
  const L = leaders[code];
  const s = stats[code] || {};
  const status = main.status;
  const entry = {
    code,
    // The shortest of Wikidata's label and Natural Earth's names ("China", "United States").
    // Natural Earth abbreviates some names ("Dem. Rep. Congo"), so names with a full stop are skipped.
    name: DISPUTED_NAMES[code] || [L?.name, main.name, main.longName].filter((x) => x && !/^Q\d+$/.test(x) && !x.includes('.')).sort((a, b) => a.length - b.length)[0] || main.name,
    officialName: L?.officialName || main.longName,
    status, // sovereign | partially-recognised | unrecognised | disputed | antarctica
    units: list.map((u) => u.id),
    neighbors: [...new Set(list.flatMap((u) => u.neighbors).map((id) => units.find((x) => x.id === id).country))].filter((c) => c !== code),
    areaKm2: s.areaKm2?.v ? Math.round(s.areaKm2.v) : list.reduce((a, u) => a + u.areaKm2, 0),
    continent: neProps.get(main.id)?.CONTINENT || null,
    subregion: neProps.get(main.id)?.SUBREGION || null,
    capital: L?.capital || null,
    capitalLonLat: L?.capitalLonLat || null,
    currency: L?.currency || null,
    currencyCode: L?.currencyCode || null,
    government: L?.government || [],
    headOfStateOffice: L?.headOfStateOffice || null,
    headOfGovernmentOffice: L?.headOfGovernmentOffice || null,
    headOfState: L?.headOfState ? { name: L.headOfState.name, since: L.headOfState.since, parties: L.headOfState.parties } : null,
    headOfGovernment: L?.headOfGovernment ? { name: L.headOfGovernment.name, since: L.headOfGovernment.since, parties: L.headOfGovernment.parties } : null,
    leaderSource: L ? 'wikidata' : null,
    flag: L?.flag ? `flags/${code}.png` : null,
    stats: s,
  };
  const ov = overrides.set[code];
  if (ov) {
    if (ov.headOfState) entry.headOfState = { parties: [], ...ov.headOfState };
    if (ov.headOfGovernment) entry.headOfGovernment = { parties: [], ...ov.headOfGovernment };
    entry.leaderSource = 'checked';
    entry.leaderSourceUrl = ov.source;
  } else if (overrides.confirmed[code]) {
    entry.leaderSource = 'checked';
    entry.leaderSourceUrl = overrides.confirmed[code];
  }
  // A country can be led by the player only with the core economic data present.
  entry.playable = status !== 'disputed' && status !== 'antarctica' && !!(s.gdp && s.population);
  countries[code] = entry;
}

// ---- Flags ---------------------------------------------------------------------------------
// Original SVGs come from upload.wikimedia.org (path = MD5 of the file name) and are rendered
// to 120px-wide PNGs with the local Chromium, so the game never loads flags from Wikimedia.
import crypto from 'node:crypto';
const flagDir = path.join(ROOT, 'public/flags');
const svgDir = path.join(CACHE, 'flags-svg');
fs.mkdirSync(flagDir, { recursive: true });
fs.mkdirSync(svgDir, { recursive: true });
const UA = { 'User-Agent': 'GeoPoliticalDataBuild/0.1 (open-source game data build)' };
const withFlag = Object.values(countries).filter((c) => c.flag);
for (const c of withFlag) {
  const svgFile = path.join(svgDir, c.code + '.svg');
  if (fs.existsSync(svgFile)) continue;
  const name = leaders[c.code].flag.replace(/ /g, '_');
  const md5 = crypto.createHash('md5').update(name).digest('hex');
  const url = `https://upload.wikimedia.org/wikipedia/commons/${md5[0]}/${md5.slice(0, 2)}/${encodeURIComponent(name)}`;
  for (let attempt = 1; attempt <= 5; attempt++) {
    const r = await fetch(url, { headers: UA }).catch((e) => ({ ok: false, status: e.message }));
    if (r.ok) { fs.writeFileSync(svgFile, Buffer.from(await r.arrayBuffer())); break; }
    if (attempt === 5) console.log('flag download failed', c.code, r.status, url);
    await new Promise((res) => setTimeout(res, 2000 * attempt));
  }
  await new Promise((res) => setTimeout(res, 150));
}
const toRender = withFlag.filter((c) => fs.existsSync(path.join(svgDir, c.code + '.svg')) && !fs.existsSync(path.join(flagDir, c.code + '.png')));
if (toRender.length) {
  // Playwright is preinstalled globally in the build environment; run with NODE_PATH=$(npm root -g).
  const { createRequire } = await import('node:module');
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const c of toRender) {
    const svg = fs.readFileSync(path.join(svgDir, c.code + '.svg')).toString('base64');
    await page.setContent(`<style>body{margin:0;background:transparent}img{width:120px;display:block}</style><img src="data:image/svg+xml;base64,${svg}">`);
    await page.waitForFunction(() => document.querySelector('img').complete);
    const img = await page.$('img');
    await img.screenshot({ path: path.join(flagDir, c.code + '.png'), omitBackground: true });
  }
  await browser.close();
}
for (const c of Object.values(countries)) if (c.flag && !fs.existsSync(path.join(ROOT, 'public', c.flag))) c.flag = null;

fs.writeFileSync(path.join(ROOT, 'public/data/countries.json'), JSON.stringify({
  scenario: { start: '2026-10-01', name: 'October 2026' },
  sources: { ...sources, wikidata: 'Wikidata (leaders, government, capital, currency, flag), query run at build time', checked: 'Leaders checked by hand against news reports — see data-overrides/leaders-2026-10.json', naturalearth: 'Natural Earth 1:10m admin-0 map units, simplified with mapshaper (public domain)' },
  countries,
}));
const all = Object.values(countries);
console.log('countries', all.length, '| playable', all.filter((c) => c.playable).length, '| flags', all.filter((c) => c.flag).length);
console.log('not playable:', all.filter((c) => !c.playable).map((c) => c.code).join(' '));
