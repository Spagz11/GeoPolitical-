// Diplomacy: relations between countries, alliances and blocs, diplomatic actions and how AI
// governments react to them.
//
// Relations start from data — UN General Assembly voting (Bailey, Strezhnev & Voeten), shared
// membership of alliances and blocs on 1 Oct 2026, sanctions in force, interstate hostilities,
// missing diplomatic relations and trade ties. How much each of those counts, and everything that
// happens afterwards, is the game's model (marked MODEL).
import type { Scenario } from '../data';
import { flowKey, sanctioned, imposeSanctions, liftSanctions, type GameState } from './model';

export type DiploAction = 'visit' | 'aid' | 'deal' | 'condemn' | 'cut' | 'restore' | 'sanction' | 'embargo' | 'lift' | 'join' | 'leave';

export interface Offer { from: string; kind: 'deal'; expires: number }

export interface DiploState {
  /** Relation changes since the start, keyed 'A|B' with A < B. */
  rel: Record<string, number>;
  /** Month index from which an action is available again, keyed 'action|code'. */
  cooldowns: Record<string, number>;
  /** Current members of each organisation (suspended members kept separately). */
  orgs: Record<string, string[]>;
  suspended: Record<string, string[]>;
  /** Pairs without diplomatic relations, 'A|B'. */
  noRel: string[];
  /** Trade agreements signed in the game, 'A|B'. */
  deals: string[];
  /** Retaliatory tariffs on the player's goods, by country (percentage points). */
  retaliation: Record<string, number>;
  offers: Offer[];
  /** Approved applications waiting for ratification. */
  accessions?: { org: string; country: string; until: number }[];
}

const pair = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

// MODEL: how much shared membership adds to relations.
const ORG_WEIGHT: Record<string, number> = {
  NATO: 30, EU: 25, CSTO: 22, AES: 25, AUKUS: 18, FiveEyes: 18, Quad: 10, GCC: 15, EAEU: 12, Mercosur: 12, ASEAN: 10, G7: 10,
  SCO: 8, BRICS: 8, ECOWAS: 8, ArabLeague: 6, CIS: 5, CoE: 5, AU: 5, OIC: 4, OPEC: 4, Commonwealth: 4, OAS: 3, G20: 2,
};
/** Organisations a country can apply to join, and who is eligible (MODEL: simplified rules). */
const POST_SOVIET = ['ARM', 'AZE', 'BLR', 'EST', 'GEO', 'KAZ', 'KGZ', 'LTU', 'LVA', 'MDA', 'RUS', 'TJK', 'TKM', 'UKR', 'UZB'];
export const JOINABLE: Record<string, { rule: string; ok: (sc: Scenario, c: string) => boolean; unanimous: boolean }> = {
  NATO: { rule: 'European or North American countries; every member must agree', ok: (sc, c) => ['Europe', 'North America'].includes(sc.countries[c]?.continent || ''), unanimous: true },
  EU: { rule: 'European countries; every member must agree', ok: (sc, c) => sc.countries[c]?.continent === 'Europe' || c === 'CYP', unanimous: true },
  BRICS: { rule: 'Any country; decided by consensus of members', ok: () => true, unanimous: true },
  SCO: { rule: 'Countries in Asia or Europe', ok: (sc, c) => ['Asia', 'Europe'].includes(sc.countries[c]?.continent || ''), unanimous: true },
  CSTO: { rule: 'Former Soviet republics', ok: (_, c) => POST_SOVIET.includes(c), unanimous: true },
  EAEU: { rule: 'Former Soviet republics', ok: (_, c) => POST_SOVIET.includes(c), unanimous: true },
  ASEAN: { rule: 'South-East Asian countries', ok: (sc, c) => sc.countries[c]?.subregion === 'South-Eastern Asia', unanimous: true },
  Mercosur: { rule: 'South American countries', ok: (sc, c) => sc.countries[c]?.continent === 'South America', unanimous: true },
  AU: { rule: 'African countries', ok: (sc, c) => sc.countries[c]?.continent === 'Africa', unanimous: false },
  OAS: { rule: 'Countries in the Americas', ok: (sc, c) => ['North America', 'South America'].includes(sc.countries[c]?.continent || ''), unanimous: false },
  CoE: { rule: 'European countries', ok: (sc, c) => sc.countries[c]?.continent === 'Europe', unanimous: false },
  ECOWAS: { rule: 'West African countries', ok: (sc, c) => sc.countries[c]?.subregion === 'Western Africa', unanimous: false },
  OPEC: { rule: 'Net oil exporters', ok: (sc, c) => { const e = sc.economy.energy[c]; return !!e?.oil_production && (e.oil_production.v > (e.oil_consumption?.v ?? 0) * 1.5); }, unanimous: true },
};
/** Organisations whose members trade more freely with each other (MODEL: ±15% on trade). */
const TRADE_BLOCS = ['EU', 'EAEU', 'Mercosur', 'ASEAN', 'ECOWAS', 'GCC'];

export function initDiplomacy(sc: Scenario): DiploState {
  const orgs: Record<string, string[]> = {}, suspended: Record<string, string[]> = {};
  for (const o of sc.diplomacy.organisations) {
    const sus = Object.keys(sc.diplomacy.suspended[o.id] || {});
    suspended[o.id] = sus.filter((c) => o.members.includes(c));
    orgs[o.id] = o.members.filter((c) => !sus.includes(c));
  }
  return { rel: {}, cooldowns: {}, orgs, suspended, noRel: sc.diplomacy.noRelations.map((x) => pair(x.a, x.b)), deals: [], retaliation: {}, offers: [] };
}

// ---- Relations ---------------------------------------------------------------------------------
export interface RelationParts { voting: number | null; blocs: { id: string; w: number }[]; designation: { name: string; v: number } | null; sanctions: number; claims: number; hostility: { level: string; note: string } | null; noRelations: boolean; trade: number; changes: number; total: number;
  /** At war now, or the lasting penalty of a past war in the game. */
  war: { now: boolean; past: number; since?: string } }

/** Shares of A's trade with B (0–1). */
const monthsBetween = (from: string, to: string) => { const [y1, m1] = from.split('-').map(Number), [y2, m2] = to.split('-').map(Number); return (y2 - y1) * 12 + (m2 - m1); };
function tradeShare(sc: Scenario, a: string, b: string) {
  const fa = sc.trade.flows[a];
  if (!fa?.[b]) return 0;
  const tot = Object.values(fa).reduce((s, v) => s + v[0] + v[1], 0) || 1;
  return (fa[b][0] + fa[b][1]) / tot;
}

export function relationParts(sc: Scenario, st: GameState & { diplo: DiploState }, a: string, b: string): RelationParts {
  const d = st.diplo;
  const ia = sc.diplomacy.idealPoints[a]?.v, ib = sc.diplomacy.idealPoints[b]?.v;
  // MODEL: distance 0 → +30, 2 → 0 (typical for countries on different sides), 4+ → −30.
  const voting = ia !== undefined && ib !== undefined ? Math.max(-30, Math.min(30, 30 - 15 * Math.abs(ia - ib))) : null;
  const blocs: { id: string; w: number }[] = [];
  for (const [id, members] of Object.entries(d.orgs)) if (members.includes(a) && members.includes(b)) blocs.push({ id, w: ORG_WEIGHT[id] ?? 3 });
  for (const t of sc.diplomacy.treaties) if ((t.a === a && t.b === b) || (t.a === b && t.b === a)) blocs.push({ id: t.name, w: t.weight });
  const blocSum = Math.min(50, blocs.reduce((s, x) => s + x.w, 0));
  const sanc = (sanctioned(st, a, b) ? -25 : 0) + (sanctioned(st, b, a) ? -25 : 0);
  let h = sc.diplomacy.hostilities.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a)) || null;
  // Wars between the two in the game. A war of 1 Oct 2026 that has since ended: hostile, no longer at war.
  const wars = (st as { war?: { wars: { attackers: string[]; defenders: string[]; start: string; ended?: string; limited?: boolean }[] } }).war?.wars || [];
  const between = wars.filter((w) => (w.attackers.includes(a) && w.defenders.includes(b)) || (w.attackers.includes(b) && w.defenders.includes(a)));
  const live = between.find((w) => !w.ended);
  if (h?.level === 'war' && between.length && !live) h = { ...h, level: 'hostile', note: `ceasefire since ${between.map((w) => w.ended!).sort().pop()!.slice(0, 7)} after ${h.note.replace(/\.$/, '')}` };
  // MODEL: a past war in the game weighs on relations: −45 for a full war, −20 for a border war,
  // fading to nothing over 15 years.
  let past = 0;
  for (const w of between) {
    if (!w.ended) continue;
    const years = (monthsBetween(w.ended, st.date)) / 12;
    past = Math.min(past, -(w.limited ? 20 : 45) * Math.max(0, 1 - years / 15));
  }
  past = Math.round(past);
  // Public territorial claims either way (MODEL: −12, −2 per extra province, at most −40).
  const wst = (st as { war?: { claims?: { by: string; region: number }[]; owner?: Record<number, string> } }).war;
  const ownerOf = (i: number) => wst?.owner?.[i] ?? sc.regions[i].country;
  const nClaims = (wst?.claims || []).filter((c) => (c.by === a && ownerOf(c.region) === b) || (c.by === b && ownerOf(c.region) === a)).length;
  const claims = nClaims ? -Math.min(40, 12 + 2 * (nClaims - 1)) : 0;
  const des = sc.diplomacy.designations.find((x) => (x.by === a && x.list.includes(b)) || (x.by === b && x.list.includes(a)));
  const noRel = d.noRel.includes(pair(a, b));
  const trade = Math.round(Math.min(10, (tradeShare(sc, a, b) + tradeShare(sc, b, a)) * 40));
  const changes = d.rel[pair(a, b)] || 0;
  let total = (voting ?? 0) + blocSum + (des ? des.penalty : 0) + Math.max(-40, sanc) + (noRel ? -30 : 0) + trade + changes + claims + past;
  if (h) total = h.level === 'war' ? Math.min(total, -85) : total - 35;
  if (live) total = Math.min(total, live.limited ? -60 : -85);
  total = Math.max(-100, Math.min(100, Math.round(total)));
  return { voting: voting === null ? null : Math.round(voting), blocs, designation: des ? { name: des.name, v: des.penalty } : null, sanctions: Math.max(-40, sanc), claims, hostility: h ? { level: h.level, note: h.note } : null, noRelations: noRel, trade, changes: Math.round(changes), total, war: { now: !!live, past, since: live?.start } };
}
export const relation = (sc: Scenario, st: GameState & { diplo: DiploState }, a: string, b: string) => relationParts(sc, st, a, b).total;

export function relationLabel(v: number, war = false) {
  if (war) return 'At war';
  return v >= 60 ? 'Close ally' : v >= 30 ? 'Friendly' : v >= 8 ? 'Cordial' : v > -8 ? 'Neutral' : v > -30 ? 'Cool' : v > -60 ? 'Hostile' : 'Very hostile';
}
export const shiftRelation = (st: GameState & { diplo: DiploState }, a: string, b: string, v: number) => {
  shift(st, a, b, v);
};
const shift = (st: GameState & { diplo: DiploState }, a: string, b: string, v: number) => {
  const k = pair(a, b);
  st.diplo.rel[k] = Math.max(-80, Math.min(80, (st.diplo.rel[k] || 0) + v));
};
export const membersOf = (st: GameState & { diplo: DiploState }, org: string) => st.diplo.orgs[org] || [];
export const orgsOf = (st: GameState & { diplo: DiploState }, code: string) => Object.entries(st.diplo.orgs).filter(([, m]) => m.includes(code)).map(([id]) => id);

// ---- Actions -----------------------------------------------------------------------------------
const COOLDOWN: Partial<Record<DiploAction, number>> = { visit: 6, aid: 3, deal: 6, condemn: 3, cut: 12, restore: 6, join: 12 };
export function cooldownLeft(st: GameState & { diplo: DiploState }, action: DiploAction, target: string) {
  return Math.max(0, (st.diplo.cooldowns[`${action}|${target}`] || 0) - st.months);
}
/** MODEL: aid package size, $bn: 0.02% of the donor's GDP, at least $50 million. */
export const aidAmount = (st: GameState) => Math.max(0.05, st.nations[st.player].gdp * 0.0002);

/** MODEL: probability that a country accepts a trade agreement, or that a bloc admits you. */
export function dealChance(sc: Scenario, st: GameState & { diplo: DiploState }, target: string) {
  const r = relation(sc, st, st.player, target);
  if (r < 15 || sanctioned(st, st.player, target) || sanctioned(st, target, st.player)) return 0;
  return Math.max(0, Math.min(0.95, (r - 15) / 45 + (tradeShare(sc, target, st.player) > 0.05 ? 0.15 : 0)));
}
export function joinChance(sc: Scenario, st: GameState & { diplo: DiploState }, org: string) {
  const j = JOINABLE[org];
  if (!j || !j.ok(sc, st.player) || membersOf(st, org).includes(st.player)) return 0;
  const rels = membersOf(st, org).map((m) => relation(sc, st, st.player, m));
  if (!rels.length) return 0;
  const key = j.unanimous ? Math.min(...rels) : rels.reduce((a, b) => a + b, 0) / rels.length;
  return Math.max(0, Math.min(0.9, (key - 20) / 50));
}

export interface ActionResult { ok: boolean; text: string; tone?: 'good' | 'bad' }

export function doAction(sc: Scenario, st: GameState & { diplo: DiploState }, action: DiploAction, target: string): ActionResult {
  const me = st.player, d = st.diplo;
  const name = sc.countries[target]?.name || sc.diplomacy.organisations.find((o) => o.id === target)?.name || target;
  const setCd = () => { if (COOLDOWN[action]) d.cooldowns[`${action}|${target}`] = st.months + COOLDOWN[action]!; };
  if (cooldownLeft(st, action, target) > 0) return { ok: false, text: 'Not available again yet.' };
  switch (action) {
    case 'visit': {
      if (d.noRel.includes(pair(me, target))) return { ok: false, text: `You have no diplomatic relations with ${name}.` };
      shift(st, me, target, 8); setCd();
      return { ok: true, text: `State visit to ${name}. Relations improve.`, tone: 'good' };
    }
    case 'aid': {
      const amt = aidAmount(st);
      st.nations[me].debt += amt; // paid from the budget, so it adds to borrowing
      shift(st, me, target, 12); setCd();
      return { ok: true, text: `You sent $${amt >= 1 ? amt.toFixed(1) + ' billion' : Math.round(amt * 1000) + ' million'} in aid to ${name}.`, tone: 'good' };
    }
    case 'deal': {
      const a = assessDeal(sc, st, target);
      if (a.covered) return { ok: false, text: a.summary };
      setCd();
      if (a.ok) {
        signDealSides(sc, st, target);
        const bt = tradeBloc(st, target), bm = tradeBloc(st, me);
        return { ok: true, text: bt || bm ? `Trade agreement signed between ${bm ? the(sc, bm) : 'you'} and ${the(sc, bt || target)}. Trade will grow.` : `${name} signed a trade agreement with you. Trade between you will grow.`, tone: 'good' };
      }
      return { ok: false, text: a.summary, tone: 'bad' };
    }
    case 'condemn': {
      shift(st, me, target, -10); setCd();
      // Countries hostile to the target appreciate it (MODEL).
      for (const h of sc.diplomacy.hostilities) {
        const other = h.a === target ? h.b : h.b === target ? h.a : null;
        if (other && other !== me) shift(st, me, other, 3);
      }
      return { ok: true, text: `You publicly condemned ${name}.` };
    }
    case 'cut': {
      if (!d.noRel.includes(pair(me, target))) d.noRel.push(pair(me, target));
      shift(st, me, target, -20); setCd();
      // Without embassies, trade shrinks too (MODEL: about 30%).
      for (const k of [flowKey(me, target), flowKey(target, me)]) { st.flowMods[k] = (st.flowMods[k] ?? 1) * 0.7; st.trade[k] ??= 1; }
      return { ok: true, text: `You broke off diplomatic relations with ${name} and expelled its diplomats.`, tone: 'bad' };
    }
    case 'restore': {
      if (relation(sc, st, me, target) < -55) return { ok: false, text: `${name} refuses to restore relations.`, tone: 'bad' };
      d.noRel = d.noRel.filter((x) => x !== pair(me, target));
      shift(st, me, target, 10); setCd();
      for (const k of [flowKey(me, target), flowKey(target, me)]) if (st.flowMods[k]) st.flowMods[k] = Math.min(1, st.flowMods[k] / 0.7);
      return { ok: true, text: `You restored diplomatic relations with ${name}.`, tone: 'good' };
    }
    case 'sanction': {
      imposeSanctions(st, target); // the sanction itself lowers relations (see relationParts)
      const res = [`You imposed sanctions on ${name}.`];
      // AI reaction (MODEL): counter-sanctions if the target can afford them; its allies cool.
      const tgt = st.nations[target], mine = st.nations[me];
      if (tgt && mine && (tgt.gdp > mine.gdp * 0.1 || relation(sc, st, me, target) < -40) && !sanctioned(st, target, me)) {
        st.sanctions.push({ by: target, target: me, level: 'broad', since: st.date, player: true });
        res.push(`${name} retaliated with sanctions of its own.`);
      }
      const allies = allyCountries(sc, st, target).filter((x) => x !== me);
      for (const a of allies) shift(st, me, a, -6);
      if (allies.length) res.push(`Its allies (${allies.slice(0, 4).map((x) => sc.countries[x]?.name || x).join(', ')}${allies.length > 4 ? '…' : ''}) are displeased.`);
      return { ok: true, text: res.join(' '), tone: 'bad' };
    }
    case 'embargo': {
      // Full embargo (MODEL: cuts trade both ways by about 90%); upgrades existing sanctions.
      const had = sanctioned(st, me, target);
      if (had) had.level = 'comprehensive'; else { imposeSanctions(st, target, 'comprehensive'); shift(st, me, target, -5); }
      for (const k of [flowKey(me, target), flowKey(target, me)]) st.trade[k] ??= 1;
      shift(st, me, target, -10);
      return { ok: true, text: `You imposed a full trade embargo on ${name}. Trade between you falls by about 90% over the coming months.`, tone: 'bad' };
    }
    case 'lift': {
      liftSanctions(st, target);
      shift(st, me, target, 5);
      return { ok: true, text: `You lifted your sanctions on ${name}.`, tone: 'good' };
    }
    case 'join': {
      const a = assessJoin(sc, st, target);
      if (!a.ok) { setCd(); return { ok: false, text: `Application to ${the(sc, target)} turned down. ${a.summary}`, tone: 'bad' }; }
      const months = a.months ?? 6;
      if (months <= 1) { completeAccession(sc, st, target, me); return { ok: true, text: `You have joined ${the(sc, target)}.`, tone: 'good' }; }
      (d.accessions ||= []).push({ org: target, country: me, until: st.months + months });
      return { ok: true, text: `The ${name} accepted your application. Membership takes effect once members ratify it, in about ${months} months.`, tone: 'good' };
    }
    case 'leave': {
      const members = membersOf(st, target).filter((m) => m !== me);
      d.orgs[target] = members;
      for (const m of members) shift(st, me, m, -12);
      if (TRADE_BLOCS.includes(target)) for (const m of members) setFlowMod(st, me, m, 0.85);
      return { ok: true, text: `You have left ${the(sc, target)}.${TRADE_BLOCS.includes(target) ? ' Trade with its members will fall as barriers go up.' : ''}`, tone: 'bad' };
    }
  }
  return { ok: false, text: 'Unknown action.' };
}

function completeAccession(sc: Scenario, st: GameState & { diplo: DiploState }, org: string, c: string) {
  const d = st.diplo;
  d.orgs[org] = [...membersOf(st, org).filter((m) => m !== c), c];
  if (TRADE_BLOCS.includes(org)) for (const m of membersOf(st, org)) if (m !== c) setFlowMod(st, c, m, 1.15);
  // Neutral countries pay a domestic price for joining a military alliance (MODEL).
  const n = st.nations[c];
  if (n && NEUTRAL[c] && sc.diplomacy.organisations.find((o) => o.id === org)?.kind === 'defence') n.approval = Math.max(2, n.approval - NEUTRAL_APPROVAL_COST);
}
function setFlowMod(st: GameState, a: string, b: string, f: number) {
  for (const k of [flowKey(a, b), flowKey(b, a)]) { st.flowMods[k] = (st.flowMods[k] ?? 1) * f; st.trade[k] ??= 1; }
}

/** Countries that would side with `code`: fellow members of defence alliances or close allies. */
export function allyCountries(sc: Scenario, st: GameState & { diplo: DiploState }, code: string) {
  const out = new Set<string>();
  for (const o of sc.diplomacy.organisations) if (['defence'].includes(o.kind) && membersOf(st, o.id).includes(code)) for (const m of membersOf(st, o.id)) if (m !== code) out.add(m);
  for (const t of sc.diplomacy.treaties) if (t.weight >= 20) { if (t.a === code) out.add(t.b); if (t.b === code) out.add(t.a); }
  return [...out];
}

/** Call when the player changes their tariff: partners respond in kind (MODEL). */
export function tariffReaction(sc: Scenario, st: GameState & { diplo: DiploState }, delta: number): ActionResult[] {
  if (Math.abs(delta) < 2) return [];
  const me = st.player;
  const partners = Object.keys(sc.trade.flows[me] || {}).sort((a, b) => tradeShare(sc, me, b) - tradeShare(sc, me, a)).slice(0, 12);
  const out: ActionResult[] = [];
  const retaliators: string[] = [];
  for (const p of partners) {
    if (!st.nations[p]) continue;
    if (delta > 0) {
      shift(st, me, p, -Math.min(15, delta * 1.5));
      if (relation(sc, st, me, p) < 45 && !st.diplo.deals.includes(pair(me, p))) {
        const r = Math.round(delta * 0.8 * 10) / 10;
        st.diplo.retaliation[p] = (st.diplo.retaliation[p] || 0) + r;
        st.flowMods[flowKey(me, p)] = (st.flowMods[flowKey(me, p)] ?? 1) * Math.max(0.3, 1 - 0.02 * r);
        st.trade[flowKey(me, p)] ??= 1;
        retaliators.push(sc.countries[p]?.name || p);
      }
    } else {
      shift(st, me, p, Math.min(8, -delta));
    }
  }
  if (retaliators.length) out.push({ ok: true, text: `${retaliators.slice(0, 5).join(', ')}${retaliators.length > 5 ? ` and ${retaliators.length - 5} more` : ''} retaliated with tariffs on your exports.`, tone: 'bad' });
  return out;
}

/** Monthly diplomacy: changes fade, offers arrive and expire (MODEL). */
export function diplomacyMonth(sc: Scenario, st: GameState & { diplo: DiploState }): { text: string; tone?: 'good' | 'bad' }[] {
  const d = st.diplo, me = st.player, news: { text: string; tone?: 'good' | 'bad' }[] = [];
  for (const k of Object.keys(d.rel)) { d.rel[k] *= 0.985; if (Math.abs(d.rel[k]) < 0.5) delete d.rel[k]; }
  // (Wars set their own floor in relationParts, so fading changes never make enemies friendlier.)
  d.offers = d.offers.filter((o) => o.expires > st.months);
  // Ratification of approved applications: checked again when due; a member that now objects stalls it.
  for (const a of [...(d.accessions || [])]) {
    if (a.until > st.months) continue;
    const name = sc.diplomacy.organisations.find((o) => o.id === a.org)?.name || a.org;
    const check = a.country === me ? assessJoin(sc, st, a.org) : null;
    // The pending entry itself makes assessJoin report "already being ratified": look past it.
    const blocked = check && !check.ok && !/already being ratified/.test(check.summary) ? check.summary : null;
    if (blocked) { if (a.until === st.months) news.push({ text: `Ratification of your ${name} membership has stalled. ${blocked}`, tone: 'bad' }); continue; }
    d.accessions = (d.accessions || []).filter((x) => x !== a);
    completeAccession(sc, st, a.org, a.country);
    news.push({ text: `${a.country === me ? 'You are' : (sc.countries[a.country]?.name || a.country) + ' is'} now a member of ${the(sc, a.org)}.`, tone: 'good' });
  }
  // Friendly trading partners sometimes propose trade agreements.
  if (Math.random() < 0.25) {
    const sameBloc = (c: string) => TRADE_BLOCS.some((o) => membersOf(st, o).includes(me) && membersOf(st, o).includes(c));
    const cands = Object.keys(sc.trade.flows[me] || {}).filter((c) => st.nations[c] && !d.deals.includes(pair(me, c)) && !d.offers.some((o) => o.from === c) && !sameBloc(c)
      && !agreementsBetween(sc, me, c).length && !tradeBloc(st, c) && !tradeBloc(st, me) && relation(sc, st, me, c) >= 35);
    if (cands.length) {
      const c = cands[Math.floor(Math.random() * Math.min(cands.length, 15))];
      d.offers.push({ from: c, kind: 'deal', expires: st.months + 3 });
      news.push({ text: `${sc.countries[c]?.name} proposes a trade agreement. Answer in the Diplomacy tab.`, tone: 'good' });
    }
  }
  return news;
}

export function answerOffer(sc: Scenario, st: GameState & { diplo: DiploState }, from: string, accept: boolean): ActionResult {
  st.diplo.offers = st.diplo.offers.filter((o) => o.from !== from);
  const name = sc.countries[from]?.name || from;
  if (accept) { signDealSides(sc, st, from); return { ok: true, text: `You signed a trade agreement with ${name}.`, tone: 'good' }; }
  shift(st, st.player, from, -4);
  return { ok: true, text: `You declined ${name}'s trade agreement.` };
}

// ---- Decisions with reasons (no dice) -----------------------------------------------------------
// Joining organisations and signing trade deals are decided by the rules and interests below, so
// the player can see beforehand why a country or bloc would agree or refuse. Thresholds and weights
// are the game's model; the criteria follow the organisations' real accession rules.
export interface Reason { text: string; ok: boolean; hard?: boolean }
export interface Assessment { ok: boolean; summary: string; reasons: Reason[]; months?: number; covered?: string; via?: string }
type DSt = GameState & { diplo: DiploState };

/** Customs unions with a common trade policy: members cannot sign their own trade deals. */
export const CUSTOMS_UNIONS: Record<string, string> = {
  EU: 'The EU has exclusive competence over trade policy (Treaty on the Functioning of the EU, art. 3 and 207).',
  EAEU: 'Trade policy is set by the Eurasian Economic Commission for all members.',
  Mercosur: 'Members negotiate trade agreements jointly (Mercosur Council Decision 32/00).',
  GCC: 'The GCC customs union has a common external tariff.',
};
export function tradeBloc(st: DSt, c: string) { return Object.keys(CUSTOMS_UNIONS).find((u) => membersOf(st, u).includes(c)) || null; }
/** Real trade agreements in force on 1 Oct 2026 between two countries. */
export function agreementsBetween(sc: Scenario, a: string, b: string) {
  return (sc.agreements?.pairs[pair(a, b)] || []).map((i) => sc.agreements.agreements[i]);
}
const gdpOf = (st: DSt, c: string) => st.nations[c]?.gdp || 0;
const wavg = (st: DSt, cs: string[], f: (c: string) => number) => { let s = 0, w = 0; for (const c of cs) { const g = gdpOf(st, c) || 1; s += f(c) * g; w += g; } return w ? s / w : 0; };
const nm = (sc: Scenario, c: string) => sc.countries[c]?.name || sc.diplomacy.organisations.find((o) => o.id === c)?.name || c;
/** "the European Union", "Mercosur", "the United States", "Italy". */
const the = (sc: Scenario, c: string) => { const n = nm(sc, c); return /^(European|Eurasian|Gulf|United|Netherlands|Philippines|Bahamas|Gambia|Central African|Czech|Dominican|Democratic|Republic|Maldives|Marshall|Solomon|Comoros|African|Arab|Shanghai|Collective|Commonwealth|Council|Organi[sz]ation|Alliance|Association)/.test(n) ? 'the ' + n : n; };
export const orgThe = (sc: Scenario, id: string) => the(sc, id);
const inWar = (st: DSt, a: string, b?: string) => ((st as unknown as { war?: { wars: { attackers: string[]; defenders: string[]; ended?: string }[] } }).war?.wars || [])
  .some((w) => !w.ended && (b ? (w.attackers.includes(a) && w.defenders.includes(b)) || (w.attackers.includes(b) && w.defenders.includes(a)) : w.attackers.includes(a) || w.defenders.includes(a)));
const regimeOf = (st: DSt, c: string) => (st as unknown as { pol?: Record<string, { regime: string | null; junta: number }> }).pol?.[c];

/** MODEL: a trade deal needs the other side's willingness of at least 30 (relations plus trade interest). */
export const DEAL_THRESHOLD = 30;
export function assessDeal(sc: Scenario, st: DSt, target: string): Assessment {
  const me = st.player;
  const reasons: Reason[] = [];
  const real = agreementsBetween(sc, me, target);
  if (real.length) return { ok: false, covered: real.map((a) => a.name).join('; '), summary: `Already covered: ${real.map((a) => `${a.name} (in force since ${a.inForce.slice(0, 4)})`).join('; ')}.`, reasons: [] };
  if (st.diplo.deals.includes(pair(me, target))) return { ok: false, covered: 'game', summary: 'You already have a trade agreement (signed in the game).', reasons: [] };
  const bm = tradeBloc(st, me), bt = tradeBloc(st, target);
  if (bm && bm === bt) return { ok: false, covered: bm, summary: `You are both in the ${nm(sc, bm)}: trade between you is already free.`, reasons: [] };
  if (st.diplo.noRel.includes(pair(me, target))) reasons.push({ text: 'No diplomatic relations', ok: false, hard: true });
  if (sanctioned(st, me, target) || sanctioned(st, target, me)) reasons.push({ text: 'Sanctions are in force between you', ok: false, hard: true });
  if (inWar(st, me, target)) reasons.push({ text: 'You are at war', ok: false, hard: true });
  const mySide = bm ? membersOf(st, bm) : [me];
  const theirSide = bt ? membersOf(st, bt) : [target];
  if (bm) reasons.push({ text: `${CUSTOMS_UNIONS[bm]} The deal would be between ${the(sc, bm)} and ${the(sc, bt || target)}.`, ok: true });
  if (bt) reasons.push({ text: `${nm(sc, target)} is in ${the(sc, bt)}. ${CUSTOMS_UNIONS[bt]} You would be negotiating with all of ${the(sc, bt)}.`, ok: true });
  // Existing agreements with part of the other side (e.g. a deal with some members only).
  // The other side's willingness: relations (weighted by economic size) plus trade interest.
  const rel = Math.round(wavg(st, theirSide, (t) => wavg(st, mySide, (m) => relation(sc, st, t, m))));
  let both = 0, total = 0;
  for (const t of theirSide) {
    const fl = sc.trade.flows[t] || {};
    for (const [p, v] of Object.entries(fl)) { total += v[0] + v[1]; if (mySide.includes(p)) both += v[0] + v[1]; }
  }
  const share = total ? both / total : 0;
  const interest = Math.round(Math.min(20, share * 100));
  const score = rel + interest;
  const who = the(sc, bt || target);
  reasons.push({ text: `Relations of ${who} with ${bm ? the(sc, bm) : 'you'}: ${rel > 0 ? '+' : ''}${rel}`, ok: rel >= 0 });
  reasons.push({ text: `Trade interest: ${(share * 100).toFixed(1)}% of the goods trade of ${who} is with ${bm ? the(sc, bm) : 'you'} (+${interest})`, ok: interest > 0 });
  // Blocs decide by consensus in practice: a large member that dislikes you blocks the deal.
  for (const side of [bt ? theirSide : [], bm ? mySide.filter((m) => m !== me) : []]) for (const m of side) {
    const other = side === theirSide ? mySide : theirSide;
    const r = Math.round(wavg(st, other, (o) => relation(sc, st, m, o)));
    if (r < -10 && gdpOf(st, m) > 50) reasons.push({ text: `${nm(sc, m)} objects (relations ${r})`, ok: false, hard: true });
  }
  const hardFail = reasons.some((r) => r.hard && !r.ok);
  const ok = !hardFail && score >= DEAL_THRESHOLD;
  reasons.push({ text: `Willingness ${score} of ${DEAL_THRESHOLD} needed (game model)`, ok: score >= DEAL_THRESHOLD });
  const summary = ok ? `${who[0].toUpperCase() + who.slice(1)} would sign.`
    : hardFail ? `${who[0].toUpperCase() + who.slice(1)} would refuse: ${reasons.filter((r) => r.hard && !r.ok).map((r) => r.text.toLowerCase()).join('; ')}.`
      : `${who[0].toUpperCase() + who.slice(1)} would refuse for now: relations need to be about ${DEAL_THRESHOLD - score} points better.`;
  return { ok, summary, reasons, via: bt || bm || undefined };
}
/** Sign a deal between the player's side and the target's side (blocs count as one side). */
function signDealSides(sc: Scenario, st: DSt, target: string) {
  const me = st.player, bm = tradeBloc(st, me), bt = tradeBloc(st, target);
  const mySide = bm ? membersOf(st, bm) : [me], theirSide = bt ? membersOf(st, bt) : [target];
  for (const a of mySide) for (const b of theirSide) {
    if (agreementsBetween(sc, a, b).length || st.diplo.deals.includes(pair(a, b))) continue;
    st.diplo.deals.push(pair(a, b));
    setFlowMod(st, a, b, 1.15);
  }
  shift(st, me, target, 10);
}

/** Countries whose constitutions or laws make them neutral (joining a military alliance costs approval). */
const NEUTRAL: Record<string, string> = {
  CHE: 'Swiss Federal Constitution, arts. 173 and 185 (armed neutrality)',
  AUT: 'Austrian Federal Constitutional Law on Neutrality (1955)',
  IRL: 'Irish policy of military neutrality and the "triple lock"',
  MLT: 'Constitution of Malta, art. 1(3) (neutrality)',
};
export const NEUTRAL_APPROVAL_COST = 6; // MODEL: approval points lost on joining a military alliance
/** Months from approval to membership (MODEL, after recent cases: Finland ~11, Sweden ~22 for NATO). */
const ACCESSION_MONTHS: Record<string, number> = { NATO: 12, EU: 48, CSTO: 6, EAEU: 12, BRICS: 6, SCO: 12, ASEAN: 24, Mercosur: 24, OPEC: 3, AU: 1, OAS: 1, CoE: 6, ECOWAS: 6 };
const RIVAL: Record<string, string[]> = { NATO: ['CSTO'], CSTO: ['NATO'], EU: ['EAEU'], EAEU: ['EU'] };
const DEMOCRATIC = ['NATO', 'EU', 'CoE'];
const RATING_IG = 9; // index of BBB- in RATINGS (investment grade and better)

export function assessJoin(sc: Scenario, st: DSt, org: string): Assessment {
  const me = st.player, j = JOINABLE[org];
  const o = sc.diplomacy.organisations.find((x) => x.id === org);
  const reasons: Reason[] = [];
  if (!j) return { ok: false, summary: 'This group does not take applications.', reasons: [] };
  if (membersOf(st, org).includes(me)) return { ok: false, summary: 'You are already a member.', reasons: [] };
  if ((st.diplo.accessions || []).some((a) => a.org === org && a.country === me)) return { ok: false, summary: 'Your accession is already being ratified.', reasons: [] };
  reasons.push({ text: `Eligibility: ${j.rule}`, ok: j.ok(sc, me), hard: true });
  for (const r of RIVAL[org] || []) if (membersOf(st, r).includes(me)) reasons.push({ text: `You are in the ${nm(sc, r)}; leave it first`, ok: false, hard: true });
  if (['NATO', 'EU'].includes(org)) reasons.push({ text: inWar(st, me) ? 'You are at war: applicants must not bring an unresolved armed conflict' : 'No war in progress', ok: !inWar(st, me), hard: true });
  if (DEMOCRATIC.includes(org)) {
    const p = regimeOf(st, me);
    const dem = !!p && !p.junta && (p.regime === 'full democracy' || p.regime === 'flawed democracy');
    reasons.push({ text: dem ? `Democracy: ${p!.regime} (EIU Democracy Index)` : `Members must be democracies; you are rated ${p?.junta ? 'a military government' : p?.regime || 'unrated'}`, ok: dem, hard: true });
  }
  if (org === 'EU') {
    const n = st.nations[me];
    const ig = !!n && n.ratingIdx <= RATING_IG;
    reasons.push({ text: ig ? 'Functioning market economy (investment-grade credit rating, game proxy)' : 'The Copenhagen criteria need a functioning market economy; your credit rating is below investment grade (game proxy)', ok: ig, hard: true });
  }
  if (['AU', 'ECOWAS'].includes(org) && regimeOf(st, me)?.junta) reasons.push({ text: 'Governments that took power in a coup are suspended', ok: false, hard: true });
  if (org === 'NATO') {
    const def = st.nations[me]?.budget.defense ?? 0;
    reasons.push({ text: `Defence spending ${def.toFixed(1)}% of GDP (members agreed to 2% in 2014 and 5% by 2035 at The Hague in 2025; not a condition of entry)`, ok: def >= 2 });
    if (NEUTRAL[me]) reasons.push({ text: `Neutrality: ${NEUTRAL[me]}. Joining would cost about ${NEUTRAL_APPROVAL_COST} points of approval at home (game model)`, ok: true });
  }
  // Members' consent: unanimous groups need every member not to object (relations below 0 =
  // objection); others need a majority (average relations at least 0).
  const members = membersOf(st, org);
  const myClaims = ((st as unknown as { war?: { claims?: { by: string; region: number }[]; owner?: Record<number, string> } }).war?.claims || []).filter((c) => c.by === me);
  const ownerOf = (i: number) => (st as unknown as { war?: { owner?: Record<number, string> } }).war?.owner?.[i] ?? sc.regions[i].country;
  const objectors = members.map((m) => ({ m, r: relation(sc, st, m, me), claim: myClaims.some((c) => ownerOf(c.region) === m) })).filter((x) => x.r < 0 || x.claim);
  if (j.unanimous) {
    if (objectors.length) for (const x of objectors.sort((a, b) => a.r - b.r).slice(0, 5)) reasons.push({ text: `${nm(sc, x.m)} would veto (${x.claim ? 'you claim its territory' : `relations ${x.r}`})`, ok: false, hard: true });
    else reasons.push({ text: `All ${members.length} members agree (every member's relations with you are 0 or better; lowest ${Math.min(...members.map((m) => relation(sc, st, m, me)))})`, ok: true, hard: true });
  } else {
    const avg = Math.round(members.reduce((s, m) => s + relation(sc, st, m, me), 0) / Math.max(1, members.length));
    reasons.push({ text: `Members' average relations with you ${avg} (a majority must agree)`, ok: avg >= 0, hard: true });
  }
  const ok = reasons.every((r) => !r.hard || r.ok);
  const months = ACCESSION_MONTHS[org] ?? 6;
  const blockers = reasons.filter((r) => r.hard && !r.ok).map((r) => r.text);
  return { ok, months, reasons, summary: ok ? `${o?.name || org} would accept you. Membership follows ratification, about ${months} month${months === 1 ? '' : 's'}.` : `Blocked: ${blockers.join('; ')}.` };
}
