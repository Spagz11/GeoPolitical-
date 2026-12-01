// Fetches leaders and government facts from Wikidata and writes .cache/leaders.json.
//
// Leaders are chosen for the scenario start date (1 October 2026): a head-of-state (P35) or
// head-of-government (P6) statement counts when its start time (P580) is on or before that
// day and its end time (P582), if any, is after it. Facts that were checked by hand against
// news reports are listed in data-overrides/leaders-2026-10.json and win over Wikidata.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const CACHE = path.join(ROOT, '.cache');
const START = '2026-10-01';
const UA = { 'User-Agent': 'GeoPoliticalDataBuild/0.1 (open-source game data build)', Accept: 'application/sparql-results+json' };

// Wikidata items for the countries the game treats as states. Taken from Natural Earth's
// WIKIDATAID, with these exceptions:
const QID_OVERRIDES = { PSE: 'Q219060', TWN: 'Q865', XKX: 'Q1246', SOL: 'Q34754', CYN: 'Q23681' };
const ne = JSON.parse(fs.readFileSync(path.join(CACHE, 'ne50.geojson'), 'utf8')).features;
const units = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'units.json'), 'utf8'));
const qids = {};
units.forEach((u, i) => {
  if (u.status === 'control') return;
  const p = ne[i].properties;
  if (u.status === 'territory' || u.status === 'disputed' || u.status === 'antarctica') return;
  if (u.country === (p.ISO_A3_EH !== '-99' ? p.ISO_A3_EH : p.ADM0_A3) || QID_OVERRIDES[u.country]) qids[u.country] = QID_OVERRIDES[u.country] || u.wikidata;
});
console.log('countries to query:', Object.keys(qids).length);

async function sparql(q) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    const r = await fetch('https://query.wikidata.org/sparql', {
      method: 'POST',
      headers: { ...UA, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'query=' + encodeURIComponent(q),
    });
    if (r.ok) return (await r.json()).results.bindings;
    if (attempt === 4) throw new Error('SPARQL ' + r.status + ' ' + (await r.text()).slice(0, 300));
    await new Promise((res) => setTimeout(res, 3000 * attempt));
  }
}
const val = (b, k) => b[k]?.value;
const qid = (u) => u?.split('/').pop();
const values = Object.values(qids).map((q) => 'wd:' + q).join(' ');

async function holders(prop) {
  const rows = await sparql(`
SELECT ?country ?person ?personLabel ?start ?end ?rank (GROUP_CONCAT(DISTINCT ?partyLabel; separator="|") AS ?parties) WHERE {
  VALUES ?country { ${values} }
  ?country p:${prop} ?st . ?st ps:${prop} ?person ; wikibase:rank ?rank .
  FILTER(?rank != wikibase:DeprecatedRank)
  OPTIONAL { ?st pq:P580 ?start }
  OPTIONAL { ?st pq:P582 ?end }
  OPTIONAL { ?person wdt:P102 ?party . ?party rdfs:label ?partyLabel . FILTER(LANG(?partyLabel) = "en") }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
} GROUP BY ?country ?person ?personLabel ?start ?end ?rank`);
  const by = {};
  for (const b of rows) {
    const c = qid(val(b, 'country'));
    const start = val(b, 'start')?.slice(0, 10) || null;
    const end = val(b, 'end')?.slice(0, 10) || null;
    if (start && start > START) continue;
    if (end && end <= START) continue;
    const cand = { name: val(b, 'personLabel'), qid: qid(val(b, 'person')), since: start, parties: val(b, 'parties') ? val(b, 'parties').split('|') : [], preferred: val(b, 'rank').endsWith('PreferredRank') };
    (by[c] ||= []).push(cand);
  }
  // Several valid statements: prefer one with a start date, then preferred rank, then the latest start.
  for (const c in by) {
    by[c].sort((a, b) => (!!b.since - !!a.since) || (b.preferred - a.preferred) || String(b.since).localeCompare(String(a.since)));
  }
  return by;
}

const hos = await holders('P35');
const hog = await holders('P6');
const facts = await sparql(`
SELECT ?country ?countryLabel
  (GROUP_CONCAT(DISTINCT ?govLabel; separator="|") AS ?gov)
  (SAMPLE(?capLabel) AS ?capital) (SAMPLE(?coord) AS ?capCoord)
  (SAMPLE(?curLabel) AS ?currency) (SAMPLE(?curCode) AS ?currencyCode)
  (SAMPLE(?flag) AS ?flagImg) (SAMPLE(?hosOfficeLabel) AS ?hosOffice) (SAMPLE(?hogOfficeLabel) AS ?hogOffice)
  (SAMPLE(?official) AS ?officialName)
WHERE {
  VALUES ?country { ${values} }
  OPTIONAL { ?country wdt:P122 ?g . ?g rdfs:label ?govLabel . FILTER(LANG(?govLabel) = "en") }
  OPTIONAL { ?country wdt:P36 ?cap . ?cap rdfs:label ?capLabel . FILTER(LANG(?capLabel) = "en") OPTIONAL { ?cap wdt:P625 ?coord } }
  OPTIONAL { ?country wdt:P38 ?cur . ?cur rdfs:label ?curLabel . FILTER(LANG(?curLabel) = "en") OPTIONAL { ?cur wdt:P498 ?curCode } }
  OPTIONAL { ?country wdt:P41 ?flag }
  OPTIONAL { ?country wdt:P1906 ?ho . ?ho rdfs:label ?hosOfficeLabel . FILTER(LANG(?hosOfficeLabel) = "en") }
  OPTIONAL { ?country wdt:P1313 ?hg . ?hg rdfs:label ?hogOfficeLabel . FILTER(LANG(?hogOfficeLabel) = "en") }
  OPTIONAL { ?country wdt:P1448 ?official . FILTER(LANG(?official) = "en") }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
} GROUP BY ?country ?countryLabel`);
const factBy = Object.fromEntries(facts.map((b) => [qid(val(b, 'country')), b]));

const out = {};
for (const [iso, q] of Object.entries(qids)) {
  const f = factBy[q] || {};
  const coord = val(f, 'capCoord')?.match(/Point\(([-\d.]+) ([-\d.]+)\)/);
  out[iso] = {
    qid: q,
    name: val(f, 'countryLabel'),
    officialName: val(f, 'officialName') || null,
    government: val(f, 'gov') ? val(f, 'gov').split('|') : [],
    capital: val(f, 'capital') || null,
    capitalLonLat: coord ? [Number(coord[1]), Number(coord[2])] : null,
    currency: val(f, 'currency') || null,
    currencyCode: val(f, 'currencyCode') || null,
    flag: val(f, 'flagImg') ? decodeURIComponent(val(f, 'flagImg').split('/').pop()) : null,
    headOfStateOffice: val(f, 'hosOffice') || null,
    headOfGovernmentOffice: val(f, 'hogOffice') || null,
    headOfState: hos[q]?.[0] || null,
    headOfGovernment: hog[q]?.[0] || null,
    headOfStateCandidates: (hos[q] || []).length,
    headOfGovernmentCandidates: (hog[q] || []).length,
  };
}
fs.writeFileSync(path.join(CACHE, 'leaders.json'), JSON.stringify(out, null, 1));
const missing = Object.entries(out).filter(([, v]) => !v.headOfState && !v.headOfGovernment).map(([k]) => k);
const ambiguous = Object.entries(out).filter(([, v]) => v.headOfStateCandidates > 1 || v.headOfGovernmentCandidates > 1).map(([k, v]) => `${k}(${v.headOfStateCandidates}/${v.headOfGovernmentCandidates})`);
console.log('written', Object.keys(out).length, '| no leader found:', missing.join(' '), '| several candidates:', ambiguous.join(' '));
