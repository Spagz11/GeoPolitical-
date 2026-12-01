// Simulation core: national economies, budgets and armed forces, advanced one month at a time.
//
// Starting values come from the scenario data (IMF, World Bank, SIPRI, IISS). Everything that
// is a modelling assumption rather than published data is marked `MODEL` in comments and is
// labelled as "game model" in the interface.
import type { Country, Scenario } from '../data';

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

// MODEL: how non-defence, non-interest spending is split when no breakdown is available. Rough
// shares typical of general government spending (IMF/OECD COFOG averages). Real per-country
// breakdowns are on the roadmap.
const SPLIT: Record<Exclude<BudgetKey, 'defense'>, number> = { welfare: 0.38, health: 0.19, education: 0.15, infrastructure: 0.13, administration: 0.15 };

export interface Nation {
  code: string;
  // Economy (current values)
  gdp: number; // billions USD, annual rate
  population: number; // millions
  inflation: number; // % per year
  unemployment: number | null; // %
  debt: number; // billions USD
  revenuePct: number; // % of GDP (the tax level)
  budget: Budget;
  interestRate: number; // effective % paid on debt
  lastGrowth: number; // % annualised, last month
  // Baselines from the data (the "status quo" the model compares policy against)
  base: { revenuePct: number; budget: Budget; growth: number; growthNext: number; inflation: number; unemployment: number | null; deficitPct: number; interestRate: number };
  // Politics (MODEL: no comparable published series exists for every country)
  approval: number;
  stability: number;
  // Armed forces
  active: number;
  reserve: number;
  paramilitary: number;
  targetActive: number;
  equipment: number; // MODEL: accumulated procurement stock, billions USD
  readiness: number; // MODEL: 0–100
  history: { m: string; gdp: number; debtPct: number; approval: number; growth: number }[];
}

export interface GameState {
  version: 1;
  date: string; // ISO yyyy-mm-dd
  player: string;
  nations: Record<string, Nation>;
  news: { date: string; text: string; tone?: 'good' | 'bad' }[];
}

const num = (c: Country, k: keyof Country['stats']) => c.stats[k]?.v;

export function createNation(c: Country): Nation | null {
  const gdp = num(c, 'gdp');
  const pop = num(c, 'population') ?? (num(c, 'populationWb') ? num(c, 'populationWb')! / 1e6 : undefined);
  if (!gdp || !pop) return null;
  const debtPct = num(c, 'debt') ?? 50;
  const balance = num(c, 'balance');
  let revenue = num(c, 'revenue');
  let expenditure = num(c, 'expenditure');
  if (revenue === undefined && expenditure !== undefined && balance !== undefined) revenue = expenditure + balance;
  if (expenditure === undefined && revenue !== undefined && balance !== undefined) expenditure = revenue - balance;
  revenue ??= 25; // MODEL fallback when the IMF has no fiscal data
  expenditure ??= revenue + 2;
  const interestPct = num(c, 'interest') ?? Math.max(0.3, debtPct * 0.025);
  const defense = Math.min(num(c, 'milexGdp') ?? 1.2, expenditure * 0.75);
  const rest = Math.max(2, expenditure - interestPct - defense);
  const budget: Budget = {
    defense,
    welfare: rest * SPLIT.welfare,
    health: rest * SPLIT.health,
    education: rest * SPLIT.education,
    infrastructure: rest * SPLIT.infrastructure,
    administration: rest * SPLIT.administration,
  };
  const growth = num(c, 'growth') ?? 2.5;
  const active = num(c, 'activeTroops') ?? 0;
  const milexBn = num(c, 'milex') ?? (gdp * defense) / 100;
  return {
    code: c.code,
    gdp,
    population: pop,
    inflation: num(c, 'inflation') ?? 3,
    unemployment: num(c, 'unemployment') ?? null,
    debt: (gdp * debtPct) / 100,
    revenuePct: revenue,
    budget,
    interestRate: debtPct > 1 ? (interestPct / debtPct) * 100 : 3,
    lastGrowth: growth,
    base: {
      revenuePct: revenue,
      budget: { ...budget },
      growth,
      growthNext: num(c, 'growthNext') ?? growth,
      inflation: num(c, 'inflation') ?? 3,
      unemployment: num(c, 'unemployment') ?? null,
      deficitPct: expenditure - revenue,
      interestRate: debtPct > 1 ? (interestPct / debtPct) * 100 : 3,
    },
    approval: 50,
    stability: 60,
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
    const n = createNation(c);
    if (n) nations[c.code] = n;
  }
  const p = sc.countries[player];
  const leader = p.headOfGovernment?.name || p.headOfState?.name;
  return {
    version: 1,
    date: sc.start,
    player,
    nations,
    news: [{ date: sc.start, text: `${leader ? leader + ' leads ' : 'You lead '}${p.name}. The world economy grows ${worldGrowth(nations).toFixed(1)}% this year, according to the IMF.` }],
  };
}

// ---- Derived figures ---------------------------------------------------------------------------
export const spendingPct = (n: Nation) => BUDGET_KEYS.reduce((s, k) => s + n.budget[k], 0) + interestPct(n);
export const interestPct = (n: Nation) => (n.debt / n.gdp) * n.interestRate;
export const deficitPct = (n: Nation) => spendingPct(n) - n.revenuePct;
export const debtPct = (n: Nation) => (n.debt / n.gdp) * 100;
export const gdpPerCapita = (n: Nation) => (n.gdp * 1e9) / (n.population * 1e6);
export const defenseBn = (n: Nation) => (n.gdp * n.budget.defense) / 100;
/** MODEL: yearly cost of one active service member, scaled to the country's income level. */
export const costPerSoldier = (n: Nation) => Math.max(4000, gdpPerCapita(n) * 1.1);
export const personnelBn = (n: Nation) => (n.active * costPerSoldier(n)) / 1e9;
/** MODEL: a single comparable military power figure. */
export function militaryPower(n: Nation) {
  const tech = Math.log10(Math.max(1000, gdpPerCapita(n))) - 2; // 1 at $1k per person, ~2.7 at $50k
  return Math.round(Math.pow(n.equipment + 1, 0.6) * Math.pow(n.active / 1000 + 1, 0.4) * tech * (0.5 + n.readiness / 200) * 10);
}
export function worldGrowth(nations: Record<string, Nation>) {
  let g = 0, w = 0;
  for (const n of Object.values(nations)) { g += n.lastGrowth * n.gdp; w += n.gdp; }
  return g / w;
}

// ---- Monthly step ------------------------------------------------------------------------------
export function stepMonth(st: GameState) {
  for (const n of Object.values(st.nations)) stepNation(n, n.history.length, n.code === st.player);
}

function stepNation(n: Nation, monthsElapsed: number, isPlayer: boolean) {
  const b = n.base;
  // IMF trend: the 2026 rate blending into the 2027 projection over the first year, then held.
  const trend = b.growth + (b.growthNext - b.growth) * Math.min(1, monthsElapsed / 12);
  const d = (k: BudgetKey) => n.budget[k] - b.budget[k];
  const dp = debtPct(n);
  // MODEL: policy effects on growth, in percentage points per percent of GDP shifted.
  let g = trend
    + 0.12 * d('infrastructure') + 0.06 * d('education') + 0.03 * d('health') + 0.02 * d('defense')
    - 0.14 * (n.revenuePct - b.revenuePct)
    - Math.min(2, Math.max(0, dp - 110) * 0.02) // high-debt drag
    - (n.stability < 30 ? (30 - n.stability) * 0.05 : 0);
  if (n.readiness < 20) g -= 0.2;
  n.lastGrowth = g;
  const prevGdp = n.gdp;
  n.gdp *= Math.pow(1 + g / 100, 1 / 12);
  // Inflation drifts to the IMF projection, pushed up by deficits above the status quo.
  const extraDeficit = Math.max(0, deficitPct(n) - b.deficitPct);
  n.inflation += (b.inflation + 0.25 * extraDeficit - n.inflation) * 0.12;
  n.gdp *= 1 + (n.inflation - b.inflation) / 100 / 12; // nominal effect
  if (n.unemployment !== null && b.unemployment !== null) {
    n.unemployment += (b.unemployment - 0.35 * (g - trend) - n.unemployment) * 0.15; // Okun's law (MODEL)
    n.unemployment = Math.max(0.5, n.unemployment);
  }
  // Public finances, monthly.
  const revenue = (n.gdp * n.revenuePct) / 100 / 12;
  const spending = (n.gdp * spendingPct(n)) / 100 / 12;
  n.debt = Math.max(0, n.debt + spending - revenue);
  // Borrowing costs rise slowly with debt above 90% of GDP (MODEL).
  const targetRate = b.interestRate + Math.max(0, dp - 90) * 0.01;
  n.interestRate += (targetRate - n.interestRate) * 0.02;
  // Population: about 0.9% a year on average; the IMF gives levels, not monthly paths (MODEL).
  n.population *= 1 + 0.009 / 12 * (n.gdp > prevGdp ? 1 : 0.8);

  // Armed forces: recruitment moves towards the target; spending left after pay buys equipment.
  const step = Math.sign(n.targetActive - n.active) * Math.min(Math.abs(n.targetActive - n.active), Math.max(500, n.active * 0.02));
  n.active = Math.max(0, n.active + step);
  const procurement = Math.max(0, defenseBn(n) - personnelBn(n)) / 12;
  n.equipment = n.equipment * (1 - 0.06 / 12) + procurement * 0.8;
  const payGap = defenseBn(n) / Math.max(0.01, personnelBn(n) * 1.6); // >1 means well funded
  n.readiness += (Math.max(5, Math.min(100, 45 + payGap * 30)) - n.readiness) * 0.1;

  // Politics (MODEL): approval reacts to services, taxes, jobs and prices.
  const u = n.unemployment !== null && b.unemployment !== null ? n.unemployment - b.unemployment : 0;
  const target = 50 + 2.4 * d('welfare') + 2.2 * d('health') + 1.4 * d('education') + 0.8 * d('infrastructure')
    - 3.2 * (n.revenuePct - b.revenuePct) - 2.5 * u - 0.8 * (n.inflation - b.inflation) + 1.2 * (g - trend);
  n.approval += (Math.max(2, Math.min(98, target)) - n.approval) * (isPlayer ? 0.18 : 0.1);
  n.stability += (Math.max(5, Math.min(95, 30 + n.approval * 0.6)) - n.stability) * 0.08;
}

export function recordHistory(st: GameState) {
  for (const n of Object.values(st.nations)) {
    n.history.push({ m: st.date.slice(0, 7), gdp: n.gdp, debtPct: debtPct(n), approval: n.approval, growth: n.lastGrowth });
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
