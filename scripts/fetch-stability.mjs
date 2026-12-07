// Political stability by country: World Bank Worldwide Governance Indicators, "Political
// Stability and Absence of Violence/Terrorism" estimate (GOV_WGI_PV.EST, about −2.5 to +2.5),
// latest year published (2024 data, released 2025). Used as each country's structural stability
// at the start; the game maps it to 0–100 (game model).
// Writes public/data/stability.json.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const URL_ = 'https://api.worldbank.org/v2/country/all/indicator/GOV_WGI_PV.EST?format=json&per_page=20000&date=2024';
const r = await fetch(URL_);
if (!r.ok) throw new Error('World Bank API: ' + r.status);
const [meta, rows] = await r.json();
// Rows without an ISO code in the API: only Taiwan is a country in the game.
const NAMED = { 'Taiwan, China': 'TWN' };
const values = {};
for (const x of rows) {
  const code = x.countryiso3code || NAMED[x.country.value];
  if (code && x.value !== null) values[code] = Math.round(x.value * 1000) / 1000;
}
const out = {
  source: 'World Bank, Worldwide Governance Indicators: Political Stability and Absence of Violence/Terrorism (estimate)',
  sourceUrl: 'https://www.worldbank.org/en/publication/worldwide-governance-indicators',
  year: 2024,
  updated: meta.lastupdated,
  values,
};
fs.writeFileSync(path.join(ROOT, 'public/data/stability.json'), JSON.stringify(out));
const countries = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/countries.json'), 'utf8')).countries;
const missing = Object.keys(countries).filter((c) => countries[c].status !== 'disputed' && countries[c].status !== 'antarctica' && values[c] === undefined);
console.log(`${Object.keys(values).length} values; game countries without one: ${missing.join(', ')}`);
