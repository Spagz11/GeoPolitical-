// The UN Security Council: real membership for 2026 and 2027, the monthly presidency, draft
// resolutions, votes and vetoes, and what adopted resolutions do.
// Membership and the October 2026 presidency are data (see data-overrides/military-2026-10.json);
// which drafts are tabled, how members vote and the effects are the game's model (MODEL).
import type { Scenario } from '../data';
import { relation, shiftRelation, type DiploState } from './diplomacy';
import { flowKey, sanctioned, type GameState } from './model';
import { activeWars, type WarState, type War } from './war';

type St = GameState & { diplo: DiploState; war: WarState; unsc: UnscState };
export type Vote = 'yes' | 'no' | 'abstain';
export type DraftKind = 'ceasefire' | 'condemn' | 'sanctions' | 'humanitarian' | 'peacekeeping';
export interface Draft {
  id: number; kind: DraftKind; target: string; warId?: number; sponsor: string; title: string;
  tabled: string; votes?: Record<string, Vote>; result?: 'adopted' | 'vetoed' | 'failed'; vetoedBy?: string[]; voted?: string;
}
export interface UnscState {
  pending: Draft[]; history: Draft[]; nextId: number; playerVotes: Record<number, Vote>;
  /** Members elected in the game after the real 2027–2028 intake. */
  elected: { code: string; from: number; to: number }[];
}

// UN short names, which decide the presidency order (English alphabetical).
const UN_NAME: Record<string, string> = { RUS: 'Russian Federation', GBR: 'United Kingdom', USA: 'United States', COD: 'Democratic Republic of the Congo', TTO: 'Trinidad and Tobago' };
const unName = (sc: Scenario, c: string) => UN_NAME[c] || sc.countries[c]?.name || c;

let gameElected: { code: string; from: number; to: number }[] = [];
/** Members for the year of `date`: real terms through 2028, then those elected in the game. */
export function councilMembers(sc: Scenario, date: string) {
  const y = Number(date.slice(0, 4));
  const u = sc.military.unsc;
  return [...u.permanent, ...[...u.elected, ...gameElected].filter((e) => e.from <= y && y <= e.to).map((e) => e.code)];
}
export function bindUnsc(st: { unsc: UnscState }) { st.unsc.elected ||= []; gameElected = st.unsc.elected; }
export const isPermanent = (sc: Scenario, c: string) => sc.military.unsc.permanent.includes(c);

/** Council president for the month of `date`, rotating from the real October 2026 presidency. */
export function presidency(sc: Scenario, date: string) {
  let prev = sc.military.unsc.presidencyOct2026;
  let y = 2026, m = 10;
  const ty = Number(date.slice(0, 4)), tm = Number(date.slice(5, 7));
  while (y < ty || (y === ty && m < tm)) {
    m++; if (m > 12) { m = 1; y++; }
    const list = councilMembers(sc, `${y}-01-01`).map((c) => ({ c, n: unName(sc, c) })).sort((a, b) => a.n.localeCompare(b.n));
    const prevName = unName(sc, prev);
    prev = (list.find((x) => x.n.localeCompare(prevName) > 0) || list[0]).c;
  }
  return prev;
}

export const initUnsc = (): UnscState => ({ pending: [], history: [], nextId: 1, playerVotes: {}, elected: [] });
const nm = (sc: Scenario, c: string) => sc.countries[c]?.name || c;

function title(sc: Scenario, kind: DraftKind, target: string, w?: War) {
  switch (kind) {
    case 'ceasefire': return `Call for an immediate ceasefire in the ${w?.name ?? 'conflict'}`;
    case 'condemn': return `Condemning ${nm(sc, target)}'s use of force`;
    case 'sanctions': return `Sanctions on ${nm(sc, target)}`;
    case 'humanitarian': return `Humanitarian access and protection of civilians in ${nm(sc, target)}`;
    case 'peacekeeping': return `Peacekeeping mission in ${nm(sc, target)}`;
  }
}

export function tableDraft(sc: Scenario, st: St, kind: DraftKind, target: string, sponsor: string, warId?: number): Draft {
  const w = warId ? st.war.wars.find((x) => x.id === warId) : undefined;
  const d: Draft = { id: st.unsc.nextId++, kind, target, warId, sponsor, title: title(sc, kind, target, w), tabled: st.date };
  st.unsc.pending.push(d);
  return d;
}

/** MODEL: how a council member votes. */
export function memberVote(sc: Scenario, st: St, m: string, d: Draft): Vote {
  if (m === st.player && st.unsc.playerVotes[d.id]) return st.unsc.playerVotes[d.id];
  if (m === d.sponsor) return 'yes';
  const t = d.target;
  if (d.kind === 'humanitarian' || d.kind === 'peacekeeping') return m === t || relation(sc, st, m, t) > 50 && isPermanent(sc, m) && d.kind === 'peacekeeping' ? 'abstain' : 'yes';
  if (d.kind === 'ceasefire') {
    const w = st.war.wars.find((x) => x.id === d.warId);
    if (!w) return 'yes';
    if (w.attackers.includes(m)) return isPermanent(sc, m) ? 'no' : 'abstain';
    const closeToAttacker = w.attackers.some((a) => relation(sc, st, m, a) >= 45);
    return closeToAttacker ? 'abstain' : 'yes';
  }
  // Condemnation and sanctions.
  if (m === t) return 'no';
  const r = relation(sc, st, m, t);
  if (d.kind === 'sanctions') return r >= 20 ? 'no' : r >= -15 ? 'abstain' : 'yes';
  return r >= 30 ? 'no' : r >= 0 ? 'abstain' : 'yes';
}

export interface UnNews { text: string; tone?: 'good' | 'bad'; involves: string[] }

/** Each month: put pending drafts to the vote, then table new drafts from the situation. */
export function unscMonth(sc: Scenario, st: St): UnNews[] {
  const news: UnNews[] = [];
  bindUnsc(st);
  // June elections (MODEL): each outgoing elected member is replaced by a country from the same
  // continent that is not on the council, favouring larger economies.
  if (st.date.slice(5, 7) === '06') {
    const y = Number(st.date.slice(0, 4));
    const all = [...sc.military.unsc.elected, ...st.unsc.elected];
    const leaving = all.filter((e) => e.to === y);
    const staying = new Set(councilMembers(sc, `${y + 1}-01-01`));
    const chosen: string[] = [];
    if (!all.some((e) => e.from === y + 1)) for (const l of leaving) {
      const cont = sc.countries[l.code]?.continent;
      const pool = Object.keys(st.nations).filter((c) => sc.countries[c]?.continent === cont && !staying.has(c) && !chosen.includes(c) && c !== l.code && !sc.military.unsc.permanent.includes(c));
      const weights = pool.map((c) => Math.sqrt(st.nations[c].gdp) + 5);
      let r = Math.random() * weights.reduce((a, b) => a + b, 0);
      const pick = pool.find((_, i) => (r -= weights[i]) <= 0) || pool[0];
      if (pick) { chosen.push(pick); st.unsc.elected.push({ code: pick, from: y + 1, to: y + 2 }); }
    }
    if (chosen.length) news.push({ text: `The General Assembly elects ${chosen.map((c) => nm(sc, c)).join(', ')} to the Security Council for ${y + 1}–${y + 2} (game).`, involves: chosen });
  }
  const members = councilMembers(sc, st.date);
  // Votes on drafts tabled in an earlier month (so the player can vote).
  for (const d of [...st.unsc.pending]) {
    if (d.tabled.slice(0, 7) === st.date.slice(0, 7)) continue;
    const votes: Record<string, Vote> = {};
    for (const m of members) votes[m] = memberVote(sc, st, m, d);
    const yes = Object.values(votes).filter((v) => v === 'yes').length;
    const vetoes = members.filter((m) => isPermanent(sc, m) && votes[m] === 'no');
    d.votes = votes; d.voted = st.date;
    d.result = vetoes.length ? 'vetoed' : yes >= 9 ? 'adopted' : 'failed';
    d.vetoedBy = vetoes;
    st.unsc.pending = st.unsc.pending.filter((x) => x !== d);
    st.unsc.history.unshift(d);
    st.unsc.history = st.unsc.history.slice(0, 40);
    const count = `${yes} in favour, ${Object.values(votes).filter((v) => v === 'no').length} against, ${Object.values(votes).filter((v) => v === 'abstain').length} abstaining`;
    news.push({
      text: d.result === 'adopted' ? `Security Council adopts: ${d.title} (${count}).` : d.result === 'vetoed' ? `${vetoes.map((v) => nm(sc, v)).join(' and ')} vetoed: ${d.title}.` : `Security Council rejects: ${d.title} (${count}).`,
      tone: d.result === 'adopted' ? 'good' : undefined, involves: [d.target, d.sponsor, ...vetoes],
    });
    if (d.result === 'adopted') applyResolution(sc, st, d, votes, news);
  }
  // New drafts (MODEL): at most four on the agenda at once.
  const onAgenda = (kind: DraftKind, key: string | number) => st.unsc.pending.some((x) => x.kind === kind && (x.warId === key || x.target === key)) || st.unsc.history.slice(0, 8).some((x) => x.kind === kind && (x.warId === key || x.target === key));
  const pickSponsor = (exclude: string[], cond: (m: string) => boolean) => {
    const c = members.filter((m) => !exclude.includes(m) && m !== st.player && cond(m));
    return c[Math.floor(Math.random() * c.length)];
  };
  for (const w of activeWars(st)) {
    if (st.unsc.pending.length >= 4) break;
    const parties = [...w.attackers, ...w.defenders];
    if (w.origin === 'game' && !onAgenda('condemn', w.attackers[0]) && Math.random() < 0.5) {
      const s = pickSponsor(parties, (m) => relation(sc, st, m, w.attackers[0]) < 0);
      if (s) news.push({ text: `${nm(sc, s)} tables a draft at the Security Council: ${tableDraft(sc, st, Math.random() < 0.35 ? 'sanctions' : 'condemn', w.attackers[0], s, w.id).title}.`, involves: [s, w.attackers[0]] });
    } else if (!onAgenda('ceasefire', w.id) && Math.random() < 0.15) {
      const s = pickSponsor(parties, (m) => parties.every((p) => relation(sc, st, m, p) > -40));
      if (s) news.push({ text: `${nm(sc, s)} tables a draft at the Security Council: ${tableDraft(sc, st, 'ceasefire', w.attackers[0], s, w.id).title}.`, involves: [s, ...parties] });
    }
  }
  // Humanitarian crises from the conflict list (major wars without an interstate war entry).
  if (st.unsc.pending.length < 4 && Math.random() < 0.08) {
    const crisis = sc.conflicts.conflicts.filter((c) => c.tier === 'major').map((c) => c.locations[0]).filter((t) => st.nations[t] && !onAgenda('humanitarian', t));
    const t = crisis[Math.floor(Math.random() * crisis.length)];
    const s = t && pickSponsor([t], () => true);
    if (t && s) news.push({ text: `${nm(sc, s)} tables a draft at the Security Council: ${tableDraft(sc, st, 'humanitarian', t, s).title}.`, involves: [s, t] });
  }
  return news;
}

function applyResolution(sc: Scenario, st: St, d: Draft, votes: Record<string, Vote>, news: UnNews[]) {
  if (d.kind === 'ceasefire') {
    const w = st.war.wars.find((x) => x.id === d.warId);
    if (w && !w.ended) for (const c of [...w.attackers, ...w.defenders]) w.exhaustion[c] = Math.min(100, (w.exhaustion[c] || 0) + 12);
  } else if (d.kind === 'condemn') {
    for (const [m, v] of Object.entries(votes)) if (v === 'yes') shiftRelation(st, m, d.target, -8);
    shiftRelation(st, st.player, d.target, st.player === d.target ? 0 : -2);
  } else if (d.kind === 'sanctions') {
    // Binding on every member state; close friends of the target drag their feet (MODEL).
    let n = 0;
    for (const c of Object.keys(st.nations)) {
      if (c === d.target || sanctioned(st, c, d.target) || relation(sc, st, c, d.target) >= 30) continue;
      st.sanctions.push({ by: c, target: d.target, level: 'broad', since: st.date, player: true });
      for (const k of [flowKey(c, d.target), flowKey(d.target, c)]) st.trade[k] ??= 1;
      n++;
    }
    news.push({ text: `${n} countries begin applying UN sanctions on ${nm(sc, d.target)}.`, tone: 'bad', involves: [d.target] });
  } else if (d.kind === 'peacekeeping' || d.kind === 'humanitarian') {
    const n = st.nations[d.target];
    if (n) n.stability = Math.min(95, n.stability + (d.kind === 'peacekeeping' ? 5 : 2));
  }
}
