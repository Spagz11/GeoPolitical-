// Economic detail for the October 2026 scenario. Writes public/data/economy.json.
//  - Tax rates (corporate, top income, VAT/GST/sales): Wikipedia "List of countries by tax
//    rates", last revision before 1 Oct 2026 (figures there cite PwC, KPMG and national sources).
//  - Sovereign credit ratings (S&P, Moody's, Fitch): Wikipedia "List of countries by credit
//    rating", last revision before 1 Oct 2026.
//  - Central bank policy rates: Wikipedia "List of countries by central bank interest rates",
//    last revision before 1 Oct 2026.
//  - Energy production and use: Our World in Data energy dataset (Energy Institute Statistical
//    Review of World Energy and EIA), latest year per country.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const CACHE = path.join(ROOT, '.cache');
const START = '2026-10-01T00:00:00Z';
const UA = { 'User-Agent': 'GeoPoliticalDataBuild/0.1 (open-source game data build)' };
const { countries } = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/countries.json'), 'utf8'));
const OV = JSON.parse(fs.readFileSync(path.join(ROOT, 'data-overrides/economy-2026-10.json'), 'utf8'));

// ---- helpers -----------------------------------------------------------------------------------
const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]/g, '');
const byName = new Map();
for (const c of Object.values(countries)) { byName.set(norm(c.name), c.code); if (c.officialName) byName.set(norm(c.officialName), c.code); }
const ALIAS = {
  unitedstates: 'USA', unitedstatesofamerica: 'USA', russia: 'RUS', southkorea: 'KOR', northkorea: 'PRK', korearepublicof: 'KOR',
  turkey: 'TUR', turkiye: 'TUR', ivorycoast: 'CIV', cotedivoire: 'CIV', drcongo: 'COD', democraticrepublicofthecongo: 'COD',
  republicofthecongo: 'COG', congo: 'COG', czechrepublic: 'CZE', czechia: 'CZE', eswatini: 'SWZ', swaziland: 'SWZ', capeverde: 'CPV',
  caboverde: 'CPV', palestine: 'PSE', stateofpalestine: 'PSE', vietnam: 'VNM', laos: 'LAO', syria: 'SYR', iran: 'IRN', taiwan: 'TWN',
  kosovo: 'XKX', macedonia: 'MKD', northmacedonia: 'MKD', burma: 'MMR', myanmar: 'MMR', bahamas: 'BHS', thebahamas: 'BHS', gambia: 'GMB',
  thegambia: 'GMB', timorleste: 'TLS', easttimor: 'TLS', moldova: 'MDA', bolivia: 'BOL', venezuela: 'VEN', tanzania: 'TZA', brunei: 'BRN',
  micronesia: 'FSM', federatedstatesofmicronesia: 'FSM', saintkittsandnevis: 'KNA', saintlucia: 'LCA', saintvincentandthegrenadines: 'VCT',
  saotomeandprincipe: 'STP', koreasouth: 'KOR', koreanorth: 'PRK', trinidadtobago: 'TTO', uae: 'ARE', bosnia: 'BIH', vaticancity: 'VAT', holysee: 'VAT', hongkong: 'HKG', macau: 'MAC', unitedkingdom: 'GBR', uk: 'GBR',
};
for (const [k, v] of Object.entries(ALIAS)) byName.set(k, v);
const unmatched = new Set();
const isoOf = (name) => { const c = byName.get(norm(name)); if (!c) unmatched.add(name); return c || null; };
const strip = (s) => s.replace(/<ref[^>]*\/>/g, '').replace(/<ref[^>]*>[\s\S]*?<\/ref>/g, '').replace(/<!--[\s\S]*?-->/g, '');
const plain = (s) => strip(s).replace(/\{\{(?:flag|flagcountry|flagu)\|([^}|]+)[^}]*\}\}/g, '$1').replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2').replace(/\[\[([^\]]+)\]\]/g, '$1').replace(/'''?/g, '').replace(/\{\{[^{}]*\}\}/g, '').replace(/&nbsp;/g, ' ').trim();
const firstFlag = (s) => { const m = s.match(/\{\{(?:flag|flagcountry|flagu)\|([^}|]+)/); return m ? m[1].trim() : plain(s); };
const num = (s) => { const m = plain(s).replace(/,/g, '.').match(/-?\d+(\.\d+)?/); return m ? Number(m[0]) : null; };

async function revision(title) {
  const f = path.join(CACHE, `wp-${title}.json`);
  let d = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
  if (!d?.query) {
    const r = await fetch(`https://en.wikipedia.org/w/api.php?action=query&prop=revisions&titles=${title}&rvlimit=1&rvdir=older&rvstart=${START}&rvprop=ids%7Ctimestamp%7Ccontent&rvslots=main&format=json&formatversion=2`, { headers: UA });
    d = await r.json();
    fs.writeFileSync(f, JSON.stringify(d));
  }
  const r = d.query.pages[0].revisions[0];
  return { text: r.slots.main.content, revid: r.revid, date: r.timestamp.slice(0, 10), title: title.replace(/_/g, ' ') };
}
/** Rows of the wikitables in `text` (optionally only the table at index `which`), as arrays of raw cells. */
function tableRows(text, which = null) {
  const tables = [];
  let i = 0;
  while ((i = text.indexOf('{|', i)) !== -1) {
    const e = text.indexOf('\n|}', i);
    tables.push(text.slice(i, e));
    i = e;
  }
  const pick = which === null ? tables : [tables[which]];
  const rows = [];
  for (const t of pick) for (const row of t.split(/\n\|-[^\n]*/).slice(1)) {
    if (/^\s*!/.test(row.trim()) || /^\s*\n?\s*!/.test(row)) continue;
    const body = row.replace(/^\s*\n/, '');
    const raw = ('\n' + body).split(/\n\|(?![-}])|\|\|/).slice(1);
    const cells = [];
    for (const c0 of raw) {
      const span = Number((c0.match(/colspan\s*=\s*"?(\d+)/) || [])[1] || 1);
      const c = c0.replace(/^\s*(?:(?:align|style|data-sort-value|bgcolor|class|colspan|rowspan)\s*=\s*("[^"]*"|\S+)\s*)+\|(?!\|)/, '').trim();
      for (let k = 0; k < span; k++) cells.push(c);
    }
    if (cells.length) rows.push(cells);
  }
  return { tables, rows };
}

const out = { sources: {}, tax: {}, rating: {}, policyRate: {}, energy: {} };

// ---- Tax rates -----------------------------------------------------------------------------------
{
  const R = await revision('List_of_countries_by_tax_rates');
  const { rows } = tableRows(R.text, 0);
  for (const c of rows) {
    if (c.length < 9) continue;
    const iso = isoOf(firstFlag(c[0]));
    if (!iso) continue;
    const corporate = num(c[1]);
    const incomeTop = num(c[3]);
    // Use the rate marked "standard" where several are listed, otherwise the first.
    const std = strip(c[8]).match(/(\d+(?:\.\d+)?)\s*%[^%\n]*?standard/i);
    const vat = std ? Number(std[1]) : num(c[8]);
    out.tax[iso] = { corporate, incomeTop, vat, vatText: plain(c[8]).replace(/\s+/g, ' ').slice(0, 80) };
  }
  for (const [iso, o] of Object.entries(OV.tax)) out.tax[iso] = { ...out.tax[iso], ...o };
  out.sources.tax = { label: `Wikipedia, "${R.title}", revision of ${R.date}`, url: `https://en.wikipedia.org/w/index.php?oldid=${R.revid}` };
  console.log('tax rates', Object.keys(out.tax).length);
}

// ---- Credit ratings ------------------------------------------------------------------------------
const SCALE = ['AAA', 'AA+', 'AA', 'AA-', 'A+', 'A', 'A-', 'BBB+', 'BBB', 'BBB-', 'BB+', 'BB', 'BB-', 'B+', 'B', 'B-', 'CCC+', 'CCC', 'CCC-', 'CC', 'C', 'SD', 'D'];
const MOODYS = { Aaa: 'AAA', Aa1: 'AA+', Aa2: 'AA', Aa3: 'AA-', A1: 'A+', A2: 'A', A3: 'A-', Baa1: 'BBB+', Baa2: 'BBB', Baa3: 'BBB-', Ba1: 'BB+', Ba2: 'BB', Ba3: 'BB-', B1: 'B+', B2: 'B', B3: 'B-', Caa1: 'CCC+', Caa2: 'CCC', Caa3: 'CCC-', Ca: 'CC', C: 'C' };
{
  const R = await revision('List_of_countries_by_credit_rating');
  const { tables } = tableRows(R.text);
  // Identify each agency's table by the nearest section heading before it.
  const heads = [...R.text.matchAll(/^==+\s*([^=\n]+?)\s*==+\s*$/gm)].map((m) => ({ at: m.index, h: m[1].toLowerCase() }));
  let from = 0;
  const agencyOf = (t) => {
    const at = R.text.indexOf(t, from); from = at + 1;
    const h = heads.filter((x) => x.at < at).at(-1)?.h || '';
    return h.includes('moody') ? 'moodys' : h.includes('fitch') ? 'fitch' : h.includes('standard') || h.includes('s&p') ? 'sp' : null;
  };
  for (const t of tables) {
    const agency = agencyOf(t);
    if (!agency) continue;
    const { rows } = tableRows(t + '\n|}', 0);
    for (const c of rows) {
      const iso = isoOf(firstFlag(c[0]));
      if (!iso || c.length < 2) continue;
      const raw = (c[1].match(/\|\s*([A-Za-z]{1,4}[0-9+\-−]?)\s*\|/) || c[1].match(/([A-D][A-Za-z]{0,3}[0-9+\-−]?)/) || [])[1];
      if (!raw) continue;
      let r = raw.replace('−', '-');
      if (agency === 'moodys') r = MOODYS[r] || null;
      if (!r || !SCALE.includes(r)) continue;
      const outlook = (plain(c[2] || '').match(/\b(Stable|Positive|Negative|Developing|Watch)\b/i) || [])[1] || null;
      (out.rating[iso] ||= {})[agency] = { rating: r, outlook, date: plain(c[3] || '') || null };
    }
  }
  out.sources.rating = { label: `Wikipedia, "${R.title}", revision of ${R.date} (S&P, Moody's, Fitch)`, url: `https://en.wikipedia.org/w/index.php?oldid=${R.revid}` };
  out.ratingScale = SCALE;
  console.log('ratings', Object.keys(out.rating).length, '| with S&P', Object.values(out.rating).filter((x) => x.sp).length);
}

// ---- Central bank policy rates ---------------------------------------------------------------
{
  const R = await revision('List_of_countries_by_central_bank_interest_rates');
  const { rows } = tableRows(R.text, 0);
  for (const c of rows) {
    const name = firstFlag(c[0]);
    const rate = num(c[1] || '');
    if (rate === null) continue;
    const since = (c[3] || c[2] || '').match(/(\d{4})[|-](\d{2})[|-](\d{2})/);
    const isEuro = /euro/i.test(name);
    const targets = isEuro ? OV.euroArea : [isoOf(name)].filter(Boolean);
    for (const iso of targets) out.policyRate[iso] = { rate, since: since ? `${since[1]}-${since[2]}-${since[3]}` : null, union: isEuro ? 'Euro area (ECB)' : null };
  }
  out.sources.policyRate = { label: `Wikipedia, "${R.title}", revision of ${R.date}`, url: `https://en.wikipedia.org/w/index.php?oldid=${R.revid}` };
  console.log('policy rates', Object.keys(out.policyRate).length);
}

// ---- Energy (Our World in Data) ---------------------------------------------------------------
{
  const f = path.join(CACHE, 'owid-energy.csv');
  if (!fs.existsSync(f)) {
    const r = await fetch('https://raw.githubusercontent.com/owid/energy-data/master/owid-energy-data.csv', { headers: UA });
    fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
  }
  const lines = fs.readFileSync(f, 'utf8').trim().split('\n');
  const head = lines[0].split(',');
  const col = (n) => head.indexOf(n);
  const want = ['oil_production', 'oil_consumption', 'gas_production', 'gas_consumption', 'coal_production', 'coal_consumption', 'electricity_generation', 'renewables_share_elec', 'nuclear_share_elec', 'fossil_share_elec', 'primary_energy_consumption'];
  const latest = {};
  for (const line of lines.slice(1)) {
    const v = line.split(',');
    const iso = v[col('iso_code')];
    if (!iso || iso.startsWith('OWID') || !countries[iso]) continue;
    const year = Number(v[col('year')]);
    for (const k of want) {
      const x = v[col(k)];
      if (x === '' || x === undefined) continue;
      const cur = (latest[iso] ||= {})[k];
      if (!cur || year > cur.y) latest[iso][k] = { v: Math.round(Number(x) * 100) / 100, y: year };
    }
  }
  out.energy = latest;
  out.sources.energy = { label: 'Our World in Data energy dataset (Energy Institute Statistical Review of World Energy; EIA), latest year per country', url: 'https://github.com/owid/energy-data' };
  console.log('energy', Object.keys(latest).length);
}

// Trade policy facts (oil price, tariffs, sanctions) checked by hand: data-overrides/trade-2026-10.json
const policy = JSON.parse(fs.readFileSync(path.join(ROOT, 'data-overrides/trade-2026-10.json'), 'utf8'));
delete policy._about;
out.policy = policy;
out.euroArea = OV.euroArea;
fs.writeFileSync(path.join(ROOT, 'public/data/economy.json'), JSON.stringify(out));
if (unmatched.size) console.log('unmatched:', [...unmatched].slice(0, 60).join(' | '));
