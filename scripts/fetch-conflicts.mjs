// Active armed conflicts at the scenario start, from Wikipedia's "List of ongoing armed
// conflicts" as it stood on the last revision before 1 October 2026. That page tiers conflicts
// by combat deaths and cites ACLED and UCDP for its figures. Writes public/data/conflicts.json.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const CACHE = path.join(ROOT, '.cache');
const START = '2026-10-01T00:00:00Z';
const UA = { 'User-Agent': 'GeoPoliticalDataBuild/0.1 (open-source game data build)' };

const cacheFile = path.join(CACHE, 'conflicts-rev.json');
let rev;
if (fs.existsSync(cacheFile)) {
  try { rev = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch { rev = null; }
}
if (!rev?.query) {
  const url = `https://en.wikipedia.org/w/api.php?action=query&prop=revisions&titles=List_of_ongoing_armed_conflicts&rvlimit=1&rvdir=older&rvstart=${START}&rvprop=ids%7Ctimestamp%7Ccontent&rvslots=main&format=json&formatversion=2`;
  const r = await fetch(url, { headers: UA });
  rev = await r.json();
  fs.writeFileSync(cacheFile, JSON.stringify(rev));
}
const R = rev.query.pages[0].revisions[0];
const text = R.slots.main.content;

const { countries } = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/countries.json'), 'utf8'));
const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]/g, '');
const byName = new Map();
for (const c of Object.values(countries)) { byName.set(norm(c.name), c.code); byName.set(norm(c.officialName || ''), c.code); }
const ALIAS = {
  palestine: 'PSE', stateofpalestine: 'PSE', drcongo: 'COD', democraticrepublicofthecongo: 'COD', republicofthecongo: 'COG', congo: 'COG',
  ivorycoast: 'CIV', cotedivoire: 'CIV', turkey: 'TUR', turkiye: 'TUR', unitedstates: 'USA', russia: 'RUS', northkorea: 'PRK', southkorea: 'KOR',
  westernsahara: 'ESH', sahrawiarabdemocraticrepublic: 'ESH', eswatini: 'SWZ', timorleste: 'TLS', czechrepublic: 'CZE', burma: 'MMR',
  sahrawirepublic: 'ESH', kosovo: 'XKX', somaliland: 'SOL', northerncyprus: 'CYN', taiwan: 'TWN', vietnam: 'VNM', laos: 'LAO', syria: 'SYR', iran: 'IRN',
  thegambia: 'GMB', gambia: 'GMB', bahamas: 'BHS', cuba: 'CUB', capeverde: 'CPV', vaticancity: 'VAT', moldova: 'MDA',
};
for (const [k, v] of Object.entries(ALIAS)) byName.set(k, v);
const unmatched = new Set();
const isoOf = (name) => { const c = byName.get(norm(name)); if (!c) unmatched.add(name); return c || null; };

const strip = (s) => s
  .replace(/<ref[^>]*\/>/g, '')
  .replace(/<ref[^>]*>[\s\S]*?<\/ref>/g, '')
  .replace(/<!--[\s\S]*?-->/g, '');
const linkText = (s) => s.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2').replace(/\[\[([^\]]+)\]\]/g, '$1').replace(/'''?/g, '').replace(/\{\{[^}]*\}\}/g, '').trim();
const firstLink = (s) => { const m = s.match(/\[\[([^\]|]+)/); return m ? m[1].trim() : null; };
const number = (s) => {
  const m = strip(s).match(/\{\{nts\|([\d,]+)\}\}(\+)?|([\d][\d,]*)(\+)?/);
  if (!m) return null;
  return { n: Number((m[1] || m[3]).replace(/,/g, '')), atLeast: !!(m[2] || m[4]) };
};

const TIERS = [
  ['===Major wars', 'major', '10,000+ deaths a year'],
  ['===Minor wars', 'minor', '1,000–9,999 deaths a year'],
  ['===Conflicts (100', 'conflict', '100–999 deaths a year'],
  ['===Skirmishes', 'skirmish', 'fewer than 100 deaths a year'],
];
const out = [];
for (let ti = 0; ti < TIERS.length; ti++) {
  const [head, tier] = TIERS[ti];
  const s = text.indexOf(head);
  const e = ti + 1 < TIERS.length ? text.indexOf(TIERS[ti + 1][0]) : text.indexOf('== Conflict deaths');
  const sec = text.slice(s, e);
  const tStart = sec.indexOf('{|');
  const table = sec.slice(tStart, sec.indexOf('\n|}', tStart));
  for (const row of table.split('\n|-').slice(1)) {
    if (/^\s*\n?!/.test(row)) continue; // header
    const cells = ('\n' + row).split(/\n\|(?![-}])/).slice(1).map((c) => c.replace(/^\s*style="[^"]*"\s*\|/, '').trim());
    if (cells.length < 4) continue;
    const started = (cells[0].match(/\d{4}/) || [])[0] || null;
    const conflictCell = strip(cells[1]);
    const lines = conflictCell.split('\n').filter((l) => /^\*+/.test(l.trim()));
    let name, wiki, subs = [];
    if (lines.length) {
      name = linkText(lines[0].replace(/^\*+/, ''));
      wiki = firstLink(lines[0]);
      subs = lines.filter((l) => /^\*\*[^*]/.test(l.trim())).map((l) => linkText(l.replace(/^\*+/, ''))).filter(Boolean);
    } else {
      name = linkText(conflictCell);
      wiki = firstLink(conflictCell);
    }
    const locCell = strip(cells[3]);
    const locations = [];
    const disputed = [];
    for (const m of locCell.matchAll(/(''\s*)?\{\{flag(?:country|u)?\|([^}|]+)[^}]*\}\}/g)) {
      const iso = isoOf(m[2].trim());
      if (iso && !locations.includes(iso)) { locations.push(iso); if (m[1]) disputed.push(iso); }
    }
    const fat = { cumulative: number(cells[4] || ''), y2025: number(cells[5] || ''), y2026: number(cells[6] || '') };
    if (!name || !locations.length) continue;
    out.push({ id: out.length, tier, name, started: started ? Number(started) : null, subconflicts: subs, locations, fatalities: fat, wiki: wiki ? 'https://en.wikipedia.org/wiki/' + encodeURIComponent(wiki.replace(/ /g, '_')) : null });
  }
}

fs.writeFileSync(path.join(ROOT, 'public/data/conflicts.json'), JSON.stringify({
  source: `Wikipedia, "List of ongoing armed conflicts", revision ${R.revid} of ${R.timestamp.slice(0, 10)} (figures cited there to ACLED and UCDP)`,
  sourceUrl: `https://en.wikipedia.org/w/index.php?oldid=${R.revid}`,
  tiers: Object.fromEntries(TIERS.map(([, k, d]) => [k, d])),
  conflicts: out,
}));
const count = (t) => out.filter((c) => c.tier === t).length;
console.log(`conflicts ${out.length}: major ${count('major')}, minor ${count('minor')}, conflict ${count('conflict')}, skirmish ${count('skirmish')}`);
for (const c of out.filter((c) => c.tier === 'major')) console.log(' -', c.name, c.locations.join(' '), c.fatalities.y2026?.n);
if (unmatched.size) console.log('unmatched location names:', [...unmatched].join(' | '));
