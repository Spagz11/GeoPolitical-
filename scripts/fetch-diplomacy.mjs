// Diplomacy data for the October 2026 scenario. Writes public/data/diplomacy.json.
//  - Membership of major alliances and blocs on 1 Oct 2026: Wikidata "member of" (P463)
//    statements valid on that date, excluding observers, partners and applicants; then
//    corrected by hand against news reports in data-overrides/diplomacy-2026-10.json.
//  - UN General Assembly voting: ideal points for the latest session (Bailey, Strezhnev &
//    Voeten, Harvard Dataverse doi:10.7910/DVN/LEJUQZ, July 2026 release).
//  - Diplomatic relations: Wikidata "diplomatic relation" (P530).
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const CACHE = path.join(ROOT, '.cache');
const START = '2026-10-01';
const UA = { 'User-Agent': 'GeoPoliticalDataBuild/0.1 (open-source game data build)', Accept: 'application/sparql-results+json' };
const { countries } = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/countries.json'), 'utf8'));
const OV = JSON.parse(fs.readFileSync(path.join(ROOT, 'data-overrides/diplomacy-2026-10.json'), 'utf8'));
const qidToCode = new Map();
const leaders = JSON.parse(fs.readFileSync(path.join(CACHE, 'leaders.json'), 'utf8'));
for (const [code, l] of Object.entries(leaders)) qidToCode.set(l.qid, code);

async function sparql(q) {
  for (let i = 1; i <= 4; i++) {
    const r = await fetch('https://query.wikidata.org/sparql', { method: 'POST', headers: { ...UA, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'query=' + encodeURIComponent(q) });
    if (r.ok) return (await r.json()).results.bindings;
    if (i === 4) throw new Error('SPARQL ' + r.status + ' ' + (await r.text()).slice(0, 200));
    await new Promise((res) => setTimeout(res, 3000 * i));
  }
}
const qid = (u) => u?.split('/').pop();
const values = [...qidToCode.keys()].map((q) => 'wd:' + q).join(' ');

// ---- Memberships ------------------------------------------------------------------------------
const orgs = OV.organisations;
const orgValues = orgs.filter((o) => !o.fixed).map((o) => 'wd:' + o.qid).join(' ');
const rows = await sparql(`
SELECT ?country ?org ?start ?end (GROUP_CONCAT(DISTINCT ?roleLabel; separator="|") AS ?roles) WHERE {
  VALUES ?country { ${values} }
  VALUES ?org { ${orgValues} }
  ?country p:P463 ?st . ?st ps:P463 ?org ; wikibase:rank ?rank .
  FILTER(?rank != wikibase:DeprecatedRank)
  OPTIONAL { ?st pq:P580 ?start }
  OPTIONAL { ?st pq:P582 ?end }
  OPTIONAL { ?st pq:P2868 ?role . ?role rdfs:label ?roleLabel . FILTER(LANG(?roleLabel) = "en") }
} GROUP BY ?country ?org ?start ?end`);
const members = Object.fromEntries(orgs.map((o) => [o.id, new Set()]));
const skipped = [];
for (const b of rows) {
  const code = qidToCode.get(qid(b.country.value));
  const org = orgs.find((o) => o.qid === qid(b.org.value));
  if (!code || !org) continue;
  const start = b.start?.value.slice(0, 10), end = b.end?.value.slice(0, 10);
  const roles = b.roles?.value || '';
  if (start && start > START) continue;
  if (end && end <= START) continue;
  if (/observer|partner|applicant|candidate|associate|dialogue|guest|suspend/i.test(roles)) { skipped.push(`${org.id}:${code}(${roles})`); continue; }
  members[org.id].add(code);
}
// Hand-checked corrections (joins, exits and suspensions in 2024–26), each with a source.
for (const fix of OV.membershipFixes) {
  const set = members[fix.org];
  for (const c of fix.add || []) set.add(c);
  for (const c of fix.remove || []) set.delete(c);
}
for (const o of orgs) if (o.fixed) members[o.id] = new Set(o.fixed.filter((c) => countries[c]));
const orgOut = orgs.map(({ fixed, ...o }) => ({ ...o, members: [...members[o.id]].sort() }));

// ---- UN voting ideal points --------------------------------------------------------------------
const csvFile = path.join(CACHE, 'unga-ip.csv');
if (!fs.existsSync(csvFile)) {
  const r = await fetch('https://dataverse.harvard.edu/api/access/datafile/14098429', { headers: { 'User-Agent': UA['User-Agent'] } });
  fs.writeFileSync(csvFile, Buffer.from(await r.arrayBuffer()));
}
const lines = fs.readFileSync(csvFile, 'utf8').trim().split(/\r?\n/); // the file has Windows line endings
const head = lines[0].split(',').map((h) => h.replace(/"/g, ''));
const iIso = head.indexOf('iso3c'), iIp = head.indexOf('IdealPointFP'), iYear = head.indexOf('year');
const ideal = {};
for (const l of lines.slice(1)) {
  const v = l.split(',').map((x) => x.replace(/"/g, ''));
  const iso = v[iIso] === 'XKX' ? 'XKX' : v[iIso];
  const y = Number(v[iYear]);
  if (!countries[iso]) continue;
  if (!ideal[iso] || y > ideal[iso].y) ideal[iso] = { v: Math.round(Number(v[iIp]) * 1000) / 1000, y };
}

// ---- Diplomatic relations (who has them with whom) ---------------------------------------------
const rel = await sparql(`SELECT ?a ?b WHERE { VALUES ?a { ${values} } ?a wdt:P530 ?b . }`);
const relations = {};
for (const b of rel) {
  const a = qidToCode.get(qid(b.a.value)), c = qidToCode.get(qid(b.b.value));
  if (!a || !c || a === c) continue;
  (relations[a] ||= new Set()).add(c);
}
// A relation listed on either side counts.
const relOut = {};
for (const [a, set] of Object.entries(relations)) for (const c of set) { (relOut[a] ||= new Set()).add(c); (relOut[c] ||= new Set()).add(a); }

fs.writeFileSync(path.join(ROOT, 'public/data/diplomacy.json'), JSON.stringify({
  sources: {
    organisations: 'Wikidata "member of" (P463) valid on 1 Oct 2026, corrected against news reports (data-overrides/diplomacy-2026-10.json)',
    voting: `UN General Assembly ideal points, latest session (${Math.max(...Object.values(ideal).map((x) => x.y))}); Bailey, Strezhnev & Voeten, Harvard Dataverse doi:10.7910/DVN/LEJUQZ`,
    relations: 'Pairs without diplomatic relations: checked by hand (data-overrides/diplomacy-2026-10.json); Wikidata P530 mixes past and present ties so is not used',
  },
  organisations: orgOut,
  idealPoints: ideal,
  noRelations: OV.noRelations,
  treaties: OV.treaties,
  designations: OV.designations,
  hostilities: OV.hostilities,
  suspended: OV.suspended,
}));
for (const o of orgOut) console.log(o.id.padEnd(10), String(o.members.length).padStart(3), o.members.join(' '));
console.log('ideal points', Object.keys(ideal).length, '| countries with relations data', Object.keys(relOut).length);
console.log('skipped (roles):', skipped.slice(0, 30).join(' '));
