// Director: steer the world with typed commands ("California secedes from the United States",
// "Germany demands Silesia from Poland"). A command becomes a short list of operations in the
// game's own terms, which the player sees and confirms before anything changes. Commands are read
// by a small built-in parser, or by Claude (inside a claude.ai artifact, or by pasting a prompt
// into the Claude app). Everything a command does is a scenario event chosen by the player, not data.
import type { Scenario, Movement } from '../data';
import type { GameState } from './model';
import { shiftRelation, membersOf, type DiploState } from './diplomacy';
import { declareWar, makePeace, activeWars, ownerOf, transferRegion, stakeClaims, type WarState } from './war';
import { coup, type PolMap } from './politics';
import { createState, type RegState } from './regions';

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
{"op":"economy","country":C,"gdpChange":-30..10}   (percent, a one-off shock)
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
    const loose = hit.length ? hit : held.filter((i) => n.length >= 4 && (norm(sc.regions[i].name).startsWith(n) || n.startsWith(norm(sc.regions[i].name))));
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
      case 'economy': { const a = C(op.country); const ch = Math.max(-30, Math.min(10, Number(op.gdpChange) || 0)); if (!a) return bad('Economy: unknown country'); return { op: { ...op, country: a, gdpChange: ch }, ok: true, text: `Economic shock in ${cname(sc, a)}: GDP ${ch >= 0 ? '+' : ''}${ch}%` }; }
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
      case 'economy': { const n = st.nations[op.country]; if (n) n.gdp *= 1 + op.gdpChange / 100; break; }
      case 'news': break;
    }
    out.push(c.text);
  }
  return out;
}

// ---- Built-in parser (no AI) ------------------------------------------------------------------------
/** Simple commands the game understands by itself; returns null when Claude is needed. */
export function parseLocal(sc: Scenario, st: St, text: string): Op[] | null {
  const t = text.trim().replace(/[.!]+$/, '');
  let m: RegExpMatchArray | null;
  const C = (q: string) => findCountry(sc, st, q);
  if ((m = t.match(/^(.+?)\s+(?:declares war on|invades|attacks)\s+(.+)$/i)) && C(m[1]) && C(m[2])) return [{ op: 'war', attacker: C(m[1])!, defender: C(m[2])! }];
  if ((m = t.match(/^(?:peace between\s+)?(.+?)\s+(?:and|makes peace with)\s+(.+?)(?:\s+make peace)?$/i)) && /peace/i.test(t) && C(m[1]) && C(m[2])) return [{ op: 'peace', a: C(m[1])!, b: C(m[2])! }];
  if ((m = t.match(/^(?:a\s+)?(?:military\s+)?coup in\s+(.+)$/i)) && C(m[1])) return [{ op: 'coup', country: C(m[1])! }];
  if ((m = t.match(/^(.+?)\s+(joins|leaves)\s+(?:the\s+)?(.+)$/i)) && C(m[1]) && findOrg(sc, m[3])) return [{ op: m[2].toLowerCase() === 'joins' ? 'join' : 'leave', country: C(m[1])!, org: findOrg(sc, m[3])! }];
  // "<region> secedes from <country>" / "<region> declares independence (from <country>)"
  if ((m = t.match(/^(.+?)\s+(?:secedes|breaks away|declares independence)(?:\s+from\s+(.+))?$/i))) {
    const name = m[1].trim();
    const mv = sc.movements.find((x) => x.name.toLowerCase() === name.toLowerCase());
    const from = m[2] ? C(m[2]) : mv?.country || null;
    const candidates = from ? [from] : Object.keys(st.nations);
    for (const c of candidates) {
      const regs = mv && mv.country === c ? mv.regions.map((id) => sc.regions.find((r) => r.id === id)!.name) : [name];
      if (findRegions(sc, st, c, regs).found.length) return [{ op: 'secede', from: c, regions: regs, name: name.replace(/^the\s+/i, '') }];
    }
  }
  if ((m = t.match(/^(.+?)\s+(?:claims|demands)\s+(.+?)\s+from\s+(.+)$/i)) && C(m[1]) && C(m[3])) {
    const regs = m[2].split(/,|\band\b/).map((x) => x.trim()).filter(Boolean);
    if (findRegions(sc, st, C(m[3])!, regs).found.length) return [{ op: 'claim', by: C(m[1])!, from: C(m[3])!, regions: regs }];
  }
  if ((m = t.match(/^(.+?)\s+(?:annexes|takes)\s+(.+?)\s+from\s+(.+)$/i)) && C(m[1]) && C(m[3])) {
    const regs = m[2].split(/,|\band\b/).map((x) => x.trim()).filter(Boolean);
    if (findRegions(sc, st, C(m[3])!, regs).found.length) return [{ op: 'transfer', from: C(m[3])!, regions: regs, to: C(m[1])! }];
  }
  return null;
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
