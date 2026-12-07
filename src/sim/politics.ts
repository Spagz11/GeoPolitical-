// Domestic politics: parliaments, governments, elections, leadership challenges, protests and coups.
//
// Starting facts (public/data/politics.json): seats by party in each lower house, the governing
// parties, the last and next elections, the scheduled national elections of 2026–2028 and the
// regime type (EIU Democracy Index). Leaders come from countries.json (checked by hand).
// Everything that happens after 1 Oct 2026 — vote swings, who wins, coalitions, challenges,
// protests and coups — is the game's model (MODEL).
import type { Scenario, PartyGroup } from '../data';
import type { GameState } from './model';
import { shiftRelation, type DiploState } from './diplomacy';

export type System = 'parliamentary' | 'presidential' | 'semi-presidential' | 'closed';
export type Regime = 'full democracy' | 'flawed democracy' | 'hybrid regime' | 'authoritarian';
export interface Party { name: string; link: string | null; seats: number; color: string; position: number | null; leader: string | null; gov: boolean; votes?: number; votes0?: number }
export interface Leader { name: string; party: string | null; since: string; game?: boolean }
export interface Upcoming { date: string; type: 'executive' | 'legislative' | 'general'; body: string; real: boolean }
export interface PolEvent { date: string; text: string }
export interface PolState {
  system: System;
  regime: Regime | null;
  regimeScore: number | null;
  parties: Party[];
  seats: number;
  head: Leader; // head of government
  state: Leader; // head of state
  upcoming: Upcoming[];
  history: PolEvent[];
  protest: number; // 0–100 (MODEL)
  lowMonths: number; // months with approval under 32
  /** Consecutive elections the current head of government's side has won (cost of ruling grows). */
  terms?: number;
  honeymoon: number; // months left
  junta: number; // month index until which a military government rules (0 = none)
  lastLeg: string | null;
  /** Form of government and titles changed in the game (Events tab), shown instead of the 1 Oct 2026 data. */
  form?: string;
  stateTitle?: string;
  officialName?: string;
  /** The country's name changed in the game. */
  renamed?: string;
}
export type PolMap = Record<string, PolState>;
type St = GameState & { diplo: DiploState; pol: PolMap };

/** Incumbents barred from the next executive election by term limits (constitutional provisions). */
const TERM_LIMITED: Record<string, string> = {
  USA: 'Twenty-second Amendment: two terms', FRA: 'Constitution, art. 6: two consecutive terms', PHL: 'Constitution, art. VII sec. 4: one term',
};
/** Executive terms in years, where known (constitutions); others default to 5 (MODEL). */
const EXEC_TERM: Record<string, number> = { USA: 4, BRA: 4, ARG: 4, COL: 4, CHL: 4, PER: 5, FRA: 5, RUS: 6, PHL: 6, MEX: 6, KOR: 5, IDN: 5, NGA: 4, KEN: 5, ZAF: 5, TUR: 5, IRN: 4, UKR: 5, POL: 5, PRT: 5, AUT: 6, FIN: 6, IRL: 7, ISL: 4 };
/** Countries where a party's chair is not its presidential candidate. */
const CHAIR_NOT_CANDIDATE = new Set(['USA']);
/** Seats ∝ votes^k under plurality systems (MODEL; the "cube law" is k = 3 for two parties). */
const FPTP_EXP = 1.6;
const FALLBACK_COLORS = ['#5c6bc0', '#ef5350', '#26a69a', '#ffa726', '#8d6e63', '#ab47bc', '#78909c', '#9ccc65', '#ec407a', '#29b6f6'];

const addMonths = (d: string, m: number) => { const [y, mo] = d.split('-').map(Number); const t = y * 12 + (mo - 1) + m; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}${d.length > 7 ? d.slice(7) : ''}`; };
const ym = (d: string) => d.slice(0, 7);
const words: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7 };
function termYears(s: string) {
  const m = s.toLowerCase().match(/(\d+|two|three|four|five|six|seven)\s*(?:-|\s)?years?/);
  return m ? (words[m[1]] ?? +m[1]) : 0;
}
function systemOf(sc: Scenario, code: string): System {
  const c = sc.countries[code];
  const g = (c.government || []).join(' ').toLowerCase();
  if (/absolute monarchy|military junta|one-party|theocra|islamic emirate/.test(g)) return 'closed';
  if (/semi-presidential/.test(g)) return 'semi-presidential';
  if (/presidential/.test(g) || (c.headOfStateOffice && c.headOfStateOffice === c.headOfGovernmentOffice) || !c.headOfGovernment) return 'presidential';
  return 'parliamentary';
}

export function initPolitics(sc: Scenario): PolMap {
  const out: PolMap = {};
  const P = sc.politics;
  for (const [code, c] of Object.entries(sc.countries)) {
    if (!c.playable) continue;
    const leg = P.legislatures[code];
    const reg = P.regime[code];
    const hogParties = (c.headOfGovernment?.parties || c.headOfState?.parties || []).map((x) => x.toLowerCase());
    let parties: Party[] = (leg?.groups || []).filter((g: PartyGroup) => g.seats > 0).map((g, i) => ({
      name: g.name, link: g.link, seats: g.seats, color: g.color || FALLBACK_COLORS[i % FALLBACK_COLORS.length],
      position: g.position ?? null, leader: g.leader ?? null, gov: g.side === 'government',
    }));
    // Governing parties: marked in the source, else the head of government's own party.
    if (!parties.some((p) => p.gov)) for (const p of parties) if (hogParties.some((h) => h === p.name.toLowerCase() || h === (p.link || '').toLowerCase())) p.gov = true;
    parties = parties.sort((a, b) => b.seats - a.seats);
    // Vote shares (MODEL): seat shares, undoing the winner's bonus where seats are won by plurality.
    const fptp = /first-past-the-post|plurality|majoritarian|single-member/i.test(leg?.votingSystem || '');
    const raw = parties.map((x) => (fptp ? Math.pow(x.seats, 1 / FPTP_EXP) : x.seats));
    const rs = raw.reduce((a, b) => a + b, 0) || 1;
    parties.forEach((x, i) => { x.votes = raw[i] / rs; x.votes0 = x.votes; });
    const hogParty = parties.find((p) => p.gov)?.name || c.headOfGovernment?.parties?.[0] || null;
    // Upcoming elections: the scheduled calendar first, then the chamber's own next-election date.
    const upcoming: Upcoming[] = P.elections.filter((e) => e.country === code && e.date >= P.asOf && e.type !== 'referendum')
      .map((e) => ({ date: e.date, type: e.type as Upcoming['type'], body: e.body, real: true }));
    if (leg && !upcoming.some((u) => u.type !== 'executive') && leg.nextElection && leg.nextElection >= P.asOf) upcoming.push({ date: leg.nextElection, type: 'legislative', body: leg.name, real: true });
    const system = systemOf(sc, code);
    // Parliamentary systems: presidents (where any) are chosen indirectly; the game leaves them be.
    const queue = system === 'parliamentary' ? upcoming.filter((u) => u.type !== 'executive') : upcoming;
    // Presidential systems with no date on the calendar: expected one term after the president took office (MODEL).
    if ((system === 'presidential' || system === 'semi-presidential') && !queue.some((u) => u.type !== 'legislative') && c.headOfState?.since) {
      const term = EXEC_TERM[code] || 5;
      let d = c.headOfState.since.slice(0, 7);
      while (d < P.asOf.slice(0, 7)) d = addMonths(d, term * 12);
      queue.push({ date: d, type: 'executive', body: 'President', real: false });
    }
    queue.sort((a, b) => a.date.localeCompare(b.date));
    out[code] = {
      system, regime: reg?.type ?? null, regimeScore: reg?.score ?? null,
      parties, seats: leg?.seats || parties.reduce((s, p) => s + p.seats, 0),
      head: { name: c.headOfGovernment?.name || c.headOfState?.name || '—', party: hogParty, since: c.headOfGovernment?.since || c.headOfState?.since || '' },
      state: { name: c.headOfState?.name || '—', party: c.headOfState?.parties?.[0] || null, since: c.headOfState?.since || '' },
      upcoming: queue, history: [], protest: 0, lowMonths: 0, honeymoon: 0, junta: 0, lastLeg: leg?.lastElection ?? null,
    };
  }
  return out;
}

export const govSeats = (p: PolState) => p.parties.filter((x) => x.gov).reduce((s, x) => s + x.seats, 0);
export const competitive = (p: PolState) => p.system !== 'closed' && p.regime !== 'authoritarian' && !p.junta;

// ---- Elections (MODEL) -----------------------------------------------------------------------------
const noise = (sd: number) => (Math.random() + Math.random() + Math.random() - 1.5) * sd * 1.4;
/** New seat shares after a swing against (or towards) the governing parties. */
/**
 * MODEL: the "cost of ruling" — governing parties lose about 2.25 points of the vote per election
 * on average (Nannestad & Paldam, studies of European elections); here it grows by half again for
 * each further consecutive term.
 */
const COST_OF_RULING = 2.25;
function vote(p: PolState, approval: number, fptp: boolean, midterm: boolean) {
  const total = p.seats || p.parties.reduce((s, x) => s + x.seats, 0) || 1;
  // Votes drift back towards each party's starting support between elections, then swing.
  let v = p.parties.map((x) => { const v0 = x.votes0 ?? x.seats / total; const now = x.votes ?? v0; return now + (v0 - now) * 0.15; });
  const gov = p.parties.map((x) => x.gov);
  const govShare = v.reduce((s, x, i) => s + (gov[i] ? x : 0), 0);
  // Incumbents gain or lose about a third of a point per approval point away from 50, minus wear;
  // a president's party loses ground in mid-term elections.
  const swing = (approval - 50) * 0.35 - COST_OF_RULING * (1 + 0.5 * (p.terms || 0)) - (midterm ? 3 : 0) + noise(4);
  const target = Math.min(0.85, Math.max(0.05, govShare + swing / 100));
  const k = govShare > 0 ? target / govShare : 1, ko = govShare < 1 ? (1 - target) / (1 - govShare) : 1;
  v = v.map((s, i) => Math.max(0.001, s * (gov[i] ? k : ko) * (1 + noise(0.1))));
  const vs = v.reduce((a, b) => a + b, 0);
  v = v.map((x) => x / vs);
  p.parties.forEach((x, i) => (x.votes = v[i]));
  // Seats: proportional, or with a winner's bonus under plurality systems.
  const w = fptp ? v.map((x) => Math.pow(x, FPTP_EXP)) : v;
  const sum = w.reduce((a, b) => a + b, 0);
  const raw = w.map((x) => (x / sum) * total);
  const seats = raw.map(Math.floor);
  let left = total - seats.reduce((a, b) => a + b, 0);
  raw.map((r, i) => ({ i, f: r - Math.floor(r) })).sort((a, b) => b.f - a.f).forEach(({ i }) => { if (left > 0) { seats[i]++; left--; } });
  p.parties.forEach((x, i) => (x.seats = seats[i]));
}
/**
 * Government formation (MODEL): incumbents with a majority stay. Otherwise each of the three
 * largest parties tries to build a majority with partners close to it on the left–right scale
 * (within 1.5 points; parties with unknown positions are not counted on). The first that
 * succeeds governs; if none can, the incumbents carry on as a minority government.
 */
function formGovernment(p: PolState) {
  const total = p.seats || 1;
  if (p.parties.some((x) => x.gov) && govSeats(p) > total / 2) return false;
  const sorted = [...p.parties].sort((a, b) => b.seats - a.seats);
  // A government that lost its majority goes last: opposition parties get the first chance to
  // build one (MODEL).
  const oldLead = [...p.parties].filter((x) => x.gov).sort((a, b) => b.seats - a.seats)[0];
  const order = sorted.slice(0, 3).sort((a, b) => Number(a === oldLead) - Number(b === oldLead));
  for (const lead of order) {
    const dist = (x: Party) => (lead.position !== null && x.position !== null ? Math.abs(lead.position - x.position) : 99);
    const coalition = [lead];
    let seats = lead.seats;
    for (const x of sorted.filter((y) => y !== lead && dist(y) <= 1.5).sort((a, b) => dist(a) - dist(b) || b.seats - a.seats)) { if (seats > total / 2) break; coalition.push(x); seats += x.seats; }
    if (seats > total / 2) { for (const x of p.parties) x.gov = coalition.includes(x); return true; }
  }
  if (!p.parties.some((x) => x.gov)) { sorted[0].gov = true; return true; }
  // No majority anywhere: the largest mainstream party (not far left or far right, whom others
  // refuse to support) governs as a minority if it now outnumbers the old government's party.
  const main = sorted.find((x) => x.position === null || Math.abs(x.position) < 2.5);
  if (main && oldLead && main !== oldLead && main.seats > oldLead.seats) { for (const x of p.parties) x.gov = x === main; return true; }
  return false;
}

function newLeader(sc: Scenario, code: string, p: PolState, party: Party | undefined, date: string, presidential: boolean): Leader {
  if (!party) return { name: presidential ? 'Independent candidate' : 'Opposition leader', party: null, since: date, game: true };
  // Party leaders are known as of 2026; after eight years (or once they have stood down) the game
  // does not assume they still lead.
  const stale = +date.slice(0, 4) - 2026 > 8 || p.history.some((h) => party.leader && h.text.includes(`${party.leader} stood down`));
  const useChair = party.leader && !stale && !(presidential && CHAIR_NOT_CANDIDATE.has(code));
  return { name: useChair ? party.leader! : `${party.name} ${presidential ? 'candidate' : 'leader'}`, party: party.name, since: date, game: true };
}

function runElection(sc: Scenario, st: St, code: string, e: Upcoming): string | null {
  const p = st.pol[code], n = st.nations[code], cn = sc.countries[code]?.name || code;
  if (!n) return null;
  const date = st.date;
  if (!competitive(p)) {
    p.history.unshift({ date, text: `${e.body} election held; the ruling ${p.head.party ? p.head.party : 'government'} stays in power (not competitive, game model).` });
    return `${cn} holds ${e.type === 'executive' ? 'presidential' : e.body} elections; the government stays in power.`;
  }
  const fptp = /first-past-the-post|plurality|majoritarian|single-member/i.test(sc.politics.legislatures[code]?.votingSystem || '');
  const lines: string[] = [];
  const legislative = e.type !== 'executive' && p.parties.length >= 2;
  // Long-serving leaders stand down before the election (MODEL: after 12 years in office or three
  // election wins in a row); their party goes into the vote with a new leader.
  const yearsIn = p.head.since ? (+date.slice(0, 4) - +p.head.since.slice(0, 4)) : 0;
  if (p.system !== 'presidential' && p.head.party && (yearsIn >= 12 || (p.terms || 0) >= 3)) {
    const old = p.head.name;
    p.head = { name: `New ${p.head.party} leader`, party: p.head.party, since: date, game: true };
    p.terms = 0;
    lines.push(`${old} stood down after ${yearsIn} years; the ${p.head.party} chose a new leader.`);
    p.history.unshift({ date, text: `${old} stood down after ${yearsIn} years.` });
  }
  if (legislative) {
    const before = p.head.party;
    const midterm = p.system === 'presidential' && e.type === 'legislative';
    vote(p, n.approval, fptp, midterm);
    const changed = p.system === 'presidential' ? false : formGovernment(p);
    p.lastLeg = date;
    const lead = [...p.parties].sort((a, b) => b.seats - a.seats)[0];
    lines.push(`${lead.name} wins most seats (${lead.seats} of ${p.seats}).`);
    if (p.system === 'parliamentary' || p.system === 'semi-presidential') {
      const govLead = p.parties.filter((x) => x.gov).sort((a, b) => b.seats - a.seats)[0];
      if (changed && govLead && govLead.name !== before) {
        p.head = newLeader(sc, code, p, govLead, date, false);
        p.terms = 0;
        p.honeymoon = 12; n.approval = Math.max(n.approval, 56);
        const partners = p.parties.filter((x) => x.gov && x !== govLead).map((x) => x.name);
        lines.push(`New government: ${p.head.name} (${govLead.name})${partners.length ? ` with ${partners.slice(0, 3).join(', ')}` : ''}.`);
      } else { p.terms = (p.terms || 0) + 1; lines.push(`${p.head.name}'s government ${govSeats(p) > p.seats / 2 ? 'keeps its majority' : 'stays on as a minority government'}.`); }
    }
  }
  if (e.type === 'executive' || (e.type === 'general' && p.system !== 'parliamentary')) {
    const holdP = Math.min(0.9, Math.max(0.1, 0.5 + (n.approval - 50) * 0.025 + noise(0.08)));
    const incumbent = p.system === 'presidential' ? p.head : p.state;
    // The incumbent's party as it sits in parliament; else the largest governing party.
    const govParties = p.parties.filter((x) => x.gov).sort((a, b) => b.seats - a.seats);
    const incumbentParty = (incumbent.party && p.parties.some((x) => x.name === incumbent.party) ? incumbent.party : null) || govParties[0]?.name || incumbent.party;
    const opp = p.parties.filter((x) => x.name !== incumbentParty && !x.gov).sort((a, b) => b.seats - a.seats)[0];
    let winner: Leader;
    if (Math.random() < holdP) {
      const limited = TERM_LIMITED[code] && !incumbent.game;
      winner = limited ? { ...newLeader(sc, code, p, p.parties.find((x) => x.name === incumbentParty), date, true), party: incumbentParty } : { ...incumbent, since: incumbent.since };
      lines.push(limited ? `${winner.name} holds the presidency for the ${incumbentParty || 'governing party'}.` : `${incumbent.name} is re-elected.`);
    } else {
      winner = newLeader(sc, code, p, opp, date, true);
      lines.push(`${winner.name} wins the presidency${opp ? ` for the ${opp.name}` : ''}, defeating the ${incumbentParty || 'government'}.`);
    }
    if (winner.name !== incumbent.name) {
      if (p.system === 'presidential') { p.head = winner; p.state = winner; for (const x of p.parties) x.gov = x.name === winner.party; }
      else p.state = winner;
      p.honeymoon = 12; n.approval = Math.max(n.approval, 56);
    }
  }
  if (!lines.length) lines.push(n.approval >= 45 ? 'The government holds on (no seat data; game model).' : 'The government loses ground (no seat data; game model).');
  const text = `${e.type === 'executive' ? 'Presidential' : e.body} election: ${lines.join(' ')}`;
  p.history.unshift({ date, text });
  p.history = p.history.slice(0, 30);
  return `${cn} — ${text}`;
}

/** Schedule the next election of the same kind after one is held (MODEL where no date is set). */
function reschedule(sc: Scenario, code: string, p: PolState, e: Upcoming, date: string) {
  if (p.upcoming.some((u) => u.type === e.type || (e.type !== 'executive' && u.type !== 'executive'))) return;
  const leg = sc.politics.legislatures[code];
  const years = e.type === 'executive' ? EXEC_TERM[code] || 5 : termYears(leg?.termLength || '') || 4;
  p.upcoming.push({ date: ym(addMonths(date, years * 12)), type: e.type, body: e.body === 'Constituent assembly' ? 'Parliament' : e.body, real: false });
  p.upcoming.sort((a, b) => a.date.localeCompare(b.date));
}

// ---- Monthly step ----------------------------------------------------------------------------------
export interface PolNews { text: string; tone?: 'good' | 'bad'; involves: string[]; major: boolean }
export function politicsMonth(sc: Scenario, st: St): PolNews[] {
  const news: PolNews[] = [];
  const month = ym(st.date);
  for (const [code, p] of Object.entries(st.pol)) {
    const n = st.nations[code];
    if (!n) continue;
    const big = n.gdp > 300 || code === st.player;
    // Honeymoon after a new government; wear after years in office (MODEL).
    const yearsIn = p.head.since ? Math.max(0, (+month.slice(0, 4) - +p.head.since.slice(0, 4))) : 0;
    const offset = (p.honeymoon > 0 ? 6 * (p.honeymoon / 12) : 0) - Math.min(10, Math.max(0, yearsIn - 2) * 2);
    n.approval = Math.max(2, Math.min(98, n.approval + offset * 0.1));
    if (p.honeymoon > 0) p.honeymoon--;

    // Elections due this month.
    while (p.upcoming.length && ym(p.upcoming[0].date) <= month) {
      const e = p.upcoming.shift()!;
      if (p.junta && st.months < p.junta) { p.history.unshift({ date: st.date, text: `${e.body} election postponed by the military government.` }); reschedule(sc, code, p, { ...e }, addMonths(st.date, 24)); continue; }
      const t = runElection(sc, st, code, e);
      if (t) news.push({ text: t, involves: [code], major: big, tone: undefined });
      reschedule(sc, code, p, e, st.date);
    }

    // Protests build when approval and stability fall (MODEL); repression damps them.
    const target = Math.max(0, (38 - n.approval) * 2.6) + (n.stability < 30 ? 15 : 0);
    const before = p.protest;
    p.protest += (target * (competitive(p) ? 1 : 0.6) - p.protest) * 0.2;
    if (before < 50 && p.protest >= 50) news.push({ text: `Mass protests against the government of ${sc.countries[code].name}.`, tone: 'bad', involves: [code], major: big });
    if (p.protest > 40) n.stability = Math.max(0, n.stability - (p.protest - 40) * 0.03);

    // Leadership challenge in parliamentary democracies after a long slump.
    p.lowMonths = n.approval < 32 ? p.lowMonths + 1 : 0;
    if (competitive(p) && p.system === 'parliamentary' && p.lowMonths >= 8 && Math.random() < 0.04) {
      const party = p.parties.find((x) => x.name === p.head.party);
      const old = p.head.name;
      p.head = { name: `New ${party?.name || 'party'} leader`, party: p.head.party, since: st.date, game: true };
      p.lowMonths = 0; p.honeymoon = 8; n.approval += 6;
      const t = `${old} is ousted as leader of the ${party?.name || 'governing party'} after a long slump in the polls; a new leader takes over as head of government.`;
      p.history.unshift({ date: st.date, text: t });
      news.push({ text: `${sc.countries[code].name}: ${t}`, involves: [code], major: big });
    }
    // Snap election when protests are huge in a democracy.
    if (competitive(p) && p.protest > 65 && p.system !== 'presidential' && !p.upcoming.some((u) => u.date <= addMonths(st.date, 6)) && Math.random() < 0.05) {
      p.upcoming.unshift({ date: ym(addMonths(st.date, 2)), type: 'legislative', body: sc.politics.legislatures[code]?.name || 'Parliament', real: false });
      const t = `The government calls a snap election amid mass protests.`;
      p.history.unshift({ date: st.date, text: t });
      news.push({ text: `${sc.countries[code].name}: ${t}`, involves: [code], major: big });
    }

    // Coups (MODEL): rare, mostly where regimes are weak, unstable and protests run high.
    if (p.junta && st.months >= p.junta) p.junta = 0;
    // Monthly odds (MODEL): about 1 in 2,000 for hybrid regimes, 1 in 3,000 for autocracies, far
    // higher under juntas and in crises; democracies only in deep crisis.
    const crisis = n.stability < 25 && p.protest > 60;
    const base = p.junta ? 0.002 : p.regime === 'authoritarian' ? 0.0003 : p.regime === 'hybrid regime' ? 0.0005 : p.regime === 'flawed democracy' && crisis ? 0.0004 : 0;
    const risk = base * (n.stability < 30 ? 3 : 1) * (p.protest > 60 ? 3 : 1) * (/junta|military/i.test((sc.countries[code].government || []).join(' ')) ? 3 : 1);
    if (code !== st.player && risk && Math.random() < risk) news.push(coup(sc, st, code));
  }
  return news;
}

export function coup(sc: Scenario, st: St, code: string): PolNews {
  const p = st.pol[code], n = st.nations[code], cn = sc.countries[code].name;
  const old = p.head.name;
  const junta: Leader = { name: 'Military council', party: null, since: st.date, game: true };
  p.head = junta; p.state = junta;
  for (const x of p.parties) x.gov = false;
  p.junta = st.months + 36; p.regime = 'authoritarian';
  n.stability = Math.max(5, n.stability - 20); n.approval = 45; p.protest *= 0.5;
  // Regional bodies suspend coup governments; democracies cool (MODEL, as with recent coups).
  for (const org of ['AU', 'ECOWAS']) {
    const m = st.diplo.orgs[org];
    if (m?.includes(code)) { st.diplo.suspended[org] = [...new Set([...(st.diplo.suspended[org] || []), code])]; }
  }
  for (const [c, q] of Object.entries(st.pol)) if (c !== code && (q.regime === 'full democracy' || q.regime === 'flawed democracy')) shiftRelation(st, c, code, -8);
  const t = `Military coup: the armed forces depose ${old} and suspend the constitution.`;
  p.history.unshift({ date: st.date, text: t });
  return { text: `${cn}: ${t}`, tone: 'bad', involves: [code], major: true };
}

/** Player action: call an early parliamentary election (MODEL). */
export function callSnapElection(sc: Scenario, st: St): { ok: boolean; text: string } {
  const p = st.pol[st.player];
  if (!p || !competitive(p) || p.system === 'presidential' || p.parties.length < 2) return { ok: false, text: 'Your system does not allow early parliamentary elections.' };
  if (p.upcoming.some((u) => u.type !== 'executive' && u.date <= addMonths(st.date, 6))) return { ok: false, text: 'An election is already due within six months.' };
  p.upcoming = p.upcoming.filter((u) => u.type === 'executive');
  p.upcoming.unshift({ date: ym(addMonths(st.date, 2)), type: 'legislative', body: sc.politics.legislatures[st.player]?.name || 'Parliament', real: false });
  p.history.unshift({ date: st.date, text: 'You called a snap election for two months from now.' });
  return { ok: true, text: 'You called a snap election. Voters go to the polls in two months; the result follows your approval rating.' };
}
