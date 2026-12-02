// Trade agreements in force on 1 Oct 2026, expanded to country pairs.
// Source list (hand-checked, with a link per agreement): data-overrides/trade-agreements-2026-10.json.
// EU membership comes from public/data/diplomacy.json (members on 1 Oct 2026).
// Writes public/data/agreements.json: { agreements: [{name, inForce, source}], pairs: { 'A|B': [index…] } }.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const src = JSON.parse(fs.readFileSync(path.join(ROOT, 'data-overrides', 'trade-agreements-2026-10.json'), 'utf8'));
const diplo = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'diplomacy.json'), 'utf8'));
const countries = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'countries.json'), 'utf8')).countries;
const groups = { ...src.groups, EU: diplo.organisations.find((o) => o.id === 'EU').members };
const expand = (p) => (groups[p] ? groups[p] : [p]);
const pairs = {};
const agreements = [];
for (const a of src.agreements) {
  const i = agreements.length;
  agreements.push({ name: a.name, inForce: a.inForce, source: a.source });
  const sides = a.parties.map(expand);
  for (const c of sides.flat()) if (!countries[c]) console.warn('unknown country', c, 'in', a.name);
  const add = (x, y) => { if (x === y) return; const k = x < y ? `${x}|${y}` : `${y}|${x}`; (pairs[k] ||= []).includes(i) || pairs[k].push(i); };
  if (sides.length === 1) { const m = sides[0]; for (const x of m) for (const y of m) add(x, y); }
  else for (let s = 0; s < sides.length; s++) for (let t = s + 1; t < sides.length; t++) for (const x of sides[s]) for (const y of sides[t]) add(x, y);
}
fs.writeFileSync(path.join(ROOT, 'public', 'data', 'agreements.json'), JSON.stringify({ asOf: '2026-10-01', note: src._note, agreements, pairs }));
console.log(`${agreements.length} agreements, ${Object.keys(pairs).length} country pairs`);
