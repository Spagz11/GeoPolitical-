// Loads the static scenario data produced by scripts/ (see README "Data pipeline").

export interface Stat { v: number; y: number; s: string }
export type StatKey =
  | 'gdp' | 'gdpNext' | 'growth' | 'growthNext' | 'gdpPerCapita' | 'gdpPpp' | 'inflation' | 'inflationNext'
  | 'population' | 'unemployment' | 'debt' | 'balance' | 'currentAccount' | 'revenue' | 'expenditure' | 'interest'
  | 'areaKm2' | 'lifeExpectancy' | 'urbanPct' | 'gini' | 'internetPct' | 'exportsPct' | 'importsPct' | 'populationWb'
  | 'literacyPct' | 'electricityPct' | 'resourceRentsPct'
  | 'milex' | 'milexGdp' | 'milexGov' | 'activeTroops' | 'reserveTroops' | 'paramilitary'
  | 'healthGovPct' | 'educationPct' | 'taxRevenuePct' | 'incomeTaxShare' | 'goodsTaxShare' | 'customsShare' | 'socialContribShare' | 'tariffWeighted';

export interface Leader { name: string; since: string | null; parties?: string[]; note?: string }

export interface Country {
  code: string;
  name: string;
  officialName: string;
  status: 'sovereign' | 'partially-recognised' | 'unrecognised' | 'disputed' | 'antarctica';
  units: string[];
  neighbors: string[];
  areaKm2: number;
  continent: string | null;
  subregion: string | null;
  capital: string | null;
  capitalLonLat: [number, number] | null;
  currency: string | null;
  currencyCode: string | null;
  government: string[];
  headOfStateOffice: string | null;
  headOfGovernmentOffice: string | null;
  headOfState: Leader | null;
  headOfGovernment: Leader | null;
  leaderSource: 'wikidata' | 'checked' | null;
  leaderSourceUrl?: string;
  flag: string | null;
  playable: boolean;
  stats: Partial<Record<StatKey, Stat>>;
}

export interface Unit {
  id: string;
  name: string;
  longName: string;
  country: string;
  status: string;
  areaKm2: number;
  bbox: [number, number, number, number];
  label: [number, number];
  layer: number;
  neighbors: string[];
  /** Present on overlay units: an area held by someone other than the recognised government. */
  control?: {
    kind: 'occupied' | 'contested' | 'breakaway' | 'administered' | 'non-state';
    controller: string | null; // ISO code of a state, or a non-state actor key (e.g. 'RSF')
    claimant: string;
    note: string;
    source: string;
    sourceUrl: string;
    sources: string[] | null;
  };
}

export interface Conflict {
  id: number;
  tier: 'major' | 'minor' | 'conflict' | 'skirmish';
  name: string;
  started: number | null;
  subconflicts: string[];
  locations: string[];
  fatalities: { cumulative: { n: number; atLeast: boolean } | null; y2025: { n: number; atLeast: boolean } | null; y2026: { n: number; atLeast: boolean } | null };
  wiki: string | null;
}

export interface SourceRef { label: string; url: string }
export interface Rating { rating: string; outlook: string | null; date: string | null }
export interface Sanction { target: string; by: string[]; level: 'comprehensive' | 'broad' | 'partial'; note: string; sources: string[] }
export interface Economy {
  sources: Record<'tax' | 'rating' | 'policyRate' | 'energy', SourceRef>;
  tax: Record<string, { corporate: number | null; incomeTop: number | null; vat: number | null; vatText: string; source?: string }>;
  rating: Record<string, Partial<Record<'sp' | 'moodys' | 'fitch', Rating>>>;
  ratingScale: string[];
  policyRate: Record<string, { rate: number; since: string | null; union: string | null }>;
  energy: Record<string, Partial<Record<'oil_production' | 'oil_consumption' | 'gas_production' | 'gas_consumption' | 'coal_production' | 'coal_consumption' | 'electricity_generation' | 'renewables_share_elec' | 'nuclear_share_elec' | 'fossil_share_elec' | 'primary_energy_consumption', { v: number; y: number }>>>;
  policy: {
    oil: { brent: number; date: string; note: string; preWarBrent: number; preWarNote: string; sources: string[] };
    tariffs: Record<string, { rate: number; note: string; sources: string[] }>;
    sanctions: Sanction[];
    groups: Record<string, string[]>;
  };
  euroArea: string[];
}
export interface Trade {
  source: string;
  sourceUrl: string;
  reporters: Record<string, { year: number | null; mirror: boolean }>;
  /** flows[A][B] = [exports A→B, imports A←B] in $bn per year */
  flows: Record<string, Record<string, [number, number]>>;
}

export interface Organisation { id: string; name: string; qid: string; kind: 'defence' | 'union' | 'security' | 'bloc' | 'economic'; note: string; members: string[]; sources?: string[] }
export interface Diplomacy {
  sources: Record<'organisations' | 'voting' | 'relations', string>;
  organisations: Organisation[];
  idealPoints: Record<string, { v: number; y: number }>;
  noRelations: { a: string; b: string; note: string }[];
  treaties: { a: string; b: string; name: string; weight: number; source: string }[];
  designations: { by: string; penalty: number; name: string; note: string; source: string; list: string[] }[];
  hostilities: { a: string; b: string; level: 'war' | 'hostile'; note: string; sources: string[] }[];
  suspended: Record<string, Record<string, { note: string; sources: string[] }>>;
}

export const FORCE_KEYS = ['tanks', 'aircraft', 'helicopters', 'carriers', 'amphibious', 'cruisers', 'destroyers', 'frigates', 'corvettes', 'nuclearSubs', 'subs', 'satellites'] as const;
export type ForceKey = (typeof FORCE_KEYS)[number];
export interface Military {
  sources: { equipment: string; equipmentUrl: string; nuclear: string; nuclearUrls: string[] };
  equipment: Record<string, Partial<Record<ForceKey, number>> & { _fix?: { note: string; sources: string[] } }>;
  nuclear: Record<string, { warheads: number; year: number; note?: string }>;
  unsc: { permanent: string[]; elected: { code: string; from: number; to: number }[]; presidencyOct2026: string; presidencyNote: string; sources: string[] };
}
export interface Region {
  id: string; name: string; type: string; country: string; areaKm2: number;
  bbox: [number, number, number, number]; label: [number, number];
  occupied: { by: string; share: number } | null;
  neighbors: number[];
  /** Population from Wikidata (value and year), null where unknown. */
  pop: { v: number; y: number | null; src: string } | null;
  /** Share of the country's population and output (0–1); outEst = output share estimated from population. */
  popShare: number; outShare: number; outEst: boolean;
}

export interface Briefing { title: string; text: string; sources: string[] }
export interface Situation {
  briefing: Briefing[];
  notMapped: { area: string; note: string; sources: string[] }[];
  actors: Record<string, { name: string; short: string; color: string }>;
}

export interface GlobeGeometry {
  ringCoords: Float32Array; // lon,lat pairs
  ringTable: Uint32Array; // start, count, unit, isHole
  meshPos: Float32Array; // lon,lat pairs
  meshUnit: Uint16Array;
  meshIdx: Uint32Array;
}

export interface PartyGroup { name: string; link: string | null; seats: number; color: string | null; side: 'government' | 'opposition' | 'support' | null; position?: number; leader?: string }
export interface Legislature {
  name: string; article: string; revision: number; revisionDate: string; houseType: string; seats: number; termLength: string;
  lastElection: string | null; nextElection: string | null; votingSystem: string; groups: PartyGroup[];
}
export interface ElectionEvent { date: string; country: string; type: 'executive' | 'legislative' | 'general' | 'referendum'; body: string; article: string; source: string }
export interface Politics {
  asOf: string;
  sources: Record<string, string>;
  legislatures: Record<string, Legislature>;
  elections: ElectionEvent[];
  regime: Record<string, { type: 'full democracy' | 'flawed democracy' | 'hybrid regime' | 'authoritarian'; score: number | null }>;
}

export interface Agreements { asOf: string; note: string; agreements: { name: string; inForce: string; source: string }[]; pairs: Record<string, number[]> }
export interface RegionSources { population: string; output: Record<string, { kind: string; text: string; url?: string }>; outputDefault: string }

export interface Movement {
  id: string; name: string; country: string; status: string; autonomy: boolean; note: string; source: string;
  referendums: { year: number; yes: number; note?: string; source: string }[];
  regions: string[]; // region ids (adm1 codes)
}

export interface Dispute { by: string; holder: string; regions: string[]; note: string; source: string }

export interface Scenario {
  start: string;
  name: string;
  sources: Record<string, string>;
  countries: Record<string, Country>;
  units: Unit[];
  geo: GlobeGeometry;
  conflicts: { source: string; sourceUrl: string; tiers: Record<string, string>; conflicts: Conflict[] };
  situation: Situation;
  economy: Economy;
  trade: Trade;
  diplomacy: Diplomacy;
  military: Military;
  regions: Region[];
  regionGeo: GlobeGeometry;
  politics: Politics;
  agreements: Agreements;
  regionSources: RegionSources;
  movements: Movement[];
  disputes: Dispute[];
  /** World Bank WGI political stability estimate (about −2.5 to +2.5) by country. */
  stability: { source: string; sourceUrl: string; year: number; values: Record<string, number> };
}

const base = import.meta.env.BASE_URL;

/** A binary data file; the claude.ai artifact build ships it as base64 text instead (.b64.txt). */
async function loadBin(name: string): Promise<ArrayBuffer> {
  // Inside a claude.ai artifact (window.claude exists) only the text copy is published.
  if (!('claude' in window)) try { const r = await fetch(base + name); if (r.ok && !(r.headers.get('content-type') || '').includes('text/html')) return await r.arrayBuffer(); } catch { /* fall through */ }
  const t = (await (await fetch(base + name + '.b64.txt')).text()).trim();
  const raw = atob(t);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out.buffer;
}

export async function loadScenario(onProgress?: (p: number) => void): Promise<Scenario> {
  let done = 0;
  const tick = () => onProgress?.(++done / 17);
  const [countriesJson, units, bin, conflicts, situation, economy, trade, diplomacy, military, regions, regionBin, politics, agreements, regionSources, movements, disputes, stability] = await Promise.all([
    fetch(base + 'data/countries.json').then((r) => r.json()).finally(tick),
    fetch(base + 'data/units.json').then((r) => r.json()).finally(tick),
    loadBin('data/globe.bin').finally(tick),
    fetch(base + 'data/conflicts.json').then((r) => r.json()).finally(tick),
    fetch(base + 'data/situation.json').then((r) => r.json()).finally(tick),
    fetch(base + 'data/economy.json').then((r) => r.json()).finally(tick),
    fetch(base + 'data/trade.json').then((r) => r.json()).finally(tick),
    fetch(base + 'data/diplomacy.json').then((r) => r.json()).finally(tick),
    fetch(base + 'data/military.json').then((r) => r.json()).finally(tick),
    fetch(base + 'data/regions.json').then((r) => r.json()).finally(tick),
    loadBin('data/regions.bin').finally(tick),
    fetch(base + 'data/politics.json').then((r) => r.json()).finally(tick),
    fetch(base + 'data/agreements.json').then((r) => r.json()).finally(tick),
    fetch(base + 'data/region-sources.json').then((r) => r.json()).finally(tick),
    fetch(base + 'data/movements.json').then((r) => r.json()).finally(tick),
    fetch(base + 'data/disputes.json').then((r) => r.json()).finally(tick),
    fetch(base + 'data/stability.json').then((r) => r.json()).finally(tick),
  ]);
  return {
    start: countriesJson.scenario.start,
    name: countriesJson.scenario.name,
    sources: countriesJson.sources,
    countries: countriesJson.countries,
    units,
    geo: parseGlobe(bin),
    conflicts,
    situation,
    economy,
    trade,
    diplomacy,
    military,
    regions,
    regionGeo: parseGlobe(regionBin),
    politics,
    agreements,
    regionSources,
    movements: movements.movements,
    disputes: disputes.disputes,
    stability,
  };
}

function parseGlobe(buf: ArrayBuffer): GlobeGeometry {
  const h = new Uint32Array(buf, 0, 8);
  if (h[0] !== 0x31454f47) throw new Error('globe.bin: bad header');
  const [, nRingPts, nRings, nVerts, nIdx] = h;
  let o = 32;
  const ringCoords = new Float32Array(buf, o, nRingPts * 2); o += nRingPts * 8;
  const ringTable = new Uint32Array(buf, o, nRings * 4); o += nRings * 16;
  const meshPos = new Float32Array(buf, o, nVerts * 2); o += nVerts * 8;
  const meshUnit = new Uint16Array(buf, o, nVerts); o += (nVerts + (nVerts % 2)) * 2;
  const meshIdx = new Uint32Array(buf, o, nIdx);
  return { ringCoords, ringTable, meshPos, meshUnit, meshIdx };
}

export const SOURCE_LABEL: Record<string, string> = {
  weo: 'IMF WEO Oct 2026',
  fm: 'IMF Fiscal Monitor',
  fpp: 'IMF Public Finances',
  wb: 'World Bank WDI',
  sipri: 'SIPRI Milex 2026',
  iiss: 'IISS Military Balance',
};
