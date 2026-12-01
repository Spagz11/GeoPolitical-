// Fetches country statistics for the October 2026 scenario and writes .cache/stats.json.
//
// Every value is stored as { v, y, s } — value, the year it describes, and a source key
// (see SOURCES below). Nothing is estimated here; gaps stay empty and the game shows them
// as "no data".
import fs from 'node:fs';
import path from 'node:path';
import XLSX from 'xlsx';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const CACHE = path.join(ROOT, '.cache');
const UA = { 'User-Agent': 'GeoPoliticalDataBuild/0.1 (open-source game data build)' };
const SCENARIO_YEAR = 2026;

export const SOURCES = {
  weo: 'IMF World Economic Outlook, October 2026 (DataMapper API)',
  fm: 'IMF Fiscal Monitor (DataMapper API)',
  fpp: 'IMF Public Finances in Modern History (DataMapper API)',
  wb: 'World Bank World Development Indicators (most recent available year)',
  sipri: 'SIPRI Military Expenditure Database, 1949–2025 (v1.2, 2026)',
  iiss: 'IISS The Military Balance, as tabulated on Wikipedia "List of countries by number of military and paramilitary personnel"',
};

async function getJSON(url) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const r = await fetch(url, { headers: UA });
      if (!r.ok) throw new Error(r.status + ' ' + url);
      return await r.json();
    } catch (e) {
      if (attempt === 4) throw e;
      await new Promise((res) => setTimeout(res, 1000 * 2 ** attempt));
    }
  }
}
async function cached(name, fn) {
  const f = path.join(CACHE, name);
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  const v = await fn();
  fs.writeFileSync(f, JSON.stringify(v));
  return v;
}

const stats = {}; // iso3 -> { field: {v,y,s} }
const put = (iso, field, v, y, s) => {
  if (v === null || v === undefined || Number.isNaN(v)) return;
  (stats[iso] ||= {})[field] = { v, y: +y, s };
};

// IMF uses a few codes that differ from ISO 3166.
const IMF_TO_ISO = { UVK: 'XKX', WBG: 'PSE' };

// ---- IMF ------------------------------------------------------------------------------------
// Values for the scenario year come from the October 2026 WEO (2026 is a projection/estimate
// in that edition). The following year is kept as the baseline trend for the simulation.
const IMF = [
  ['NGDPD', 'gdp', 'weo'], // billions USD
  ['NGDP_RPCH', 'growth', 'weo'], // % real
  ['NGDPDPC', 'gdpPerCapita', 'weo'],
  ['PPPGDP', 'gdpPpp', 'weo'],
  ['PCPIPCH', 'inflation', 'weo'],
  ['LP', 'population', 'weo'], // millions
  ['LUR', 'unemployment', 'weo'],
  ['GGXWDG_NGDP', 'debt', 'weo'], // % GDP
  ['GGXCNL_NGDP', 'balance', 'weo'], // % GDP
  ['BCA_NGDPD', 'currentAccount', 'weo'],
  ['GGR_G01_GDP_PT', 'revenue', 'fm'], // % GDP
  ['G_X_G01_GDP_PT', 'expenditure', 'fm'],
  ['ie', 'interest', 'fpp'],
];
for (const [code, field, src] of IMF) {
  const d = await cached(`imf-${code}.json`, () => getJSON(`https://www.imf.org/external/datamapper/api/v1/${code}`));
  const series = d.values?.[code] || {};
  for (const [imf, byYear] of Object.entries(series)) {
    const iso = IMF_TO_ISO[imf] || imf;
    if (iso.length !== 3) continue;
    // Use the scenario year if present; otherwise the latest year up to it (and say which).
    const years = Object.keys(byYear).map(Number).filter((y) => y <= SCENARIO_YEAR && byYear[y] !== null).sort((a, b) => b - a);
    if (years.length) put(iso, field, byYear[years[0]], years[0], src);
    if (byYear[SCENARIO_YEAR + 1] != null) put(iso, field + 'Next', byYear[SCENARIO_YEAR + 1], SCENARIO_YEAR + 1, src);
  }
  console.log('IMF', code, Object.keys(series).length);
}

// ---- World Bank ------------------------------------------------------------------------------
const WB = [
  ['AG.SRF.TOTL.K2', 'areaKm2'],
  ['SP.DYN.LE00.IN', 'lifeExpectancy'],
  ['SP.URB.TOTL.IN.ZS', 'urbanPct'],
  ['SI.POV.GINI', 'gini'],
  ['IT.NET.USER.ZS', 'internetPct'],
  ['NE.EXP.GNFS.ZS', 'exportsPct'],
  ['NE.IMP.GNFS.ZS', 'importsPct'],
  ['SP.POP.TOTL', 'populationWb'],
  ['SE.ADT.LITR.ZS', 'literacyPct'],
  ['EG.ELC.ACCS.ZS', 'electricityPct'],
  ['NY.GDP.TOTL.RT.ZS', 'resourceRentsPct'],
  // Budget and tax structure (phase 3)
  ['SH.XPD.GHED.GD.ZS', 'healthGovPct'], // domestic general government health spending, % of GDP
  ['SE.XPD.TOTL.GD.ZS', 'educationPct'], // government spending on education, % of GDP
  ['GC.TAX.TOTL.GD.ZS', 'taxRevenuePct'], // tax revenue, % of GDP
  ['GC.TAX.YPKG.RV.ZS', 'incomeTaxShare'], // taxes on income, profits and capital gains, % of revenue
  ['GC.TAX.GSRV.RV.ZS', 'goodsTaxShare'], // taxes on goods and services, % of revenue
  ['GC.TAX.IMPT.ZS', 'customsShare'], // customs and other import duties, % of tax revenue
  ['GC.REV.SOCL.ZS', 'socialContribShare'], // social contributions, % of revenue
  ['TM.TAX.MRCH.WM.AR.ZS', 'tariffWeighted'], // weighted mean applied tariff, all products, %
];
const wbCountries = await cached('wb-countries.json', () => getJSON('https://api.worldbank.org/v2/country?format=json&per_page=400'));
for (const [code, field] of WB) {
  const d = await cached(`wb-${code}.json`, () => getJSON(`https://api.worldbank.org/v2/country/all/indicator/${code}?format=json&mrnev=1&per_page=400`));
  let n = 0;
  for (const r of d[1] || []) {
    if (!r.countryiso3code || r.value === null) continue;
    put(r.countryiso3code, field, r.value, r.date, 'wb');
    n++;
  }
  console.log('WB', code, n);
}

// ---- Name matching (for sources keyed by country name) ---------------------------------------
const nameToIso = new Map();
const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]/g, '');
for (const c of wbCountries[1]) if (c.region?.value !== 'Aggregates') nameToIso.set(norm(c.name), c.id);
const ne = JSON.parse(fs.readFileSync(path.join(CACHE, 'ne50.geojson'), 'utf8')).features;
for (const f of ne) {
  const p = f.properties;
  const iso = p.ISO_A3_EH !== '-99' ? p.ISO_A3_EH : p.ADM0_A3;
  for (const k of ['NAME', 'NAME_LONG', 'ADMIN', 'FORMAL_EN', 'NAME_SORT', 'BRK_NAME', 'GEOUNIT', 'NAME_CIAWF']) {
    if (p[k] && !nameToIso.has(norm(p[k]))) nameToIso.set(norm(p[k]), iso);
  }
}
const NAME_FIX = {
  kosovo: 'XKX', palestine: 'PSE', statepalestine: 'PSE', taiwan: 'TWN', capeverde: 'CPV', caboverde: 'CPV',
  congodr: 'COD', drcongo: 'COD', democraticrepublicofthecongo: 'COD', congorepublic: 'COG', republicofthecongo: 'COG', congo: 'COG',
  cotedivoire: 'CIV', ivorycoast: 'CIV', eswatini: 'SWZ', swaziland: 'SWZ', turkiye: 'TUR', turkey: 'TUR',
  koreanorth: 'PRK', northkorea: 'PRK', koreasouth: 'KOR', southkorea: 'KOR', russia: 'RUS', iran: 'IRN', syria: 'SYR',
  laos: 'LAO', vietnam: 'VNM', vietnam_: 'VNM', brunei: 'BRN', bosniaandherzegovina: 'BIH', gambia: 'GMB', thegambia: 'GMB',
  bahamas: 'BHS', thebahamas: 'BHS', northmacedonia: 'MKD', macedonia: 'MKD', timorleste: 'TLS', easttimor: 'TLS',
  myanmar: 'MMR', burma: 'MMR', czechia: 'CZE', czechrepublic: 'CZE', unitedstates: 'USA', unitedstatesofamerica: 'USA',
  unitedkingdom: 'GBR', uae: 'ARE', unitedarabemirates: 'ARE', centralafricanrepublic: 'CAF', southsudan: 'SSD',
  kyrgyzstan: 'KGZ', kyrgyzrepublic: 'KGZ', slovakia: 'SVK', slovakrepublic: 'SVK', yemen: 'YEM', egypt: 'EGY',
  venezuela: 'VEN', bolivia: 'BOL', tanzania: 'TZA', moldova: 'MDA', micronesia: 'FSM', stkittsandnevis: 'KNA',
  stlucia: 'LCA', stvincentandthegrenadines: 'VCT', saotomeandprincipe: 'STP', somaliland: 'SOL', northerncyprus: 'CYN',
  trinidadtobago: 'TTO', trinidadandtobago: 'TTO', guineabissau: 'GNB', equatorialguinea: 'GNQ', papuanewguinea: 'PNG',
};
for (const [k, v] of Object.entries(NAME_FIX)) nameToIso.set(k, v);
const unmatched = [];
const isoOf = (name) => {
  const clean = String(name).replace(/\[.*?\]/g, '').replace(/\(.*?\)/g, '').replace(/[*†‡§¶]/g, '').trim();
  const iso = nameToIso.get(norm(clean)) || nameToIso.get(norm(clean.split(',')[0]));
  if (!iso) unmatched.push(clean);
  return iso;
};

// ---- SIPRI ------------------------------------------------------------------------------------
const milexFile = path.join(CACHE, 'milex.xlsx');
if (!fs.existsSync(milexFile)) {
  const r = await fetch('https://www.sipri.org/sites/default/files/SIPRI-Milex-data-1949-2025_v1.2.xlsx', { headers: UA });
  fs.writeFileSync(milexFile, Buffer.from(await r.arrayBuffer()));
}
const wb = XLSX.readFile(milexFile);
function sipriSheet(sheet, field, scale) {
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheet], { header: 1 });
  const hi = rows.findIndex((r) => r[0] === 'Country');
  const head = rows[hi];
  for (const r of rows.slice(hi + 1)) {
    if (!r || typeof r[0] !== 'string' || r.length < 10) continue;
    let year = null, val = null;
    for (let c = head.length - 1; c >= 0; c--) {
      if (typeof head[c] === 'number' && typeof r[c] === 'number') { year = head[c]; val = r[c]; break; }
    }
    if (val === null) continue;
    const iso = isoOf(r[0]);
    if (iso) put(iso, field, val * scale, year, 'sipri');
  }
}
sipriSheet('Current US$', 'milex', 1 / 1000); // billions USD
sipriSheet('Share of GDP', 'milexGdp', 100); // percent
sipriSheet('Share of Govt. spending', 'milexGov', 100);
console.log('SIPRI done');

// ---- IISS personnel via Wikipedia ------------------------------------------------------------
const wiki = await cached('personnel.json', () => getJSON('https://en.wikipedia.org/w/api.php?action=parse&page=List_of_countries_by_number_of_military_and_paramilitary_personnel&prop=wikitext&format=json&formatversion=2'));
const text = wiki.parse.wikitext;
const re = /\{\{Number of soldiers\|([\s\S]*?)\}\}\s*(?=\{\{Number of soldiers|\|\}|\n\|)/g;
let m, np = 0;
while ((m = re.exec(text))) {
  const body = m[1];
  const field = (k) => { const x = body.match(new RegExp('\\|\\s*' + k + '\\s*=\\s*([^|}\\n]*)')); return x ? x[1].trim() : null; };
  const country = (body.match(/^\s*country\s*=\s*([^|]*)/) || [])[1]?.trim();
  if (!country) continue;
  const yr = (body.match(/IISS\s*(\d{4})/) || [])[1];
  const iso = isoOf(country);
  if (!iso) continue;
  const num = (k) => { const v = field(k); const n = v ? Number(v.replace(/[^0-9.]/g, '')) : NaN; return Number.isFinite(n) ? n : null; };
  const y = yr ? Number(yr) : null;
  put(iso, 'activeTroops', num('active'), y, 'iiss');
  put(iso, 'reserveTroops', num('reserve'), y, 'iiss');
  put(iso, 'paramilitary', num('paramilitary'), y, 'iiss');
  np++;
}
console.log('IISS rows', np);

fs.writeFileSync(path.join(CACHE, 'stats.json'), JSON.stringify({ sources: SOURCES, stats }));
console.log('countries with data:', Object.keys(stats).length);
if (unmatched.length) console.log('UNMATCHED names:', [...new Set(unmatched)].join(' | '));
