// Insurgencies and civil wars.
//
// Starting facts: the armed conflicts ongoing on 1 Oct 2026 (Wikipedia's list, conflicts.json) in
// countries whose political stability is low (World Bank WGI estimate −1 or below), with the
// conflict's intensity tier. How insurgencies grow, what they cost, and when they escalate into a
// civil war are the game's model. Nothing is rolled: the same situation gives the same result.
import type { Scenario, Movement } from '../data';
import type { GameState } from './model';
import { shiftRelation, type DiploState } from './diplomacy';
import { ownerOf, transferRegion, regionValue, declareWar, activeWars, type WarState, type War } from './war';
import { createState, statesOf, type RegState } from './regions';
import type { PolMap } from './politics';

export interface Insurgency {
  /** Intensity 0–100 (game model). */
  level: number;
  name: string;
  since: string;
  /** A conflict that was ongoing on 1 Oct 2026 (its starting level slowly fades as a floor). */
  real?: boolean;
  floor?: number;
  /** Consecutive months above the civil-war threshold. */
  high?: number;
  /** Months index until which the player's last counter-insurgency action applies. */
  cd?: number;
  /** Months index when its last civil war ended or froze: no new one for ten years. */
  lastCivil?: number;
}
type St = GameState & { diplo: DiploState; war: WarState; pol: PolMap; reg: RegState };
type News = { text: string; tone?: 'good' | 'bad'; involves: string[]; major?: boolean };

const TIER_LEVEL: Record<string, number> = { major: 62, minor: 48, conflict: 32, skirmish: 15 };
/** WGI political stability at or below which a listed conflict counts as an insurgency in that country. */
const WGI_LIMIT = -1;
const REGIME: Record<string, number> = { 'full democracy': 0.35, 'flawed democracy': 0.7, 'hybrid regime': 1, authoritarian: 1.1 };
/** Intensity from which a shock can tip an insurgency into civil war, after six months (MODEL). */
const CIVIL_WAR_AT = 55;

const name = (sc: Scenario, c: string) => sc.countries[c]?.name || c;

export function initInsurgencies(sc: Scenario): Record<string, Insurgency> {
  const out: Record<string, Insurgency> = {};
  for (const c of sc.conflicts.conflicts) {
    for (const loc of c.locations) {
      const wgi = sc.stability.values[loc];
      if (wgi === undefined || wgi > WGI_LIMIT || !sc.countries[loc]) continue;
      // Spread over many countries, a conflict weighs less on each (MODEL).
      const lv = Math.round((TIER_LEVEL[c.tier] ?? 15) * (c.locations.length > 6 ? 0.8 : 1));
      if (!out[loc] || out[loc].level < lv) out[loc] = { level: lv, name: c.name, since: 'before 2026-10', real: true, floor: lv };
    }
  }
  return out;
}
export const insurgencies = (st: GameState & { reg?: RegState }) => { const r = st.reg as St['reg']; return r ? (r.ins ||= {}) : {}; };

/** Target intensity for a country this month, with the reasons (MODEL). */
export function insurgencyDrivers(sc: Scenario, st: St, code: string) {
  const n = st.nations[code], p = st.pol[code];
  const parts: { text: string; v: number }[] = [];
  if (!n) return { target: 0, parts };
  const fromStab = Math.max(0, (35 - n.stability) * 1.8);
  if (fromStab) parts.push({ text: `Low stability (${Math.round(n.stability)})`, v: fromStab });
  const protest = p && p.protest > 60 ? (p.protest - 60) * 0.4 : 0;
  if (protest) parts.push({ text: 'Mass protests', v: protest });
  // Unrest in regions with movements feeds armed groups.
  let unrest = 0;
  for (const [k, u] of Object.entries(st.reg.unrest)) if (u > 60 && ownerOf(sc, st, +k) === code) unrest += (u - 60) * 0.3 * Math.min(1, (regionValue(sc, st, +k).pop / Math.max(0.1, n.population)) * 5);
  unrest = Math.min(20, unrest);
  if (unrest) parts.push({ text: 'Separatist unrest', v: unrest });
  let target = fromStab + protest + unrest;
  const rf = (p?.regime && REGIME[p.regime]) ?? 1;
  if (rf !== 1 && target) parts.push({ text: `${p?.regime} (×${rf})`, v: target * (rf - 1) });
  target *= rf;
  // Security forces per 1,000 people dampen it (MODEL: up to a third off).
  const perK = (n.active + n.paramilitary * 0.5) / Math.max(1, n.population * 1000);
  const sec = Math.min(0.33, perK * 0.05);
  if (sec > 0.02 && target) parts.push({ text: `Security forces (${perK.toFixed(1)} per 1,000 people)`, v: -target * sec });
  target *= 1 - sec;
  const ins = insurgencies(st)[code];
  if (ins?.floor && ins.floor > target) { parts.push({ text: 'Armed groups active since before Oct 2026', v: ins.floor - target }); target = ins.floor; }
  return { target: Math.max(0, Math.min(100, target)), parts };
}

export function insurgencyMonth(sc: Scenario, st: St): News[] {
  const news: News[] = [];
  const I = insurgencies(st);
  for (const [code, n] of Object.entries(st.nations)) {
    if (statesOf(st)[code] && st.reg.rebels?.[code]) continue; // rebel administrations do not have their own
    const { target } = insurgencyDrivers(sc, st, code);
    let ins = I[code];
    if (!ins && target < 8) continue;
    if (!ins) ins = I[code] = { level: 0, name: `Insurgency in ${name(sc, code)}`, since: st.date };
    const before = ins.level;
    ins.level = Math.round((before + (target - before) * 0.06) * 10) / 10;
    if (ins.floor) { ins.floor *= 0.995; if (ins.floor < 5) delete ins.floor; }
    if (ins.level < 3 && !ins.floor) { delete I[code]; if (before >= 20) news.push({ text: `${name(sc, code)}: the insurgency has died down.`, tone: 'good', involves: [code] }); continue; }
    // Costs (MODEL): lost stability and output.
    n.stability = Math.max(0, n.stability - Math.max(0, ins.level - 30) * 0.008);
    n.gdp *= 1 - (ins.level / 100) * 0.0006;
    if (before < 40 && ins.level >= 40) news.push({ text: `${name(sc, code)}: armed groups step up attacks; the insurgency is spreading.`, tone: 'bad', involves: [code], major: n.gdp > 200 || code === st.player });
    // Civil war after six months above the threshold (MODEL).
    ins.high = ins.level >= CIVIL_WAR_AT ? (ins.high || 0) + 1 : 0;
    const shock = civilWarShock(sc, st, code);
    // One civil war at a time, none while rebels from the last one still hold land, and ten years' respite after one ends (MODEL).
    const inCivil = activeWars(st).some((w) => w.civil === code) || Object.entries(st.reg.rebels || {}).some(([rc, r]) => r.gov === code && st.nations[rc]);
    if (ins.high >= 6 && shock && !inCivil && n.population >= 0.5 && (ins.lastCivil === undefined || st.months - ins.lastCivil >= 120)) {
      const r = startCivilWar(sc, st, code, ins, shock);
      if (r) news.push(r);
      ins.high = 0;
    }
  }
  news.push(...civilWarEnds(sc, st));
  return news;
}

/** Rebels take the regions furthest from the capital (and those in unrest) and fight the government (MODEL). */
/**
 * What can tip a strong insurgency into civil war (MODEL): a coup in the last year, a lost war in the
 * last two years, the state close to collapse, or mass protests.
 */
export function civilWarShock(sc: Scenario, st: St, code: string): string | null {
  const n = st.nations[code], p = st.pol[code];
  if (!n) return null;
  if (p?.junta && p.junta - 36 >= st.months - 12) return 'after the coup';
  const lost = st.war.wars.find((w) => w.ended && w.defenders.includes(code) && w.ceded && Object.values(w.ceded).some((to) => to !== code) && monthsAgo(w.ended, st.date) <= 24);
  if (lost) return `after the defeat in the ${lost.name}`;
  if (n.stability < 15) return 'as the state loses control';
  if (p && p.protest > 70) return 'as mass protests turn violent';
  return null;
}
const monthsAgo = (from: string, to: string) => { const [y1, m1] = from.split('-').map(Number), [y2, m2] = to.split('-').map(Number); return (y2 - y1) * 12 + (m2 - m1); };

export function startCivilWar(sc: Scenario, st: St, code: string, ins?: Insurgency, why?: string): News | null {
  const n = st.nations[code], c = sc.countries[code];
  if (!n || !c) return null;
  const level = ins?.level ?? 80;
  const own = sc.regions.map((_, i) => i).filter((i) => ownerOf(sc, st, i) === code && !st.war.ctl[i]);
  if (own.length < 2) return null;
  const cap = c.capitalLonLat || sc.regions[own[0]].label;
  const dist = (i: number) => { const l = sc.regions[i].label; return Math.hypot((l[0] - cap[0]) * Math.cos((cap[1] * Math.PI) / 180), l[1] - cap[1]); };
  const score = (i: number) => dist(i) * (1 + (st.reg.unrest[i] || 0) / 50);
  own.sort((a, b) => score(b) - score(a));
  // Rebels hold 15–40% of the people, more the stronger the insurgency.
  const share = 0.15 + Math.max(0, Math.min(25, level - CIVIL_WAR_AT)) / 100;
  const pick: number[] = [];
  let pop = 0;
  for (const i of own) {
    if (pick.length >= own.length - 1) break;
    pick.push(i); pop += regionValue(sc, st, i).pop;
    if (pop >= n.population * share) break;
  }
  if (!pick.length) return null;
  const rebels = ((st.reg as St['reg']).rebels ||= {});
  const id = 'R' + (Object.keys(rebels).length + 1);
  const m: Movement = { id, name: `${c.name} rebels`, country: code, status: 'rebels', autonomy: false, note: `Armed opposition that took up arms against the government of ${c.name} in ${st.date.slice(0, 7)} (game).`, source: '', referendums: [], regions: pick.map((i) => sc.regions[i].id) };
  const reg = st.reg as RegState & { custom?: Movement[] };
  (reg.custom ||= []).push(m); sc.movements.push(m);
  for (const i of pick) { transferRegion(sc, st, i, '@' + id); delete st.reg.unrest[i]; }
  reg.independent[id] = { since: st.date, how: 'declared' };
  const s = createState(sc, st as never, m, 'declared');
  if (!s) return null;
  const rc = s.code, rn = st.nations[rc];
  s.recognisedBy = [];
  s.country.status = 'unrecognised';
  s.country.headOfState = s.country.headOfGovernment = { name: 'Rebel command', since: st.date, parties: [] };
  if (st.pol[rc]) { st.pol[rc].head = st.pol[rc].state = { name: 'Rebel command', party: null, since: st.date, game: true }; st.pol[rc].upcoming = []; st.pol[rc].regime = 'authoritarian'; }
  // Rebel forces (MODEL): a fifth to a third of the army's strength, lightly armed.
  const frac = 0.2 + Math.max(0, Math.min(25, level - CIVIL_WAR_AT)) / 200;
  const total = rn.active + n.active;
  rn.active = Math.round(total * frac); n.active = total - rn.active; rn.targetActive = rn.active;
  for (const k of Object.keys(rn.forces) as (keyof typeof rn.forces)[]) { const v = (rn.forces[k] || 0) + (n.forces[k] || 0); rn.forces[k] = v * 0.1; n.forces[k] = v * 0.9; }
  rn.stability = 40; n.stability = Math.max(5, n.stability - 10);
  const { war } = declareWar(sc, st, rc, code, { civil: code });
  rebels[rc] = { gov: code, war: war.id };
  if (ins) { ins.level = Math.max(30, ins.level - 30); ins.name = `${c.name} civil war`; }
  const list = pick.slice(0, 3).map((i) => sc.regions[i].name).join(', ') + (pick.length > 3 ? ` and ${pick.length - 3} more` : '');
  return { text: `Civil war in ${c.name}${why ? ' ' + why : ''}: rebels seize ${list} and fight the government.`, tone: 'bad', involves: [code, rc], major: true };
}

/** What happens to a country when its civil war is over. */
function civilWarEnds(sc: Scenario, st: St): News[] {
  const news: News[] = [];
  const rebels = (st.reg as St['reg']).rebels || {};
  for (const [rc, r] of Object.entries(rebels)) {
    if (r.done) continue;
    const w = st.war.wars.find((x) => x.id === r.war) as War | undefined;
    if (!w || !w.ended) continue;
    r.done = true;
    const gov = r.gov, gn = name(sc, gov);
    const insG = insurgencies(st)[gov];
    if (insG) insG.lastCivil = st.months;
    const govLost = (w.outcome || '').startsWith(`${gn} capitulated`);
    const rebelsLost = (w.outcome || '').startsWith(`${name(sc, rc)} capitulated`) || (!st.nations[rc] || !sc.regions.some((_, i) => ownerOf(sc, st, i) === rc));
    if (!govLost && !rebelsLost) {
      news.push({ text: `${gn}: the civil war freezes. The rebels keep their own administration in the regions they hold.`, involves: [gov, rc], major: true });
      continue;
    }
    // Either way the country is reunited: every region the rebels hold returns to it.
    sc.regions.forEach((_, i) => { if (ownerOf(sc, st, i) === rc) transferRegion(sc, st, i, gov); const c = st.war.ctl[i]; if (c?.by === rc) delete st.war.ctl[i]; });
    const rn = st.nations[rc], n = st.nations[gov];
    if (rn && n) { n.active += rn.active * 0.5; for (const k of Object.keys(rn.forces) as (keyof typeof rn.forces)[]) n.forces[k] = (n.forces[k] || 0) + (rn.forces[k] || 0) * 0.5; }
    delete st.nations[rc];
    delete statesOf(st)[rc];
    const ins = insurgencies(st)[gov];
    if (govLost && n) {
      // The rebels take power (MODEL): a new authoritarian government, stability low.
      const p = st.pol[gov];
      if (p) {
        const old = p.head.name;
        p.head = p.state = { name: 'Rebel leadership', party: null, since: st.date, game: true };
        for (const x of p.parties) x.gov = false;
        p.regime = 'authoritarian'; p.junta = st.months + 36;
        p.history.unshift({ date: st.date, text: `Rebels take the capital after the civil war; ${old}'s government falls.` });
      }
      n.stability = 25; n.approval = 40;
      if (ins) { ins.level = 35; ins.name = `Insurgency in ${gn}`; }
      for (const c of Object.keys(st.nations)) if (c !== gov && st.pol[c]?.regime === 'full democracy') shiftRelation(st, c, gov, -6);
      news.push({ text: `${gn}: the rebels win the civil war and take power. ${gov === st.player ? 'Your government has fallen; you now lead the new regime.' : ''}`.trim(), tone: 'bad', involves: [gov], major: true });
    } else {
      if (n) n.stability = Math.min(n.stability + 10, 60);
      if (ins) { ins.level = 25; ins.name = `Insurgency in ${gn}`; }
      news.push({ text: `${gn}: the government wins the civil war and retakes the rebel-held regions.`, tone: gov === st.player ? 'good' : undefined, involves: [gov], major: true });
    }
  }
  return news;
}

/** Player actions against an insurgency at home (MODEL, deterministic). */
export function insurgencyAction(sc: Scenario, st: St, kind: 'offensive' | 'talks'): { ok: boolean; text: string; tone?: 'good' | 'bad' } {
  const me = st.player, n = st.nations[me], ins = insurgencies(st)[me];
  if (!ins) return { ok: false, text: 'There is no insurgency in your country.' };
  if ((ins.cd || 0) > st.months) return { ok: false, text: `Your last measure is still under way (${ins.cd! - st.months} months).` };
  if (kind === 'offensive') {
    // Costs 0.3% of GDP; strikes the armed groups hard but civilian losses feed resentment.
    const cost = n.gdp * 0.003;
    n.debt += cost;
    const hit = Math.min(ins.level, 12 * Math.min(1.5, (n.active / Math.max(1, n.population * 1000)) / 3 + 0.5));
    ins.level = Math.max(0, ins.level - hit);
    if (ins.floor) ins.floor = Math.max(0, ins.floor - hit * 0.5);
    n.approval -= 2; ins.cd = st.months + 6;
    return { ok: true, text: `Security forces launch an offensive (${(cost).toFixed(1)} bn). Insurgency −${hit.toFixed(0)}; approval −2.`, tone: 'good' };
  }
  // Talks work only from a position of some stability and with a broadly accepted government.
  if (n.stability < 25) return { ok: false, text: `The armed groups see no reason to talk while the state is this weak (stability ${Math.round(n.stability)}, needs 25).` };
  const cut = 6 + (n.stability - 25) * 0.15;
  ins.level = Math.max(0, ins.level - cut);
  if (ins.floor) ins.floor = Math.max(0, ins.floor - cut);
  n.stability += 2; ins.cd = st.months + 12;
  return { ok: true, text: `Peace talks open with armed groups. Insurgency −${cut.toFixed(0)}, stability +2.`, tone: 'good' };
}
