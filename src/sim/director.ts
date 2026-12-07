// Director: steer the world with typed commands ("California secedes from the United States",
// "Germany demands Silesia from Poland"). A command becomes a short list of operations in the
// game's own terms, which the player sees and confirms before anything changes. Commands are read
// by a small built-in parser, or by Claude (inside a claude.ai artifact, or by pasting a prompt
// into the Claude app). Everything a command does is a scenario event chosen by the player, not data.
import type { Scenario, Movement } from '../data';
import type { GameState } from './model';
import { shiftRelation, membersOf, type DiploState } from './diplomacy';
import { declareWar, makePeace, activeWars, warsOf, ownerOf, transferRegion, stakeClaims, type WarState } from './war';
import { coup, type PolMap } from './politics';
import { createState, type RegState } from './regions';
import { startCivilWar, insurgencies } from './internal';

type St = GameState & { diplo: DiploState; war: WarState; pol: PolMap; reg: RegState & { custom?: Movement[] } };

export type Op =
  | { op: 'war'; attacker: string; defender: string }
  | { op: 'peace'; a: string; b: string }
  | { op: 'secede'; from: string; regions: string[]; name: string; agreed?: boolean }
  | { op: 'transfer'; from: string; regions: string[]; to: string }
  | { op: 'claim'; by: string; from: string; regions: string[] }
  | { op: 'relation'; a: string; b: string; change: number }
  | { op: 'sanction'; by: string; target: string }
  | { op: 'coup'; country: string }
  | { op: 'leader'; country: string; name: string; party?: string }
  | { op: 'join' | 'leave'; country: string; org: string }
  | { op: 'approval'; country: string; change: number }
  | { op: 'unrest'; from: string; regions: string[]; level: number }
  | { op: 'economy'; country: string; gdpChange: number }
  | { op: 'government'; country: string; form?: string; regime?: string; system?: string; title?: string; ruler?: string; officialName?: string }
  | { op: 'rename'; country: string; name: string }
  | { op: 'annex'; by: string; country: string; name?: string }
  | { op: 'civilwar'; country: string }
  | { op: 'stability'; country: string; change: number }
  | { op: 'insurgency'; country: string; level: number }
  | { op: 'military'; country: string; change: number }
  | { op: 'oil'; price: number }
  | { op: 'news'; text: string };

/** The operation list Claude is asked to produce (kept short: it goes into every prompt). */
export const OP_SCHEMA = `Operations (JSON objects; countries by ISO3 code or name; regions by the first-level region names of the country that holds them, or "*" for all):
{"op":"war","attacker":C,"defender":C}
{"op":"peace","a":C,"b":C}
{"op":"secede","from":C,"regions":[R...],"name":"New state name","agreed":true|false}   (agreed = the parent accepts it)
{"op":"transfer","from":C,"regions":[R...],"to":C}   (land changes hands without war)
{"op":"claim","by":C,"from":C,"regions":[R...]}   (a public territorial claim; raises tension)
{"op":"relation","a":C,"b":C,"change":-50..50}
{"op":"sanction","by":C,"target":C}
{"op":"coup","country":C}
{"op":"leader","country":C,"name":"…","party":"…"}
{"op":"join"|"leave","country":C,"org":ORG}   ORG: NATO, EU, CSTO, SCO, BRICS, ASEAN, AU, GCC, EAEU, Mercosur, OPEC, CoE, OAS, ECOWAS, ArabLeague, OIC, CIS, Commonwealth, G7, G20
{"op":"approval","country":C,"change":-30..30}
{"op":"unrest","from":C,"regions":[R...],"level":0..100}
{"op":"economy","country":C or "*" (every country),"gdpChange":-30..10}   (percent, a one-off shock)
{"op":"government","country":C,"form":"e.g. Constitutional monarchy","regime":"full democracy"|"flawed democracy"|"hybrid regime"|"authoritarian","system":"parliamentary"|"presidential"|"semi-presidential"|"closed","title":"head of state title, e.g. King","ruler":"head of state name","officialName":"e.g. Kingdom of Poland"}   (all but country optional)
{"op":"rename","country":C,"name":"New name"}
{"op":"annex","by":C,"country":C,"name":"optional new name of the union"}   (a whole country joins another)
{"op":"civilwar","country":C}   (rebels seize part of the country)
{"op":"stability","country":C,"change":-50..30}
{"op":"insurgency","country":C,"level":0..100}
{"op":"military","country":C,"change":-50..100}   (percent change in active troops: mobilisation or cuts)
{"op":"oil","price":20..250}   (Brent, $ a barrel; drifts back over the following months)
{"op":"news","text":"…"}   (flavour text only)`;

// ---- Resolving names --------------------------------------------------------------------------------
const norm = (s: string | null | undefined) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/^the\s+/, '').replace(/[^a-z0-9]/g, '');
const ALIASES: Record<string, string> = { us: 'USA', usa: 'USA', america: 'USA', unitedstatesofamerica: 'USA', uk: 'GBR', britain: 'GBR', greatbritain: 'GBR', england: 'GBR', russia: 'RUS', china: 'CHN', prc: 'CHN', southkorea: 'KOR', northkorea: 'PRK', iran: 'IRN', syria: 'SYR', drc: 'COD', congo: 'COG', czechia: 'CZE', czechrepublic: 'CZE', holland: 'NLD', turkey: 'TUR', turkiye: 'TUR', uae: 'ARE', ivorycoast: 'CIV', vatican: 'VAT' };
export function findCountry(sc: Scenario, st: St, q: string): string | null {
  const t = q.trim();
  if (st.nations[t.toUpperCase()]) return t.toUpperCase();
  const n = norm(t);
  if (ALIASES[n] && st.nations[ALIASES[n]]) return ALIASES[n];
  const hit = Object.values(sc.countries).find((c) => st.nations[c.code] && (norm(c.name) === n || norm(c.officialName || '') === n));
  if (hit) return hit.code;
  const part = Object.values(sc.countries).filter((c) => st.nations[c.code] && n.length >= 4 && norm(c.name).startsWith(n));
  return part.length === 1 ? part[0].code : null;
}
export function findOrg(sc: Scenario, q: string) {
  const n = norm(q);
  return sc.diplomacy.organisations.find((o) => norm(o.id) === n || norm(o.name) === n)?.id || null;
}
/** Regions of a country (held now, or recognised as its own) matching names; '*' = all held. */
export function findRegions(sc: Scenario, st: St, country: string, names: string[]) {
  const held = sc.regions.map((_, i) => i).filter((i) => ownerOf(sc, st, i) === country || sc.regions[i].country === country);
  if (names.includes('*')) return { found: held.filter((i) => ownerOf(sc, st, i) === country), missing: [] as string[] };
  const found: number[] = [], missing: string[] = [];
  for (const q of names) {
    const n = norm(q);
    const hit = held.filter((i) => norm(sc.regions[i].name) === n);
    const loose = hit.length ? hit : held.filter((i) => { const r = norm(sc.regions[i].name); return n.length >= 4 && r.length >= 4 && (r.startsWith(n) || n.startsWith(r)); });
    if (loose.length) found.push(...loose.filter((i) => !found.includes(i))); else missing.push(q);
  }
  return { found, missing };
}

// ---- Checking and describing operations -----------------------------------------------------------
export interface Checked { op: Op; ok: boolean; text: string; regions?: number[] }
const cname = (sc: Scenario, c: string) => sc.countries[c]?.name || c;
export function check(sc: Scenario, st: St, ops: Op[]): Checked[] {
  return ops.map((op): Checked => {
    const C = (q: unknown) => (typeof q === 'string' ? findCountry(sc, st, q) : null);
    const bad = (text: string): Checked => ({ op, ok: false, text });
    switch (op?.op) {
      case 'war': { const a = C(op.attacker), b = C(op.defender); if (!a || !b || a === b) return bad(`War: unknown country (${op.attacker}, ${op.defender})`); return { op: { ...op, attacker: a, defender: b }, ok: true, text: `${cname(sc, a)} declares war on ${cname(sc, b)}` }; }
      case 'peace': { const a = C(op.a), b = C(op.b); if (!a || !b) return bad('Peace: unknown country'); const w = activeWars(st).find((x) => (x.attackers.includes(a) && x.defenders.includes(b)) || (x.attackers.includes(b) && x.defenders.includes(a))); if (!w) return bad(`Peace: ${cname(sc, a)} and ${cname(sc, b)} are not at war`); return { op: { ...op, a, b }, ok: true, text: `Peace between ${cname(sc, a)} and ${cname(sc, b)} on the current lines` }; }
      case 'secede': case 'transfer': case 'claim': case 'unrest': {
        const from = C(op.from);
        if (!from) return bad(`${op.op}: unknown country ${op.from}`);
        const { found, missing } = findRegions(sc, st, from, Array.isArray(op.regions) ? op.regions.map(String) : []);
        if (!found.length) return bad(`${op.op}: no regions of ${cname(sc, from)} match ${JSON.stringify(op.regions)}`);
        const list = found.slice(0, 4).map((i) => sc.regions[i].name).join(', ') + (found.length > 4 ? ` and ${found.length - 4} more` : '');
        const miss = missing.length ? ` (not found: ${missing.join(', ')})` : '';
        if (op.op === 'secede') { const nm = String(op.name || '').trim().slice(0, 60); if (!nm) return bad('Secede: the new state needs a name'); return { op: { ...op, from, name: nm }, ok: true, regions: found, text: `${nm} breaks away from ${cname(sc, from)}${op.agreed ? ' by agreement' : ''}: ${list}${miss}` }; }
        if (op.op === 'transfer') { const to = C(op.to); if (!to || to === from) return bad(`Transfer: unknown country ${op.to}`); return { op: { ...op, from, to }, ok: true, regions: found, text: `${cname(sc, from)} hands ${list} to ${cname(sc, to)}${miss}` }; }
        if (op.op === 'claim') { const by = C(op.by); if (!by || by === from) return bad(`Claim: unknown country ${op.by}`); return { op: { ...op, from, by }, ok: true, regions: found, text: `${cname(sc, by)} claims ${list} from ${cname(sc, from)}${miss}` }; }
        const level = Math.max(0, Math.min(100, Number(op.level) || 0));
        return { op: { ...op, from, level }, ok: true, regions: found, text: `Unrest in ${list} set to ${level}${miss}` };
      }
      case 'relation': { const a = C(op.a), b = C(op.b); const ch = Math.max(-50, Math.min(50, Number(op.change) || 0)); if (!a || !b) return bad('Relations: unknown country'); return { op: { ...op, a, b, change: ch }, ok: true, text: `Relations ${cname(sc, a)}–${cname(sc, b)} ${ch >= 0 ? '+' : ''}${ch}` }; }
      case 'sanction': { const a = C(op.by), b = C(op.target); if (!a || !b) return bad('Sanctions: unknown country'); return { op: { ...op, by: a, target: b }, ok: true, text: `${cname(sc, a)} imposes sanctions on ${cname(sc, b)}` }; }
      case 'coup': { const a = C(op.country); if (!a || !st.pol[a]) return bad(`Coup: unknown country ${op.country}`); return { op: { ...op, country: a }, ok: true, text: `Military coup in ${cname(sc, a)}` }; }
      case 'leader': { const a = C(op.country); const nm = String(op.name || '').trim().slice(0, 60); if (!a || !st.pol[a] || !nm) return bad('Leader: unknown country or no name'); return { op: { ...op, country: a, name: nm }, ok: true, text: `${nm}${op.party ? ` (${op.party})` : ''} takes over in ${cname(sc, a)}` }; }
      case 'join': case 'leave': { const a = C(op.country), o = typeof op.org === 'string' ? findOrg(sc, op.org) : null; if (!a || !o) return bad(`${op.op}: unknown country or organisation`); return { op: { ...op, country: a, org: o }, ok: true, text: `${cname(sc, a)} ${op.op === 'join' ? 'joins' : 'leaves'} ${sc.diplomacy.organisations.find((x) => x.id === o)?.name || o}` }; }
      case 'approval': { const a = C(op.country); const ch = Math.max(-30, Math.min(30, Number(op.change) || 0)); if (!a) return bad('Approval: unknown country'); return { op: { ...op, country: a, change: ch }, ok: true, text: `Approval in ${cname(sc, a)} ${ch >= 0 ? '+' : ''}${ch}` }; }
      case 'economy': { const a = op.country === '*' ? '*' : C(op.country); const ch = Math.max(-30, Math.min(10, Number(op.gdpChange) || 0)); if (!a) return bad('Economy: unknown country');
        if (a === '*') return { op: { ...op, country: '*', gdpChange: ch }, ok: true, text: `World economic shock: GDP ${ch >= 0 ? '+' : ''}${ch}% in every country` }; return { op: { ...op, country: a, gdpChange: ch }, ok: true, text: `Economic shock in ${cname(sc, a)}: GDP ${ch >= 0 ? '+' : ''}${ch}%` }; }
      case 'government': {
        const a = C(op.country); if (!a || !st.pol[a]) return bad(`Government: unknown country ${op.country}`);
        const regime = REGIMES.includes(String(op.regime)) ? String(op.regime) : undefined, system = SYSTEMS.includes(String(op.system)) ? String(op.system) : undefined;
        const clean = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 60) : undefined);
        const o = { op: 'government' as const, country: a, form: clean(op.form), regime, system, title: clean(op.title), ruler: clean(op.ruler), officialName: clean(op.officialName) };
        if (!o.form && !o.regime && !o.system && !o.title && !o.ruler && !o.officialName) return bad('Government: nothing to change');
        const bits = [o.form && `becomes ${/^[aeiou]/i.test(o.form) ? 'an' : 'a'} ${o.form.toLowerCase()}`, o.officialName && `officially "${o.officialName}"`, (o.title || o.ruler) && `head of state: ${[o.title, o.ruler].filter(Boolean).join(' ')}`, o.regime && `regime: ${o.regime}`, o.system && `${o.system} system`].filter(Boolean);
        return { op: o, ok: true, text: `${cname(sc, a)} ${bits.join('; ')}` };
      }
      case 'rename': { const a = C(op.country); const nm = String(op.name || '').trim().slice(0, 60); if (!a || !nm) return bad('Rename: unknown country or no name'); return { op: { ...op, country: a, name: nm }, ok: true, text: `${cname(sc, a)} is renamed ${nm}` }; }
      case 'annex': {
        const a = C(op.by), b = C(op.country);
        if (!a || !b || a === b) return bad(`Annex: unknown country (${op.by}, ${op.country})`);
        if (b === st.player) return bad('Annex: your own country cannot be absorbed (pick another country to play first)');
        const nm = typeof op.name === 'string' && op.name.trim() ? op.name.trim().slice(0, 60) : undefined;
        return { op: { op: 'annex', by: a, country: b, name: nm }, ok: true, text: `${cname(sc, b)} becomes part of ${cname(sc, a)}${nm ? `, renamed ${nm}` : ''}` };
      }
      case 'civilwar': { const a = C(op.country); if (!a) return bad('Civil war: unknown country'); if (activeWars(st).some((w) => w.civil === a)) return bad(`${cname(sc, a)} is already in a civil war`); return { op: { ...op, country: a }, ok: true, text: `Civil war breaks out in ${cname(sc, a)}` }; }
      case 'stability': { const a = C(op.country); const ch = Math.max(-50, Math.min(30, Number(op.change) || 0)); if (!a) return bad('Stability: unknown country'); return { op: { ...op, country: a, change: ch }, ok: true, text: `Stability in ${cname(sc, a)} ${ch >= 0 ? '+' : ''}${ch}` }; }
      case 'insurgency': { const a = C(op.country); const lv = Math.max(0, Math.min(100, Number(op.level) || 0)); if (!a) return bad('Insurgency: unknown country'); return { op: { ...op, country: a, level: lv }, ok: true, text: `Insurgency in ${cname(sc, a)} set to ${lv}` }; }
      case 'military': { const a = C(op.country); const ch = Math.max(-50, Math.min(100, Number(op.change) || 0)); if (!a) return bad('Military: unknown country'); return { op: { ...op, country: a, change: ch }, ok: true, text: `${cname(sc, a)} ${ch >= 0 ? 'mobilises' : 'cuts'} its armed forces: active troops ${ch >= 0 ? '+' : ''}${ch}%` }; }
      case 'oil': { const p = Math.max(20, Math.min(250, Number(op.price) || 0)); if (!p) return bad('Oil: no price'); return { op: { op: 'oil', price: p }, ok: true, text: `Brent crude jumps to $${p} a barrel (then drifts back)` }; }
      case 'news': return { op, ok: !!op.text, text: `News: ${String(op.text || '').slice(0, 200)}` };
      default: return bad(`Unknown operation ${JSON.stringify(op).slice(0, 80)}`);
    }
  });
}

// ---- Applying ---------------------------------------------------------------------------------------
export function apply(sc: Scenario, st: St, checked: Checked[]): string[] {
  const out: string[] = [];
  for (const c of checked) {
    if (!c.ok) continue;
    const op = c.op;
    switch (op.op) {
      case 'war': declareWar(sc, st, op.attacker, op.defender); break;
      case 'peace': { const w = activeWars(st).find((x) => (x.attackers.includes(op.a) && x.defenders.includes(op.b)) || (x.attackers.includes(op.b) && x.defenders.includes(op.a))); if (w) makePeace(sc, st, w, 'Peace by scenario event.'); break; }
      case 'secede': {
        const id = 'X' + ((st.reg.custom?.length || 0) + 1);
        const m: Movement = { id, name: op.name, country: op.from, status: 'scenario', autonomy: false, note: 'Created by a scenario event.', source: '', referendums: [], regions: (c.regions || []).map((i) => sc.regions[i].id) };
        (st.reg.custom ||= []).push(m); sc.movements.push(m);
        for (const i of c.regions || []) if (ownerOf(sc, st, i) === op.from) { transferRegion(sc, st, i, '@' + id); delete st.war.ctl[i]; delete st.reg.unrest[i]; }
        st.reg.independent[id] = { since: st.date, how: op.agreed ? 'agreed' : 'declared' };
        createState(sc, st as never, m, op.agreed ? 'agreed' : 'declared');
        break;
      }
      case 'transfer': for (const i of c.regions || []) if (ownerOf(sc, st, i) === op.from) { transferRegion(sc, st, i, op.to); delete st.war.ctl[i]; } break;
      case 'claim': stakeClaims(sc, st, op.by, c.regions || []); shiftRelation(st, op.by, op.from, -10); break;
      case 'unrest': for (const i of c.regions || []) st.reg.unrest[i] = op.level; break;
      case 'relation': shiftRelation(st, op.a, op.b, op.change); break;
      case 'sanction': if (!st.sanctions.some((s) => s.by === op.by && s.target === op.target)) st.sanctions.push({ by: op.by, target: op.target, level: 'broad', since: st.date, player: true }); break;
      case 'coup': coup(sc, st, op.country); break;
      case 'leader': st.pol[op.country].head = { name: op.name, party: op.party || null, since: st.date, game: true }; if (st.pol[op.country].system === 'presidential') st.pol[op.country].state = st.pol[op.country].head; break;
      case 'join': if (!membersOf(st, op.org).includes(op.country)) st.diplo.orgs[op.org] = [...membersOf(st, op.org), op.country]; break;
      case 'leave': st.diplo.orgs[op.org] = membersOf(st, op.org).filter((x) => x !== op.country); break;
      case 'approval': { const n = st.nations[op.country]; if (n) n.approval = Math.max(2, Math.min(98, n.approval + op.change)); break; }
      case 'economy': { for (const n of op.country === '*' ? Object.values(st.nations) : [st.nations[op.country]]) if (n) n.gdp *= 1 + op.gdpChange / 100; break; }
      case 'government': {
        const p = st.pol[op.country];
        if (op.form) p.form = op.form;
        if (op.officialName) p.officialName = op.officialName;
        if (op.regime) { p.regime = op.regime as typeof p.regime; p.regimeScore = null; }
        if (op.system) p.system = op.system as typeof p.system;
        if (op.title) p.stateTitle = op.title;
        if (op.title || op.ruler) {
          const nm = op.ruler || `${op.title} of ${cname(sc, op.country)}`;
          p.state = { name: nm, party: null, since: st.date, game: true };
          // A monarch or other ruler with power heads the government too where there is no parliament.
          if (p.system === 'closed' || p.regime === 'authoritarian') p.head = p.state;
        }
        p.history.unshift({ date: st.date, text: c.text + ' (scenario event).' });
        break;
      }
      case 'rename': { const p = st.pol[op.country]; if (p) p.renamed = op.name; sc.countries[op.country].name = op.name; break; }
      case 'annex': absorb(sc, st, op.by, op.country, op.name); break;
      case 'civilwar': { const ins = (insurgencies(st)[op.country] ||= { level: 70, name: `Insurgency in ${cname(sc, op.country)}`, since: st.date }); ins.level = Math.max(ins.level, 70); startCivilWar(sc, st, op.country, ins, 'by scenario event'); break; }
      case 'stability': { const n = st.nations[op.country]; if (n) { n.stability = Math.max(0, Math.min(100, n.stability + op.change)); n.stabilityBase = Math.max(3, Math.min(97, (n.stabilityBase ?? 50) + op.change * 0.5)); } break; }
      case 'insurgency': { const I = insurgencies(st); if (op.level <= 0) delete I[op.country]; else { const x = (I[op.country] ||= { level: 0, name: `Insurgency in ${cname(sc, op.country)}`, since: st.date }); x.level = op.level; x.floor = op.level * 0.8; } break; }
      case 'military': { const n = st.nations[op.country]; if (n) { n.active = Math.round(n.active * (1 + op.change / 100)); n.targetActive = n.active; } break; }
      case 'oil': st.oil.price = op.price; break;
      case 'news': break;
    }
    out.push(c.text);
  }
  return out;
}

const REGIMES = ['full democracy', 'flawed democracy', 'hybrid regime', 'authoritarian'];
const SYSTEMS = ['parliamentary', 'presidential', 'semi-presidential', 'closed'];

/** A whole country joins another: its land, people, economy, debt and forces (scenario event). */
function absorb(sc: Scenario, st: St, by: string, target: string, newName?: string) {
  const A = st.nations[by], B = st.nations[target];
  if (!A || !B) return;
  for (const w of warsOf(st, target)) makePeace(sc, st, w, `${cname(sc, target)} ceased to exist.`);
  sc.regions.forEach((_, i) => { if (ownerOf(sc, st, i) === target) transferRegion(sc, st, i, by); const c = st.war.ctl[i]; if (c?.by === target) delete st.war.ctl[i]; });
  // Whatever output and people the regions did not carry over (the rest of the nation) join too.
  A.gdp += Math.max(0, B.gdp); A.population += Math.max(0, B.population); A.debt += B.debt;
  A.active += B.active; A.targetActive += B.active; A.reserve += B.reserve;
  for (const k of Object.keys(B.forces) as (keyof typeof B.forces)[]) A.forces[k] = (A.forces[k] || 0) + (B.forces[k] || 0);
  for (const id of Object.keys(st.diplo.orgs)) st.diplo.orgs[id] = st.diplo.orgs[id].filter((c) => c !== target);
  st.sanctions = st.sanctions.filter((x) => x.by !== target && x.target !== target);
  delete st.nations[target];
  delete st.pol[target];
  const I = insurgencies(st); delete I[target];
  if (newName) { sc.countries[by].name = newName; if (st.pol[by]) st.pol[by].renamed = newName; }
  (st.reg as RegState & { absorbed?: Record<string, string> }).absorbed = { ...((st.reg as RegState & { absorbed?: Record<string, string> }).absorbed || {}), [target]: by };
}

// ---- Built-in parser (no AI) ------------------------------------------------------------------------
/** Forms of government the built-in parser knows: what the country becomes (scenario event). */
const FORMS: { re: RegExp; form: string; title?: string; regime?: string; system?: string; official?: (n: string) => string }[] = [
  { re: /\babsolute monarchy\b/, form: 'Absolute monarchy', title: 'King', regime: 'authoritarian', system: 'closed', official: (n) => `Kingdom of ${n}` },
  { re: /\b(?:constitutional )?monarchy\b|\bkingdom\b|\b(?:crowns?|restores?) (?:a |the )?(?:king|monarchy|monarch)\b|\bking\b/, form: 'Constitutional monarchy', title: 'King', official: (n) => `Kingdom of ${n}` },
  { re: /\bqueen\b|\bqueendom\b/, form: 'Constitutional monarchy', title: 'Queen', official: (n) => `Kingdom of ${n}` },
  { re: /\bempire\b|\bemperor\b/, form: 'Empire', title: 'Emperor', regime: 'authoritarian', official: (n) => `Empire of ${n}` },
  { re: /\bsultanate\b/, form: 'Sultanate', title: 'Sultan', regime: 'authoritarian', system: 'closed', official: (n) => `Sultanate of ${n}` },
  { re: /\bcaliphate\b|\btheocracy\b|\bislamic (?:republic|state)\b/, form: 'Theocracy', title: 'Supreme Leader', regime: 'authoritarian', official: (n) => `Islamic Republic of ${n}` },
  { re: /\bcommunis[tm]\b|\bsocialist (?:state|republic)\b|\bone[- ]party\b/, form: 'Communist one-party state', title: 'General Secretary', regime: 'authoritarian', system: 'closed', official: (n) => `People's Republic of ${n}` },
  { re: /\b(?:fascis[tm]|dictatorship|autocracy|totalitarian)\b/, form: 'Dictatorship', title: 'Leader', regime: 'authoritarian', system: 'closed' },
  { re: /\bfederation\b|\bfederal republic\b/, form: 'Federal republic', title: 'President', official: (n) => `Federal Republic of ${n}` },
  { re: /\bdemocracy\b|\bdemocratic\b/, form: 'Parliamentary democracy', regime: 'full democracy', system: 'parliamentary' },
  { re: /\brepublic\b|\babolishes the monarchy\b/, form: 'Republic', title: 'President', official: (n) => `Republic of ${n}` },
];
const ORG_WORDS = /\b(nato|eu|european union|csto|sco|brics|asean|african union|gcc|eaeu|mercosur|opec|commonwealth|g7|g20|arab league|oas|ecowas)\b/;

/** Commands the game understands by itself (no AI); returns null when Claude is needed. */
export function parseLocal(sc: Scenario, st: St, text: string): Op[] | null {
  const t = text.trim().replace(/[.!]+$/, '').replace(/\s+/g, ' ');
  const lower = t.toLowerCase();
  let m: RegExpMatchArray | null;
  const C = (q: string | undefined) => (q ? findCountry(sc, st, q.replace(/['’]s$/i, '').trim()) : null);
  const list = (x: string) => x.split(/,|\band\b|&/).map((y) => y.trim()).filter(Boolean);
  const num = (x: string) => Number(x.replace(/[$,%]/g, ''));

  // Several commands in one line: "A invades B; C joins NATO" / "... and then ...".
  const parts = t.split(/\s*(?:;|\bthen\b|\. )\s*/i).filter(Boolean);
  if (parts.length > 1) {
    const all: Op[] = [];
    for (const x of parts) { const r = parseLocal(sc, st, x); if (!r) return null; all.push(...r); }
    return all;
  }

  // War and peace.
  if ((m = t.match(/^(.+?)\s+(?:declares war on|declares war against|invades|attacks|goes to war with|launches an invasion of|wages war on)\s+(.+)$/i)) && C(m[1]) && C(m[2])) return [{ op: 'war', attacker: C(m[1])!, defender: C(m[2])! }];
  if ((m = t.match(/^(?:war between\s+)?(.+?)\s+and\s+(.+?)\s+(?:go to war|are at war|start a war)$/i)) && C(m[1]) && C(m[2])) return [{ op: 'war', attacker: C(m[1])!, defender: C(m[2])! }];
  if (/peace|ceasefire|armistice|truce/i.test(t) && (m = t.match(/^(?:(?:a\s+)?(?:peace|ceasefire|armistice|truce)\s+(?:deal\s+)?between\s+)?(.+?)\s+(?:and|makes peace with|signs (?:a )?(?:peace|ceasefire) (?:deal )?with|agrees (?:a )?(?:ceasefire|peace) with)\s+(.+?)(?:\s+(?:make|sign|agree)(?: a)? (?:peace|ceasefire|truce|armistice).*)?$/i)) && C(m[1]) && C(m[2])) return [{ op: 'peace', a: C(m[1])!, b: C(m[2])! }];

  // Coups, revolutions, civil wars, collapse.
  if ((m = t.match(/^(?:a\s+)?(?:military\s+)?coup (?:d'état |d’état )?in\s+(.+)$/i) || t.match(/^(?:the )?(?:army|military) (?:seizes|takes) power in\s+(.+)$/i) || t.match(/^(.+?)['’]s (?:army|military) (?:seizes|takes) power$/i)) && C(m[1])) return [{ op: 'coup', country: C(m[1])! }];
  if ((m = t.match(/^(?:a\s+)?civil war (?:breaks out )?in\s+(.+)$/i) || t.match(/^(.+?)\s+(?:descends|falls|collapses|slides) into civil war$/i) || t.match(/^(.+?)\s+has a civil war$/i)) && C(m[1])) return [{ op: 'civilwar', country: C(m[1])! }];
  if ((m = t.match(/^(?:a\s+)?revolution in\s+(.+)$/i) || t.match(/^(.+?)\s+has a revolution$/i)) && C(m[1])) return [{ op: 'leader', country: C(m[1])!, name: 'Revolutionary council' }, { op: 'stability', country: C(m[1])!, change: -25 }];
  if ((m = t.match(/^(?:the government of\s+)?(.+?)(?:['’]s government)?\s+collapses$/i)) && C(m[1])) return [{ op: 'stability', country: C(m[1])!, change: -40 }, { op: 'approval', country: C(m[1])!, change: -20 }];
  if ((m = t.match(/^(?:an\s+)?insurgency (?:in|grows in|spreads in)\s+(.+)$/i) || t.match(/^(?:rebels|terrorists|militants|insurgents) (?:rise up|attack|rebel) in\s+(.+)$/i)) && C(m[1])) return [{ op: 'insurgency', country: C(m[1])!, level: 50 }];
  if ((m = t.match(/^(?:mass\s+)?(?:protests|riots|unrest) (?:in|sweep|erupt in|break out in)\s+(.+)$/i)) && C(m[1])) return [{ op: 'stability', country: C(m[1])!, change: -15 }, { op: 'approval', country: C(m[1])!, change: -12 }];

  // Leaders.
  if ((m = t.match(/^(?:the\s+)?(?:president|prime minister|leader|king|queen|chancellor|head of state|dictator|supreme leader) of\s+(.+?)\s+(?:is assassinated|is killed|dies|resigns|is overthrown|steps down)$/i) || t.match(/^(.+?)['’]s (?:president|prime minister|leader|king|queen|chancellor|dictator|supreme leader) (?:is assassinated|is killed|dies|resigns|is overthrown|steps down)$/i)) && C(m[1])) {
    const c = C(m[1])!;
    return [{ op: 'leader', country: c, name: 'Acting leader' }, { op: 'stability', country: c, change: /assassinat|kill|overthrow/i.test(t) ? -15 : -5 }];
  }
  if ((m = t.match(/^(.+?)\s+(?:becomes|is elected|is made|is crowned|takes power as)\s+(?:the\s+)?(?:new\s+)?(?:president|prime minister|leader|king|queen|chancellor|emperor|ruler|head of state)\s+of\s+(.+)$/i)) && C(m[2]) && !C(m[1])) {
    const title = (t.match(/\b(president|prime minister|leader|king|queen|chancellor|emperor|ruler|head of state)\b/i)?.[1] || '').toLowerCase();
    if (['king', 'queen', 'emperor'].includes(title)) return [{ op: 'government', country: C(m[2])!, title: title[0].toUpperCase() + title.slice(1), ruler: m[1].trim(), form: title === 'emperor' ? 'Empire' : 'Constitutional monarchy' }];
    return [{ op: 'leader', country: C(m[2])!, name: m[1].trim() }];
  }
  if ((m = t.match(/^(.+?)\s+(?:elects|crowns|appoints)\s+(.+?)(?:\s+as\s+(?:its\s+)?(?:new\s+)?(president|prime minister|leader|king|queen|chancellor|emperor))?$/i)) && C(m[1]) && !C(m[2]) && !ORG_WORDS.test(m[2].toLowerCase()) && !FORMS.some((f) => f.re.test(m![2].toLowerCase()))) {
    const title = (m[3] || (/crowns/i.test(t) ? 'king' : '')).toLowerCase();
    if (['king', 'queen', 'emperor'].includes(title)) return [{ op: 'government', country: C(m[1])!, title: title[0].toUpperCase() + title.slice(1), ruler: m[2].trim(), form: title === 'emperor' ? 'Empire' : 'Constitutional monarchy' }];
    return [{ op: 'leader', country: C(m[1])!, name: m[2].trim() }];
  }

  // Names and unions.
  if ((m = t.match(/^(.+?)\s+(?:is renamed(?: to)?|renames itself(?: to)?|changes its name to|is now called|will be called)\s+(.+)$/i) || t.match(/^rename\s+(.+?)\s+(?:to|as)\s+(.+)$/i)) && C(m[1])) return [{ op: 'rename', country: C(m[1])!, name: m[2].replace(/^["“']|["”']$/g, '').trim() }];
  if ((m = t.match(/^(.+?)\s+and\s+(.+?)\s+(?:unite|merge|unify|form a union|become one country)(?:\s+(?:as|into|to form)\s+(?:the\s+)?(.+))?$/i)) && C(m[1]) && C(m[2])) return [{ op: 'annex', by: C(m[1])!, country: C(m[2])!, name: m[3]?.trim() }];
  if ((m = t.match(/^(.+?)\s+(?:annexes|absorbs|conquers|takes over|swallows)\s+(.+)$/i)) && C(m[1]) && C(m[2]) && !/\bfrom\b/i.test(m[2])) return [{ op: 'annex', by: C(m[1])!, country: C(m[2])! }];
  if ((m = t.match(/^(.+?)\s+(?:joins|becomes part of|is annexed by|merges into|unites with)\s+(.+)$/i)) && C(m[1]) && C(m[2]) && !findOrg(sc, m[2])) return [{ op: 'annex', by: C(m[2])!, country: C(m[1])! }];

  // Form of government: "Poland turns into a kingdom", "France becomes an empire", "Russia becomes a democracy".
  if ((m = t.match(/^(.+?)\s+(?:becomes|turns into|is turned into|transforms into|is transformed into|converts to|changes into|reforms into|is now|declares itself|proclaims itself|restores|establishes|adopts|abolishes)\s+(?:an?\s+|the\s+)?(.+)$/i)) && C(m[1])) {
    const c = C(m[1])!, what = m[2].toLowerCase(), cn = cname(sc, c);
    const f = /abolishes the monarchy/.test(lower) ? FORMS.find((x) => x.form === 'Republic') : FORMS.find((x) => x.re.test(what));
    if (f) return [{ op: 'government', country: c, form: f.form, title: f.title, regime: f.regime, system: f.system, officialName: f.official?.(cn) }];
  }
  if ((m = t.match(/^(?:make|turn)\s+(.+?)\s+(?:into\s+)?(?:an?\s+)?(.+)$/i)) && C(m[1])) {
    const c = C(m[1])!, f = FORMS.find((x) => x.re.test(m![2].toLowerCase()));
    if (f) return [{ op: 'government', country: c, form: f.form, title: f.title, regime: f.regime, system: f.system, officialName: f.official?.(cname(sc, c)) }];
  }

  // Organisations.
  if ((m = t.match(/^(.+?)\s+(joins|leaves|exits|quits|withdraws from|is expelled from|is kicked out of)\s+(?:the\s+)?(.+)$/i)) && C(m[1]) && findOrg(sc, m[3])) return [{ op: /join/i.test(m[2]) ? 'join' : 'leave', country: C(m[1])!, org: findOrg(sc, m[3])! }];

  // Regions breaking away.
  if ((m = t.match(/^(.+?)\s+(?:secedes|breaks away|declares independence|becomes independent|gains independence)(?:\s+from\s+(.+))?$/i)) || (m = t.match(/^(?:the\s+)?(?:independence of)\s+(.+?)(?:\s+from\s+(.+))?$/i))) {
    const name = m[1].trim().replace(/^the\s+/i, '');
    const mv = sc.movements.find((x) => x.name.toLowerCase() === name.toLowerCase());
    const from = m[2] ? C(m[2]) : mv?.country || null;
    const candidates = from ? [from] : Object.keys(st.nations).sort((a, b) => st.nations[b].gdp - st.nations[a].gdp);
    // Exact region names first (anywhere), then looser matches.
    const exact = (c: string, regs: string[]) => regs.every((q) => sc.regions.some((r, i) => norm(r.name) === norm(q) && (ownerOf(sc, st, i) === c || r.country === c)));
    for (const pass of [true, false]) for (const c of candidates) {
      const regs = mv && mv.country === c ? mv.regions.map((id) => sc.regions.find((r) => r.id === id)!.name) : list(name);
      if ((pass ? exact(c, regs) || (mv && mv.country === c) : true) && findRegions(sc, st, c, regs).found.length) return [{ op: 'secede', from: c, regions: regs, name: list(name).length > 1 ? `${list(name)[0]} Republic` : name, agreed: /peaceful|agreed|referendum/i.test(t) }];
    }
  }
  if ((m = t.match(/^(.+?)\s+(?:claims|demands)\s+(.+?)\s+from\s+(.+)$/i)) && C(m[1]) && C(m[3])) {
    const regs = list(m[2]);
    if (findRegions(sc, st, C(m[3])!, regs).found.length) return [{ op: 'claim', by: C(m[1])!, from: C(m[3])!, regions: regs }];
  }
  if ((m = t.match(/^(.+?)\s+(?:annexes|takes|seizes|buys|gets|is given)\s+(.+?)\s+from\s+(.+)$/i)) && C(m[1]) && C(m[3])) {
    const regs = list(m[2]);
    if (findRegions(sc, st, C(m[3])!, regs).found.length) return [{ op: 'transfer', from: C(m[3])!, regions: regs, to: C(m[1])! }];
  }
  if ((m = t.match(/^(.+?)\s+(?:gives|cedes|hands over|sells|returns|transfers)\s+(.+?)\s+to\s+(.+)$/i)) && C(m[1]) && C(m[3])) {
    const regs = list(m[2]);
    if (findRegions(sc, st, C(m[1])!, regs).found.length) return [{ op: 'transfer', from: C(m[1])!, regions: regs, to: C(m[3])! }];
  }

  // Diplomacy.
  if ((m = t.match(/^(.+?)\s+(?:sanctions|imposes sanctions on|embargoes)\s+(.+)$/i)) && C(m[1]) && C(m[2])) return [{ op: 'sanction', by: C(m[1])!, target: C(m[2])! }];
  if ((m = t.match(/^(.+?)\s+and\s+(.+?)\s+(?:form|sign|make|agree)(?: an?)? (?:alliance|defence pact|defense pact|friendship treaty|partnership)$/i) || t.match(/^(.+?)\s+(?:allies with|forms an alliance with|signs a (?:defence|defense) pact with)\s+(.+)$/i)) && C(m[1]) && C(m[2])) return [{ op: 'relation', a: C(m[1])!, b: C(m[2])!, change: 40 }];
  if ((m = t.match(/^(.+?)\s+(?:breaks off relations with|cuts (?:diplomatic )?ties with|expels the ambassador of|severs relations with)\s+(.+)$/i)) && C(m[1]) && C(m[2])) return [{ op: 'relation', a: C(m[1])!, b: C(m[2])!, change: -40 }];
  if ((m = t.match(/^(.+?)\s+and\s+(.+?)\s+(?:reconcile|normalise relations|normalize relations|make up)$/i)) && C(m[1]) && C(m[2])) return [{ op: 'relation', a: C(m[1])!, b: C(m[2])!, change: 35 }];
  if ((m = t.match(/^(?:tension|tensions) (?:rises?|grows?|escalates?) between\s+(.+?)\s+and\s+(.+)$/i)) && C(m[1]) && C(m[2])) return [{ op: 'relation', a: C(m[1])!, b: C(m[2])!, change: -25 }];

  // Economy and armed forces.
  if ((m = t.match(/^(?:the\s+)?(?:price of\s+)?oil(?: price)?\s+(?:rises|jumps|soars|falls|drops|crashes|goes)\s+to\s+\$?([\d.,]+)/i))) return [{ op: 'oil', price: num(m[1]) }];
  if ((m = t.match(/^(.+?)['’]s economy\s+(crashes|collapses|enters a recession|goes into recession|booms|grows|shrinks by|grows by)\s*([\d.]+)?\s*%?$/i)) && C(m[1])) {
    const v = m[3] ? num(m[3]) : 0, word = m[2].toLowerCase();
    const ch = /boom/.test(word) ? 5 : /grows by/.test(word) ? v : /shrinks by/.test(word) ? -v : /recession/.test(word) ? -4 : /grows/.test(word) ? 3 : -15;
    return [{ op: 'economy', country: C(m[1])!, gdpChange: ch }];
  }
  if (/^(?:a\s+)?(?:global|world(?:wide)?) (?:recession|depression|financial crisis|economic crash)$/i.test(t)) {
    return [{ op: 'economy', country: '*', gdpChange: /depression/i.test(t) ? -10 : -4 }];
  }
  if ((m = t.match(/^(.+?)\s+(mobilises|mobilizes|doubles its army|builds up its (?:army|military)|rearms|demobilises|demobilizes|disbands its army|cuts its army)(?:\s+by\s+([\d.]+)\s*%)?$/i)) && C(m[1])) {
    const w = m[2].toLowerCase(), v = m[3] ? num(m[3]) : 0;
    const ch = /double/.test(w) ? 100 : /disband/.test(w) ? -50 : /demobil|cuts/.test(w) ? -(v || 30) : v || 50;
    return [{ op: 'military', country: C(m[1])!, change: ch }];
  }
  if ((m = t.match(/^(.+?)['’]s (?:approval|popularity) (?:rises|falls|drops|goes up|goes down) by\s+([\d.]+)/i)) && C(m[1])) return [{ op: 'approval', country: C(m[1])!, change: /falls|drops|down/i.test(t) ? -num(m[2]) : num(m[2]) }];
  return null;
}

/** Why the built-in parser could not read a command, for the Events tab. */
export function localHint(sc: Scenario, st: St, text: string): string {
  const named = mentionedCountries(sc, st, text);
  const ex = 'Try forms like: "Poland becomes a kingdom", "Germany invades Poland", "civil war in Brazil", "Austria joins Germany", "Spain is renamed Hispania", "Scotland secedes from the United Kingdom", "Germany claims Silesia from Poland", "Turkey leaves NATO", "oil rises to $150", "Japan mobilises".';
  if (!named.length) return `No country named that the game recognises. ${ex}`;
  return `The built-in reader did not recognise this phrasing. ${ex} Anything else (history, several steps, invented details) needs Claude.`;
}

// ---- Asking Claude ----------------------------------------------------------------------------------
/** Countries named in the text (for the region lists a pasted prompt needs). */
export function mentionedCountries(sc: Scenario, st: St, text: string) {
  const t = ' ' + text.toLowerCase() + ' ';
  const out = new Set<string>();
  for (const c of Object.values(sc.countries)) if (st.nations[c.code] && c.name.length > 3 && t.includes(c.name.toLowerCase())) out.add(c.code);
  for (const [k, v] of Object.entries(ALIASES)) if (new RegExp(`[^a-z]${k}[^a-z]`).test(t)) out.add(v);
  return [...out];
}
export function regionList(sc: Scenario, st: St, code: string) {
  return sc.regions.map((r, i) => ({ r, i })).filter(({ i }) => ownerOf(sc, st, i) === code).map(({ r }) => r.name);
}
/** The instruction for Claude: the command, the game's state in brief, and the reply format. */
export function buildPrompt(sc: Scenario, st: St, text: string, withRegions: boolean) {
  const lines = [
    'You direct events in GeoPolitical, a strategy game on a real-world map that started on 1 October 2026. The player typed a command describing what should happen in their game world. Turn it into game operations.',
    `Game date: ${st.date}. The player governs ${cname(sc, st.player)}.`,
    `Command: """${text.slice(0, 1000)}"""`,
    OP_SCHEMA,
    'Rules: use only these operations; prefer few, concrete operations; for historical borders (e.g. "pre-war borders") pick the present-day first-level regions that best match; if the command cannot be expressed, return an empty list and say why in "summary".',
    'Reply with only JSON: {"summary":"one sentence describing what will happen","ops":[...]}',
  ];
  if (withRegions) {
    const cs = mentionedCountries(sc, st, text);
    if (cs.length) lines.push('First-level regions of the countries named (use these exact names):\n' + cs.map((c) => `${c} ${cname(sc, c)}: ${regionList(sc, st, c).join('; ')}`).join('\n'));
    lines.push('If you need regions of other countries, name the country and use "*" or the closest region names you know; the game reports names it cannot find.');
  }
  return lines.join('\n\n');
}
/** Tools Claude may call from inside the artifact to look things up. */
export function claudeTools(sc: Scenario, st: St) {
  return [
    { name: 'find_country', description: 'Find a country in the game by name. Returns [{code, name}] matches.', inputSchema: { type: 'object' as const, properties: { query: { type: 'string' } }, required: ['query'] },
      execute: (i: { [k: string]: unknown }) => { const q = String(i.query || '').toLowerCase(); return Object.values(sc.countries).filter((c) => st.nations[c.code] && (c.name.toLowerCase().includes(q) || c.code.toLowerCase() === q)).slice(0, 10).map((c) => ({ code: c.code, name: c.name })); } },
    { name: 'list_regions', description: 'List the first-level regions (states, provinces) a country holds now, by name. Use these exact names in operations.', inputSchema: { type: 'object' as const, properties: { country: { type: 'string', description: 'ISO3 code or name' } }, required: ['country'] },
      execute: (i: { [k: string]: unknown }) => { const c = findCountry(sc, st, String(i.country || '')); if (!c) throw new Error('Unknown country'); return { country: c, regions: regionList(sc, st, c) }; } },
  ];
}
/** Read Claude's reply (object with ops, or a bare list). */
export function readReply(v: unknown): { summary: string; ops: Op[] } {
  if (Array.isArray(v)) return { summary: '', ops: v as Op[] };
  const o = v as { summary?: unknown; ops?: unknown };
  return { summary: typeof o?.summary === 'string' ? o.summary : '', ops: Array.isArray(o?.ops) ? (o.ops as Op[]) : [] };
}
/** Pull JSON out of pasted text (a code block, or the outermost braces). */
export function parsePasted(text: string): unknown {
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fence ? fence[1] : text;
  const a = body.indexOf('{'), b = body.lastIndexOf('}');
  const a2 = body.indexOf('['), b2 = body.lastIndexOf(']');
  const src = a >= 0 && (a2 < 0 || a < a2) ? body.slice(a, b + 1) : body.slice(a2, b2 + 1);
  return JSON.parse(src);
}
