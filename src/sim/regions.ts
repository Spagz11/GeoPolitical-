// Regions: unrest, autonomy, independence referendums, secession and resistance to annexation.
//
// Starting facts: each region's population and share of national output (regions.json, from
// Wikidata and Wikipedia's regional GDP tables) and the major self-determination movements on
// 1 Oct 2026 with their status and past referendums (movements.json). How unrest builds, when
// referendums are called, how people vote and when regions break away are the game's model.
import type { Scenario, Movement } from '../data';
import type { GameState } from './model';
import { relation, shiftRelation, type DiploState } from './diplomacy';
import { ownerOf, transferRegion, regionValue, landPower, type WarState } from './war';
import type { PolMap } from './politics';

export interface Referendum { movement: string; date: string; held?: boolean; yes?: number; blocked?: boolean }
export interface RegState {
  /** Unrest 0–100 by region index (only regions with a movement, annexed or occupied). */
  unrest: Record<number, number>;
  /** Consecutive months a movement (by id) or an annexed region (by index) has stayed past its threshold. */
  high: Record<string, number>;
  /** Movements granted autonomy in the game (month index). */
  granted: Record<string, number>;
  /** Temporary effects by region index: investment lowers unrest, crackdowns cause a backlash. */
  invest: Record<number, number>;
  backlash: Record<number, number>;
  referendums: Referendum[];
  /** Movements whose regions broke away (game). */
  independent: Record<string, { since: string; yes?: number; how: 'referendum' | 'declared' }>;
  /** Output lost to unrest, by country (fraction, applied as a level). */
  drag: Record<string, number>;
}
type St = GameState & { diplo: DiploState; war: WarState; pol: PolMap; reg: RegState };

const NEW_STATE = '@';
export const isBreakaway = (code: string) => code.startsWith(NEW_STATE);
export const breakawayId = (code: string) => code.slice(NEW_STATE.length);

// ---- Lookups -------------------------------------------------------------------------------------
let cacheFor: Scenario | null = null;
let regionIndex = new Map<string, number>();
let movementOfRegion = new Map<number, Movement>();
function index(sc: Scenario) {
  if (cacheFor === sc) return;
  cacheFor = sc;
  regionIndex = new Map(sc.regions.map((r, i) => [r.id, i]));
  movementOfRegion = new Map();
  for (const m of sc.movements) for (const id of m.regions) { const i = regionIndex.get(id); if (i !== undefined) movementOfRegion.set(i, m); }
}
export function movementOf(sc: Scenario, i: number) { index(sc); return movementOfRegion.get(i) || null; }
export function movementRegions(sc: Scenario, m: Movement) { index(sc); return m.regions.map((id) => regionIndex.get(id)!).filter((i) => i !== undefined); }
export const movementById = (sc: Scenario, id: string) => sc.movements.find((m) => m.id === id) || null;

/**
 * Starting strength of a movement (MODEL), from its real situation: armed insurgency or de facto
 * self-rule count most; a recent referendum adds or subtracts by how close it came.
 */
export function movementBase(m: Movement) {
  const base: Record<string, number> = { insurgency: 55, 'de facto self-rule': 50, suppressed: 35, 'peace process': 30, autonomous: 25, devolved: 25, movement: 25 };
  let b = base[m.status] ?? 25;
  const fair = m.referendums.filter((r) => !r.note).sort((a, b2) => b2.year - a.year)[0];
  if (fair && fair.year >= 2010) b += (fair.yes - 40) * 0.5;
  return Math.max(5, Math.min(85, b));
}

export function initRegions(sc: Scenario, st: GameState & { war: WarState }): RegState {
  const reg: RegState = { unrest: {}, high: {}, granted: {}, invest: {}, backlash: {}, referendums: [], independent: {}, drag: {} };
  for (const m of sc.movements) for (const i of movementRegions(sc, m)) reg.unrest[i] = Math.round(movementBase(m) - (m.autonomy ? 5 : 0));
  // Occupied regions at the start resist the occupier.
  for (const k of Object.keys(st.war.ctl)) reg.unrest[+k] = Math.max(reg.unrest[+k] || 0, 55);
  return reg;
}

// ---- Monthly step ----------------------------------------------------------------------------------
export interface RegNews { text: string; tone?: 'good' | 'bad'; involves: string[]; major: boolean }
const competitive = (st: St, c: string) => { const p = st.pol[c]; return !!p && !p.junta && (p.regime === 'full democracy' || p.regime === 'flawed democracy'); };
const addMonths = (d: string, m: number) => { const [y, mo] = d.split('-').map(Number); const t = y * 12 + mo - 1 + m; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };

/** Who would let a referendum go ahead (MODEL): democracies where a vote has a precedent or the law provides for one. */
function allowsReferendum(sc: Scenario, st: St, m: Movement) {
  if (!competitive(st, m.country)) return false;
  return m.referendums.length > 0 || m.id === 'GRL' || st.pol[m.country]?.regime === 'full democracy' && m.id !== 'CAT' && m.id !== 'BAS';
}
export function yesShare(sc: Scenario, st: St, m: Movement) {
  const rs = movementRegions(sc, m).filter((i) => ownerOf(sc, st, i) === m.country);
  const u = rs.reduce((s, i) => s + (st.reg.unrest[i] || 0), 0) / Math.max(1, rs.length);
  const fair = m.referendums.filter((r) => !r.note).sort((a, b) => b.year - a.year)[0];
  return Math.max(5, Math.min(95, 15 + u * 0.5 + (fair ? (fair.yes - 50) * 0.2 : 0)));
}
export function movementUnrest(sc: Scenario, st: St, m: Movement) {
  const rs = movementRegions(sc, m).filter((i) => ownerOf(sc, st, i) === m.country);
  return rs.length ? rs.reduce((s, i) => s + (st.reg.unrest[i] || 0), 0) / rs.length : 0;
}

export function regionsMonth(sc: Scenario, st: St): RegNews[] {
  index(sc);
  const news: RegNews[] = [];
  const R = st.reg;
  const name = (c: string) => { const x = sc.countries[c]?.name || c; return /^(United|Netherlands|Philippines|Democratic|Central African|Czech|Dominican|Bahamas|Gambia|Maldives|Solomon|Marshall)/.test(x) ? 'the ' + x : x; };
  // Regions that matter this month: movements, annexed and occupied land.
  const track = new Set<number>(Object.keys(R.unrest).map(Number));
  for (const k of Object.keys(st.war.owner || {})) track.add(+k);
  for (const k of Object.keys(st.war.ctl)) track.add(+k);
  const dragNew: Record<string, number> = {};
  const stab: Record<string, number> = {};
  for (const i of track) {
    const r = sc.regions[i], owner = ownerOf(sc, st, i);
    if (isBreakaway(owner)) { delete R.unrest[i]; continue; }
    const n = st.nations[owner];
    if (!n) continue;
    const m = movementOf(sc, i);
    const p = st.pol[owner];
    const discontent = Math.max(0, 45 - n.approval) * 0.6 + Math.max(0, (p?.protest || 0) - 40) * 0.2;
    const occ = st.war.ctl[i];
    let target: number;
    if (owner !== r.country) target = 65 + (relation(sc, st, owner, r.country) < -50 ? 10 : 0); // annexed: foreign rule
    else if (occ && occ.by !== owner) target = 55; // occupied part
    else if (m) target = movementBase(m) - (m.autonomy ? 5 : 0) - (R.granted[m.id] ? 15 : 0) + discontent;
    else target = 0;
    target += (R.backlash[i] || 0) - (R.invest[i] || 0);
    if (p && !competitive(st, owner)) target *= 0.85; // repression keeps unrest below the surface
    const u = (R.unrest[i] ?? 0) + (Math.max(0, Math.min(100, target)) - (R.unrest[i] ?? 0)) * 0.1;
    if (u < 1 && !m) { delete R.unrest[i]; continue; }
    R.unrest[i] = Math.round(u * 10) / 10;
    if (R.invest[i]) { R.invest[i] *= 0.95; if (R.invest[i] < 0.5) delete R.invest[i]; }
    if (R.backlash[i]) { R.backlash[i] *= 0.95; if (R.backlash[i] < 0.5) delete R.backlash[i]; }
    // Costs of unrest (MODEL): lost output above 60, lost stability above 50.
    const v = regionValue(sc, st, i);
    dragNew[owner] = (dragNew[owner] || 0) + (v.gdp / Math.max(1, n.gdp)) * Math.max(0, u - 60) / 100 * 0.4;
    stab[owner] = (stab[owner] || 0) + (v.pop / Math.max(0.1, n.population)) * Math.max(0, u - 50) * 0.03;

    // Annexed land rises up after three years of high unrest and returns to its country, if the
    // occupier is unstable or weaker than that country's army (MODEL).
    if (owner !== r.country && st.nations[r.country]) {
      const key = 'r' + i;
      R.high[key] = u >= 70 ? (R.high[key] || 0) + 1 : 0;
      if (R.high[key] >= 36 && (n.stability < 35 || landPower(n) < landPower(st.nations[r.country]))) {
        transferRegion(sc, st, i, r.country);
        delete R.high[key]; R.unrest[i] = 30;
        news.push({ text: `Uprising in ${r.name}: ${name(owner)} loses control and the region returns to ${name(r.country)}.`, tone: 'bad', involves: [owner, r.country], major: true });
      }
    }
  }
  for (const [c, n] of Object.entries(st.nations)) {
    const before = R.drag[c] || 0, now = Math.min(0.3, dragNew[c] || 0);
    if (before || now) { n.gdp *= (1 - now) / (1 - before); if (now) R.drag[c] = now; else delete R.drag[c]; }
    if (stab[c]) n.stability = Math.max(0, n.stability - Math.min(3, stab[c]));
  }

  // Movements: referendums in democracies, declarations of independence where the state is weak.
  const month = st.date.slice(0, 7);
  for (const m of sc.movements) {
    if (R.independent[m.id]) continue;
    const owner = m.country, n = st.nations[owner];
    if (!n) continue;
    const u = movementUnrest(sc, st, m);
    const pending = R.referendums.find((x) => x.movement === m.id && !x.held && !x.blocked);
    if (pending) {
      if (pending.date <= month) {
        pending.held = true;
        pending.yes = Math.round(yesShare(sc, st, m) * 10) / 10;
        if (pending.yes > 50) {
          secede(sc, st, m, 'referendum', pending.yes);
          news.push({ text: `${m.name} votes for independence (${pending.yes}% yes) and breaks away from ${name(owner)}.`, tone: owner === st.player ? 'bad' : undefined, involves: [owner], major: true });
        } else {
          for (const i of movementRegions(sc, m)) R.unrest[i] = Math.max(0, (R.unrest[i] || 0) - 15);
          news.push({ text: `${m.name} votes to stay in ${name(owner)} (${pending.yes}% for independence).`, involves: [owner], major: n.gdp > 300 || owner === st.player });
        }
      }
      continue;
    }
    const key = 'm' + m.id;
    const lastVote = Math.max(0, ...m.referendums.map((x) => x.year), ...R.referendums.filter((x) => x.movement === m.id && x.held).map((x) => +x.date.slice(0, 4)));
    if (competitive(st, owner)) {
      R.high[key] = u >= 65 ? (R.high[key] || 0) + 1 : 0;
      if (R.high[key] >= 12 && +month.slice(0, 4) - lastVote >= 10) {
        R.high[key] = 0;
        const date = addMonths(st.date, 6);
        if (owner === st.player || allowsReferendum(sc, st, m)) {
          R.referendums.push({ movement: m.id, date });
          news.push({ text: `${m.name} will hold an independence referendum in ${date}.${owner === st.player ? ' You can try to win voters back, or block the vote, from the region\'s card.' : ''}`, involves: [owner], major: true });
        } else {
          R.referendums.push({ movement: m.id, date: month, blocked: true });
          for (const i of movementRegions(sc, m)) R.backlash[i] = (R.backlash[i] || 0) + 10;
          news.push({ text: `${name(owner)} refuses ${m.name}'s demand for an independence referendum; tensions rise.`, tone: 'bad', involves: [owner], major: n.gdp > 300 });
        }
      }
    } else {
      // Where votes are not allowed: a weak state can lose the region to a declaration of independence.
      R.high[key] = u >= 80 ? (R.high[key] || 0) + 1 : 0;
      if (R.high[key] >= 18 && n.stability < 25) {
        secede(sc, st, m, 'declared');
        news.push({ text: `${m.name} declares independence from ${name(owner)}, whose government has lost control there.`, tone: 'bad', involves: [owner], major: true });
      } else if (R.high[key] === 6) news.push({ text: `Insurgency spreads in ${m.name} (${name(owner)}).`, tone: 'bad', involves: [owner], major: n.gdp > 300 || owner === st.player });
    }
  }
  return news;
}

function secede(sc: Scenario, st: St, m: Movement, how: 'referendum' | 'declared', yes?: number) {
  for (const i of movementRegions(sc, m)) if (ownerOf(sc, st, i) === m.country) { transferRegion(sc, st, i, NEW_STATE + m.id); delete st.reg.unrest[i]; }
  st.reg.independent[m.id] = { since: st.date, yes, how };
  const n = st.nations[m.country];
  if (n) { n.stability = Math.max(0, n.stability - 10); if (st.pol[m.country]) n.approval = Math.max(2, n.approval - 6); }
}

// ---- Player actions ---------------------------------------------------------------------------------
export type RegionAction = 'invest' | 'autonomy' | 'crackdown' | 'block' | 'allow';
export function investCost(sc: Scenario, st: St, i: number) {
  return Math.max(0.05, regionValue(sc, st, i).gdp * 0.02); // MODEL: 2% of the region's output
}
export function regionAction(sc: Scenario, st: St, i: number, action: RegionAction): { ok: boolean; text: string; tone?: 'good' | 'bad' } {
  const me = st.player, r = sc.regions[i], R = st.reg;
  if (ownerOf(sc, st, i) !== me) return { ok: false, text: `${r.name} is not yours.` };
  const m = movementOf(sc, i);
  const n = st.nations[me];
  const targets = m ? movementRegions(sc, m).filter((k) => ownerOf(sc, st, k) === me) : [i];
  switch (action) {
    case 'invest': {
      const cost = targets.reduce((s, k) => s + investCost(sc, st, k), 0);
      n.debt += cost;
      for (const k of targets) R.invest[k] = (R.invest[k] || 0) + 12;
      return { ok: true, text: `You announced a $${cost >= 1 ? cost.toFixed(1) + ' billion' : Math.round(cost * 1000) + ' million'} investment programme for ${m ? m.name : r.name}. Unrest should ease over the coming months.`, tone: 'good' };
    }
    case 'autonomy': {
      if (!m) return { ok: false, text: 'There is no self-government movement here.' };
      if (R.granted[m.id]) return { ok: false, text: `${m.name} already has the extra autonomy you granted.` };
      R.granted[m.id] = st.months;
      n.approval = Math.max(2, n.approval - 2); // MODEL: unpopular with some voters elsewhere
      return { ok: true, text: `You granted ${m.name} wider self-government. Support for independence should fall.`, tone: 'good' };
    }
    case 'crackdown': {
      for (const k of targets) { R.unrest[k] = Math.max(0, (R.unrest[k] || 0) - 20); R.backlash[k] = (R.backlash[k] || 0) + 15; }
      // Democracies abroad object (MODEL).
      for (const [c, p] of Object.entries(st.pol)) if (c !== me && p.regime === 'full democracy') shiftRelation(st, me, c, -2);
      if (competitive(st, me)) n.approval = Math.max(2, n.approval - 1);
      return { ok: true, text: `Security forces crack down in ${m ? m.name : r.name}. Protests are suppressed for now, but resentment grows.`, tone: 'bad' };
    }
    case 'block': {
      const ref = m && R.referendums.find((x) => x.movement === m.id && !x.held && !x.blocked);
      if (!ref || !m) return { ok: false, text: 'No referendum is scheduled.' };
      ref.blocked = true;
      for (const k of targets) R.backlash[k] = (R.backlash[k] || 0) + 20;
      for (const [c, p] of Object.entries(st.pol)) if (c !== me && p.regime === 'full democracy') shiftRelation(st, me, c, -3);
      return { ok: true, text: `You blocked ${m.name}'s independence referendum. Anger in the region grows.`, tone: 'bad' };
    }
    case 'allow':
      return { ok: true, text: 'The referendum goes ahead as scheduled.' };
  }
}
