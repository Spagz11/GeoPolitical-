// Wars: fronts that move region by region, air and naval campaigns, casualties, equipment losses,
// war-weariness, alliances joining in, and peace.
//
// Starting facts: the wars in progress on 1 Oct 2026 and the area each side held (DeepStateMap
// for Ukraine, see regions.json). Everything that happens in a war after that is the game's model
// (MODEL): combat strength formulas, how fast fronts move, casualty rates and when sides give up.
import type { Scenario } from '../data';
import type { GameState, Nation } from './model';
import { relation, membersOf, type DiploState } from './diplomacy';

export interface War {
  id: number;
  name: string;
  attackers: string[];
  defenders: string[];
  start: string;
  origin: 'data' | 'game';
  casualties: Record<string, number>; // killed and wounded, thousands
  exhaustion: Record<string, number>; // 0–100
  ended?: string;
  outcome?: string;
  /** Regions that changed hands when the war ended (region index → new owner). */
  ceded?: Record<number, string>;
  /** A border war: clashes and strikes along the border, no advance; ends by `until` (months index) unless it escalates. */
  limited?: boolean;
  until?: number;
  /** A civil war: the government (defender) against rebels who hold part of the country. */
  civil?: string;
}
export interface RegionControl { by: string; share: number }
export interface WarState {
  wars: War[];
  nextId: number;
  /** Who holds each region where it differs from the recognised country, by region index. */
  ctl: Record<number, RegionControl>;
  /** Month index until which a ceasefire holds between two countries, keyed 'A|B'. */
  truces: Record<string, number>;
  /** Regions annexed in peace settlements: region index → owner (when not the recognised country). */
  owner: Record<number, string>;
  /** Public territorial claims: a country staking claim to a province another country owns. */
  claims: Claim[];
  /** Tension from country A towards B, keyed 'A>B' (0–100, game model); war at 100. */
  tension?: Record<string, number>;
  /** Real territorial claims of 1 Oct 2026 have been added to `claims`. */
  disputesSeeded?: boolean;
  /** Output ($bn) and population (millions) a region carried when it changed hands. */
  val?: Record<number, { gdp: number; pop: number }>;
}
export interface Claim { by: string; region: number; since: string }
type St = GameState & { diplo: DiploState; war: WarState };

const regionsOf = new Map<string, number[]>();
/** Regions of `code`'s recognised territory. */
function recognisedRegions(sc: Scenario, code: string) {
  if (!regionsOf.size) sc.regions.forEach((r, i) => { const a = regionsOf.get(r.country) || []; a.push(i); regionsOf.set(r.country, a); });
  return regionsOf.get(code) || [];
}
/** Who owns region i now: its recognised country unless a peace settlement moved it. */
export const ownerOf = (sc: Scenario, st: St, i: number) => st.war.owner?.[i] ?? sc.regions[i].country;
/** Regions `code` owns now (recognised territory minus land ceded, plus land gained). */
function countryRegions(sc: Scenario, st: St, code: string) {
  const own = recognisedRegions(sc, code).filter((i) => ownerOf(sc, st, i) === code);
  for (const [k, v] of Object.entries(st.war.owner || {})) if (v === code && sc.regions[+k].country !== code) own.push(+k);
  return own;
}
const heldBy = (sc: Scenario, st: St, i: number) => { const c = st.war.ctl[i]; return c && c.share >= 0.5 ? c.by : ownerOf(sc, st, i); };

// ---- Strength (MODEL) ----------------------------------------------------------------------------
export function landPower(n: Nation) {
  const f = n.forces;
  return (n.active / 1000) * (0.5 + n.readiness / 200) + (f.tanks || 0) * 0.08 + (f.helicopters || 0) * 0.15 + (f.aircraft || 0) * 0.2;
}
export function airNavalPower(n: Nation) {
  const f = n.forces;
  return (f.aircraft || 0) + (f.helicopters || 0) * 0.2 + (f.carriers || 0) * 60 + (f.cruisers || 0) * 8 + (f.destroyers || 0) * 6
    + (f.frigates || 0) * 4 + (f.corvettes || 0) * 1.5 + (f.nuclearSubs || 0) * 8 + (f.subs || 0) * 3 + (f.amphibious || 0) * 2;
}

export function initWars(sc: Scenario): WarState {
  const ctl: Record<number, RegionControl> = {};
  sc.regions.forEach((r, i) => { if (r.occupied) ctl[i] = { ...r.occupied }; });
  const wars: War[] = [];
  for (const h of sc.diplomacy.hostilities.filter((x) => x.level === 'war')) {
    const w = wars.find((x) => x.defenders.includes(h.b) || x.attackers.includes(h.a));
    if (w) { if (!w.attackers.includes(h.a)) w.attackers.push(h.a); if (!w.defenders.includes(h.b)) w.defenders.push(h.b); continue; }
    wars.push({ id: wars.length + 1, name: '', attackers: [h.a], defenders: [h.b], start: 'before 1 Oct 2026', origin: 'data', casualties: {}, exhaustion: {} });
  }
  for (const w of wars) {
    w.name = warName(sc, w);
    for (const c of [...w.attackers, ...w.defenders]) w.exhaustion[c] = 35; // MODEL: wars already years or months old
  }
  // MODEL: open hostility on 1 Oct 2026 (sourced in diplomacy-2026-10.json) starts as tension of 40 both ways.
  const tension: Record<string, number> = {};
  for (const h of sc.diplomacy.hostilities.filter((x) => x.level === 'hostile')) { tension[`${h.a}>${h.b}`] = 40; tension[`${h.b}>${h.a}`] = 40; }
  const ws: WarState = { wars, nextId: wars.length + 1, ctl, truces: {}, owner: {}, claims: [], tension };
  seedDisputes(sc, ws);
  return ws;
}
function warName(sc: Scenario, w: War) {
  const n = (c: string) => sc.countries[c]?.name || c;
  if (w.civil) return `${n(w.civil)} civil war${w.limited ? ' (flare-up)' : ''}`;
  if (w.limited) return `${n(w.attackers[0])}–${n(w.defenders[0])} border war`;
  return `${w.attackers.map(n).join(' & ')} – ${w.defenders.map(n).join(' & ')} war`;
}
const monthsSince = (from: string, to: string) => { const a = from.match(/(\d{4})-(\d{2})/), b = to.match(/(\d{4})-(\d{2})/); return a && b ? (+b[1] - +a[1]) * 12 + (+b[2] - +a[2]) : 0; };
export const activeWars = (st: St) => st.war.wars.filter((w) => !w.ended);
export const warsOf = (st: St, c: string) => activeWars(st).filter((w) => w.attackers.includes(c) || w.defenders.includes(c));
export const atWar = (st: St, a: string, b: string) => activeWars(st).some((w) => (w.attackers.includes(a) && w.defenders.includes(b)) || (w.attackers.includes(b) && w.defenders.includes(a)));
export const enemiesOf = (st: St, c: string) => { const s = new Set<string>(); for (const w of warsOf(st, c)) for (const e of w.attackers.includes(c) ? w.defenders : w.attackers) s.add(e); return [...s]; };

/** Regions of `y` on the front with `x` (partly held by x, or bordering territory x holds). */
function frontier(sc: Scenario, st: St, x: string, y: string) {
  const out: number[] = [];
  for (const i of countryRegions(sc, st, y)) {
    const c = st.war.ctl[i];
    if (c && c.by === x && c.share > 0 && c.share < 1) { out.push(i); continue; }
    if (heldBy(sc, st, i) === y && sc.regions[i].neighbors.some((j) => heldBy(sc, st, j) === x)) out.push(i);
  }
  return out;
}
/** Gap between two regions' bounding boxes, km (0 if they overlap). */
function gapKm(a: [number, number, number, number], b: [number, number, number, number]) {
  const lat = ((a[1] + a[3] + b[1] + b[3]) / 4) * Math.PI / 180;
  const dx = Math.max(0, a[0] - b[2], b[0] - a[2]) * 111.32 * Math.cos(lat);
  const dy = Math.max(0, a[1] - b[3], b[1] - a[3]) * 110.57;
  return Math.hypot(dx, dy);
}
/** MODEL: how far an amphibious landing can reach across water, km. */
const SEA_REACH_KM = 120;
/** x controls the sea: clearly stronger in the air and at sea than y (MODEL: 1.2 times). */
export const seaControl = (st: St, x: string, y: string) => !!st.nations[x] && !!st.nations[y] && airNavalPower(st.nations[x]) >= airNavalPower(st.nations[y]) * 1.2;
/**
 * Regions of y that x can reach only across water (islands, the far side of a strait): within
 * SEA_REACH_KM of land x holds, if x controls the sea (MODEL).
 */
function seaFrontier(sc: Scenario, st: St, x: string, y: string, land: number[]) {
  if (!seaControl(st, x, y)) return [];
  const mine: number[] = [];
  sc.regions.forEach((_, j) => { if (heldBy(sc, st, j) === x) mine.push(j); });
  const out: number[] = [];
  for (const i of countryRegions(sc, st, y)) {
    if (land.includes(i) || heldBy(sc, st, i) !== y) continue;
    const b = sc.regions[i].bbox;
    if (mine.some((j) => gapKm(b, sc.regions[j].bbox) <= SEA_REACH_KM)) out.push(i);
  }
  return out;
}
export const hasLandFront = (sc: Scenario, st: St, x: string, y: string) => {
  const fx = frontier(sc, st, x, y), fy = frontier(sc, st, y, x);
  return fx.length > 0 || fy.length > 0 || seaFrontier(sc, st, x, y, fx).length > 0 || seaFrontier(sc, st, y, x, fy).length > 0;
};

/** Area of `y`'s recognised territory held or annexed by others, km², and the share of its area. */
/** A country's own land: its recognised regions, or for a new state, the regions it holds. */
function homeRegions(sc: Scenario, st: St, y: string) {
  const r = recognisedRegions(sc, y);
  return r.length ? r : sc.regions.map((_, i) => i).filter((i) => ownerOf(sc, st, i) === y);
}
export function occupiedArea(sc: Scenario, st: St, y: string) {
  let a = 0, tot = 0;
  for (const i of homeRegions(sc, st, y)) {
    const ar = sc.regions[i].areaKm2, c = st.war.ctl[i], o = ownerOf(sc, st, i);
    tot += ar;
    if (o !== y) a += ar * (c && c.by === y ? 1 - c.share : 1);
    else if (c && c.by !== y) a += c.share * ar;
  }
  return { km2: a, share: tot ? a / tot : 0 };
}
/** Share of `y`'s people living in its land held by others (by region population shares). */
export function occupiedPopShare(sc: Scenario, st: St, y: string) {
  let a = 0, tot = 0;
  for (const i of homeRegions(sc, st, y)) {
    const p = sc.regions[i].popShare || 0, c = st.war.ctl[i], o = ownerOf(sc, st, i);
    tot += p;
    if (o !== y) a += p * (c && c.by === y ? 1 - c.share : 1);
    else if (c && c.by !== y) a += p * c.share;
  }
  return tot ? a / tot : 0;
}
/** Land `x` gained from others in peace settlements, km². */
export function annexedArea(sc: Scenario, st: St, x: string) {
  let a = 0;
  for (const [k, v] of Object.entries(st.war.owner || {})) if (v === x && sc.regions[+k].country !== x) a += sc.regions[+k].areaKm2;
  return a;
}

// ---- Declaring war and peace -----------------------------------------------------------------------
export function declareWar(sc: Scenario, st: St, attacker: string, target: string, opts: { limited?: number; civil?: string } = {}): { war: War; joined: string[] } {
  const existing = activeWars(st).find((w) => (w.attackers.includes(attacker) && w.defenders.includes(target)) || (w.attackers.includes(target) && w.defenders.includes(attacker)));
  if (existing) {
    // A border war that escalates becomes a full war.
    if (existing.limited && !opts.limited) { existing.limited = false; delete existing.until; existing.name = warName(sc, existing); }
    else return { war: existing, joined: [] };
  }
  const w: War = existing || { id: st.war.nextId++, name: '', attackers: [attacker], defenders: [target], start: st.date, origin: 'game', casualties: {}, exhaustion: { [attacker]: 0, [target]: 0 } };
  if (opts.limited) { w.limited = true; w.until = st.months + opts.limited; }
  if (opts.civil) w.civil = opts.civil;
  const joined: string[] = [];
  if (opts.limited || opts.civil) { w.name = warName(sc, w); st.war.wars.push(w); return { war: w, joined }; }
  // Defensive commitments (MODEL): mutual-defence alliances and treaties bring in the target's allies.
  for (const o of sc.diplomacy.organisations.filter((x) => x.kind === 'defence' && ['NATO', 'CSTO', 'AES'].includes(x.id))) {
    const m = membersOf(st, o.id);
    if (m.includes(target) && !m.includes(attacker)) for (const a of m) if (a !== target && st.nations[a] && !w.defenders.includes(a)) { w.defenders.push(a); joined.push(a); }
  }
  for (const t of sc.diplomacy.treaties.filter((x) => x.weight >= 20)) {
    const ally = t.a === target ? t.b : t.b === target ? t.a : null;
    // A treaty ally comes in if it is on good terms with the target and not with the attacker (MODEL).
    if (ally && ally !== attacker && st.nations[ally] && !w.defenders.includes(ally) && relation(sc, st, ally, target) >= 30 && relation(sc, st, ally, attacker) < 20) { w.defenders.push(ally); joined.push(ally); }
  }
  for (const c of w.defenders) w.exhaustion[c] ??= 0;
  w.name = warName(sc, w);
  if (!existing) st.war.wars.push(w);
  return { war: w, joined };
}

/**
 * MODEL: the war-weariness at which `c` accepts peace on the current lines. A side accepts once it
 * is clearly more worn out than its enemy (30 points above 60% of the enemy's weariness), or
 * anyway once it passes 70% and is not far fresher than the enemy.
 */
export function peaceThreshold(w: War, c: string) {
  const side = w.attackers.includes(c) ? w.attackers : w.defenders;
  const other = side === w.attackers ? w.defenders : w.attackers;
  const theirs = Math.max(0, ...other.map((o) => w.exhaustion[o] || 0));
  return Math.min(30 + theirs * 0.6, Math.max(70, 12 + theirs * 0.6));
}
/** Will `c` accept peace in war `w` now? Decided by war-weariness, not chance. */
export function acceptsPeace(sc: Scenario, st: St, w: War, c: string) {
  // An attacker that holds what it went to war for settles on the current lines.
  if (w.attackers.includes(c) && goalsMet(sc, st, w)) return true;
  return (w.exhaustion[c] || 0) >= peaceThreshold(w, c);
}
/** The attackers hold at least half of every province they claimed from the defenders (MODEL). */
export function goalsMet(sc: Scenario, st: St, w: War) {
  const goals = (st.war.claims || []).filter((c) => w.attackers.includes(c.by) && w.defenders.includes(ownerOf(sc, st, c.region)));
  if (!goals.length) return false;
  return goals.every((g) => { const c = st.war.ctl[g.region]; return c && w.attackers.includes(c.by) && c.share >= 0.5; });
}
/** War goals: the provinces the attackers claim from the defenders, and how much of them they hold. */
export function warGoals(sc: Scenario, st: St, w: War) {
  return (st.war.claims || []).filter((c) => w.attackers.includes(c.by) && w.defenders.includes(ownerOf(sc, st, c.region)))
    .map((g) => { const c = st.war.ctl[g.region]; return { region: g.region, held: c && w.attackers.includes(c.by) ? c.share : 0 }; });
}
export function makePeace(sc: Scenario, st: St, w: War, outcome: string) {
  w.ended = st.date;
  w.outcome = outcome;
  // MODEL: a ceasefire holds for at least three years between the parties (six months after a border war).
  for (const a of w.attackers) for (const d of w.defenders) st.war.truces[a < d ? `${a}|${d}` : `${d}|${a}`] = st.months + (w.limited ? 6 : 36);
  settle(sc, st, w);
  pruneClaims(sc, st);
  // Countries that lost recognised land keep claiming it (MODEL: as Ukraine does).
  for (const [k, to] of Object.entries(w.ceded || {})) {
    const home = sc.regions[+k].country;
    if (home !== to && st.nations[home] && !st.war.claims.some((c) => c.by === home && c.region === +k)) st.war.claims.push({ by: home, region: +k, since: st.date });
  }
  const moved = settlementText(sc, w);
  if (moved) w.outcome += ' ' + moved;
  return moved;
}
/** "Russia annexes Donetsk, Luhansk and 3 more provinces (95,000 km²)." */
export function settlementText(sc: Scenario, w: War) {
  const by = new Map<string, number[]>();
  for (const [k, v] of Object.entries(w.ceded || {})) by.set(v, [...(by.get(v) || []), +k]);
  return [...by].map(([c, rs]) => {
    rs.sort((a, b) => sc.regions[b].areaKm2 - sc.regions[a].areaKm2);
    const km2 = rs.reduce((s, i) => s + sc.regions[i].areaKm2, 0);
    const names = rs.slice(0, 3).map((i) => sc.regions[i].name).join(', ') + (rs.length > 3 ? ` and ${rs.length - 3} more` : '');
    return `The border moves: ${sc.countries[c]?.name || c} takes ${names} (${Math.round(km2).toLocaleString('en-US')} km²).`;
  }).join(' ');
}
/**
 * Peace on the current lines (MODEL): each province held mostly (half or more) by the other side
 * passes to it and the border moves; provinces held less than half go back to their owner.
 */
export function settle(sc: Scenario, st: St, w: War) {
  st.war.owner ||= {};
  w.ceded = {};
  const sideOf = (c: string) => (w.attackers.includes(c) ? 1 : w.defenders.includes(c) ? 2 : 0);
  for (const [k, c] of Object.entries(st.war.ctl)) {
    const i = +k, o = ownerOf(sc, st, i);
    const so = sideOf(o), sb = sideOf(c.by);
    if (!so || !sb || so === sb) continue;
    const claimed = (st.war.claims || []).some((x) => x.by === c.by && x.region === i);
    if (c.share >= (claimed ? 0.25 : 0.5)) {
      transferRegion(sc, st, i, c.by);
      w.ceded[i] = c.by;
    }
    delete st.war.ctl[i];
  }
}
// ---- Territorial claims ------------------------------------------------------------------------------
/** Add the real territorial claims of 1 Oct 2026 (data-overrides/disputes-2026-10.json). */
export function seedDisputes(sc: Scenario, ws: WarState) {
  if (ws.disputesSeeded) return;
  ws.claims ||= [];
  const idx = new Map(sc.regions.map((r, i) => [r.id, i]));
  for (const d of sc.disputes || []) for (const id of d.regions) {
    const i = idx.get(id);
    if (i !== undefined && !ws.claims.some((c) => c.by === d.by && c.region === i)) ws.claims.push({ by: d.by, region: i, since: 'before 2026-10' });
  }
  ws.disputesSeeded = true;
}
/** Claims by `by` (optionally only against provinces `owner` holds now). */
export function claimsBy(sc: Scenario, st: St, by: string, owner?: string) {
  return (st.war.claims || []).filter((c) => c.by === by && (!owner || ownerOf(sc, st, c.region) === owner));
}
/** Claims on provinces `owner` holds now. */
export function claimsOn(sc: Scenario, st: St, owner: string) {
  return (st.war.claims || []).filter((c) => ownerOf(sc, st, c.region) === owner && c.by !== owner);
}
/** Stake public claims; returns the countries whose provinces were claimed (with province names). */
export function stakeClaims(sc: Scenario, st: St, by: string, regions: number[]) {
  st.war.claims ||= [];
  const byOwner = new Map<string, string[]>();
  for (const i of regions) {
    const o = ownerOf(sc, st, i);
    if (o === by || st.war.claims.some((c) => c.by === by && c.region === i)) continue;
    st.war.claims.push({ by, region: i, since: st.date });
    byOwner.set(o, [...(byOwner.get(o) || []), sc.regions[i].name]);
  }
  return byOwner;
}
export function renounceClaims(sc: Scenario, st: St, by: string, owner: string) {
  const before = (st.war.claims || []).length;
  st.war.claims = (st.war.claims || []).filter((c) => !(c.by === by && ownerOf(sc, st, c.region) === owner));
  return before - st.war.claims.length;
}
/** Claims that came true (the claimant now owns the province) are dropped. */
export function pruneClaims(sc: Scenario, st: St) {
  st.war.claims = (st.war.claims || []).filter((c) => ownerOf(sc, st, c.region) !== c.by && st.nations[c.by]);
}
// ---- Moving regions between countries -------------------------------------------------------------
/** Share of its recognised regions' output and population a country still holds. */
function heldShares(sc: Scenario, st: St, c: string) {
  let out = 0, pop = 0;
  for (const i of recognisedRegions(sc, c)) if (ownerOf(sc, st, i) === c) { out += sc.regions[i].outShare || 0; pop += sc.regions[i].popShare || 0; }
  return { out: Math.max(0.01, out), pop: Math.max(0.01, pop) };
}
/**
 * A region's output ($bn) and population (millions): its share of its country's (Wikipedia/Wikidata
 * regional data, else population), applied to the country's current IMF-based totals.
 */
export function regionValue(sc: Scenario, st: St, i: number) {
  const v = st.war.val?.[i];
  if (v) return v;
  const c = sc.regions[i].country, n = st.nations[c];
  if (!n) return { gdp: 0, pop: 0 };
  const h = heldShares(sc, st, c);
  return { gdp: (n.gdp * (sc.regions[i].outShare || 0)) / h.out, pop: (n.population * (sc.regions[i].popShare || 0)) / h.pop };
}
/** Move a region to a new owner, carrying its output and population with it. */
export function transferRegion(sc: Scenario, st: St, i: number, to: string) {
  const from = ownerOf(sc, st, i);
  if (from === to) return;
  const v = regionValue(sc, st, i);
  const nf = st.nations[from], nt = st.nations[to];
  if (nf) { nf.gdp = Math.max(nf.gdp * 0.05, nf.gdp - v.gdp); nf.population = Math.max(nf.population * 0.05, nf.population - v.pop); }
  if (nt) { nt.gdp += v.gdp; nt.population += v.pop; }
  st.war.owner ||= {};
  if (to === sc.regions[i].country) { delete st.war.owner[i]; if (st.war.val) delete st.war.val[i]; }
  else { st.war.owner[i] = to; (st.war.val ||= {})[i] = v; }
}

/** Names of the provinces a settlement gave to `to`, largest first. */
export function cededNames(sc: Scenario, w: War, to?: string) {
  return Object.entries(w.ceded || {}).filter(([, v]) => !to || v === to).map(([k]) => sc.regions[+k]).sort((a, b) => b.areaKm2 - a.areaKm2).map((r) => r.name);
}

// ---- Monthly step ----------------------------------------------------------------------------------
export interface WarNews { text: string; tone?: 'good' | 'bad'; involves: string[] }
/** MODEL: killed and wounded per engaged enemy soldier per month (calibrated so Russia–Ukraine runs at roughly 30,000 a month combined). */
const CASUALTY_RATE = 0.011;
export function stepWars(sc: Scenario, st: St): WarNews[] {
  const news: WarNews[] = [];
  const fronts = new Map<string, number>(); // how many enemies each country is fighting
  for (const w of activeWars(st)) for (const c of [...w.attackers, ...w.defenders]) fronts.set(c, (fronts.get(c) || 0) + (w.attackers.includes(c) ? w.defenders.length : w.attackers.length));
  const warLevel: Record<string, number> = {};
  for (const w of activeWars(st)) {
    for (const x of w.attackers) for (const y of w.defenders) {
      const nx = st.nations[x], ny = st.nations[y];
      if (!nx || !ny) continue;
      const fx = fronts.get(x) || 1, fy = fronts.get(y) || 1;
      if (w.limited) {
        // Border war (MODEL): artillery duels, strikes and raids; no ground changes hands. Losses
        // run at about a twentieth of a full war's (Thailand–Cambodia 2025: dozens killed in days).
        const ex = Math.min(nx.active, ny.active) / Math.max(fx, fy);
        const qx = landPower(nx) + airNavalPower(nx) / 2, qy = landPower(ny) + airNavalPower(ny) / 2, r = qx / Math.max(1, qy);
        hurt(w, nx, (CASUALTY_RATE * 0.05 * ex) / Math.max(0.5, Math.min(2, r)) / 1000);
        hurt(w, ny, (CASUALTY_RATE * 0.05 * ex) * Math.max(0.5, Math.min(2, r)) / 1000);
        warLevel[x] = (warLevel[x] || 0) - 0.05; warLevel[y] = (warLevel[y] || 0) - 0.1 * Math.min(2, r);
      } else if (hasLandFront(sc, st, x, y)) {
        const px = landPower(nx) / fx * (1 - (w.exhaustion[x] || 0) / 250);
        const py = (landPower(ny) / fy) * 1.25 * (1 - (w.exhaustion[y] || 0) / 250);
        const r = px / Math.max(1, py);
        // Area that changes hands this month, km² (MODEL): near parity a slow grind (about 400 km²
        // at 1.7:1, as in Ukraine); with overwhelming superiority a war of movement, at most a
        // fifth of the defender's land a month.
        const rr = Math.max(r, 1 / Math.max(0.01, r));
        const pace = rr <= 2 ? (rr - 1) * 500 : 500 + 4000 * Math.pow(rr - 2, 1.5);
        const loser = r >= 1 ? y : x;
        // Cap: a fifth of the loser's populated land a month (empty land such as Greenland's ice does not count).
        const natPop = (st.nations[loser]?.population || 0) * 1e6;
        const cap = Math.max(800, 0.2 * recognisedRegions(sc, loser).reduce((a, i) => { const r = sc.regions[i]; return a + ((r.popShare * natPop) / Math.max(1, r.areaKm2) >= 1 ? r.areaKm2 : 0); }, 0));
        const area = Math.sign(r - 1) * Math.min(pace, cap, r >= 1 ? Infinity : 500 + 4000 * Math.pow(Math.max(0, rr - 2), 1.5));
        // An AI attacker that holds its war goals digs in rather than pushing on (MODEL).
        const dug = area > 0 && x !== st.player && goalsMet(sc, st, w);
        // A defender with nothing left to retake counter-attacks into the attacker's land (rebel-held
        // regions in a civil war); an AI defender does so only in civil wars (MODEL).
        const retake = area < 0 && countryRegions(sc, st, y).some((i) => st.war.ctl[i]?.by === x);
        if (area < 0 && !retake && (w.civil || y === st.player)) moveFront(sc, st, y, x, -area);
        else moveFront(sc, st, x, y, dug ? 0 : area);
        // Casualties (MODEL, Lanchester-style): each side's losses come from the firepower facing
        // it. Troops engaged: a side commits at most three times what the other can field; the
        // firepower of each soldier follows its army's equipment (land power per soldier). Nobody
        // loses more than 12% of its engaged troops in a month (beyond that, armies break instead).
        const ax = nx.active / fx, ay = ny.active / fy;
        const ex = Math.min(ax, ay * 3), ey = Math.min(ay, ax * 3);
        const qx = landPower(nx) / Math.max(1, nx.active / 1000), qy = landPower(ny) / Math.max(1, ny.active / 1000);
        const q = (qx + qy) / 2 || 1;
        // The advancing side pays for assaulting prepared positions (up to 3 times the losses), less
        // so the more superior it is; an outmatched side loses more as its lines collapse.
        const pen = (adv: boolean, ratio: number) => (adv ? 3 / Math.max(1, ratio / 1.5) : 1) * Math.max(1, (1 / Math.max(0.01, ratio)) / 2);
        const cx = Math.min(ex * 0.12, CASUALTY_RATE * ey * (qy / q) * pen(r >= 1, r) * (1 - (w.exhaustion[y] || 0) / 300)) / 1000;
        const cy = Math.min(ey * 0.12, CASUALTY_RATE * ex * (qx / q) * pen(r < 1, 1 / Math.max(0.01, r)) * (1 - (w.exhaustion[x] || 0) / 300)) / 1000;
        hurt(w, nx, cx); hurt(w, ny, cy);
      } else {
        // Air and naval war: strikes damage the weaker side's economy and forces.
        const ax = airNavalPower(nx) / fx, ay = airNavalPower(ny) / fy;
        const r = ax / Math.max(1, ay);
        warLevel[y] = (warLevel[y] || 0) - Math.min(0.4, 0.12 * Math.min(3, r));
        warLevel[x] = (warLevel[x] || 0) - Math.min(0.4, 0.12 * Math.min(3, 1 / Math.max(0.2, r)));
        for (const k of ['aircraft', 'destroyers', 'frigates', 'corvettes'] as const) {
          if (ny.forces[k]) ny.forces[k]! *= 1 - Math.min(0.02, 0.006 * r);
          if (nx.forces[k]) nx.forces[k]! *= 1 - Math.min(0.02, 0.006 / Math.max(0.2, r));
        }
        hurt(w, ny, (ny.active / fy) * 0.0015 * Math.min(3, r) / 1000);
        hurt(w, nx, (nx.active / fx) * 0.0004 / 1000);
      }
    }
    // War-weariness grows every month of war (MODEL).
    for (const c of [...w.attackers, ...w.defenders]) {
      const n = st.nations[c];
      if (!n) continue;
      const occ = occupiedArea(sc, st, c).share;
      // A war that drags on past two years wears both sides down faster (stalemate).
      const months = monthsSince(w.start, st.date);
      w.exhaustion[c] = Math.min(100, (w.exhaustion[c] || 0) + (w.limited ? 0.5 : 0.8 + (months > 24 ? 0.7 : 0)) + occ * 4 + ((w.casualties[c] || 0) / Math.max(1, n.population * 1000)) * 0.5);
      n.stability -= 0.15;
    }
  }
  // Economic level effect of war (MODEL): occupied land and fighting cut output.
  for (const n of Object.values(st.nations)) {
    const inWar = warsOf(st, n.code).length > 0;
    const occ = occupiedArea(sc, st, n.code).share;
    const target = (inWar ? -0.6 : 0) - occ * 40 * (inWar ? 1 : 0.2) + (warLevel[n.code] || 0) * 6;
    const next = n.levels.war + (target - n.levels.war) * 0.12;
    n.gdp *= (1 + next / 100) / (1 + n.levels.war / 100);
    n.levels.war = next;
  }
  // Capitulation (MODEL): a side whose land holding 85% of its people is lost, or whose army has
  // shrunk below a tenth of its pre-war size while exhausted, gives up; the war ends on the
  // current lines (remote territories such as Greenland stay with it).
  for (const w of activeWars(st)) {
    if (w.limited) continue; // a border war never ends in capitulation
    for (const side of [w.attackers, w.defenders]) {
      const out = side.filter((c) => st.nations[c]);
      if (!out.length) continue;
      const gone = out.every((c) => {
        const n = st.nations[c];
        const peace = sc.countries[c]?.stats.activeTroops?.v ?? n.active;
        return occupiedPopShare(sc, st, c) >= 0.85 || (n.active < peace * 0.1 && (w.exhaustion[c] || 0) >= 90);
      });
      if (!gone) continue;
      const who = out.map((c) => sc.countries[c]?.name || c).join(' and ');
      const moved = makePeace(sc, st, w, `${who} capitulated.`);
      news.push({ text: `${who} ${out.length > 1 ? 'capitulate' : 'capitulates'}: the ${w.name} is over.${moved ? ' ' + moved : ''}`, tone: side.includes(st.player) ? 'bad' : undefined, involves: [...w.attackers, ...w.defenders] });
      break;
    }
  }
  // Border wars end when their time is up (unless they escalated), for the player too.
  for (const w of activeWars(st)) {
    if (!w.limited || (w.until ?? 0) > st.months) continue;
    makePeace(sc, st, w, 'The border war ended; both sides pulled back.');
    news.push({ text: `The ${w.name} ends: both sides pull back from the border.`, involves: [...w.attackers, ...w.defenders] });
  }
  // Peace between AI countries when one side is worn out, or the attackers hold their war goals (the player decides for themselves).
  for (const w of activeWars(st)) {
    if ([...w.attackers, ...w.defenders].includes(st.player)) continue;
    if (!w.limited && goalsMet(sc, st, w) && Math.max(...w.defenders.map((c) => w.exhaustion[c] || 0)) >= 25) {
      const moved = makePeace(sc, st, w, `${w.attackers.map((c) => sc.countries[c]?.name || c).join(' and ')} secured ${w.attackers.length > 1 ? 'their' : 'its'} war goals; peace on the current lines.`);
      news.push({ text: `Peace in the ${w.name}: ${w.attackers.map((c) => sc.countries[c]?.name || c).join(' and ')} ${w.attackers.length > 1 ? 'hold' : 'holds'} the provinces ${w.attackers.length > 1 ? 'they' : 'it'} claimed.${moved ? ' ' + moved : ''}`, involves: [...w.attackers, ...w.defenders] });
      continue;
    }
    const ax = Math.max(...w.attackers.map((c) => w.exhaustion[c] || 0)), dx = Math.max(...w.defenders.map((c) => w.exhaustion[c] || 0));
    if (ax > 80 || dx > 80) {
      const moved = makePeace(sc, st, w, ax > dx ? 'The attackers gave up; front lines froze.' : 'Ceasefire on the current front lines.');
      news.push({ text: `Ceasefire in the ${w.name}.${moved ? ' ' + moved : ''}`, involves: [...w.attackers, ...w.defenders] });
    }
  }
  return news;
}
function hurt(w: War, n: Nation, thousands: number) {
  w.casualties[n.code] = (w.casualties[n.code] || 0) + thousands;
  n.active = Math.max(0, n.active - thousands * 1000 * 0.35); // MODEL: about a third do not return
  if (n.forces.tanks) n.forces.tanks *= 1 - Math.min(0.03, thousands / Math.max(1, n.active / 1000) * 0.8);
}

/** Shift `area` km² of y's land to x (negative: y takes land back). */
function moveFront(sc: Scenario, st: St, x: string, y: string, area: number) {
  if (Math.abs(area) < 1) return;
  if (area > 0) {
    const land = frontier(sc, st, x, y);
    const sea = seaFrontier(sc, st, x, y, land);
    const fr = [...land, ...sea];
    if (!fr.length) return;
    // Partly held regions first, then fresh ones.
    // Partly held regions and provinces x has claimed are pushed hardest (its war goals).
    const claimed = new Set((st.war.claims || []).filter((c) => c.by === x).map((c) => c.region));
    // Landings across water go slower than advances over land (MODEL: half).
    const weight = (i: number) => (st.war.ctl[i]?.by === x ? 3 : 1) * (claimed.has(i) ? 3 : 1) * (sea.includes(i) ? 0.5 : 1);
    const tot = fr.reduce((s, i) => s + weight(i), 0);
    for (const i of fr) {
      const r = sc.regions[i], c = st.war.ctl[i];
      const gained = (area * weight(i)) / tot / Math.max(50, r.areaKm2);
      if (!c || c.by !== x) {
        if (c && c.by !== x && c.by !== y) continue; // held by a third party
        st.war.ctl[i] = { by: x, share: Math.min(1, gained) };
      } else c.share = Math.min(1, c.share + gained);
    }
  } else {
    const back: number[] = [];
    for (const i of countryRegions(sc, st, y)) { const c = st.war.ctl[i]; if (c && c.by === x && c.share > 0) back.push(i); }
    if (!back.length) return;
    for (const i of back) {
      const c = st.war.ctl[i]!;
      c.share = Math.max(0, c.share + area / back.length / Math.max(50, sc.regions[i].areaKm2));
      if (c.share <= 0.001) delete st.war.ctl[i];
    }
  }
}

/** Countries most likely to vote or act against an aggressor (MODEL). */
export function aggressionReaction(sc: Scenario, st: St, attacker: string, target: string) {
  const out: string[] = [];
  for (const c of Object.keys(st.nations)) {
    if (c === attacker || c === target) continue;
    if (relation(sc, st, c, target) > relation(sc, st, c, attacker) + 20) out.push(c);
  }
  return out;
}
