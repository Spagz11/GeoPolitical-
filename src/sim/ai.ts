// AI governments with their own goals. Every computer-run country acts each month, with each other
// as well as with the player:
//  - security: arm up when threatened or at war; seek peace when worn out; occasionally start a war
//    against a much weaker hostile neighbour that no nuclear power or mutual-defence alliance shields;
//  - economy: sign trade deals with friendly partners; fix budgets when debt and ratings slide;
//  - diplomacy: sanction hostile states; BRICS partner countries may become full members;
//    scheduled real-world changes take effect on their dates (e.g. Moldova leaving the CIS).
// The goals come from each country's real situation (hostilities, alliances, trade); the decisions
// and their probabilities are the game's model (MODEL).
import type { Scenario } from '../data';
import { relation, membersOf, agreementsBetween, tradeBloc, shiftRelation, type DiploState } from './diplomacy';
import { flowKey, sanctioned, deficitPct, debtPct, type GameState } from './model';
import { declareWar, warsOf, activeWars, landPower, airNavalPower, makePeace, acceptsPeace, peaceThreshold, ownerOf, stakeClaims, claimsBy, type WarState } from './war';

type St = GameState & { diplo: DiploState; war: WarState };
export interface AiNews { text: string; tone?: 'good' | 'bad'; involves: string[]; major: boolean }

/** Real BRICS partner countries (2025 Rio summit) that could become full members. */
const BRICS_PARTNERS = ['BLR', 'BOL', 'KAZ', 'NGA', 'MYS', 'THA', 'CUB', 'VNM', 'UGA', 'UZB'];
/** Scheduled changes with a fixed date. */
const SCHEDULED = [
  { date: '2027-04-08', org: 'CIS', leave: 'MDA', text: "Moldova's withdrawal from the Commonwealth of Independent States takes effect." },
];

const monthsAgo = (from: string, to: string) => { const [y1, m1] = from.split('-').map(Number), [y2, m2] = to.split('-').map(Number); return (y2 - y1) * 12 + (m2 - m1); };
const pair = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
const big = (st: St, c: string) => (st.nations[c]?.gdp || 0) > 400;
const name = (sc: Scenario, c: string) => sc.countries[c]?.name || c;

/** Shielded from attack: nuclear-armed, or in NATO/CSTO, or with a strong defence treaty partner. */
function shielded(sc: Scenario, st: St, target: string, attacker: string) {
  if (sc.military.nuclear[target]) return true;
  for (const o of ['NATO', 'CSTO']) { const m = membersOf(st, o); if (m.includes(target) && !m.includes(attacker)) return true; }
  return sc.diplomacy.treaties.some((t) => t.weight >= 20 && (t.a === target || t.b === target) && sc.military.nuclear[t.a === target ? t.b : t.a]);
}

export function aiMonth(sc: Scenario, st: St): AiNews[] {
  const news: AiNews[] = [];
  const me = st.player;
  const codes = Object.keys(st.nations).filter((c) => c !== me);

  // Scheduled real-world events.
  for (const ev of SCHEDULED) {
    if (st.date.slice(0, 7) === ev.date.slice(0, 7) && membersOf(st, ev.org).includes(ev.leave)) {
      st.diplo.orgs[ev.org] = membersOf(st, ev.org).filter((c) => c !== ev.leave);
      news.push({ text: ev.text, involves: [ev.leave], major: true });
    }
  }

  for (const c of codes) {
    const n = st.nations[c];
    const myWars = warsOf(st, c);
    // 1. Defence: raise spending when at war or facing a stronger hostile neighbour.
    const threats = sc.countries[c].neighbors.filter((x) => st.nations[x] && relation(sc, st, c, x) < -40 && landPower(st.nations[x]) > landPower(n) * 1.2);
    if ((myWars.length || threats.length) && n.budget.defense < n.base.budget.defense + 2.5) n.budget.defense += 0.04;
    else if (!myWars.length && !threats.length && n.budget.defense > n.base.budget.defense) n.budget.defense -= 0.02;
    // Mobilise for war, up to about a quarter above the peacetime army (MODEL).
    const peace = sc.countries[c].stats.activeTroops?.v ?? n.active;
    if (myWars.length) n.targetActive = Math.min(peace * 1.25, Math.max(n.targetActive, n.active * 1.02));
    else if (n.targetActive > peace) n.targetActive = Math.max(peace, n.targetActive * 0.98);

    // 2. Budget repair when debt and deficits run away (MODEL: governments tighten as debt climbs,
    //    trimming welfare and administration first, down to 60% of their starting share; they
    //    loosen again, up to 30% above their starting shares, once debt is well below where it started).
    const dp = debtPct(n), def = deficitPct(n);
    if (dp > Math.max(70, n.base.debtPct + 15) && def > 1) {
      for (const k of ['administration', 'welfare', 'infrastructure'] as const) n.budget[k] = Math.max(n.base.budget[k] * 0.6, n.budget[k] - 0.04);
    } else if (dp < n.base.debtPct - 10 && def < 0) {
      for (const k of ['administration', 'welfare', 'infrastructure'] as const) n.budget[k] = Math.min(n.base.budget[k] * 1.3, n.budget[k] + 0.03);
    }
    if (deficitPct(n) > n.base.deficitPct + 3 && n.ratingIdx > n.base.ratingIdx && n.taxes.vat < n.base.taxes.vat + 4 && Math.random() < 0.15) {
      n.taxes.vat += 1;
      if (big(st, c)) news.push({ text: `${name(sc, c)} raises VAT to ${n.taxes.vat.toFixed(0)}% to rein in its deficit.`, involves: [c], major: false });
    }

    // 3. Trade deals between friendly partners (only the most important partners, rarely).
    if (Math.random() < 0.006) {
      const fl = sc.trade.flows[c];
      // Members of the same trade bloc already trade freely.
      const sameBloc = (p: string) => ['EU', 'EAEU', 'Mercosur', 'GCC', 'ASEAN', 'ECOWAS'].some((o) => membersOf(st, o).includes(c) && membersOf(st, o).includes(p));
      if (fl) {
        // Members of customs unions (EU, EAEU, Mercosur, GCC) cannot sign their own deals; pairs that
        // already trade under a real agreement need none.
        const top = (tradeBloc(st, c) ? [] : Object.keys(fl)).filter((p) => p !== me && st.nations[p] && !st.diplo.deals.includes(pair(c, p)) && !sameBloc(p) && !tradeBloc(st, p) && !agreementsBetween(sc, c, p).length).sort((a, b) => fl[b][0] + fl[b][1] - fl[a][0] - fl[a][1]).slice(0, 6);
        const p = top.find((x) => relation(sc, st, c, x) >= 40);
        if (p) {
          st.diplo.deals.push(pair(c, p));
          for (const k of [flowKey(c, p), flowKey(p, c)]) { st.flowMods[k] = (st.flowMods[k] ?? 1) * 1.15; st.trade[k] ??= 1; }
          news.push({ text: `${name(sc, c)} and ${name(sc, p)} sign a trade agreement.`, involves: [c, p], major: (st.nations[c].gdp > 1000 && st.nations[p].gdp > 1000) });
        }
      }
    }

    // 4. Sanctions on hostile states (large economies only, rarely).
    if (big(st, c) && Math.random() < 0.004) {
      const tgt = codes.find((x) => x !== c && relation(sc, st, c, x) < -55 && !sanctioned(st, c, x) && st.nations[x]);
      if (tgt) {
        st.sanctions.push({ by: c, target: tgt, level: 'broad', since: st.date, player: true });
        for (const k of [flowKey(c, tgt), flowKey(tgt, c)]) st.trade[k] ??= 1;
        news.push({ text: `${name(sc, c)} imposes sanctions on ${name(sc, tgt)}.`, tone: 'bad', involves: [c, tgt], major: true });
      }
    }

    // 6. Seek peace when exhausted (wars between AI countries; wars with the player are offered to them).
    for (const w of myWars) {
      if ([...w.attackers, ...w.defenders].includes(me)) continue;
      if (acceptsPeace(sc, st, w, c)) {
        const other = w.attackers.includes(c) ? w.defenders : w.attackers;
        if (other.every((o) => acceptsPeace(sc, st, w, o))) {
          const moved = makePeace(sc, st, w, `${name(sc, c)} sued for peace; the front froze.`);
          news.push({ text: `${w.name} ends: ${name(sc, c)} agrees a ceasefire.${moved ? ' ' + moved : ''}`, tone: 'good', involves: [...w.attackers, ...w.defenders], major: true });
        }
      }
    }
  }

  // 5. Tension and war between countries (deterministic, see tensionMonth).
  news.push(...tensionMonth(sc, st));

  // 7. Bloc expansion: BRICS partners may be admitted as full members.
  if (Math.random() < 0.03) {
    const cand = BRICS_PARTNERS.filter((c) => st.nations[c] && !membersOf(st, 'BRICS').includes(c));
    const c = cand[Math.floor(Math.random() * cand.length)];
    if (c) {
      const support = membersOf(st, 'BRICS').map((m) => relation(sc, st, c, m));
      if (Math.min(...support) > -10) {
        st.diplo.orgs.BRICS = [...membersOf(st, 'BRICS'), c];
        news.push({ text: `${name(sc, c)} becomes a full member of BRICS.`, involves: [c], major: true });
      }
    }
  }
  // 8. Armenia formally leaving the CSTO (its government says it will not return).
  if ((st.diplo.suspended.CSTO || []).includes('ARM') && Math.random() < 0.02) {
    st.diplo.suspended.CSTO = st.diplo.suspended.CSTO.filter((x) => x !== 'ARM');
    news.push({ text: 'Armenia formally withdraws from the Collective Security Treaty Organization.', involves: ['ARM', 'RUS'], major: true });
  }
  return news;
}

// ---- Tension (MODEL) ------------------------------------------------------------------------------
// Each country's tension towards another builds from real causes and eases with time; nothing is
// rolled. At 50 the news reports it, at 75 there are border clashes, at 100 the stronger side
// attacks with its claims as war goals (a weaker side stays in a standoff).
export const tensionKey = (a: string, b: string) => `${a}>${b}`;
const REGIME_FACTOR: Record<string, number> = { authoritarian: 1.4, 'hybrid regime': 1.2, 'flawed democracy': 0.8, 'full democracy': 0.5 };
export interface TensionPart { text: string; v: number }
/** Foreign forces that deter an attack on a territory (sourced): multiplier on tension growth. */
const DETERRENT: Record<string, { by: string; f: number; text: string }> = {
  XKX: { by: 'NATO', f: 0.2, text: 'NATO-led KFOR peacekeepers in Kosovo' },
};
/**
 * Monthly change in a's tension towards b, with the reasons (MODEL). Tension grows only from
 * grievances (hostile relations, territorial claims, open hostility); a military edge, an
 * autocratic government or unrest at home make a grievance grow faster; nuclear weapons,
 * alliances and protectors slow it; without grievances it fades.
 */
export function tensionDrivers(sc: Scenario, st: St, a: string, b: string): { delta: number; parts: TensionPart[]; ratio: number } {
  const na = st.nations[a], nb = st.nations[b];
  const parts: TensionPart[] = [];
  if (!na || !nb) return { delta: 0, parts, ratio: 1 };
  const rel = relation(sc, st, a, b);
  let grievance = 0;
  if (rel < -20) { const v = (-rel - 20) * 0.03; grievance += v; parts.push({ text: `Hostile relations (${rel})`, v }); }
  const claims = claimsBy(sc, st, a, b).length;
  if (claims) { const v = 0.8 + 0.1 * Math.min(5, claims); grievance += v; parts.push({ text: `Claims ${claims} of its province${claims === 1 ? '' : 's'}`, v }); }
  const h = sc.diplomacy.hostilities.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a));
  if (h && h.level === 'hostile') { grievance += 0.4; parts.push({ text: `Hostility on 1 Oct 2026: ${h.note}`, v: 0.4 }); }
  if (grievance && na.stability < 30) { grievance += 0.3; parts.push({ text: 'Unrest at home (a war could rally support)', v: 0.3 }); }
  // A neighbour in turmoil invites intervention (MODEL): civil war, collapse or a strong insurgency.
  const insB = (st as unknown as { reg?: { ins?: Record<string, { level: number }> } }).reg?.ins?.[b]?.level || 0;
  if (grievance && (nb.stability < 25 || insB >= 50 || activeWars(st).some((w) => w.civil === b))) { grievance += 0.5; parts.push({ text: `${sc.countries[b]?.name || b} is in turmoil`, v: 0.5 }); }
  const land = sc.countries[a]?.neighbors.includes(b);
  const pa = land ? landPower(na) : (landPower(na) + airNavalPower(na)) / 2, pb = land ? landPower(nb) : (landPower(nb) + airNavalPower(nb)) / 2;
  const ratio = pa / Math.max(1, pb);
  let mult = 1;
  const note = (text: string, m: number) => { if (grievance && m !== 1) parts.push({ text: `${text} (×${m.toFixed(1)})`, v: grievance * mult * (m - 1) }); mult *= m; };
  note(ratio >= 1 ? `Military edge ${ratio.toFixed(1)}:1` : 'Weaker side', ratio >= 1 ? 1 + 0.25 * Math.min(3, ratio - 1) : 0.3);
  const regime = (st as unknown as { pol?: Record<string, { regime: string | null }> }).pol?.[a]?.regime;
  note(regime || 'Regime', (regime ? REGIME_FACTOR[regime] : undefined) ?? 1);
  if (sc.military.nuclear[b]) note('Target has nuclear weapons', sc.military.nuclear[a] ? 0.5 : 0.2);
  else if (shielded(sc, st, b, a)) note('Target protected by an alliance', 0.3);
  else if (sc.diplomacy.treaties.some((t) => t.weight >= 10 && (t.a === b || t.b === b) && sc.military.nuclear[t.a === b ? t.b : t.a] && (t.a === b ? t.b : t.a) !== a)) note('Target backed by a nuclear power', 0.5);
  // A country that fought a full war in the last five years has little appetite for another (MODEL).
  const recent = st.war.wars.some((w) => w.ended && !w.limited && (w.attackers.includes(a) || w.defenders.includes(a)) && monthsAgo(w.ended, st.date) < 60);
  if (recent) note('War-weary after its last war', 0.35);
  const d = DETERRENT[b];
  if (d && !membersOf(st, d.by).includes(a)) note(d.text, d.f);
  const truce = st.war.truces[pair(a, b)] > st.months;
  if (truce) parts.push({ text: 'Truce in force', v: -2 });
  const fade = rel > 0 ? 1 : 0.5;
  parts.push({ text: 'Tension fades with time', v: -fade });
  return { delta: grievance * mult - (truce ? 2 : 0) - fade, parts, ratio };
}
function tensionMonth(sc: Scenario, st: St): AiNews[] {
  const news: AiNews[] = [];
  const T = (st.war.tension ||= {});
  const me = st.player;
  for (const a of Object.keys(st.nations)) {
    if (a === me) continue; // the player decides their own wars
    const targets = new Set<string>(sc.countries[a]?.neighbors || []);
    for (const c of st.war.claims || []) if (c.by === a) targets.add(ownerOf(sc, st, c.region));
    for (const h of sc.diplomacy.hostilities) { if (h.a === a) targets.add(h.b); if (h.b === a) targets.add(h.a); }
    for (const b of targets) {
      if (b === a || !st.nations[b]) continue;
      if (!sc.regions.some((_, i) => ownerOf(sc, st, i) === b)) continue; // no territory left
      const k = tensionKey(a, b), before = T[k] || 0;
      // Busy fighting elsewhere (a border war with b itself can still escalate).
      if (warsOf(st, a).some((w) => !(w.limited && (w.attackers.includes(b) || w.defenders.includes(b))))) { if (before) T[k] = Math.max(0, before - 0.5); continue; }
      const { delta, ratio } = tensionDrivers(sc, st, a, b);
      const t = Math.max(0, Math.min(100, before + delta));
      if (t < 0.5) { delete T[k]; continue; }
      T[k] = Math.round(t * 10) / 10;
      const rebelPair = !!(st as unknown as { reg?: { rebels?: Record<string, { gov: string }> } }).reg?.rebels?.[b] || !!(st as unknown as { reg?: { rebels?: Record<string, { gov: string }> } }).reg?.rebels?.[a];
      const big = !rebelPair && (st.nations[a].gdp > 300 || st.nations[b].gdp > 300 || b === me);
      if (before < 50 && t >= 50) news.push({ text: `Tension rises between ${name(sc, a)} and ${name(sc, b)}.`, tone: 'bad', involves: [a, b], major: big });
      if (before < 75 && t >= 75) {
        shiftRelation(st, a, b, -5);
        // Neighbours (or claimants) clash in a short border war: strikes and shelling, no advance (MODEL: two months).
        const truce = st.war.truces[pair(a, b)] > st.months;
        if (!truce && (sc.countries[a]?.neighbors.includes(b) || claimsBy(sc, st, a, b).length) && !warsOf(st, b).length) {
          const reb = (st as unknown as { reg?: { rebels?: Record<string, { gov: string }> } }).reg?.rebels?.[b];
          const { war } = declareWar(sc, st, a, b, { limited: 2, ...(reb?.gov === a ? { civil: a } : {}) });
          news.push({ text: `Border war: ${name(sc, a)} and ${name(sc, b)} exchange strikes and artillery fire along the border.${b === me ? ' You can answer in the Military tab.' : ''}`, tone: 'bad', involves: [...war.attackers, ...war.defenders], major: !rebelPair });
        } else news.push({ text: `Border clashes between ${name(sc, a)} and ${name(sc, b)}.${b === me ? ' War is close.' : ''}`, tone: 'bad', involves: [a, b], major: true });
      }
      if (t >= 100) {
        // Nuclear powers do not risk a full war with each other (MODEL): it stays a border war.
        if (sc.military.nuclear[a] && sc.military.nuclear[b]) {
          if (!warsOf(st, a).length && !(st.war.truces[pair(a, b)] > st.months)) {
            const { war } = declareWar(sc, st, a, b, { limited: 2 });
            news.push({ text: `Border war: ${name(sc, a)} and ${name(sc, b)} trade strikes; both hold back from all-out war under the nuclear shadow.`, tone: 'bad', involves: [...war.attackers, ...war.defenders], major: true });
          }
          T[k] = 70;
          continue;
        }
        if (ratio < 1.2 || st.nations[a].stability < 25) { if (before < 100) news.push({ text: `Standoff between ${name(sc, a)} and ${name(sc, b)}: neither side backs down.`, tone: 'bad', involves: [a, b], major: big }); continue; }
        if (!claimsBy(sc, st, a, b).length) { const border = borderRegions(sc, st, a, b).slice(0, 3); if (border.length) stakeClaims(sc, st, a, border); }
        const goals = claimsBy(sc, st, a, b).map((x) => sc.regions[x.region].name);
        // A government going back to war with its own rebels: the civil war resumes.
        const reb = (st as unknown as { reg?: { rebels?: Record<string, { gov: string; war: number; done?: boolean }> } }).reg?.rebels?.[b];
        const { war, joined } = declareWar(sc, st, a, b, reb && reb.gov === a ? { civil: a } : {});
        if (reb && reb.gov === a) { reb.war = war.id; reb.done = false; }
        T[k] = 40;
        news.push({ text: `${name(sc, a)} attacks ${name(sc, b)}${goals.length ? `, claiming ${goals.slice(0, 3).join(', ')}${goals.length > 3 ? ` and ${goals.length - 3} more` : ''}` : ''}.${joined.length ? ` ${joined.map((j) => name(sc, j)).join(', ')} join the war in its defence.` : ''}`, tone: 'bad', involves: [...war.attackers, ...war.defenders], major: true });
      }
    }
  }
  return news;
}

/** Provinces of `target` that touch provinces `c` owns, largest first. */
function borderRegions(sc: Scenario, st: St, c: string, target: string) {
  const out: number[] = [];
  sc.regions.forEach((r, i) => {
    if (ownerOf(sc, st, i) !== target) return;
    if (r.neighbors.some((j) => ownerOf(sc, st, j) === c)) out.push(i);
  });
  return out.sort((a, b) => sc.regions[b].areaKm2 - sc.regions[a].areaKm2);
}

/** How an AI country at war with the player answers a peace offer. */
export function answerPeace(sc: Scenario, st: St, warId: number): { ok: boolean; text: string } {
  const w = st.war.wars.find((x) => x.id === warId);
  if (!w || w.ended) return { ok: false, text: 'That war is over.' };
  const side = w.attackers.includes(st.player) ? w.defenders : w.attackers;
  if (side.every((c) => c === st.player || !st.nations[c] || acceptsPeace(sc, st, w, c))) {
    const moved = makePeace(sc, st, w, 'Peace agreed on the current front lines.');
    return { ok: true, text: `Peace agreed in the ${w.name}.${moved ? ' ' + moved : ' No territory changes hands.'}` };
  }
  const why = side.filter((c) => c !== st.player && st.nations[c] && !acceptsPeace(sc, st, w, c))
    .map((c) => `${name(sc, c)} is at ${Math.round(w.exhaustion[c] || 0)}% war-weariness and would accept at about ${Math.round(peaceThreshold(w, c))}%`);
  return { ok: false, text: `Peace offer rejected: ${why.join('; ')} (game model).` };
}
