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
import { relation, membersOf, agreementsBetween, tradeBloc, type DiploState } from './diplomacy';
import { flowKey, sanctioned, deficitPct, debtPct, type GameState } from './model';
import { declareWar, warsOf, landPower, makePeace, acceptsPeace, peaceThreshold, ownerOf, stakeClaims, claimsBy, type WarState } from './war';

type St = GameState & { diplo: DiploState; war: WarState };
export interface AiNews { text: string; tone?: 'good' | 'bad'; involves: string[]; major: boolean }

/** Real BRICS partner countries (2025 Rio summit) that could become full members. */
const BRICS_PARTNERS = ['BLR', 'BOL', 'KAZ', 'NGA', 'MYS', 'THA', 'CUB', 'VNM', 'UGA', 'UZB'];
/** Scheduled changes with a fixed date. */
const SCHEDULED = [
  { date: '2027-04-08', org: 'CIS', leave: 'MDA', text: "Moldova's withdrawal from the Commonwealth of Independent States takes effect." },
];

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

    // 5. War: a much stronger hostile neighbour may attack, if the target is not shielded.
    if (!myWars.length && n.stability > 40 && Math.random() < 0.006) {
      const prey = sc.countries[c].neighbors.filter((x) => x !== me && st.nations[x]
        && relation(sc, st, c, x) < -55
        && !(st.war.truces[pair(c, x)] > st.months)
        && landPower(n) > landPower(st.nations[x]) * 1.8
        && !shielded(sc, st, x, c));
      if (prey.length) {
        const x = prey[Math.floor(Math.random() * prey.length)];
        // War goals: claim the target's border provinces first, unless claims already stand.
        if (!claimsBy(sc, st, c, x).length) {
          const border = borderRegions(sc, st, c, x).slice(0, 3);
          if (border.length) stakeClaims(sc, st, c, border);
        }
        const goals = claimsBy(sc, st, c, x).map((k) => sc.regions[k.region].name);
        const { war, joined } = declareWar(sc, st, c, x);
        news.push({ text: `${name(sc, c)} attacks ${name(sc, x)}${goals.length ? `, claiming ${goals.slice(0, 3).join(', ')}` : ''}.${joined.length ? ` ${joined.map((j) => name(sc, j)).join(', ')} join the war in its defence.` : ''}`, tone: 'bad', involves: [...war.attackers, ...war.defenders], major: true });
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
