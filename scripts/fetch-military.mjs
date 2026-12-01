// Military equipment and nuclear arsenals. Writes public/data/military.json.
//  - Equipment: Wikipedia "List of countries by level of military equipment" (last revision
//    before 1 Oct 2026), which tabulates IISS The Military Balance; rows vary in date.
//  - Corrections and nuclear arsenals: data-overrides/military-2026-10.json (sourced).
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const CACHE = path.join(ROOT, '.cache');
const { countries } = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/countries.json'), 'utf8'));
const OV = JSON.parse(fs.readFileSync(path.join(ROOT, 'data-overrides/military-2026-10.json'), 'utf8'));
// Wikipedia flag templates here use IOC codes; these differ from ISO 3166 alpha-3.
const IOC = { US: 'USA', UK: 'GBR', DPRK: 'PRK', PRC: 'CHN', ROK: 'KOR', ROC: 'TWN', ROM: 'ROU', EQG: 'GNQ', ALG: 'DZA', ANG: 'AGO', ANT: 'ATG', BAH: 'BHS', BAN: 'BGD', BAR: 'BRB', BHU: 'BTN', BIZ: 'BLZ', BOT: 'BWA', BRU: 'BRN', BRN: 'BHR', BUL: 'BGR', BUR: 'BFA', CAM: 'KHM', CGO: 'COG', CHA: 'TCD', CHI: 'CHL', CRC: 'CRI', CRO: 'HRV', DEN: 'DNK', ESA: 'SLV', FIJ: 'FJI', GAM: 'GMB', GBS: 'GNB', GEQ: 'GNQ', GER: 'DEU', GRE: 'GRC', GRN: 'GRD', GUA: 'GTM', GUI: 'GIN', HAI: 'HTI', HON: 'HND', INA: 'IDN', IRI: 'IRN', KSA: 'SAU', KOS: 'XKX', KUW: 'KWT', LAT: 'LVA', LBA: 'LBY', LES: 'LSO', LIB: 'LBN', MAD: 'MDG', MAS: 'MYS', MAW: 'MWI', MGL: 'MNG', MRI: 'MUS', MTN: 'MRT', MYA: 'MMR', NCA: 'NIC', NED: 'NLD', NEP: 'NPL', NGR: 'NGA', NIG: 'NER', OMA: 'OMN', PAR: 'PRY', PHI: 'PHL', PLE: 'PSE', POR: 'PRT', RSA: 'ZAF', SAM: 'WSM', SEY: 'SYC', SIN: 'SGP', SKN: 'KNA', SLO: 'SVN', SOL: 'SLB', SRI: 'LKA', SUD: 'SDN', SUI: 'CHE', TAN: 'TZA', TGA: 'TON', TOG: 'TGO', TPE: 'TWN', TRI: 'TTO', UAE: 'ARE', URU: 'URY', VAN: 'VUT', VIE: 'VNM', VIN: 'VCT', ZAM: 'ZMB', ZIM: 'ZWE', MON: 'MCO', ISV: 'VIR' };
const COLS = ['budget', 'tanks', 'carriers', 'amphibious', 'cruisers', 'destroyers', 'frigates', 'corvettes', 'nuclearSubs', 'subs', 'aircraft', 'helicopters', 'nukes', 'satellites'];
const R = JSON.parse(fs.readFileSync(path.join(CACHE, 'wp-List_of_countries_by_level_of_military_equipment.json'), 'utf8')).query.pages[0].revisions[0];
const text = R.slots.main.content;
const table = text.slice(text.indexOf('{|'), text.indexOf('\n|}', text.indexOf('{|')));
const strip = (s) => s.replace(/<ref[^>]*\/>/g, '').replace(/<ref[^>]*>[\s\S]*?<\/ref>/g, '').replace(/\{\{efn[^}]*\}\}/g, '');
const equipment = {};
const unmatched = [];
for (const row of table.split(/\n\|-[^\n]*/).slice(1)) {
  const body = strip(row).replace(/\n/g, ' ');
  if (!body.trim().startsWith('|')) continue;
  const cells = body.split('||').map((c) => c.replace(/^\s*\|/, '').replace(/^\s*align=\w+\s*\|/, '').trim());
  const flag = cells[0].match(/\{\{([A-Z]{2,4})\}\}/) || cells[0].match(/\{\{flag(?:country)?\|([^}|]+)/);
  if (!flag) continue;
  let code = flag[1];
  if (code === code.toUpperCase()) code = IOC[code] || code;
  else code = Object.values(countries).find((c) => c.name === code)?.code || code;
  if (!countries[code]) { unmatched.push(flag[1]); continue; }
  const v = {};
  COLS.forEach((k, i) => {
    const raw = (cells[i + 1] || '').replace(/\{\{decimal cell\|([\d.]+)\}\}/, '$1').replace(/,/g, '');
    const n = Number((raw.match(/-?\d+(\.\d+)?/) || [])[0]);
    if (Number.isFinite(n)) v[k] = n;
  });
  delete v.budget; delete v.nukes; // spending comes from SIPRI, nuclear weapons from SIPRI Yearbook 2026
  equipment[code] = v;
}
for (const [code, fix] of Object.entries(OV.equipment || {})) equipment[code] = { ...equipment[code], ...fix.values, _fix: { note: fix.note, sources: fix.sources } };
fs.writeFileSync(path.join(ROOT, 'public/data/military.json'), JSON.stringify({
  sources: {
    equipment: `Wikipedia, "List of countries by level of military equipment", revision of ${R.timestamp.slice(0, 10)} (IISS The Military Balance; rows vary in date, many from 2020–2024)`,
    equipmentUrl: `https://en.wikipedia.org/w/index.php?oldid=${R.revid}`,
    nuclear: OV.nuclearSource,
    nuclearUrls: OV.nuclearSources,
  },
  equipment,
  nuclear: OV.nuclear,
  unsc: OV.unsc,
}));
console.log('equipment rows', Object.keys(equipment).length, unmatched.length ? 'unmatched ' + unmatched.join(' ') : '');
for (const c of ['USA', 'RUS', 'CHN', 'UKR', 'IND', 'DEU', 'GBR', 'FRA', 'ISR', 'IRN', 'TUR', 'KOR', 'PRK', 'JPN', 'TWN', 'POL']) console.log(c, JSON.stringify(equipment[c]));
