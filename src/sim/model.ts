// Simulation core: national economies, public finances, central banks, credit ratings, trade,
// oil and armed forces, advanced one month at a time.
//
// Starting values come from the scenario data (IMF, World Bank, SIPRI, IISS, UN Comtrade,
// S&P/Moody's/Fitch, central banks, Energy Institute). How the world then reacts is the game's
// model: every such assumption is marked `MODEL` in comments and labelled "game model" in the UI.
import type { Country, Scenario, ForceKey } from '../data';
import { FORCE_KEYS } from '../data';
import type { DiploState } from './diplomacy';
import type { WarState } from './war';
import type { UnscState } from './unsc';
import type { PolMap } from './politics';
import type { RegState } from './regions';

// ---- Budget ----------------------------------------------------------------------------------
export const BUDGET_KEYS = ['defense', 'welfare', 'health', 'education', 'infrastructure', 'administration'] as const;
export type BudgetKey = (typeof BUDGET_KEYS)[number];
export type Budget = Record<BudgetKey, number>; // percent of GDP per year
export const BUDGET_LABEL: Record<BudgetKey, string> = {
  defense: 'Defence',
  welfare: 'Social protection',
  health: 'Health',
  education: 'Education',
  infrastructure: 'Infrastructure & economy',
  administration: 'Government & public order',
};
// MODEL: how spending not covered by data (after health, education, defence and interest) is split.
const REST_SPLIT = { welfare: 0.45, infrastructure: 0.25, administration: 0.3 };

// ---- Taxes -----------------------------------------------------------------------------------
export const TAX_KEYS = ['income', 'corporate', 'vat', 'tariff'] as const;
export type TaxKey = (typeof TAX_KEYS)[number];
export const TAX_LABEL: Record<TaxKey, string> = {
  income: 'Top income tax rate',
  corporate: 'Corporate tax rate',
  vat: 'VAT / sales tax',
  tariff: 'Average import tariff',
};
/** Shares of government revenue by source (fractions summing to 1). */
export interface RevenueMix { income: number; corporate: number; consumption: number; customs: number; social: number; other: number }
// MODEL: revenue response to rate changes, and the smallest base used for proportional changes.
const TAX_RESPONSE: Record<TaxKey, { elasticity: number; floor: number; mix: keyof RevenueMix }> = {
  income: { elasticity: 0.75, floor: 10, mix: 'income' },
  corporate: { elasticity: 0.65, floor: 10, mix: 'corporate' },
  vat: { elasticity: 0.95, floor: 5, mix: 'consumption' },
  tariff: { elasticity: 1, floor: 2, mix: 'customs' },
};

// ---- Credit ratings ----------------------------------------------------------------------------
export const RATINGS = ['AAA', 'AA+', 'AA', 'AA-', 'A+', 'A', 'A-', 'BBB+', 'BBB', 'BBB-', 'BB+', 'BB', 'BB-', 'B+', 'B', 'B-', 'CCC+', 'CCC', 'CCC-', 'CC', 'C', 'SD', 'D'];
// MODEL: typical extra yield over the central bank rate for each rating notch (percentage points).
const SPREAD = [0.3, 0.4, 0.5, 0.6, 0.8, 0.9, 1.1, 1.4, 1.7, 2.1, 2.7, 3.3, 4, 4.8, 5.8, 7, 9, 11, 14, 18, 22, 28, 30];

export interface Nation {
  code: string;
  // Economy
  gdp: number; // billions USD, annual rate
  population: number; // millions
  inflation: number; // % per year
  unemployment: number | null; // %
  debt: number; // billions USD
  taxes: Record<TaxKey, number>; // rates in %
  mix: RevenueMix;
  budget: Budget;
  interestRate: number; // effective % paid on the debt stock
  lastGrowth: number; // % annualised, last month
  // Money and credit
  policyRate: number; // central bank rate, %
  ratingIdx: number; // index into RATINGS
  ratingAgency: string; // which agency's rating the game started from, or 'model'
  ratingOutlook: string | null;
  lastReview: number; // months since start when the rating last moved
  // Level effects on GDP from outside shocks, in % (MODEL)
  levels: { trade: number; oil: number; war: number };
  /** Equipment counts (IISS via Wikipedia; game changes them through losses and procurement). */
  forces: Partial<Record<ForceKey, number>>;
  base: {
    revenuePct: number; taxes: Record<TaxKey, number>; budget: Budget; growth: number; growthNext: number; inflation: number; inflationNext: number;
    unemployment: number | null; deficitPct: number; interestRate: number; policyRate: number; ratingIdx: number; modelScore: number; debtPct: number;
    forces: Partial<Record<ForceKey, number>>; equipment: number;
  };
  // Where each starting value came from: 'data' or 'estimate'
  provenance: Partial<Record<TaxKey | BudgetKey | 'policyRate' | 'mix' | 'forces', 'data' | 'estimate'>>;
  // Politics (MODEL: no comparable published series exists for every country)
  approval: number;
  stability: number;
  /** Structural stability the country returns to (World Bank WGI at the start, then slowly follows events; game model). */
  stabilityBase?: number;
  // Armed forces
  active: number;
  reserve: number;
  paramilitary: number;
  targetActive: number;
  equipment: number; // MODEL: accumulated procurement stock, billions USD
  readiness: number; // MODEL: 0–100
  history: { m: string; gdp: number; debtPct: number; approval: number; growth: number; rate?: number; rating?: number }[];
}

export interface SanctionState { by: string; target: string; level: 'comprehensive' | 'broad' | 'partial'; since: string; player?: boolean }

export interface GameState {
  version: 6;
  date: string; // ISO yyyy-mm-dd
  player: string;
  nations: Record<string, Nation>;
  news: { date: string; text: string; tone?: 'good' | 'bad' }[];
  months: number;
  oil: { price: number; start: number; preWar: number; hormuzOpen: boolean };
  ecbRate: number | null;
  sanctions: SanctionState[];
  /** Sanctions in force at the start that the player has lifted, as 'by|target'. */
  lifted: string[];
  /** Current multiplier on each bilateral flow, keyed 'A>B' (exports from A to B). Missing = 1. */
  trade: Record<string, number>;
  /** Lasting changes to a flow from diplomacy (trade deals, blocs, retaliation), keyed 'A>B'. */
  flowMods: Record<string, number>;
  diplo: DiploState;
  war: WarState;
  unsc: UnscState;
  pol: PolMap;
  reg: RegState;
  /** Scenario events the player made happen with the Events tab. */
  directorLog?: { date: string; text: string }[];
}

const num = (c: Country, k: keyof Country['stats']) => c.stats[k]?.v;
const recent = (c: Country, k: keyof Country['stats'], minYear = 2012) => { const s = c.stats[k]; return s && s.y >= minYear ? s.v : undefined; };
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
/** MODEL: WGI political stability (−2.5 … +2.5) mapped to 0–100; 50 where there is no estimate. */
export function startStability(sc: Scenario, code: string) {
  const v = sc.stability?.values[code];
  return v === undefined ? 50 : Math.round(clamp(55 + 18 * v, 5, 92));
}

/** MODEL: a single fundamentals score for credit quality; lower is better (in rating notches). */
function creditScore(gdpPc: number, debtPct: number, deficitPct: number, inflation: number, stability: number) {
  return 16 - 3.2 * Math.log10(Math.max(500, gdpPc) / 500) + Math.max(0, debtPct - 60) * 0.04 + Math.max(0, deficitPct - 3) * 0.25
    + Math.max(0, inflation - 5) * 0.08 + Math.max(0, 50 - stability) * 0.05;
}

function startingRating(sc: Scenario, code: string): { idx: number; agency: string; outlook: string | null } | null {
  const r = sc.economy.rating[code];
  if (!r) return null;
  for (const [k, label] of [['sp', 'S&P'], ['fitch', 'Fitch'], ['moodys', "Moody's"]] as const) {
    const x = r[k];
    if (x) { const i = RATINGS.indexOf(x.rating); if (i >= 0) return { idx: i, agency: label, outlook: x.outlook }; }
  }
  return null;
}

export function createNation(c: Country, sc: Scenario): Nation | null {
  const gdp = num(c, 'gdp');
  const pop = num(c, 'population') ?? (num(c, 'populationWb') ? num(c, 'populationWb')! / 1e6 : undefined);
  if (!gdp || !pop) return null;
  const prov: Nation['provenance'] = {};
  const debtPct = num(c, 'debt') ?? 50;
  const balance = num(c, 'balance');
  let revenue = num(c, 'revenue');
  let expenditure = num(c, 'expenditure');
  if (revenue === undefined && expenditure !== undefined && balance !== undefined) revenue = expenditure + balance;
  if (expenditure === undefined && revenue !== undefined && balance !== undefined) expenditure = revenue - balance;
  revenue ??= 25; // MODEL fallback when the IMF has no fiscal data
  expenditure ??= revenue + 2;
  const interestPct = num(c, 'interest') ?? Math.max(0.3, debtPct * 0.025);

  // Spending: health, education and defence from data; the rest split by model.
  const available = Math.max(2, expenditure - interestPct);
  const defense = Math.min(num(c, 'milexGdp') ?? 1.2, available * 0.75);
  prov.defense = c.stats.milexGdp ? 'data' : 'estimate';
  let health = recent(c, 'healthGovPct', 2015), education = recent(c, 'educationPct', 2012);
  prov.health = health !== undefined ? 'data' : 'estimate';
  prov.education = education !== undefined ? 'data' : 'estimate';
  health ??= available * 0.16;
  education ??= available * 0.13;
  // Health data covers all levels of government; keep the categories inside the IMF total.
  const room = available - defense;
  if (health + education > room * 0.8) { const f = (room * 0.8) / (health + education); health *= f; education *= f; }
  const rest = Math.max(0.5, room - health - education);
  const budget: Budget = {
    defense, health, education,
    welfare: rest * REST_SPLIT.welfare, infrastructure: rest * REST_SPLIT.infrastructure, administration: rest * REST_SPLIT.administration,
  };
  prov.welfare = prov.infrastructure = prov.administration = 'estimate';

  // Taxes: real headline rates; revenue mix from World Bank tax structure.
  const t = sc.economy.tax[c.code];
  const tariffData = sc.economy.policy.tariffs[c.code]?.rate ?? recent(c, 'tariffWeighted', 2015);
  const taxes: Record<TaxKey, number> = {
    income: t?.incomeTop ?? 25,
    corporate: t?.corporate ?? 25,
    vat: t?.vat ?? 12,
    tariff: tariffData ?? 6,
  };
  prov.income = t?.incomeTop != null ? 'data' : 'estimate';
  prov.corporate = t?.corporate != null ? 'data' : 'estimate';
  prov.vat = t?.vat != null ? 'data' : 'estimate';
  prov.tariff = tariffData != null ? 'data' : 'estimate';
  const inc = recent(c, 'incomeTaxShare'), goods = recent(c, 'goodsTaxShare'), cust = recent(c, 'customsShare'), soc = recent(c, 'socialContribShare');
  let mix: RevenueMix;
  if (inc !== undefined && goods !== undefined) {
    // MODEL: income and profit taxes split 65/35 between people and companies.
    const customs = ((cust ?? 5) / 100) * 0.8;
    const social = (soc ?? 0) / 100;
    const m = { income: (inc / 100) * 0.65, corporate: (inc / 100) * 0.35, consumption: goods / 100, customs, social, other: 0 };
    m.other = Math.max(0.05, 1 - m.income - m.corporate - m.consumption - m.customs - m.social);
    const sum = m.income + m.corporate + m.consumption + m.customs + m.social + m.other;
    mix = { income: m.income / sum, corporate: m.corporate / sum, consumption: m.consumption / sum, customs: m.customs / sum, social: m.social / sum, other: m.other / sum };
    prov.mix = 'data';
  } else {
    mix = { income: 0.2, corporate: 0.1, consumption: 0.3, customs: 0.05, social: 0.18, other: 0.17 };
    prov.mix = 'estimate';
  }

  // Money and credit.
  const pr = sc.economy.policyRate[c.code];
  const inflation = num(c, 'inflation') ?? 3;
  const growth = num(c, 'growth') ?? 2.5;
  const policyRate = pr ? pr.rate : clamp(1 + inflation + 0.5 * (inflation - 2), 0, 60);
  prov.policyRate = pr ? 'data' : 'estimate';
  const gdpPc = (gdp * 1e9) / (pop * 1e6);
  const modelScore = creditScore(gdpPc, debtPct, expenditure - revenue, inflation, startStability(sc, c.code));
  const rated = startingRating(sc, c.code);
  const ratingIdx = rated ? rated.idx : clamp(Math.round(modelScore), 0, 20);

  const active = num(c, 'activeTroops') ?? 0;
  const milexBn = num(c, 'milex') ?? (gdp * defense) / 100;
  const eq = sc.military.equipment[c.code];
  const forces: Partial<Record<ForceKey, number>> = {};
  if (eq) { for (const k of FORCE_KEYS) if (eq[k] !== undefined) forces[k] = eq[k]; prov.forces = 'data'; }
  else { forces.tanks = Math.round(active / 500); forces.aircraft = Math.round(active / 2500); forces.helicopters = Math.round(active / 5000); prov.forces = 'estimate'; } // MODEL
  // Interest paid ÷ debt; meaningless for tiny debts (Brunei would get 23%), so those use 3%.
  const effRate = debtPct > 10 ? clamp((interestPct / debtPct) * 100, 0.3, 25) : 3;
  return {
    code: c.code,
    gdp,
    population: pop,
    inflation,
    unemployment: num(c, 'unemployment') ?? null,
    debt: (gdp * debtPct) / 100,
    taxes: { ...taxes },
    mix,
    budget,
    interestRate: effRate,
    lastGrowth: growth,
    policyRate,
    ratingIdx,
    ratingAgency: rated ? rated.agency : 'model',
    ratingOutlook: rated ? rated.outlook : null,
    lastReview: 0,
    levels: { trade: 0, oil: 0, war: 0 },
    forces,
    base: {
      revenuePct: revenue, taxes: { ...taxes }, budget: { ...budget }, growth, growthNext: num(c, 'growthNext') ?? growth, inflation, inflationNext: num(c, 'inflationNext') ?? inflation,
      unemployment: num(c, 'unemployment') ?? null, deficitPct: expenditure - revenue, interestRate: effRate, policyRate, ratingIdx, modelScore, debtPct,
      forces: { ...forces }, equipment: milexBn * 6,
    },
    provenance: prov,
    approval: 50,
    stability: startStability(sc, c.code),
    stabilityBase: startStability(sc, c.code),
    active,
    reserve: num(c, 'reserveTroops') ?? 0,
    paramilitary: num(c, 'paramilitary') ?? 0,
    targetActive: active,
    equipment: milexBn * 6, // MODEL: about six years of past spending still in service
    readiness: 70,
    history: [],
  };
}

export function newGame(sc: Scenario, player: string): GameState {
  const nations: Record<string, Nation> = {};
  for (const c of Object.values(sc.countries)) {
    const n = createNation(c, sc);
    if (n) nations[c.code] = n;
  }
  const p = sc.countries[player];
  const leader = p.headOfGovernment?.name || p.headOfState?.name;
  const pol = sc.economy.policy;
  const groups = pol.groups;
  const sanctions: SanctionState[] = [];
  for (const s of pol.sanctions) for (const b of s.by) for (const by of groups[b] || [b]) {
    if (nations[by] && nations[s.target]) sanctions.push({ by, target: s.target, level: s.level, since: 'before 2026-10' });
  }
  const ecb = sc.economy.euroArea.find((x) => sc.economy.policyRate[x]);
  return {
    version: 6,
    date: sc.start,
    player,
    nations,
    months: 0,
    oil: { price: pol.oil.brent, start: pol.oil.brent, preWar: pol.oil.preWarBrent, hormuzOpen: false },
    ecbRate: ecb ? sc.economy.policyRate[ecb].rate : null,
    sanctions,
    lifted: [],
    trade: {},
    flowMods: {},
    diplo: undefined as unknown as DiploState, // set by initDiplomacy() in main
    war: undefined as unknown as WarState, // set by initWars() in main
    pol: undefined as unknown as PolMap, // set by initPolitics() in main
    reg: undefined as unknown as RegState, // set by initRegions() in main
    unsc: undefined as unknown as UnscState, // set by initUnsc() in main
    news: [{ date: sc.start, text: `${leader ? leader + ' leads ' : 'You lead '}${p.name}. The IMF expects the world economy to grow ${worldGrowth(nations).toFixed(1)}% this year. Brent crude is $${pol.oil.brent.toFixed(2)} a barrel with the Strait of Hormuz closed.` }],
  };
}

// ---- Derived figures ---------------------------------------------------------------------------
/** Government revenue, % of GDP, from the tax levers. */
export function revenuePct(n: Nation) {
  let factor = n.mix.social + n.mix.other;
  for (const k of TAX_KEYS) {
    const r = TAX_RESPONSE[k];
    const b = n.base.taxes[k], cur = n.taxes[k];
    let f = 1 + (r.elasticity * (cur - b)) / Math.max(b, r.floor);
    if (k === 'tariff') f *= 1 - 0.02 * (cur - b); // imports shrink as tariffs rise (MODEL)
    factor += n.mix[r.mix] * Math.max(0, f);
  }
  return n.base.revenuePct * factor;
}
export const spendingPct = (n: Nation) => BUDGET_KEYS.reduce((s, k) => s + n.budget[k], 0) + interestPct(n);
export const interestPct = (n: Nation) => (n.debt / n.gdp) * n.interestRate;
export const deficitPct = (n: Nation) => spendingPct(n) - revenuePct(n);
export const debtPct = (n: Nation) => (n.debt / n.gdp) * 100;
export const gdpPerCapita = (n: Nation) => (n.gdp * 1e9) / (n.population * 1e6);
export const defenseBn = (n: Nation) => (n.gdp * n.budget.defense) / 100;
export const rating = (n: Nation) => RATINGS[n.ratingIdx];
/** MODEL: what the government pays to borrow for ten years. */
export const marketYield = (n: Nation) => Math.max(0.2, n.policyRate) + SPREAD[n.ratingIdx];
/** MODEL: yearly cost of one active service member, scaled to the country's income level. */
export const costPerSoldier = (n: Nation) => Math.max(4000, gdpPerCapita(n) * 1.1);
export const personnelBn = (n: Nation) => (n.active * costPerSoldier(n)) / 1e9;
/** MODEL: a single comparable military power figure from troops, equipment and readiness. */
export function militaryPower(n: Nation) {
  const f = n.forces;
  const land = (n.active / 1000) * (0.5 + n.readiness / 200) + (f.tanks || 0) * 0.08 + (f.helicopters || 0) * 0.15;
  const air = (f.aircraft || 0) * 1;
  const sea = (f.carriers || 0) * 60 + (f.cruisers || 0) * 8 + (f.destroyers || 0) * 6 + (f.frigates || 0) * 4 + (f.corvettes || 0) * 1.5 + (f.nuclearSubs || 0) * 8 + (f.subs || 0) * 3 + (f.amphibious || 0) * 2;
  return Math.round(land + air * 0.8 + sea * 0.6);
}
export function worldGrowth(nations: Record<string, Nation>) {
  let g = 0, w = 0;
  for (const n of Object.values(nations)) { g += n.lastGrowth * n.gdp; w += n.gdp; }
  return g / w;
}
/** Net oil exports, $bn a year, at a given price (1 TWh ≈ 588,000 barrels). */
export function netOilBn(sc: Scenario, code: string, price: number) {
  const e = sc.economy.energy[code];
  if (!e?.oil_production && !e?.oil_consumption) return 0;
  return (((e.oil_production?.v ?? 0) - (e.oil_consumption?.v ?? 0)) * 588235 * price) / 1e9;
}

// ---- Trade -------------------------------------------------------------------------------------
export const flowKey = (a: string, b: string) => `${a}>${b}`;
/** Exports from A to B in $bn a year, after game changes. */
export function exportsTo(sc: Scenario, st: GameState, a: string, b: string) {
  const base = sc.trade.flows[a]?.[b]?.[0] ?? sc.trade.flows[b]?.[a]?.[1] ?? 0;
  return base * (st.trade[flowKey(a, b)] ?? 1);
}
export function tradeTotals(sc: Scenario, st: GameState, a: string) {
  let x = 0, m = 0;
  for (const b of Object.keys(sc.trade.flows[a] || {})) { x += exportsTo(sc, st, a, b); m += exportsTo(sc, st, b, a); }
  return { exports: x, imports: m };
}
export function sanctioned(st: GameState, by: string, target: string) { return st.sanctions.find((s) => s.by === by && s.target === target); }
/** MODEL: long-run multiplier on A's exports to B given B's tariff changes and sanctions either way. */
function flowTarget(st: GameState, a: string, b: string) {
  let f = st.flowMods[flowKey(a, b)] ?? 1;
  const nb = st.nations[b];
  if (nb) f *= Math.max(0.2, 1 - 0.02 * (nb.taxes.tariff - nb.base.taxes.tariff));
  for (const s of st.sanctions) {
    if (!s.player) continue; // sanctions in force at the start are already in the 2025 trade data
    if ((s.by === a && s.target === b) || (s.by === b && s.target === a)) f *= s.level === 'comprehensive' ? 0.1 : s.level === 'broad' ? 0.3 : 0.7;
  }
  if (st.lifted.includes(`${a}|${b}`) || st.lifted.includes(`${b}|${a}`)) f *= 1.6; // MODEL: partial recovery after sanctions end
  return f;
}

// ---- Player actions ------------------------------------------------------------------------------
export function imposeSanctions(st: GameState, target: string, level: SanctionState['level'] = 'broad') {
  if (sanctioned(st, st.player, target)) return;
  st.sanctions.push({ by: st.player, target, level, since: st.date, player: true });
  touchPartner(st, st.player, target);
}
export function liftSanctions(st: GameState, target: string) {
  const s = sanctioned(st, st.player, target);
  if (!s) return;
  st.sanctions = st.sanctions.filter((x) => x !== s);
  if (!s.player) st.lifted.push(`${st.player}|${target}`);
  touchPartner(st, st.player, target);
}
function touchPartner(st: GameState, a: string, b: string) {
  st.trade[flowKey(a, b)] ??= 1;
  st.trade[flowKey(b, a)] ??= 1;
}
/** Call after the player changes their tariff, so every partner's flow starts adjusting. */
export function touchAllPartners(sc: Scenario, st: GameState) {
  for (const b of Object.keys(sc.trade.flows[st.player] || {})) touchPartner(st, st.player, b);
}

// ---- Monthly step ------------------------------------------------------------------------------
export function stepMonth(st: GameState, sc: Scenario) {
  st.months++;
  const news: { text: string; tone?: 'good' | 'bad' }[] = [];
  // Oil: the price drifts towards a level set by whether the Strait of Hormuz is open (MODEL).
  if (!st.oil.hormuzOpen && Math.random() < 0.06) {
    st.oil.hormuzOpen = true;
    news.push({ text: 'Commercial shipping resumes through the Strait of Hormuz. Oil prices start to fall.', tone: 'good' });
  }
  const oilTarget = st.oil.hormuzOpen ? st.oil.preWar + 6 : st.oil.start;
  st.oil.price = Math.max(30, st.oil.price + (oilTarget - st.oil.price) * 0.15 + st.oil.price * (Math.random() - 0.5) * 0.06);

  // Trade flows move 10% of the way to their new level each month.
  for (const k of Object.keys(st.trade)) {
    const [a, b] = k.split('>');
    st.trade[k] += (flowTarget(st, a, b) - st.trade[k]) * 0.1;
  }
  // Level effect of trade changes on each economy (MODEL): lost exports cut output; lost imports
  // cut supply and consumption by less.
  const tradeTarget: Record<string, number> = {};
  for (const [k, m] of Object.entries(st.trade)) {
    if (Math.abs(m - 1) < 1e-4) continue;
    const [a, b] = k.split('>');
    const base = sc.trade.flows[a]?.[b]?.[0] ?? sc.trade.flows[b]?.[a]?.[1] ?? 0;
    const d = (m - 1) * base;
    tradeTarget[a] = (tradeTarget[a] || 0) + d * 0.5;
    tradeTarget[b] = (tradeTarget[b] || 0) + d * 0.15;
  }

  // Euro area: one ECB rate, set on euro-area-wide inflation and growth.
  let ecbInfl = 0, ecbGrowth = 0, ecbW = 0, ecbBase = 0;
  for (const code of sc.economy.euroArea) { const n = st.nations[code]; if (!n) continue; ecbInfl += (n.inflation - n.base.inflation) * n.gdp; ecbGrowth += (n.lastGrowth - n.base.growth) * n.gdp; ecbW += n.gdp; }
  if (st.ecbRate !== null && ecbW) {
    ecbBase = sc.economy.policyRate[sc.economy.euroArea[0]]?.rate ?? st.ecbRate;
    const target = clamp(ecbBase + 1.5 * (ecbInfl / ecbW) + 0.5 * (ecbGrowth / ecbW), 0, 15);
    st.ecbRate += clamp(target - st.ecbRate, -0.25, 0.25);
  }
  const euro = new Set(sc.economy.euroArea);
  for (const n of Object.values(st.nations)) {
    const isPlayer = n.code === st.player;
    const before = { rating: n.ratingIdx };
    stepNation(sc, st, n, isPlayer, tradeTarget[n.code] || 0, euro.has(n.code) ? st.ecbRate : null);
    if (isPlayer && n.ratingIdx !== before.rating) {
      const up = n.ratingIdx < before.rating;
      news.push({ text: `Credit rating ${up ? 'upgraded' : 'downgraded'} to ${RATINGS[n.ratingIdx]} (game model). Borrowing costs ${up ? 'fall' : 'rise'}.`, tone: up ? 'good' : 'bad' });
    }
  }
  return news;
}

function stepNation(sc: Scenario, st: GameState, n: Nation, isPlayer: boolean, tradeAbsBn: number, sharedRate: number | null) {
  const b = n.base;
  const t = st.months;
  // IMF trend: the 2026 rate blending into the 2027 projection over the first year, then held.
  const blend = Math.min(1, t / 12);
  const trend = b.growth + (b.growthNext - b.growth) * blend;
  // Same for inflation: the IMF path from 2026 towards its 2027 forecast.
  const inflTrend = b.inflation + (b.inflationNext - b.inflation) * blend;
  const d = (k: BudgetKey) => n.budget[k] - b.budget[k];
  const dt = (k: TaxKey) => n.taxes[k] - b.taxes[k];
  const dp = debtPct(n);

  // Central bank (MODEL: Taylor-style rule anchored on the real starting rate).
  if (sharedRate !== null) n.policyRate = sharedRate;
  else {
    const target = clamp(b.policyRate + 1.5 * (n.inflation - inflTrend) - 0.6 * (b.inflation - inflTrend) + 0.5 * (n.lastGrowth - trend), 0, 80);
    const step = Math.abs(target - n.policyRate) > 5 ? 1 : 0.25;
    n.policyRate += clamp(target - n.policyRate, -step, step);
  }
  const dRate = n.policyRate - b.policyRate;

  // Growth (MODEL: percentage points per percent of GDP or per tax point changed).
  let g = trend
    + 0.12 * d('infrastructure') + 0.06 * d('education') + 0.03 * d('health') + 0.02 * d('defense')
    - 0.03 * dt('income') - 0.06 * dt('corporate') - 0.025 * dt('vat') - 0.02 * dt('tariff')
    - 0.15 * dRate
    // Extra debt slows growth; the IMF trend already reflects the debt a country starts with.
    - Math.min(2, Math.max(0, dp - Math.max(110, b.debtPct)) * 0.02)
    // Instability beyond the country's usual level (already in the IMF trend) costs growth.
    - Math.max(0, Math.min(30, n.stabilityBase ?? 60) - n.stability) * 0.05;
  if (n.readiness < 20) g -= 0.2;
  n.lastGrowth = g;
  const prevGdp = n.gdp;
  n.gdp *= Math.pow(1 + g / 100, 1 / 12);

  // Outside shocks as level effects that build up over a few months.
  const tradeT = (tradeAbsBn / n.gdp) * 100;
  const oilT = ((netOilBn(sc, n.code, st.oil.price) - netOilBn(sc, n.code, st.oil.start)) / n.gdp) * 100 * 0.6;
  for (const [k, target] of [['trade', tradeT], ['oil', oilT]] as const) {
    const next = n.levels[k] + (target - n.levels[k]) * 0.15;
    n.gdp *= (1 + next / 100) / (1 + n.levels[k] / 100);
    n.levels[k] = next;
  }

  // Prices: deficits and tariffs push up, higher real rates pull down; oil feeds through for importers.
  const extraDeficit = Math.max(0, deficitPct(n) - b.deficitPct);
  const oilPass = (st.oil.price / st.oil.start - 1) * 1.2;
  // Inflation = the IMF path plus a gap that policy, oil and deficits open up gradually (MODEL).
  const gapTarget = 0.25 * extraDeficit + 0.08 * dt('vat') + 0.05 * dt('tariff') - 0.35 * dRate + oilPass;
  const prevTrend = b.inflation + (b.inflationNext - b.inflation) * Math.min(1, Math.max(0, t - 1) / 12);
  const gap = n.inflation - prevTrend;
  n.inflation = inflTrend + gap + (gapTarget - gap) * 0.12;
  if (n.unemployment !== null && b.unemployment !== null) {
    n.unemployment += (b.unemployment - 0.35 * (g - trend) - n.unemployment) * 0.15; // Okun's law (MODEL)
    n.unemployment = Math.max(0.5, n.unemployment);
  }

  // Public finances, monthly. New borrowing is priced at the market yield; the average rate on the
  // debt stock follows over about seven years (MODEL).
  const revenue = (n.gdp * revenuePct(n)) / 100 / 12;
  let spending = (n.gdp * spendingPct(n)) / 100 / 12;
  // Large deficits with almost no debt (Timor-Leste, Kiribati, Brunei) are paid from sovereign
  // wealth funds, not borrowing (MODEL: the fund covers the starting deficit above 3% of GDP).
  if (b.deficitPct > 10 && b.debtPct < 30) spending -= (n.gdp * (b.deficitPct - 3)) / 100 / 12;
  // GDP is kept in 2026 dollars (real growth only), so the debt is deflated by inflation too:
  // the debt ratio then moves by deficit − debt × (real growth + inflation), as in IMF debt dynamics.
  // Erosion is capped at 10% a year: high-inflation economies owe much of their debt in dollars.
  n.debt = Math.max(0, (n.debt + spending - revenue) / Math.pow(1 + clamp(n.inflation, -5, 10) / 100, 1 / 12));
  const yieldNow = marketYield(n), yieldStart = Math.max(0.2, b.policyRate) + SPREAD[b.ratingIdx];
  n.interestRate += (b.interestRate + (yieldNow - yieldStart) - n.interestRate) / 84;
  n.population *= 1 + (0.009 / 12) * (n.gdp > prevGdp ? 1 : 0.8);

  // Credit rating (MODEL): reviewed every six months; moves one notch when fundamentals have shifted
  // by more than a notch since the start.
  if (t - n.lastReview >= 6) {
    const score = creditScore(gdpPerCapita(n), dp, deficitPct(n), n.inflation, n.stability);
    const target = clamp(Math.round(b.ratingIdx + (score - b.modelScore)), 0, 21);
    if (target !== n.ratingIdx) { n.ratingIdx += Math.sign(target - n.ratingIdx); n.lastReview = t; n.ratingOutlook = target > n.ratingIdx ? 'Negative' : target < n.ratingIdx ? 'Positive' : 'Stable'; }
  }

  // Armed forces.
  const step = Math.sign(n.targetActive - n.active) * Math.min(Math.abs(n.targetActive - n.active), Math.max(500, n.active * 0.02));
  n.active = Math.max(0, n.active + step);
  const procurement = Math.max(0, defenseBn(n) - personnelBn(n)) / 12;
  n.equipment = n.equipment * (1 - 0.06 / 12) + procurement * 0.8;
  // Equipment counts drift towards what the procurement budget can sustain (MODEL).
  const funded = n.equipment / Math.max(0.01, b.equipment);
  for (const k of Object.keys(b.forces) as ForceKey[]) n.forces[k] = (n.forces[k] || 0) + ((b.forces[k] || 0) * funded - (n.forces[k] || 0)) * 0.01;
  const payGap = defenseBn(n) / Math.max(0.01, personnelBn(n) * 1.6);
  n.readiness += (Math.max(5, Math.min(100, 45 + payGap * 30)) - n.readiness) * 0.1;

  // Politics (MODEL): approval reacts to services, taxes, jobs and prices.
  const u = n.unemployment !== null && b.unemployment !== null ? n.unemployment - b.unemployment : 0;
  const appr = 50 + 2.4 * d('welfare') + 2.2 * d('health') + 1.4 * d('education') + 0.8 * d('infrastructure')
    - 0.55 * dt('income') - 0.7 * dt('vat') - 0.12 * dt('corporate') - 0.25 * dt('tariff')
    - 2.5 * u - 0.8 * (n.inflation - inflTrend) + 1.2 * (g - trend);
  n.approval += (Math.max(2, Math.min(98, appr)) - n.approval) * (isPlayer ? 0.18 : 0.1);
  // Stability (MODEL): the country's structural level, moved by approval; wars, insurgencies and
  // unrest push it down elsewhere. The structural level itself slowly follows what happens.
  const sb = (n.stabilityBase ??= 60);
  n.stability += (clamp(sb + (n.approval - 50) * 0.5, 3, 97) - n.stability) * 0.08;
  n.stabilityBase = sb + (n.stability - sb) * 0.005;
}

export function recordHistory(st: GameState) {
  for (const n of Object.values(st.nations)) {
    n.history.push({ m: st.date.slice(0, 7), gdp: n.gdp, debtPct: debtPct(n), approval: n.approval, growth: n.lastGrowth, rate: n.policyRate, rating: n.ratingIdx });
    if (n.history.length > 240) n.history.shift();
  }
}

/** Month-end report lines for the player. */
export function playerReport(prev: { gdp: number; approval: number; debtPct: number }, n: Nation): { text: string; tone?: 'good' | 'bad' }[] {
  const out: { text: string; tone?: 'good' | 'bad' }[] = [];
  out.push({ text: `Economy grew at a ${n.lastGrowth.toFixed(1)}% annual rate. Approval ${Math.round(n.approval)}%.`, tone: n.lastGrowth >= n.base.growth ? 'good' : undefined });
  if (prev.approval >= 35 && n.approval < 35) out.push({ text: 'Approval has fallen below 35%. Unrest is growing.', tone: 'bad' });
  if (prev.debtPct < 100 && debtPct(n) >= 100) out.push({ text: 'Public debt has passed 100% of GDP.', tone: 'bad' });
  if (n.readiness < 35) out.push({ text: 'The armed forces are underfunded and readiness is low.', tone: 'bad' });
  return out;
}
