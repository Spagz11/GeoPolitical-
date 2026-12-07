import './styles.css';
import { loadScenario, SOURCE_LABEL, type Country, type Scenario, type StatKey, type Unit, type Conflict, type Rating } from './data';
import { Globe, type GlobeTheme } from './globe';
import {
  BUDGET_KEYS, BUDGET_LABEL, TAX_KEYS, TAX_LABEL, RATINGS, newGame, stepMonth, recordHistory, playerReport, spendingPct, interestPct, deficitPct, debtPct,
  revenuePct, gdpPerCapita, defenseBn, personnelBn, militaryPower, worldGrowth, rating, marketYield, netOilBn,
  exportsTo, tradeTotals, sanctioned, touchAllPartners,
  type GameState, type Nation, type BudgetKey, type TaxKey, startStability,
} from './sim/model';
import {
  initDiplomacy, diplomacyMonth, relationParts, relation, relationLabel, doAction, cooldownLeft, aidAmount, assessDeal, assessJoin, orgThe, type Assessment,
  answerOffer, tariffReaction, membersOf, orgsOf, JOINABLE, shiftRelation, allyCountries, type DiploAction,
} from './sim/diplomacy';
import { initWars, stepWars, declareWar, activeWars, atWar, occupiedArea, annexedArea, ownerOf, regionValue, seedDisputes, settle, settlementText, peaceThreshold, warGoals, stakeClaims, renounceClaims, claimsBy, claimsOn, landPower, airNavalPower, aggressionReaction, type War } from './sim/war';
import { aiMonth, answerPeace, tensionKey, tensionDrivers } from './sim/ai';
import { initInsurgencies, insurgencyMonth, insurgencies, insurgencyDrivers, insurgencyAction } from './sim/internal';
import { initRegions, regionsMonth, regionAction, movementOf, movementRegions, movementById, movementBase, yesShare, investCost, isBreakaway, breakawayId, registerStates, statesOf, toggleRecognition, type RegionAction } from './sim/regions';
import { check, apply, parseLocal, localHint, buildPrompt, claudeTools, readReply, parsePasted, type Checked } from './sim/director';
import { initPolitics, politicsMonth, callSnapElection, govSeats, competitive, type Party } from './sim/politics';
import { initUnsc, unscMonth, bindUnsc, councilMembers, presidency, isPermanent, tableDraft, memberVote, type Vote, type DraftKind } from './sim/unsc';
import { FORCE_KEYS, type ForceKey } from './data';

const SAVE_KEY = 'geopolitical.save.v6';
const OLD_SAVE_KEYS = ['geopolitical.save.v5', 'geopolitical.save.v4'];
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

let sc: Scenario;
let globe: Globe;
let st: GameState | null = null;
let tab: 'country' | 'economy' | 'trade' | 'diplomacy' | 'military' | 'politics' | 'un' | 'world' | 'events' = 'country';
let focus: string | null = null; // country shown in the Country tab
let pickCode: string | null = null; // start-screen choice
let mapMode: MapMode = 'political';
let speed = 0; // 0 paused, otherwise index into SPEEDS
const SPEEDS = [0, 1, 6, 20]; // days per second
let rankMetric = 'gdp';
let sheetMin = false;
let blocId = 'NATO';
let focusArea: string | null = null; // control area tapped on the map

// ---------------------------------------------------------------------------------------------
// Formatting
const money = (bn: number) => {
  const a = Math.abs(bn);
  if (a >= 1000) return `$${(bn / 1000).toFixed(a >= 10000 ? 1 : 2)}T`;
  if (a >= 1) return `$${bn.toFixed(a >= 100 ? 0 : 1)}B`;
  return `$${(bn * 1000).toFixed(0)}M`;
};
const people = (n: number) => (n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'K' : String(Math.round(n)));
const pct = (v: number | null | undefined, d = 1) => (v === null || v === undefined || Number.isNaN(v) ? '—' : `${v.toFixed(d)}%`);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };
const flagImg = (c: Country | undefined, cls = 'flag') => (c?.flag ? `<img class="${cls}" src="${import.meta.env.BASE_URL}${c.flag}" alt="" loading="lazy">` : `<span class="${cls}"></span>`);
const srcNote = (c: Country, k: StatKey) => { const s = c.stats[k]; return s ? `${SOURCE_LABEL[s.s] || s.s} · ${s.y}` : 'no data'; };

// ---------------------------------------------------------------------------------------------
// Theme
const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
function globeTheme(): GlobeTheme {
  return { background: css('--bg'), ocean: css('--ocean'), oceanEdge: css('--ocean-edge'), border: css('--border'), selectBorder: css('--select'), atmosphere: css('--atmosphere'), label: css('--label'), labelHalo: css('--label-halo'), front: css('--front') };
}
// ---------------------------------------------------------------------------------------------
// Map modes
type MapMode = 'political' | 'conflict' | 'relations' | 'bloc' | 'partners' | 'rating' | 'gdppc' | 'growth' | 'debt' | 'defense' | 'approval' | 'regwealth' | 'unrest';
const MODES: { id: MapMode; label: string; legend?: [string, string, string] }[] = [
  { id: 'political', label: 'Satellite' },
  { id: 'conflict', label: 'Conflicts' },
  { id: 'relations', label: 'Relations', legend: ['Relations with you (game model)', 'Hostile', 'Allied'] },
  { id: 'bloc', label: 'Alliances' },
  { id: 'partners', label: 'Trade with you', legend: ['Share of your goods trade', '0%', '20%+'] },
  { id: 'rating', label: 'Credit rating', legend: ['Sovereign credit rating', 'CCC', 'AAA'] },
  { id: 'gdppc', label: 'GDP per person', legend: ['GDP per person (log scale)', '$500', '$100k+'] },
  { id: 'growth', label: 'Growth', legend: ['Real GDP growth, annual rate', '−4%', '+8%'] },
  { id: 'debt', label: 'Debt', legend: ['Government debt, % of GDP', '0%', '150%+'] },
  { id: 'defense', label: 'Defence spending', legend: ['Military spending, % of GDP', '0%', '6%+'] },
  { id: 'approval', label: 'Approval', legend: ['Government approval (game model)', '20%', '80%'] },
  { id: 'regwealth', label: 'Wealth by region', legend: ['Output per person by region', '$500', '$100k+'] },
  { id: 'unrest', label: 'Unrest', legend: ['Regional unrest (game model)', 'Calm', 'Near revolt'] },
];
function mix(a: string, b: string, t: number) {
  const pa = hex(a), pb = hex(b);
  const c = pa.map((v, i) => Math.round(v + (pb[i] - v) * Math.max(0, Math.min(1, t))));
  return `rgb(${c.join(',')})`;
}
function hex(c: string): number[] {
  if (c.startsWith('rgb')) return c.match(/\d+/g)!.slice(0, 3).map(Number);
  const h = c.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}
function nationOf(code: string): Nation | undefined { return st?.nations[code]; }
function valueFor(code: string, mode: MapMode): number | null {
  const n = nationOf(code), c = sc.countries[code];
  switch (mode) {
    case 'gdppc': return n ? gdpPerCapita(n) : c.stats.gdpPerCapita?.v ?? null;
    case 'growth': return n ? n.lastGrowth : c.stats.growth?.v ?? null;
    case 'debt': return n ? debtPct(n) : c.stats.debt?.v ?? null;
    case 'defense': return n ? n.budget.defense : c.stats.milexGdp?.v ?? null;
    case 'approval': return n ? n.approval : null;
    case 'rating': {
      if (n) return n.ratingIdx;
      const r = sc.economy.rating[code]; const x = r?.sp || r?.fitch || r?.moodys;
      return x ? RATINGS.indexOf(x.rating) : null;
    }
    case 'relations': return st && code !== st.player && st.nations[code] ? relation(sc, st, st.player, code) : null;
    case 'partners': {
      const me = st?.player || pickCode;
      if (!me || code === me) return null;
      const f = sc.trade.flows[me]?.[code];
      if (!f) return null;
      const tot = Object.values(sc.trade.flows[me] || {}).reduce((a, v) => a + v[0] + v[1], 0) || 1;
      return ((f[0] + f[1]) / tot) * 100;
    }
    default: return null;
  }
}
const TIER_ORDER: Conflict['tier'][] = ['major', 'minor', 'conflict', 'skirmish'];
const TIER_LABEL: Record<Conflict['tier'], string> = { major: 'Major war', minor: 'Minor war', conflict: 'Armed conflict', skirmish: 'Skirmishes' };
const tierColor = (t: Conflict['tier']) => ({ major: '#d32f2f', minor: '#f2711c', conflict: '#f5b100', skirmish: '#f7dd72' })[t];
/** Worst conflict tier affecting each country (from the 1 Oct 2026 conflict list). */
let worstTier = new Map<string, Conflict['tier']>();
function conflictsOf(code: string) { return sc.conflicts.conflicts.filter((x) => x.locations.includes(code)); }
const CONTROL_STYLE: Record<NonNullable<Unit['control']>['kind'], [string, string]> = {
  occupied: ['--front', 'Occupied'],
  'non-state': ['--front', 'Held by an armed group'],
  breakaway: ['--front', 'Breakaway region'],
  contested: ['--warn', 'Contested'],
  administered: ['--admin', 'Administered, disputed'],
};
function dataColor(code: string): string | null {
  const v = valueFor(code, mapMode);
  if (v === null) return null;
  const lo = css('--ramp-lo'), hi = css('--ramp-hi');
  switch (mapMode) {
    case 'gdppc': return mix(lo, hi, (Math.log10(Math.max(500, v)) - Math.log10(500)) / (5 - Math.log10(500)));
    case 'growth': return v < 0 ? mix('#f4d6d1', css('--bad'), -v / 4) : mix(lo, css('--good'), v / 8);
    case 'debt': return mix(lo, css('--bad'), v / 150);
    case 'defense': return mix(lo, hi, v / 6);
    case 'approval': return v < 50 ? mix(css('--bad'), lo, (v - 20) / 30) : mix(lo, css('--good'), (v - 50) / 30);
    case 'rating': return v <= 9 ? mix(css('--good'), lo, v / 9) : mix(lo, css('--bad'), (v - 9) / 8);
    case 'relations': return v < 0 ? mix(lo, css('--bad'), -v / 70) : mix(lo, css('--good'), v / 70);
    case 'partners': return mix(lo, hi, Math.sqrt(Math.min(20, v) / 20));
  }
  return null;
}
/** Colour and opacity of one map unit over the satellite imagery. */
function unitStyle(i: number): [string, number] {
  const u = sc.units[i];
  if (u.control) {
    if (settledControl.has(i)) return ['#000000', 0]; // replaced by a peace settlement
    if (isRegionMode()) return ['#000000', 0];
    const k = CONTROL_STYLE[u.control.kind];
    const hl = focusArea === u.id;
    return [css(k[0]), mapMode === 'political' || mapMode === 'conflict' ? (hl ? 0.85 : 0.6) : 0.35];
  }
  return countryStyle(u.country);
}
/** Colour and opacity of a country in the current map mode. */
function countryStyle(code: string): [string, number] {
  if (isRegionMode()) return code === globe.selected ? ['#ffffff', 0.12] : ['#000000', 0];
  if (mapMode === 'political') {
    if (globe.imageryBlocked) {
      // No satellite imagery: plain land colours instead.
      if (st && code === st.player) return [css('--accent'), 0.75];
      return [code === globe.selected ? css('--land-sel') : css('--land'), 0.95];
    }
    if (st && code === st.player) return [css('--accent'), code === globe.selected ? 0.24 : 0.16];
    if (code === globe.selected) return ['#ffffff', 0.22];
    return ['#000000', 0];
  }
  if (mapMode === 'conflict') {
    const t = liveMap() ? liveTier(code) : worstTier.get(code);
    if (t) return [tierColor(t), code === globe.selected ? 0.72 : 0.5];
    return code === globe.selected ? ['#ffffff', 0.22] : ['#000000', 0];
  }
  if (mapMode === 'bloc') {
    const members = st ? membersOf(st, blocId) : sc.diplomacy.organisations.find((o) => o.id === blocId)?.members || [];
    const sus = st ? st.diplo.suspended[blocId] || [] : Object.keys(sc.diplomacy.suspended[blocId] || {});
    if (sus.includes(code)) return [css('--warn'), 0.55];
    return members.includes(code) ? [css('--accent'), code === globe.selected ? 0.85 : 0.65] : code === globe.selected ? ['#ffffff', 0.22] : ['#000000', 0];
  }
  const c = dataColor(code);
  return c ? [c, code === globe.selected ? 0.9 : 0.72] : [css('--nodata'), 0.45];
}
/** After the start (or once events changed the world), the conflict map shows the game's own fighting. */
const liveMap = () => !!st && (st.date !== sc.start || !!st.directorLog?.length);
/** The worst fighting in a country now, on the same scale as the 1 Oct 2026 conflict tiers (game). */
function liveTier(code: string): "major" | "minor" | "conflict" | "skirmish" | undefined {
  if (!st) return undefined;
  const ws = activeWars(st).filter((w) => w.attackers.includes(code) || w.defenders.includes(code));
  if (ws.some((w) => !w.limited && (w.civil || hasFighting(w, code)))) return 'major';
  const lvl = insurgencies(st)[code]?.level || 0;
  if (lvl >= 55) return 'minor';
  if (ws.length || lvl >= 35) return 'conflict';
  if (lvl >= 15) return 'skirmish';
  return undefined;
}
/** A full war that touches the country's own land or that it fights across a border. */
function hasFighting(w: War, code: string) { return w.attackers.includes(code) || w.defenders.includes(code); }
function recolor() { globe.paint(unitStyle); globe.paintTerritory(countryStyle); }
/** Control areas of 1 Oct 2026 that a peace settlement has since replaced (unit indexes). */
let settledControl = new Set<number>();
let territoryKey = '';
/** Push annexed regions and settled control areas to the globe when they change. */
function syncTerritory() {
  if (!st) return;
  // Labels for states created in the game, at their capital region.
  for (const ns of Object.values(statesOf(st))) if (ns.country.capitalLonLat) globe.setLabel(ns.code, ns.country.capitalLonLat[0], ns.country.capitalLonLat[1], ns.country.areaKm2);
  for (const c of Object.keys((st.reg as { absorbed?: Record<string, string> }).absorbed || {})) globe.removeLabel(c);
  for (const [rc, r] of Object.entries(st.reg.rebels || {})) if (r.done && !st.nations[rc]) globe.removeLabel(rc);
  const owner = st.war.owner || {};
  const settledWars = st.war.wars.filter((w) => w.ended && w.ceded);
  const hidden: number[] = [];
  sc.units.forEach((u, i) => {
    const k = u.control;
    if (!k?.claimant) return;
    if (settledWars.some((w) => {
      const sides = [w.attackers, w.defenders];
      const mine = sides.find((x) => x.includes(k.claimant!));
      return mine && (k.controller ? sides.some((x) => x !== mine && x.includes(k.controller!)) : true);
    })) hidden.push(i);
  });
  const key = JSON.stringify(owner) + hidden.join(',');
  if (key === territoryKey) return;
  territoryKey = key;
  settledControl = new Set(hidden);
  globe.setTerritory(owner, hidden);
  recolor();
}
/** Tell the globe how much of the screen the panels cover. */
function updateInsets() {
  if (!globe) return;
  const h = window.innerHeight;
  const panel = !$('start').hidden ? $('start') : !$('sheet').hidden ? $('sheet') : null;
  const wide = window.innerWidth >= 760;
  const top = st ? $('modes').getBoundingClientRect().bottom : 0;
  const bottom = panel && !wide ? h - panel.getBoundingClientRect().top : 0;
  globe.setInsets(top, Math.max(0, bottom));
}
new ResizeObserver(() => updateInsets()).observe(document.body);
function renderModes() {
  $('modes').innerHTML = MODES.map((m) => `<button class="chip" data-mode="${m.id}" aria-pressed="${mapMode === m.id}">${m.label}</button>`).join('');
  const m = MODES.find((x) => x.id === mapMode)!;
  const lg = $('legend');
  lg.className = 'glass on';
  const sw = (c: string, l: string, hatch = false) => `<div class="key"><i style="background:${hatch ? `repeating-linear-gradient(135deg, ${c} 0 3px, transparent 3px 6px)` : c}"></i>${l}</div>`;
  if (mapMode === 'political') {
    lg.innerHTML = `<b>Control on 1 Oct 2026</b>${sw(css('--front'), 'Occupied or held by armed groups', true)}${sw(css('--warn'), 'Contested', true)}${sw(css('--admin'), 'Administered, disputed', true)}`;
  } else if (mapMode === 'bloc') {
    const o = sc.diplomacy.organisations.find((x) => x.id === blocId)!;
    const n = st ? membersOf(st, blocId).length : o.members.length;
    lg.innerHTML = `<select id="blocpick" aria-label="Alliance or bloc">${sc.diplomacy.organisations.map((x) => `<option value="${x.id}" ${x.id === blocId ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
      ${sw(css('--accent'), `${n} members on 1 Oct 2026`)}${Object.keys(sc.diplomacy.suspended[blocId] || {}).length ? sw(css('--warn'), 'Suspended or frozen') : ''}<div class="lnote">${esc(o.note)}</div>`;
    $('blocpick').addEventListener('change', (e) => { blocId = (e.target as HTMLSelectElement).value; recolor(); renderModes(); });
  } else if (mapMode === 'conflict') {
    lg.innerHTML = liveMap()
      ? `<b>Fighting now (game)</b>${sw(tierColor('major'), 'War or civil war')}${sw(tierColor('minor'), 'Severe insurgency')}${sw(tierColor('conflict'), 'Border war or serious insurgency')}${sw(tierColor('skirmish'), 'Low-level insurgency')}`
      : `<b>Fighting on 1 Oct 2026</b>${TIER_ORDER.map((t) => sw(tierColor(t), `${TIER_LABEL[t]} (${sc.conflicts.tiers[t]})`)).join('')}`;
  } else if (m.legend) {
    const grad = mapMode === 'growth' ? `linear-gradient(90deg, ${css('--bad')}, ${css('--ramp-lo')} 33%, ${css('--good')})`
      : mapMode === 'debt' ? `linear-gradient(90deg, ${css('--ramp-lo')}, ${css('--bad')})`
      : mapMode === 'approval' || mapMode === 'rating' || mapMode === 'relations' ? `linear-gradient(90deg, ${css('--bad')}, ${css('--ramp-lo')}, ${css('--good')})`
      : `linear-gradient(90deg, ${css('--ramp-lo')}, ${css('--ramp-hi')})`;
    lg.innerHTML = `${m.legend[0]}<div class="ramp" style="background:${grad}"></div><div class="ends"><span>${m.legend[1]}</span><span>${m.legend[2]}</span></div>`;
  }
}

// ---------------------------------------------------------------------------------------------
// Start screen
function renderStart(filter = '') {
  const saved = loadSave();
  const list = Object.values(sc.countries)
    .filter((c) => c.playable)
    .filter((c) => !filter || (c.name + ' ' + (c.headOfGovernment?.name || '') + ' ' + (c.headOfState?.name || '')).toLowerCase().includes(filter.toLowerCase()))
    .sort((a, b) => (b.stats.gdp?.v || 0) - (a.stats.gdp?.v || 0));
  const chosen = pickCode ? sc.countries[pickCode] : null;
  const leaderOf = (c: Country) => c.headOfGovernment?.name || c.headOfState?.name || 'Leader unknown';
  const el = $('start');
  const listHtml = list.map((c) => `<button data-pick="${c.code}" aria-pressed="${c.code === pickCode}">${flagImg(c)}<span style="min-width:0"><b>${esc(c.name)}</b><small>${esc(leaderOf(c))}</small></span><span class="g">${money(c.stats.gdp!.v)}</span></button>`).join('');
  if (!el.dataset.built) {
    el.className = 'glass';
    el.innerHTML = `<div><h1>GeoPolitical</h1><p class="lede">The world on 1 October 2026, from IMF, World Bank, SIPRI and IISS data. Pick a country to lead.</p></div>
      <div id="resume"></div>
      <details class="assess" id="versionbox"></details>
      <input type="search" id="search" placeholder="Search countries or leaders" autocomplete="off">
      <div class="pick" id="picklist"></div>
      <button class="btn primary block" id="lead" data-act="lead" disabled>Choose a country</button>`;
    el.dataset.built = '1';
    $('search').addEventListener('input', (e) => renderStart((e.target as HTMLInputElement).value));
  }
  $('resume').innerHTML = saved ? `<button class="btn block" data-act="resume">Continue as ${esc(sc.countries[saved.player]?.name)} · ${fmtDate(saved.date)}</button>` : '';
  $('picklist').innerHTML = listHtml || '<p class="note">No country matches.</p>';
  if (!$('versionbox').innerHTML) $('versionbox').innerHTML = `<summary><b>${IN_CLAUDE ? 'Home Screen version' : 'Claude version'} and game codes</b></summary>${versionBlock()}`;
  requestAnimationFrame(updateInsets);
  const lead = $<HTMLButtonElement>('lead');
  lead.disabled = !chosen;
  lead.textContent = chosen ? `Lead ${chosen.name}` : 'Choose a country';
  el.hidden = false;
}

// ---------------------------------------------------------------------------------------------
// Top bar
function renderTop() {
  if (!st) { $('top').hidden = true; return; }
  const c = sc.countries[st.player], n = st.nations[st.player];
  const leader = st.pol[st.player]?.head.name || c.headOfGovernment?.name || c.headOfState?.name || '';
  const icon = (d: string) => `<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="${d}"/></svg>`;
  const pause = 'M4 3h3v10H4zM9 3h3v10H9z';
  const play1 = 'M5 3l8 5-8 5z';
  const play2 = 'M2 3l6 5-6 5zM8 3l6 5-6 5z';
  const play3 = 'M1 3l5 5-5 5zM6 3l5 5-5 5zM11 3l4 5-4 5z';
  $('top').hidden = false;
  $('top').innerHTML = `<button class="glass me" data-act="home">${flagImg(c)}<span class="t"><b>${esc(c.name)}</b><small>${esc(leader)} · approval <span class="num">${Math.round(n.approval)}%</span></small></span></button>
    <div class="glass clock"><span class="date num" id="date">${fmtDate(st.date)}</span>
      <button data-speed="0" aria-pressed="${speed === 0}" aria-label="Pause">${icon(pause)}</button>
      <button data-speed="1" aria-pressed="${speed === 1}" aria-label="Play, 1 day per second">${icon(play1)}</button>
      <button data-speed="2" aria-pressed="${speed === 2}" aria-label="Play fast">${icon(play2)}</button>
      <button data-speed="3" aria-pressed="${speed === 3}" aria-label="Play fastest">${icon(play3)}</button></div>`;
}

// ---------------------------------------------------------------------------------------------
// Bottom sheet
function renderSheet() {
  if (!st || claimPicks) { $('sheet').hidden = true; return; }
  const el = $('sheet');
  el.hidden = false;
  el.className = 'glass' + (sheetMin ? ' min' : '');
  const tabs: [typeof tab, string][] = [['country', 'Country'], ['events', 'Events'], ['economy', 'Economy'], ['trade', 'Trade'], ['diplomacy', 'Diplomacy'], ['military', 'Military'], ['politics', 'Politics'], ['un', 'UN'], ['world', 'World']];
  const body = el.querySelector('.body');
  // Keep the scroll position when the same tab redraws; start at the top on a new tab.
  const scroll = body && el.dataset.shown === tab ? body.scrollTop : 0;
  el.dataset.shown = tab; // not data-tab: that marks the tab buttons the click handler looks for
  el.innerHTML = `<button class="grab" data-act="sheet" aria-label="${sheetMin ? 'Expand panel' : 'Collapse panel'}"><i></i></button>
    <div class="tabs" role="tablist">${tabs.map(([k, l]) => `<button role="tab" data-tab="${k}" aria-selected="${tab === k}">${l}</button>`).join('')}</div>
    <div class="body">${tab === 'country' ? countryView(focus || st.player) : tab === 'economy' ? economyView() : tab === 'trade' ? tradeView() : tab === 'diplomacy' ? diplomacyView() : tab === 'military' ? militaryView() : tab === 'politics' ? politicsView(focus || st.player) : tab === 'un' ? unView() : tab === 'events' ? eventsView() : worldView()}</div>`;
  const nb = el.querySelector('.body');
  if (nb) nb.scrollTop = scroll;
  bindSliders();
  requestAnimationFrame(updateInsets);
}

// ---- Politics tab ----------------------------------------------------------------------------------
/** Parliament as a half ring split by party, governing parties first from the left. */
function hemicycle(parties: Party[], total: number) {
  const order = [...parties.filter((p) => p.gov), ...parties.filter((p) => !p.gov)];
  const sum = order.reduce((a, p) => a + p.seats, 0) || 1;
  const R = 100, r = 56, cx = 110, cy = 106;
  let a0 = Math.PI;
  const pt = (rad: number, a: number) => `${(cx + rad * Math.cos(a)).toFixed(2)},${(cy - rad * Math.sin(a)).toFixed(2)}`;
  const segs = order.map((p) => {
    const a1 = a0 - (p.seats / sum) * Math.PI;
    const large = a0 - a1 > Math.PI ? 1 : 0;
    const d = `M${pt(R, a0)} A${R},${R} 0 ${large} 1 ${pt(R, a1)} L${pt(r, a1)} A${r},${r} 0 ${large} 0 ${pt(r, a0)} Z`;
    a0 = a1;
    return `<path d="${d}" fill="${esc(p.color)}" stroke="var(--panel)" stroke-width="0.8"><title>${esc(p.name)}: ${p.seats}</title></path>`;
  }).join('');
  const half = Math.floor(total / 2) + 1;
  return `<svg class="hemi" viewBox="0 0 220 112" role="img" aria-label="Seats by party">${segs}
    <line x1="${cx}" y1="${cy - R - 3}" x2="${cx}" y2="${cy - r + 3}" stroke="var(--text)" stroke-width="1" stroke-dasharray="2 2"/>
    <text x="${cx}" y="${cy - 6}" text-anchor="middle" class="hemi-n">${total}</text><text x="${cx}" y="${cy + 5}" text-anchor="middle" class="hemi-l">seats · ${half} for a majority</text></svg>`;
}
const SYSTEM_LABEL: Record<string, string> = { parliamentary: 'Parliamentary system', presidential: 'Presidential system', 'semi-presidential': 'Semi-presidential system', closed: 'No competitive elections' };
function politicsView(code: string): string {
  const p = st!.pol[code], c = sc.countries[code], n = st!.nations[code];
  if (!p) return `<p class="note">No political data for ${esc(c?.name || code)}.</p>`;
  const P = sc.politics, leg = P.legislatures[code];
  const mine = code === st!.player;
  const reg = p.regime ? `<span class="tag ${p.regime === 'full democracy' ? 'ok' : p.regime === 'authoritarian' ? 'war' : ''}">${esc(p.regime)}</span>` : '';
  const leaderRow = (title: string, l: { name: string; party: string | null; since: string; game?: boolean }) =>
    `<div class="lrow"><span>${esc(title)}</span><b>${esc(l.name)}${l.game ? ' <small class="tag">game</small>' : ''}</b><small>${l.party ? esc(l.party) + ' · ' : ''}${l.since ? 'since ' + fmtDate(l.since) : ''}</small></div>`;
  const gov = govSeats(p);
  const parties = [...p.parties].sort((a, b) => Number(b.gov) - Number(a.gov) || b.seats - a.seats);
  const changedSeats = p.lastLeg && leg && p.lastLeg !== leg.lastElection;
  return `<div class="head">${flagImg(c)}<div><h2>${esc(c.name)}</h2><p class="gov">${esc(SYSTEM_LABEL[p.system])} ${reg}</p></div></div>
    ${p.regimeScore !== null || p.regime ? `<p class="src">Regime type: <a href="${esc(P.sources.regimeUrl)}" target="_blank" rel="noopener">${esc(P.sources.regime)}</a>${p.regimeScore !== null ? ` · score ${p.regimeScore.toFixed(2)} of 10` : ''}${p.junta ? ' · military rule since a coup (game)' : ''}</p>` : ''}
    ${p.form ? `<p class="note">Form of government: <b>${esc(p.form)}</b>${p.officialName ? ` · ${esc(p.officialName)}` : ''} (changed in the game)</p>` : ''}
    <div><h3>Leaders now</h3><div class="leaders2">${leaderRow(p.stateTitle || c.headOfStateOffice || 'Head of state', p.state)}${p.head.name !== p.state.name ? leaderRow(c.headOfGovernmentOffice || 'Head of government', p.head) : ''}</div>
      <p class="src">Leaders on 1 Oct 2026 checked against news reports and Wikidata; changes after that are the game's results.</p></div>
    ${p.parties.length ? `<div><h3>${esc(leg?.name || 'Parliament')}${changedSeats ? ' (after game election)' : ''}</h3>
      ${hemicycle(p.parties, p.seats)}
      <p class="note"><b>Government: ${gov} of ${p.seats} seats</b> · ${gov > p.seats / 2 ? 'majority' : gov ? 'minority' : 'no party government'}</p>
      <div class="parties">${parties.map((x) => `<div class="party"><i style="background:${esc(x.color)}"></i><span>${esc(x.name)}${x.leader ? ` <small>· ${esc(x.leader)}</small>` : ''}</span><b class="num">${x.seats}</b>${x.gov ? '<small class="tag ok">gov</small>' : ''}</div>`).join('')}</div>
      ${leg ? `<p class="src">${changedSeats ? 'Seats after the game\'s election (model). Starting seats: ' : 'Seats: '}<a href="https://en.wikipedia.org/w/index.php?oldid=${leg.revision}" target="_blank" rel="noopener">Wikipedia, "${esc(leg.article)}" as of ${fmtDate(leg.revisionDate)}</a>${leg.votingSystem ? ' · ' + esc(leg.votingSystem) : ''}. Party colours and leaders: Wikidata.</p>` : ''}</div>` : leg ? `<p class="note">${esc(leg.name)}: ${leg.seats || '—'} seats; no breakdown by party in the source.</p>` : ''}
    <div><h3>Coming elections</h3>${p.upcoming.length ? `<div class="elist">${p.upcoming.slice(0, 5).map((u) => `<div class="erow"><b>${esc(fmtElectionDate(u.date))}</b><span>${esc(u.body)}${u.type === 'executive' ? ' (president)' : ''}</span><small>${u.real ? 'scheduled' : 'expected (game)'}</small></div>`).join('')}</div>
      <p class="src">Scheduled dates: ${esc(P.sources.calendar)}.</p>` : '<p class="note">None scheduled.</p>'}</div>
    <div class="grid">
      ${kv('Approval', pct(n.approval, 0), 'game model')}
      ${kv('Protests', p.protest < 10 ? 'Calm' : p.protest < 35 ? 'Some' : p.protest < 60 ? 'Large' : 'Mass', `${Math.round(p.protest)}/100 · game model`, p.protest >= 35 ? 'down' : '')}
    </div>
    ${mine ? `<div class="row"><button class="btn small" data-pol="snap" ${p.system === 'presidential' || p.parties.length < 2 || !competitive(p) ? 'disabled' : ''}>Call a snap election</button></div>
      <p class="note">Elections follow your approval: governments below about 45% tend to lose seats (game model).</p>` : ''}
    ${p.history.length ? `<div><h3>Since Oct 2026</h3>${p.history.slice(0, 8).map((h) => `<p class="note"><b>${fmtDate(h.date)}</b> · ${esc(h.text)}</p>`).join('')}</div>` : ''}`;
}
function fmtElectionDate(d: string) { return d.length >= 10 ? fmtDate(d) : d.length === 7 ? new Date(d + '-15').toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }) : d; }

function kv(label: string, value: string, note = '', cls = '') {
  return `<div class="kv"><span>${label}</span><b class="${cls}">${value}</b>${note ? `<small>${note}</small>` : ''}</div>`;
}

function countryView(code: string): string {
  if (st && focusRegion !== null && code === focus) return regionView(focusRegion);
  if (isBreakaway(code) && !sc.countries[code]) return breakawayView(code);
  const c = sc.countries[code];
  if (!c) return '<p class="note">Nothing selected.</p>';
  const n = nationOf(code);
  const started = st && st.date !== sc.start;
  const simNote = (k: StatKey) => (started && n ? `game, from ${srcNote(c, k)}` : srcNote(c, k));
  const ns = st ? statesOf(st)[code] : undefined;
  const status = ns ? `<span class="tag">New state (game)</span> ` : c.status === 'sovereign' ? '' : `<span class="tag">${c.status.replace('-', ' ')}</span> `;
  const you = st && code === st.player ? '<span class="tag you">You</span> ' : '';
  const leader = (office: string | null, l: Country['headOfState'], fallback: string) => l
    ? `<div class="leader"><span>${esc(office || fallback)}</span><b>${esc(l.name)}${l.since ? `<br><span>since ${fmtDate(l.since)}</span>` : ''}</b></div>` : '';
  const sameLeader = c.headOfState && c.headOfGovernment && c.headOfState.name === c.headOfGovernment.name;
  const pf = st?.pol[code];
  const gov = pf?.form ? pf.form : c.government.slice(0, 2).join(', ');
  const govLine = gov ? gov[0].toUpperCase() + gov.slice(1) : '';
  const official = pf?.officialName || c.officialName;
  let h = `<div class="head">${flagImg(c)}<div style="min-width:0"><h2>${esc(c.name)}</h2>
    <p class="gov">${you}${status}${esc(govLine)}${pf?.form ? ' <small class="tag">game</small>' : ''}</p>${official && official !== c.name ? `<p>${esc(official)}</p>` : ''}</div></div>`;
  h += relationsBlock(code);
  const memb = st ? orgsOf(st, code) : sc.diplomacy.organisations.filter((o) => o.members.includes(code)).map((o) => o.id);
  if (memb.length) h += `<div><h3>Member of</h3><div class="chips">${memb.map((id) => `<button data-mode="bloc" data-org="${id}">${esc(sc.diplomacy.organisations.find((o) => o.id === id)?.name || id)}</button>`).join('')}</div></div>`;
  h += territoryView(code) + internalView(code) + conflictView(code);
  if (c.headOfState || c.headOfGovernment) {
    h += `<div><h3>${ns ? "Leadership" : "Leadership on 1 Oct 2026"}</h3><div class="leaders">${leader(c.headOfStateOffice, c.headOfState, 'Head of state')}${sameLeader ? '' : leader(c.headOfGovernmentOffice, c.headOfGovernment, 'Head of government')}</div>
      <p class="src">${c.leaderSource === 'checked' ? `Checked against news reports${c.leaderSourceUrl?.startsWith('http') ? ` · <a href="${esc(c.leaderSourceUrl)}" target="_blank" rel="noopener">source</a>` : ''}` : 'Source: Wikidata'}</p></div>`;
    const pol = st?.pol[code];
    if (pol && (pol.head.game || pol.state.game)) {
      h += `<p class="note"><b>Now (game):</b> ${pol.state.game ? `head of state ${esc(pol.state.name)}${pol.state.party ? ` (${esc(pol.state.party)})` : ''}` : ''}${pol.state.game && pol.head.game && pol.head.name !== pol.state.name ? '; ' : ''}${pol.head.game && pol.head.name !== pol.state.name ? `head of government ${esc(pol.head.name)}${pol.head.party ? ` (${esc(pol.head.party)})` : ''}` : ''}. See the Politics tab.</p>`;
    }
    const nextE = pol?.upcoming[0];
    if (nextE) h += `<p class="note">Next election: <b>${esc(fmtElectionDate(nextE.date))}</b> · ${esc(nextE.body)}${nextE.type === 'executive' ? ' (president)' : ''}</p>`;
  }
  h += `<div class="grid">
    ${kv('Capital', esc(c.capital || '—'))}
    ${kv('Population', n ? people(n.population * 1e6) : c.stats.population ? people(c.stats.population.v * 1e6) : '—', simNote('population'))}
    ${kv('GDP', n ? money(n.gdp) : c.stats.gdp ? money(c.stats.gdp.v) : '—', simNote('gdp'))}
    ${kv('GDP per person', n ? '$' + Math.round(gdpPerCapita(n)).toLocaleString('en-US') : c.stats.gdpPerCapita ? '$' + Math.round(c.stats.gdpPerCapita.v).toLocaleString('en-US') : '—', simNote('gdpPerCapita'))}
    ${kv('Growth', n ? pct(n.lastGrowth) : pct(c.stats.growth?.v), simNote('growth'), (n ? n.lastGrowth : c.stats.growth?.v ?? 0) >= 0 ? 'up' : 'down')}
    ${kv('Inflation', n ? pct(n.inflation) : pct(c.stats.inflation?.v), simNote('inflation'))}
    ${kv('Unemployment', n ? pct(n.unemployment) : pct(c.stats.unemployment?.v), c.stats.unemployment ? simNote('unemployment') : 'no IMF data')}
    ${kv('Government debt', n ? pct(debtPct(n), 0) + ' of GDP' : c.stats.debt ? pct(c.stats.debt.v, 0) + ' of GDP' : '—', simNote('debt'))}
    ${kv('Military spending', c.stats.milex ? money(n ? defenseBn(n) : c.stats.milex.v) : '—', c.stats.milex ? `${pct(n ? n.budget.defense : c.stats.milexGdp?.v)} of GDP · ${srcNote(c, 'milex')}` : 'no SIPRI data')}
    ${kv('Active troops', n ? people(n.active) : c.stats.activeTroops ? people(c.stats.activeTroops.v) : '—', srcNote(c, 'activeTroops'))}
    ${kv('Area', c.areaKm2 ? Math.round(c.areaKm2).toLocaleString('en-US') + ' km²' : '—')}
  </div>`;
  h += econCard(code);
  if (ns) h = `<p class="note"><b>Independent from ${esc(orgThe(sc, ns.parent))} since ${fmtDate(ns.since)}</b> (${ns.how === 'referendum' ? 'by referendum' : ns.how === 'agreed' ? 'by agreement' : 'declared unilaterally'}). Recognised by ${ns.recognisedBy.length} of ${Object.keys(st!.nations).length - 1} countries${ns.recognisedBy.includes(ns.parent) ? `, including ${esc(orgThe(sc, ns.parent))}` : `; not by ${esc(orgThe(sc, ns.parent))}`}. Its people and output come from its regions' shares; its debt, taxes, budget and forces are inherited from ${esc(orgThe(sc, ns.parent))} in proportion (game model).</p>` + h;
  if (st && code !== st.player) h += forcesTable(code);
  const more: string[] = [];
  if (c.stats.lifeExpectancy) more.push(kv('Life expectancy', c.stats.lifeExpectancy.v.toFixed(1) + ' yrs', srcNote(c, 'lifeExpectancy')));
  if (c.stats.internetPct) more.push(kv('Internet use', pct(c.stats.internetPct.v, 0), srcNote(c, 'internetPct')));
  if (c.stats.urbanPct) more.push(kv('Urban population', pct(c.stats.urbanPct.v, 0), srcNote(c, 'urbanPct')));
  if (c.stats.exportsPct) more.push(kv('Exports', pct(c.stats.exportsPct.v, 0) + ' of GDP', srcNote(c, 'exportsPct')));
  if (c.currency) more.push(kv('Currency', esc(c.currency + (c.currencyCode ? ` (${c.currencyCode})` : ''))));
  if (more.length) h += `<div class="grid">${more.join('')}</div>`;
  if (c.neighbors.length) {
    h += `<div><h3>Land borders</h3><div class="chips">${c.neighbors.map((x) => sc.countries[x]).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name)).map((x) => `<button data-focus="${x.code}">${flagImg(x, '')}${esc(x.name)}</button>`).join('')}</div></div>`;
  }
  h += regionsSection(code);
  if (n && n.history.length > 1) h += `<div><h3>GDP since Oct 2026</h3>${spark(n.history.map((x) => x.gdp))}</div>`;
  if (!c.playable) h += `<p class="note">This territory is not playable yet: ${c.status === 'disputed' ? 'it is disputed and has no single government in the game' : 'the IMF publishes no economic data for it'}.</p>`;
  return h;
}

/** Ratings, rates, taxes, trade and energy for any country (data at the start, game values later). */
function econCard(code: string): string {
  const n = nationOf(code), e = sc.economy;
  const r = e.rating[code], t = e.tax[code], pr = e.policyRate[code], en = e.energy[code];
  const agency: [string, Rating] | null = r?.sp ? ['S&P', r.sp] : r?.fitch ? ['Fitch', r.fitch] : r?.moodys ? ["Moody's", r.moodys] : null;
  const ratingNow = n ? rating(n) : agency ? agency[1].rating : null;
  const items: string[] = [];
  if (ratingNow) items.push(kv('Credit rating', `<span class="${ratingClass(RATINGS.indexOf(ratingNow))}">${ratingNow}</span>`, agency ? `${agency[0]}${agency[1].outlook ? ' · ' + esc(agency[1].outlook) : ''}${n && n.ratingIdx !== n.base.ratingIdx ? ' · changed (game)' : ''}` : 'game estimate'));
  if (n || pr) items.push(kv('Central bank rate', pct(n ? n.policyRate : pr!.rate, 2), pr ? `${pr.union ? esc(pr.union) + ' · ' : ''}${pr.since ? 'last change ' + fmtDate(pr.since) : ''}` : 'game estimate'));
  if (t?.corporate != null) items.push(kv('Corporate tax', pct(n ? n.taxes.corporate : t.corporate, 1), 'headline rate'));
  if (t?.vat != null) items.push(kv('VAT / sales tax', pct(n ? n.taxes.vat : t.vat, 1), t.vat === 0 && t.vatText ? esc(t.vatText) : 'standard rate'));
  if (t?.incomeTop != null) items.push(kv('Top income tax', pct(n ? n.taxes.income : t.incomeTop, 1), 'highest marginal rate'));
  if (en?.oil_production || en?.oil_consumption) {
    const prod = en.oil_production?.v ?? 0, use = en.oil_consumption?.v ?? 0;
    items.push(kv('Oil', prod > use * 1.05 ? 'Net exporter' : prod > use * 0.95 ? 'Self-sufficient' : 'Net importer', use ? `produces ${Math.round((prod / use) * 100)}% of what it uses · ${en.oil_consumption?.y ?? ''}` : ''));
  }
  const fl = sc.trade.flows[code];
  let partners = '';
  if (fl) {
    const top = Object.keys(fl).map((b) => ({ b, v: st ? exportsTo(sc, st, code, b) + exportsTo(sc, st, b, code) : fl[b][0] + fl[b][1], v0: fl[b][0] + fl[b][1] })).sort((a, b) => b.v - a.v).slice(0, 5);
    const chg = (x: { v: number; v0: number }) => { const d = x.v0 ? x.v / x.v0 - 1 : 0; return Math.abs(d) >= 0.05 ? ` <span class="${d < 0 ? 'down' : 'up'}">${d < 0 ? '↓' : '↑'}${Math.round(Math.abs(d) * 100)}%</span>` : ''; };
    const changed = st && top.some((x) => Math.abs(x.v / (x.v0 || 1) - 1) >= 0.05);
    partners = `<div><h3>Main trading partners${st ? ' now' : ''}</h3><div class="chips">${top.map((x) => `<button data-focus="${x.b}">${flagImg(sc.countries[x.b], '')}${esc(sc.countries[x.b]?.name || x.b)} · ${money(x.v)}${st ? chg(x) : ''}</button>`).join('')}</div>
      <p class="src">Goods trade, UN Comtrade ${sc.trade.reporters[code]?.year ?? ''}${sc.trade.reporters[code]?.mirror ? ' (from partners\' reports)' : ''}${changed ? '; changes since then (↑↓) are game model' : ''}</p></div>`;
  }
  const sanc = st ? [...new Set(st.sanctions.filter((s) => s.target === code).map((s) => s.by))] : [...new Set(sc.economy.policy.sanctions.filter((s) => s.target === code).flatMap((s) => s.by))];
  const sancHtml = sanc.length ? `<p class="note"><b>Under sanctions from:</b> ${sanc.map((x) => esc(sc.countries[x]?.name || x)).join(', ')}.</p>` : '';
  return (items.length ? `<div class="grid">${items.join('')}</div>` : '') + sancHtml + partners;
}

const actorName = (k: string | null) => (!k ? 'Unclear' : sc.countries[k]?.name || sc.situation.actors[k]?.name || k);
const km2 = (v: number) => Math.round(v).toLocaleString('en-US') + ' km²';
/** Areas inside this country held by others, and areas it holds elsewhere. */
function territoryView(code: string): string {
  const c = sc.countries[code];
  const inside = sc.units.filter((u) => u.control && u.control.claimant === code);
  const abroad = sc.units.filter((u) => u.control && u.control.controller === code && u.control.claimant !== code);
  if (!inside.length && !abroad.length) return '';
  inside.sort((a, b) => (b.id === focusArea ? 1 : 0) - (a.id === focusArea ? 1 : 0) || b.areaKm2 - a.areaKm2);
  const row = (u: Unit, withClaimant: boolean) => {
    const k = u.control!;
    const share = withClaimant ? '' : c.areaKm2 ? ` · ${((u.areaKm2 / c.areaKm2) * 100).toFixed(u.areaKm2 / c.areaKm2 < 0.01 ? 1 : 0)}% of ${esc(c.name)}` : '';
    const who = k.kind === 'contested' ? 'Contested' : `${CONTROL_STYLE[k.kind][1]} · ${esc(actorName(k.controller))}`;
    return `<div class="area${u.id === focusArea ? ' on' : ''}"><div class="row"><i class="sw" style="background:var(${CONTROL_STYLE[k.kind][0]})"></i><b>${esc(u.name)}</b></div>
      <div class="note">${who}${withClaimant ? ` · claimed by ${esc(actorName(k.claimant))}` : ''} · ${km2(u.areaKm2)}${share}</div>
      <p class="note">${esc(k.note)}</p>
      <p class="src">${k.sourceUrl ? `<a href="${esc(k.sourceUrl)}" target="_blank" rel="noopener">${esc(k.source)}</a>` : esc(k.source)}</p></div>`;
  };
  const occ = inside.filter((u) => u.control!.kind !== 'contested').reduce((a, u) => a + u.areaKm2, 0);
  let h = `<div><h3>Territory on 1 Oct 2026</h3>`;
  if (inside.length) h += `<p class="note">${occ ? `${km2(occ)} (${((occ / (c.areaKm2 || 1)) * 100).toFixed(0)}%) of ${esc(c.name)} is outside the recognised government's control.` : ''}</p>${inside.map((u) => row(u, false)).join('')}`;
  if (abroad.length) h += `<p class="note">${esc(c.name)} holds areas claimed by other countries:</p>${abroad.map((u) => row(u, true)).join('')}`;
  return h + '</div>';
}
const fmtDeaths = (f: Conflict['fatalities']['y2026']) => (f ? f.n.toLocaleString('en-US') + (f.atLeast ? '+' : '') : 'no figure');
/** Insurgency or civil war in a country (game model, seeded from the 1 Oct 2026 conflicts). */
function internalView(code: string): string {
  if (!st || !st.nations[code]) return '';
  const ins = insurgencies(st)[code];
  const civil = activeWars(st).find((w) => w.civil === code && !w.limited);
  const n = st.nations[code];
  const stab = `<div class="slider"><div class="lab"><span>Stability</span><b>${Math.round(n.stability)}</b></div><div class="meter" style="--c:${n.stability < 30 ? 'var(--bad)' : 'var(--accent)'}"><i style="width:${n.stability}%"></i></div>
    <div class="base">Started at ${startStability(sc, code)} from the World Bank's political stability estimate (${sc.stability.year}${sc.stability.values[code] !== undefined ? `: ${sc.stability.values[code].toFixed(2)}` : ', none published: 50'}); changes are the game model.</div></div>`;
  if (!ins && !civil) return code === st.player || n.stability < 35 ? `<div><h3>Internal security</h3>${stab}<p class="note">No armed insurgency.</p></div>` : '';
  const d = insurgencyDrivers(sc, st, code);
  const lvl = ins?.level || 0;
  const label = lvl >= 55 ? 'Severe' : lvl >= 35 ? 'Serious' : lvl >= 15 ? 'Low-level' : 'Sporadic';
  const mine = code === st.player;
  const cd = ins?.cd && ins.cd > st.months ? ins.cd - st.months : 0;
  return `<div><h3>Internal security</h3>${stab}
    ${civil ? `<p class="note"><span class="tag war">Civil war</span> since ${fmtDate(civil.start)}: see the Military tab.</p>` : ''}
    ${ins ? `<div class="slider"><div class="lab"><span>${esc(ins.name)}</span><b>${label} · ${Math.round(lvl)}</b></div><div class="meter" style="--c:var(--bad)"><i style="width:${lvl}%"></i></div>
      <div class="base">${ins.real ? 'Ongoing on 1 Oct 2026' : 'Since ' + fmtDate(ins.since)} · heading for ${Math.round(d.target)}: ${d.parts.map((x) => `${esc(x.text)} ${x.v >= 0 ? '+' : ''}${x.v.toFixed(0)}`).join(' · ') || 'no drivers'}</div></div>` : ''}
    ${mine && ins ? `<div class="row"><button class="btn small" data-pol="offensive" ${cd ? 'disabled' : ''}>Security offensive · 0.3% of GDP</button><button class="btn small" data-pol="talks" ${cd ? 'disabled' : ''}>Open peace talks</button>${cd ? `<span class="note">${cd} mo</span>` : ''}</div>` : ''}
    <p class="src">Starting insurgencies: ${esc(sc.conflicts.source)}, in countries with a World Bank political stability estimate of −1 or below. Strength, growth and civil wars (at about 55 when a shock hits: a coup, a lost war, collapse or mass protests) are the game model.</p></div>`;
}
function conflictView(code: string): string {
  const list = conflictsOf(code).sort((a, b) => TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier));
  if (!list.length) return '';
  return `<div><h3>Fighting on its territory</h3><div class="wars">${list.map((x) => `<div class="war"><span class="tier" style="--c:${tierColor(x.tier)}">${TIER_LABEL[x.tier]}</span>
    <b>${x.wiki ? `<a href="${esc(x.wiki)}" target="_blank" rel="noopener">${esc(x.name)}</a>` : esc(x.name)}</b>
    <span class="note">${x.started ? `Since ${x.started} · ` : ''}${fmtDeaths(x.fatalities.y2026)} deaths in 2026 so far</span></div>`).join('')}</div>
    <p class="src">${esc(sc.conflicts.source)}</p></div>`;
}

function spark(vals: number[]) {
  const min = Math.min(...vals), max = Math.max(...vals), w = 300, hh = 48;
  const pts = vals.map((v, i) => `${(i / (vals.length - 1)) * w},${hh - 4 - ((v - min) / (max - min || 1)) * (hh - 8)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${hh}" preserveAspectRatio="none"><polyline points="${pts}" fill="none" stroke="var(--accent)" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
}

const tag = (p: 'data' | 'estimate' | undefined) => (p === 'data' ? '<span class="tag ok">data</span>' : '<span class="tag">estimate</span>');
const ratingClass = (i: number) => (i <= 9 ? 'up' : i >= 16 ? 'down' : '');
function economyView(): string {
  const n = st!.nations[st!.player], c = sc.countries[st!.player];
  const b = n.base;
  const slider = (attr: string, id: string, label: string, value: number, base: number, min: number, max: number, note: string, unit: 'gdp' | 'rate') => `
    <div class="slider"><div class="lab"><span>${label}</span><b id="v-${id}">${value.toFixed(1)}%${unit === 'gdp' ? ` · ${money((n.gdp * value) / 100)}` : ''}</b></div>
    <input type="range" id="s-${id}" ${attr}="${id}" min="${min.toFixed(1)}" max="${max.toFixed(1)}" step="${unit === 'rate' ? 0.5 : 0.1}" value="${value.toFixed(2)}">
    <div class="base">${note}</div></div>`;
  const spend = spendingPct(n), rev = revenuePct(n), def = deficitPct(n);
  const t = sc.economy.tax[n.code];
  const pr = sc.economy.policyRate[n.code];
  const ratingNote = (n.ratingOutlook ? esc(n.ratingOutlook) + ' outlook · ' : '') + (n.ratingAgency === 'model' ? 'no agency rating; game estimate' : `${n.ratingAgency}${n.ratingIdx !== b.ratingIdx ? `, started ${RATINGS[b.ratingIdx]}` : ''} · Sep 2026`);
  const taxNote: Record<TaxKey, string> = {
    income: `Start ${b.taxes.income}% · ${n.provenance.income === 'data' ? 'top marginal rate' : 'estimate'}`,
    corporate: `Start ${b.taxes.corporate}% · ${n.provenance.corporate === 'data' ? 'headline rate' : 'estimate'}`,
    vat: `Start ${b.taxes.vat}%${t?.vatText ? ` · ${esc(t.vatText)}` : ''}`,
    tariff: `Start ${b.taxes.tariff.toFixed(1)}% · ${n.code === 'USA' ? 'effective rate, Yale Budget Lab (Apr 2026)' : n.provenance.tariff === 'data' ? `trade-weighted, World Bank ${c.stats.tariffWeighted?.y ?? ''}` : 'estimate'}`,
  };
  return `<div class="grid">
      ${kv('Credit rating', rating(n), ratingNote, ratingClass(n.ratingIdx))}
      ${kv('10-year borrowing cost', pct(marketYield(n)), 'game model, from rating and central bank rate')}
      ${kv('Central bank rate', pct(n.policyRate, 2), pr ? `started ${pr.rate}%${pr.union ? ' · ' + esc(pr.union) : ''} · sets itself (game model)` : 'no data; game model')}
      ${kv('Inflation', pct(n.inflation), 'IMF start ' + pct(b.inflation))}
    </div>
    <div><h3>Taxes</h3><div style="display:grid;gap:12px">
      ${TAX_KEYS.map((k) => `<div>${slider('data-tax', k, TAX_LABEL[k] + ' ' + tag(n.provenance[k]), n.taxes[k], b.taxes[k], 0, Math.max(b.taxes[k] * 2, b.taxes[k] + 15, k === 'vat' ? 30 : 20), taxNote[k], 'rate')}</div>`).join('')}
    </div><p class="note" style="margin-top:6px">Rates: <a href="${esc(sc.economy.sources.tax.url)}" target="_blank" rel="noopener">${esc(sc.economy.sources.tax.label)}</a>. Revenue from each tax follows ${n.provenance.mix === 'data' ? 'the country\'s tax structure (World Bank, central government)' : 'a typical tax structure (estimate)'}; how revenue responds to rate changes is a game model.</p></div>
    <div><h3>Spending, % of GDP per year</h3><div style="display:grid;gap:12px">
    ${BUDGET_KEYS.map((k) => slider('data-budget', k, BUDGET_LABEL[k] + ' ' + tag(n.provenance[k]), n.budget[k], b.budget[k], 0, Math.max(b.budget[k] * 2.5, b.budget[k] + 6), `Start ${b.budget[k].toFixed(1)}% of GDP${n.provenance[k] === 'data' ? ` · ${k === 'defense' ? 'SIPRI' : 'World Bank'}` : ''}`, 'gdp')).join('')}</div></div>
    <div class="ledger">
      <div><span>Revenue</span><b class="num">${money((n.gdp * rev) / 100)} · ${rev.toFixed(1)}%</b></div>
      <div><span>Programme spending</span><b class="num">${money((n.gdp * (spend - interestPct(n))) / 100)}</b></div>
      <div><span>Interest on debt (${n.interestRate.toFixed(1)}% average)</span><b class="num">${money((n.gdp * interestPct(n)) / 100)}</b></div>
      <div class="tot"><span>${def > 0 ? 'Deficit' : 'Surplus'}</span><b class="num ${def > 0 ? 'down' : 'up'}">${money(Math.abs((n.gdp * def) / 100))} · ${Math.abs(def).toFixed(1)}% of GDP</b></div>
      <div><span>Debt</span><b class="num">${money(n.debt)} · ${debtPct(n).toFixed(0)}% of GDP</b></div>
    </div>
    <div><h3>Public mood (game model)</h3>
      <div class="slider"><div class="lab"><span>Approval</span><b>${Math.round(n.approval)}%</b></div><div class="meter" style="--c:${n.approval < 35 ? 'var(--bad)' : 'var(--good)'}"><i style="width:${n.approval}%"></i></div></div>
      <div class="slider" style="margin-top:8px"><div class="lab"><span>Stability</span><b>${Math.round(n.stability)}%</b></div><div class="meter" style="--c:${n.stability < 35 ? 'var(--bad)' : 'var(--accent)'}"><i style="width:${n.stability}%"></i></div></div></div>
    <p class="note">Totals start from the IMF's October 2026 figures. Infrastructure and education lift growth; corporate tax weighs most on growth, VAT and income tax most on approval. Ratings are reviewed every six months; the central bank raises rates when inflation rises.</p>`;
}

function tradeView(): string {
  const p = st!.player, n = st!.nations[p];
  const tot = tradeTotals(sc, st!, p);
  const src = sc.trade.reporters[p];
  const partners = Object.keys(sc.trade.flows[p] || {}).map((b) => ({ b, x: exportsTo(sc, st!, p, b), m: exportsTo(sc, st!, b, p) }))
    .sort((a, b2) => b2.x + b2.m - (a.x + a.m)).slice(0, 12);
  const max = Math.max(1e-9, ...partners.map((q) => Math.max(q.x, q.m)));
  const e = sc.economy.energy[p] || {};
  const oilNow = netOilBn(sc, p, st!.oil.price);
  const twh = (k: keyof typeof e) => (e[k] ? Math.round(e[k]!.v).toLocaleString('en-US') + ' TWh' : '—');
  const selfSuff = e.oil_production && e.oil_consumption ? Math.round((e.oil_production.v / Math.max(1, e.oil_consumption.v)) * 100) : null;
  const onMe = st!.sanctions.filter((s) => s.target === p);
  const byMe = st!.sanctions.filter((s) => s.by === p);
  const groupBy = (list: typeof onMe, key: 'by' | 'target') => [...new Set(list.map((s) => s[key]))].map((x) => sc.countries[x]?.name || x);
  return `<div class="grid">
      ${kv('Exports', money(tot.exports), src ? `${src.mirror ? 'partners\' reports' : 'UN Comtrade'} · ${src.year ?? ''}` : '')}
      ${kv('Imports', money(tot.imports), src ? `${src.mirror ? 'partners\' reports' : 'UN Comtrade'} · ${src.year ?? ''}` : '')}
      ${kv('Trade balance', `<span class="${tot.exports >= tot.imports ? 'up' : 'down'}">${money(tot.exports - tot.imports)}</span>`, 'goods only')}
      ${kv('Trade, % of GDP', pct(((tot.exports + tot.imports) / n.gdp) * 100, 0), 'goods exports + imports')}
    </div>
    <div><h3>Oil and energy</h3><div class="grid">
      ${kv('Brent crude', '$' + st!.oil.price.toFixed(2), st!.oil.hormuzOpen ? 'Strait of Hormuz reopened (game event)' : `Strait of Hormuz closed · started $${st!.oil.start.toFixed(2)} on ${fmtDate(sc.economy.policy.oil.date)}`)}
      ${kv(oilNow >= 0 ? 'Net oil exports' : 'Net oil imports', money(Math.abs(oilNow)) + '/yr', 'at today\'s price')}
      ${kv('Oil production', twh('oil_production'), e.oil_production ? 'Energy Institute · ' + e.oil_production.y : '')}
      ${kv('Oil use', twh('oil_consumption'), selfSuff !== null ? `${selfSuff}% self-sufficient` : '')}
      ${kv('Gas production', twh('gas_production'), e.gas_production ? String(e.gas_production.y) : '')}
      ${kv('Low-carbon power', e.renewables_share_elec ? pct((e.renewables_share_elec.v || 0) + (e.nuclear_share_elec?.v || 0), 0) : '—', e.renewables_share_elec ? `renewables + nuclear · ${e.renewables_share_elec.y}` : '')}
    </div><p class="note" style="margin-top:6px">${esc(sc.economy.policy.oil.note)} Each month there is a chance the strait reopens (game model).</p></div>
    <div><h3>Top trading partners</h3><div class="partners">${partners.map((q) => {
      const s = sanctioned(st!, p, q.b), them = sanctioned(st!, q.b, p);
      return `<div class="partner"><button class="pname" data-focus="${q.b}">${flagImg(sc.countries[q.b], '')}<b>${esc(sc.countries[q.b]?.name || q.b)}</b></button>
        <div class="bars"><i class="x" style="width:${(q.x / max) * 100}%"></i><i class="m" style="width:${(q.m / max) * 100}%"></i></div>
        <span class="note">Exports ${money(q.x)} · imports ${money(q.m)}${them ? ' · <b class="down">sanctions you</b>' : ''}</span>
        <span class="row"><button class="btn small ${s ? '' : 'danger'}" data-act="${s ? 'lift' : 'sanction'}" data-v="${q.b}">${s ? (s.level === 'comprehensive' ? 'Lift embargo' : 'Lift sanctions') : 'Sanction'}</button>${s?.level === 'comprehensive' ? '' : `<button class="btn small danger" data-act="embargo" data-v="${q.b}">Embargo</button>`}</span></div>`;
    }).join('')}</div>
    <p class="note" style="margin-top:6px"><a href="${esc(sc.trade.sourceUrl)}" target="_blank" rel="noopener">${esc(sc.trade.source)}</a>. Raising your tariff cuts imports by about 2% per point and sanctions cut trade by 70–90% over several months (game model).</p></div>
    <div><h3>Sanctions</h3>
      <p class="note">${onMe.length ? `<b>On ${esc(sc.countries[p].name)}:</b> ${groupBy(onMe, 'by').map(esc).join(', ')}.` : `No major sanctions on ${esc(sc.countries[p].name)}.`}</p>
      ${byMe.length ? `<p class="note"><b>By ${esc(sc.countries[p].name)}:</b> ${byMe.map((s) => `${esc(sc.countries[s.target]?.name || s.target)}${s.player ? ' (you)' : ''} <button class="btn small" data-act="lift" data-v="${s.target}">Lift</button>`).join(' ')}</p>` : ''}
      ${sc.economy.policy.sanctions.filter((x) => x.target === p || onMe.some((o) => o.target === x.target)).map((x) => `<p class="src">${esc(x.note)} ${x.sources.map((u, i) => `<a href="${esc(u)}" target="_blank" rel="noopener">[${i + 1}]</a>`).join(' ')}</p>`).join('')}
    </div>`;
}

const FORCE_LABEL: Record<ForceKey, string> = { tanks: 'Main battle tanks', aircraft: 'Combat aircraft', helicopters: 'Attack helicopters', carriers: 'Aircraft carriers', amphibious: 'Amphibious ships', cruisers: 'Cruisers', destroyers: 'Destroyers', frigates: 'Frigates', corvettes: 'Corvettes', nuclearSubs: 'Nuclear submarines', subs: 'Other submarines', satellites: 'Military satellites' };
function forcesTable(code: string) {
  const n = st?.nations[code], eq = sc.military.equipment[code];
  if (!eq && !n) return '';
  const rows = FORCE_KEYS.filter((k) => (eq?.[k] || 0) > 0 || (n?.forces[k] || 0) > 0.5).map((k) => {
    const start = eq?.[k] ?? 0, now = n ? Math.round(n.forces[k] || 0) : start;
    return `<div><span>${FORCE_LABEL[k]}</span><b class="num">${now.toLocaleString('en-US')}${n && Math.abs(now - start) >= 1 ? ` <small class="${now < start ? 'down' : 'up'}">${now < start ? '' : '+'}${(now - start).toLocaleString('en-US')}</small>` : ''}</b></div>`;
  }).join('');
  const nuc = sc.military.nuclear[code];
  return `<div><h3>Equipment</h3><div class="ledger">${rows || '<p class="note">No equipment data.</p>'}
    ${nuc ? `<div class="tot"><span>Nuclear warheads</span><b class="num">≈${nuc.warheads.toLocaleString('en-US')}</b></div>` : ''}</div>
    <p class="src">${eq ? `<a href="${esc(sc.military.sources.equipmentUrl)}" target="_blank" rel="noopener">${esc(sc.military.sources.equipment)}</a>` : 'No published data: game estimate from troop numbers.'}${eq?._fix ? ` · ${esc(eq._fix.note)}` : ''}${nuc ? ` · Warheads: ${esc(sc.military.sources.nuclear)}${nuc.note ? ' ' + esc(nuc.note) : ''}` : ''}${n ? ' · Changes since Oct 2026 are the game model.' : ''}</p></div>`;
}
function warCard(w: War) {
  const me = st!.player;
  const side = (list: string[]) => list.map((c) => `${flagImg(sc.countries[c], '')}${esc(sc.countries[c]?.name || c)}`).join(' ');
  const mine = w.attackers.includes(me) || w.defenders.includes(me);
  const occ = w.defenders.map((d) => ({ d, o: occupiedArea(sc, st!, d) })).filter((x) => x.o.km2 > 1);
  const exh = (c: string) => `<div class="slider"><div class="lab"><span>${esc(sc.countries[c]?.name || c)} war-weariness</span><b>${Math.round(w.exhaustion[c] || 0)}%</b></div><div class="meter" style="--c:var(--bad)"><i style="width:${w.exhaustion[c] || 0}%"></i></div></div>`;
  const goals = w.civil || w.limited ? [] : warGoals(sc, st!, w);
  const kind = w.civil ? 'Civil war' : w.limited ? 'Border war' : 'At war';
  return `<div class="war"><span class="tier" style="--c:${w.ended ? 'var(--good)' : w.limited ? 'var(--warn)' : '#d32f2f'}">${w.ended ? 'Ended ' + fmtDate(w.ended) : kind}</span>
    <b>${esc(w.name)}</b><span class="note">${w.origin === 'data' ? 'In progress on 1 Oct 2026' : 'Began ' + fmtDate(w.start)}</span>
    <div class="sides"><span>${side(w.attackers)}</span><span class="note">against</span><span>${side(w.defenders)}</span></div>
    ${occ.map((x) => `<span class="note">${esc(sc.countries[x.d]?.name)}: ${Math.round(x.o.km2).toLocaleString('en-US')} km² (${(x.o.share * 100).toFixed(1)}%) held by the other side</span>`).join('')}
    ${!w.ended && w.limited ? `<span class="note">Strikes and shelling along the border, no ground taken; ends in about ${Math.max(0, (w.until ?? st!.months) - st!.months)} month(s) unless it escalates (game model).</span>` : ''}
    ${!w.ended && goals.length ? `<span class="note">War goals: ${goals.slice(0, 6).map((g) => `${esc(sc.regions[g.region].name)} ${Math.round(g.held * 100)}%`).join(' · ')}${goals.length > 6 ? ` and ${goals.length - 6} more` : ''}. ${goals.every((g) => g.held >= 0.5) ? 'All held: the attackers would settle.' : 'An AI attacker settles once it holds half of each (game model).'}</span>` : ''}
    <span class="note">Casualties since Oct 2026 (killed and wounded, game model): ${[...w.attackers, ...w.defenders].filter((c) => w.casualties[c]).map((c) => `${esc(sc.countries[c]?.name)} ${people((w.casualties[c] || 0) * 1000)}`).join(' · ') || 'none yet'}</span>
    ${!w.ended && mine ? [...w.attackers, ...w.defenders].filter((c) => st!.nations[c]).slice(0, 4).map(exh).join('') : ''}
    ${!w.ended && mine ? `<span class="note">Peace on current lines: ${(w.attackers.includes(me) ? w.defenders : w.attackers).filter((c) => st!.nations[c]).slice(0, 4).map((c) => `${esc(sc.countries[c]?.name || c)} accepts at about ${Math.round(peaceThreshold(w, c))}% war-weariness (now ${Math.round(w.exhaustion[c] || 0)}%)`).join('; ')} (game model).</span>
      <div class="row"><button class="btn small primary" data-war="peace:${w.id}">Offer peace on current lines</button></div>` : ''}
    ${w.outcome ? `<span class="note">${esc(w.outcome)}</span>` : ''}</div>`;
}
function militaryView(): string {
  const n = st!.nations[st!.player], c = sc.countries[st!.player];
  const ranks = Object.values(st!.nations).map((x) => ({ code: x.code, p: militaryPower(x) })).sort((a, b) => b.p - a.p);
  const myRank = ranks.findIndex((r) => r.code === n.code) + 1;
  const pay = personnelBn(n), total = defenseBn(n);
  const mine = st!.war.wars.filter((w) => w.attackers.includes(n.code) || w.defenders.includes(n.code));
  const others = activeWars(st!).filter((w) => !mine.includes(w));
  return `${mine.length ? `<div><h3>Your wars</h3><div class="wars">${mine.map(warCard).join('')}</div></div>` : ''}
  <div class="grid">
    ${kv('Active troops', people(n.active), srcNote(c, 'activeTroops'))}
    ${kv('Reserves', people(n.reserve), srcNote(c, 'reserveTroops'))}
    ${kv('Defence budget', money(total), `${n.budget.defense.toFixed(1)}% of GDP`)}
    ${kv('Military power', militaryPower(n).toLocaleString('en-US'), `world rank ${myRank} · game model`)}
    ${kv('Land strength', Math.round(landPower(n)).toLocaleString('en-US'), 'game model')}
    ${kv('Air and sea strength', Math.round(airNavalPower(n)).toLocaleString('en-US'), 'game model')}
    ${(() => { const g = annexedArea(sc, st!, n.code), l = occupiedArea(sc, st!, n.code).km2; return g > 1 || l > 1 ? kv('Territory since Oct 2026', `${g > 1 ? '+' + Math.round(g).toLocaleString('en-US') : ''}${g > 1 && l > 1 ? ' / ' : ''}${l > 1 ? '−' + Math.round(l).toLocaleString('en-US') : ''} km²`, 'gained in peace settlements / held by others · game model') : ''; })()}
  </div>
  ${claimsSection()}
  ${forcesTable(n.code)}
  <div><h3>Readiness (game model)</h3><div class="meter" style="--c:${n.readiness < 40 ? 'var(--bad)' : 'var(--good)'}"><i style="width:${n.readiness}%"></i></div>
    <p class="note" style="margin-top:6px">Pay for ${people(n.active)} troops costs about ${money(pay)} a year; the rest of the defence budget, ${money(Math.max(0, total - pay))}, buys and maintains equipment. Equipment numbers drift towards what that budget can sustain.</p></div>
  <div class="slider"><div class="lab"><span>Target active force</span><b id="v-troops">${people(n.targetActive)}</b></div>
    <input type="range" id="s-troops" data-troops="1" min="${Math.round(n.active * 0.4)}" max="${Math.round(Math.max(n.active * 2, n.active + 20000))}" step="${Math.max(100, Math.round(n.active / 200))}" value="${Math.round(n.targetActive)}">
    <div class="base">Recruitment or demobilisation moves about 2% a month toward the target.</div></div>
  ${others.length ? `<div><h3>Other wars</h3><div class="wars">${others.map(warCard).join('')}</div></div>` : ''}
  <div><h3>Strongest militaries (game model)</h3><div class="rank">${ranks.slice(0, 10).map((r, i) => rankRow(i + 1, r.code, r.p.toLocaleString('en-US'))).join('')}
    ${myRank > 10 ? rankRow(myRank, n.code, militaryPower(n).toLocaleString('en-US')) : ''}</div></div>
  <p class="note">Fronts move province by province on the balance of land forces (defenders get a 25% edge); countries without a shared border fight by air and sea. Allies in NATO, the CSTO, the Alliance of Sahel States and strong defence treaties join defensive wars. All of this is a game model.</p>`;
}

const VOTE_LABEL: Record<Vote, string> = { yes: 'In favour', no: 'Against', abstain: 'Abstain' };
function unView(): string {
  const me = st!.player, members = councilMembers(sc, st!.date), pres = presidency(sc, st!.date);
  const onCouncil = members.includes(me);
  const kindLabel: Record<DraftKind, string> = { ceasefire: 'Ceasefire', condemn: 'Condemnation', sanctions: 'Sanctions', humanitarian: 'Humanitarian', peacekeeping: 'Peacekeeping' };
  const memberTile = (c: string) => `<button class="member${c === me ? ' me' : ''}" data-focus="${c}">${flagImg(sc.countries[c], '')}<span>${esc(sc.countries[c]?.name || c)}</span>${isPermanent(sc, c) ? '<i class="tag">P5</i>' : `<i class="note">to ${sc.military.unsc.elected.find((e) => e.code === c)?.to}</i>`}${c === pres ? '<i class="tag ok">President</i>' : ''}</button>`;
  type DraftT = GameState['unsc']['pending'][number];
  const draft = (d: DraftT) => {
    const v = st!.unsc.playerVotes[d.id];
    const preview = members.map((m) => [m, memberVote(sc, st!, m, d)] as const);
    const yes = preview.filter((x) => x[1] === 'yes').length;
    return `<div class="draft"><span class="tier" style="--c:var(--warn)">${kindLabel[d.kind]}</span><b>${esc(d.title)}</b>
      <span class="note">Tabled by ${esc(sc.countries[d.sponsor]?.name || d.sponsor)} · vote at the start of next month · currently ${yes} of 15 likely in favour${preview.some((x) => isPermanent(sc, x[0]) && x[1] === 'no') ? ', facing a veto' : ''}</span>
      ${onCouncil ? `<div class="row">${(['yes', 'no', 'abstain'] as Vote[]).map((x) => `<button class="btn small ${v === x ? 'primary' : ''}" data-unvote="${d.id}:${x}">${x === 'no' && isPermanent(sc, me) ? 'Veto' : VOTE_LABEL[x]}</button>`).join('')}</div>` : ''}</div>`;
  };
  const result = (d: DraftT) => `<div class="draft"><span class="tier" style="--c:${d.result === 'adopted' ? 'var(--good)' : 'var(--bad)'}">${d.result === 'adopted' ? 'Adopted' : d.result === 'vetoed' ? 'Vetoed' : 'Failed'}</span><b>${esc(d.title)}</b>
    <span class="note">${fmtDate(d.voted!)} · tabled by ${esc(sc.countries[d.sponsor]?.name || d.sponsor)}${d.vetoedBy?.length ? ` · vetoed by ${d.vetoedBy.map((x) => esc(sc.countries[x]?.name || x)).join(', ')}` : ''}</span>
    <div class="votes">${Object.entries(d.votes || {}).map(([m, x]) => `<span class="vote ${x}" title="${esc(sc.countries[m]?.name || m)}: ${VOTE_LABEL[x]}">${flagImg(sc.countries[m], '')}</span>`).join('')}</div></div>`;
  const targets = Object.keys(st!.nations).filter((c) => c !== me).sort((a, b) => (sc.countries[a]?.name || a).localeCompare(sc.countries[b]?.name || b));
  const wars = activeWars(st!);
  const friend = members.filter((m) => m !== me).sort((a, b) => relation(sc, st!, me, b) - relation(sc, st!, me, a))[0];
  return `<div><h3>Security Council, ${fmtDate(st!.date).replace(/^\d+ /, '')}</h3><div class="members">${members.map(memberTile).join('')}</div>
      <p class="note">${onCouncil ? `${esc(sc.countries[me].name)} has a seat${isPermanent(sc, me) ? ' and a veto' : ''}.` : `${esc(sc.countries[me].name)} is not on the council.`} A resolution needs 9 votes and no veto from the five permanent members.</p></div>
    <div><h3>On the agenda</h3>${st!.unsc.pending.map(draft).join('') || '<p class="note">No drafts on the table.</p>'}</div>
    <div><h3>${onCouncil ? 'Table a draft resolution' : `Ask ${friend ? esc(sc.countries[friend]?.name) : 'a council member'} to table a draft`}</h3>
      <div class="row"><select id="unkind" aria-label="Type of resolution">${(Object.keys(kindLabel) as DraftKind[]).map((k) => `<option value="${k}">${kindLabel[k]}</option>`).join('')}</select>
      <select id="untarget" aria-label="Country or war">${wars.map((w) => `<option value="war:${w.id}">${esc(w.name)}</option>`).join('')}${targets.map((c) => `<option value="${c}">${esc(sc.countries[c]?.name || c)}</option>`).join('')}</select>
      <button class="btn small primary" data-act="undraft">${onCouncil ? 'Table' : 'Ask'}</button></div>
      <p class="note">${onCouncil ? 'Council members vote on it next month.' : `Your chance depends on your relations with ${friend ? esc(sc.countries[friend]?.name) : 'them'} (game model).`}</p></div>
    <div><h3>Recent votes</h3>${st!.unsc.history.slice(0, 12).map(result).join('') || '<p class="note">No votes yet in this game.</p>'}</div>
    <p class="src">Members and presidency: ${sc.military.unsc.sources.map((u, i) => `<a href="${esc(u)}" target="_blank" rel="noopener">[${i + 1}]</a>`).join(' ')}. ${esc(sc.military.unsc.presidencyNote)} Austria, Kyrgyzstan, Portugal, Trinidad and Tobago and Zimbabwe join on 1 January 2027; later members are elected in the game each June. Drafts and votes are a game model based on relations.</p>`;
}

/** Shade provinces held by the other side where the game has changed control or a war started in the game. */
function paintWar() {
  if (!st) return;
  if (isRegionMode() && !claimPicks) {
    globe.setRegionSolid(true);
    globe.paintRegions((i) => (i === focusRegion ? ['#ffffff', 0.55] : regionStyle(i)));
    syncTerritory();
    return;
  }
  globe.setRegionSolid(false);
  const front = css('--front');
  const gameWar = new Set(activeWars(st).filter((w) => w.origin === 'game').flatMap((w) => [...w.attackers, ...w.defenders]));
  const claimCol = css('--claim');
  const picks = new Set(claimPicks || []);
  // Claims shown: yours and those on your land (all claims while choosing provinces).
  const shown = new Set((st.war.claims || []).filter((k) => claimPicks || k.by === st!.player || ownerOf(sc, st!, k.region) === st!.player).map((k) => k.region));
  globe.paintRegions((i) => {
    const c = st!.war.ctl[i], r = sc.regions[i], own = ownerOf(sc, st!, i);
    const start = r.occupied?.share || 0;
    if (picks.has(i)) return [css('--accent'), 0.8];
    if (!c || c.by === own) return shown.has(i) ? [claimCol, 0.6] : ['#000000', 0];
    const changed = own !== r.country || settledControl.size > 0 || Math.abs(c.share - (r.occupied?.by === c.by ? start : 0)) > 0.01;
    return changed || gameWar.has(own) ? [front, 0.25 + 0.5 * c.share] : ['#000000', 0];
  });
  syncTerritory();
  if (!claimPicks) globe.showRegionBorders([...new Set(activeWars(st).flatMap((w) => [...w.attackers, ...w.defenders]))]);
}

const RANKS: Record<string, { label: string; get: (n: Nation) => number; fmt: (v: number) => string }> = {
  gdp: { label: 'GDP', get: (n) => n.gdp, fmt: money },
  gdppc: { label: 'GDP per person', get: gdpPerCapita, fmt: (v) => '$' + Math.round(v).toLocaleString('en-US') },
  population: { label: 'Population', get: (n) => n.population * 1e6, fmt: people },
  growth: { label: 'Growth', get: (n) => n.lastGrowth, fmt: (v) => pct(v) },
  debt: { label: 'Debt, % of GDP', get: debtPct, fmt: (v) => pct(v, 0) },
  defense: { label: 'Defence spending', get: defenseBn, fmt: money },
  troops: { label: 'Active troops', get: (n) => n.active, fmt: people },
  power: { label: 'Military power (model)', get: militaryPower, fmt: (v) => v.toLocaleString('en-US') },
  approval: { label: 'Approval (model)', get: (n) => n.approval, fmt: (v) => pct(v, 0) },
  rating: { label: 'Credit rating', get: (n) => -n.ratingIdx, fmt: (v) => RATINGS[-v] },
  rate: { label: 'Central bank rate', get: (n) => n.policyRate, fmt: (v) => pct(v, 2) },
  inflation: { label: 'Inflation', get: (n) => n.inflation, fmt: (v) => pct(v) },
  exports: { label: 'Goods exports', get: (n) => tradeTotals(sc, st!, n.code).exports, fmt: money },
  oil: { label: 'Net oil exports', get: (n) => netOilBn(sc, n.code, st!.oil.price), fmt: (v) => money(v) + '/yr' },
};
function rankRow(i: number, code: string, v: string) {
  const c = sc.countries[code];
  return `<button data-focus="${code}" class="${st && code === st.player ? 'me-row' : ''}"><span class="n">${i}</span>${flagImg(c, '')}<span>${esc(c.name)}</span><span class="v">${v}</span></button>`;
}
/** Highest tensions between countries (game model), with the war threshold at 100. */
function flashpoints(): string {
  const T = st!.war.tension || {};
  const top = Object.entries(T).filter(([, v]) => v >= 10).sort((a, b) => b[1] - a[1]).slice(0, 8);
  if (!top.length) return '';
  return `<div><h3>Flashpoints</h3><div class="regs">${top.map(([k, v]) => { const [a, b] = k.split('>');
    return `<button class="regrow" data-focus="${a}"><span>${esc(sc.countries[a]?.name || a)} → ${esc(sc.countries[b]?.name || b)}</span><span class="num">${Math.round(v)}</span><span></span><span class="dot ${v >= 75 ? 'bad' : v >= 50 ? 'warn' : ''}"></span></button>`; }).join('')}</div>
    <p class="note">Tension builds from hostile relations, territorial claims and open hostility, faster with a military edge or an autocratic government, slower against nuclear powers and alliances. At 75 there are border clashes; at 100 the stronger side attacks (game model, no dice).</p></div>`;
}
function worldView(): string {
  const r = RANKS[rankMetric];
  const list = Object.values(st!.nations).map((n) => ({ code: n.code, v: r.get(n) })).sort((a, b) => b.v - a.v);
  const mine = list.findIndex((x) => x.code === st!.player);
  let h = flashpoints() + `<div class="row"><select id="rankby" aria-label="Rank countries by">${Object.entries(RANKS).map(([k, x]) => `<option value="${k}" ${k === rankMetric ? 'selected' : ''}>${x.label}</option>`).join('')}</select>
    <span class="note">World growth ${pct(worldGrowth(st!.nations))}</span></div>
    <div class="rank">${list.slice(0, 25).map((x, i) => rankRow(i + 1, x.code, r.fmt(x.v))).join('')}${mine >= 25 ? rankRow(mine + 1, st!.player, r.fmt(list[mine].v)) : ''}</div>
    ${situationView()}
    <div class="news"><h3>News</h3>${st!.news.slice(0, 30).map((x) => `<p class="${x.tone || ''}"><time>${fmtDate(x.date)}</time>${esc(x.text)}</p>`).join('')}</div>
    <div><h3>Data sources</h3>${Object.values(sc.sources).map((s) => `<p class="note">${esc(s)}</p>`).join('')}<p class="note">${esc(sc.conflicts.source)}</p><p class="note">Control areas: DeepStateMap.Live (Ukraine), Natural Earth (breakaway areas), news reports (Sudan) — see each area for its source.</p><p class="note">${esc(globe.attribution)}</p>
      ${Object.values(sc.economy.sources).map((x) => `<p class="note"><a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.label)}</a></p>`).join('')}
      <p class="note"><a href="${esc(sc.trade.sourceUrl)}" target="_blank" rel="noopener">${esc(sc.trade.source)}</a></p>
      <p class="note">World Bank WDI: government health and education spending, tax structure, applied tariffs.</p>
      <p class="note">Oil price, US tariff level and sanctions in force: news and official sources listed in the Trade tab and in data-overrides/trade-2026-10.json.</p></div>`;
  return h;
}

function situationView(): string {
  const link = (u: string, i: number) => `<a href="${esc(u)}" target="_blank" rel="noopener">${i + 1}</a>`;
  const majors = sc.conflicts.conflicts.filter((x) => x.tier === 'major' || x.tier === 'minor');
  return `<div><h3>The world on 1 October 2026</h3><div class="brief">${sc.situation.briefing.map((b) => `<div><b>${esc(b.title)}</b><p class="note">${esc(b.text)}</p><p class="src">Sources: ${b.sources.map(link).join(' ')}</p></div>`).join('')}</div></div>
    <div><h3>Wars on 1 October 2026</h3><div class="wars">${majors.map((x) => `<button class="war" data-focus="${x.locations[0]}"><span class="tier" style="--c:${tierColor(x.tier)}">${TIER_LABEL[x.tier]}</span><b>${esc(x.name)}</b>
      <span class="note">${x.locations.slice(0, 6).map((l) => esc(sc.countries[l]?.name || l)).join(', ')}${x.locations.length > 6 ? ` and ${x.locations.length - 6} more` : ''} · ${fmtDeaths(x.fatalities.y2026)} deaths in 2026</span></button>`).join('')}</div>
      <p class="src"><a href="${esc(sc.conflicts.sourceUrl)}" target="_blank" rel="noopener">${esc(sc.conflicts.source)}</a>. ${sc.conflicts.conflicts.length - majors.length} smaller conflicts are listed on each country.</p></div>
    <div><h3>Not drawn on the map</h3>${sc.situation.notMapped.map((x) => `<p class="note"><b>${esc(x.area)}.</b> ${esc(x.note)}</p>`).join('')}</div>`;
}

let toastTimer = 0;
function toast(text: string) {
  const el = $('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { el.hidden = true; }, 4200);
}

// ---- Events (Director): typed commands that steer the world -------------------------------------
type SampleFn = ((input: string, o?: object) => Promise<{ text: string }>) & { json: (input: string, o?: object) => Promise<unknown> };
let sampleFn: SampleFn | null = null;
let sampleChecked = false;
// Inside a claude.ai artifact the page can ask Claude; elsewhere `window.claude` is absent.
(async () => {
  const c = (window as unknown as { claude?: { use?: (n: string) => Promise<unknown> } }).claude;
  try { if (c?.use) sampleFn = (await c.use('sample')) as SampleFn | null; } catch { sampleFn = null; }
  sampleChecked = true;
  if ((tab as string) === 'events' && st) renderSheet();
})();
let evText = '';
let evStatus = '';
let evPreview: { summary: string; checked: Checked[] } | null = null;
let evPrompt = '';
let evBusy: AbortController | null = null;
function eventsView(): string {
  const log = st!.directorLog || [];
  return `${versionBlock()}<div><h3>Steer the world</h3>
    <p class="note">Type what should happen, e.g. "Poland becomes a kingdom", "California secedes from the United States", "civil war in Brazil", "Austria joins Germany", "Germany demands Silesia from Poland", "oil rises to $150", "Japan joins NATO". Several at once: separate them with a semicolon. You see the changes before they apply. These are your scenario events, not real data.</p>
    <textarea id="evtext" rows="3" placeholder="What happens next?">${esc(evText)}</textarea>
    <div class="row">
      <button class="btn small primary" data-ev="go" ${evBusy ? 'disabled' : ''}>${sampleFn ? 'Ask Claude' : 'Apply'}</button>
      ${evBusy ? '<button class="btn small" data-ev="stop">Stop</button>' : ''}
      ${!sampleFn ? '<button class="btn small" data-ev="prompt">Copy prompt for Claude</button>' : ''}
    </div>
    ${evStatus ? `<p class="note">${esc(evStatus)}</p>` : ''}
    ${evPrompt ? `<div><p class="note"><b>Prompt copied.</b> Paste it into a chat in the Claude app, then paste Claude's reply below.</p>
      <textarea id="evpaste" rows="4" placeholder="Paste Claude's reply here"></textarea>
      <div class="row"><button class="btn small primary" data-ev="paste">Read reply</button><button class="btn small" data-ev="showprompt">Show prompt</button></div></div>` : ''}
    ${evPreview ? `<div class="evprev"><h3>This will happen</h3>${evPreview.summary ? `<p class="note">${esc(evPreview.summary)}</p>` : ''}
      <ul>${evPreview.checked.map((c) => `<li class="${c.ok ? 'ok' : 'no'}">${c.ok ? '✓' : '✗'} ${esc(c.text)}</li>`).join('')}</ul>
      <div class="row"><button class="btn small primary" data-ev="apply" ${evPreview.checked.some((c) => c.ok) ? '' : 'disabled'}>Make it happen</button><button class="btn small" data-ev="cancel">Cancel</button>${sampleFn && !evPreview.summary ? '<button class="btn small" data-ev="claude">Ask Claude instead</button>' : ''}</div></div>` : ''}
    <p class="src">${sampleFn ? 'Claude reads your command on your own Claude account (it asks your permission the first time).' : sampleChecked ? 'Simple commands are read by the game itself. For anything else, copy the prompt into the Claude app; or open the game as a Claude artifact, where Claude reads commands directly.' : ''}</p></div>
    ${log.length ? `<div><h3>Your events</h3>${log.slice(0, 12).map((l) => `<p class="note"><b>${fmtDate(l.date)}</b> · ${esc(l.text)}</p>`).join('')}</div>` : ''}`;
}
async function eventsAction(a: string) {
  if (!st) return;
  const box = document.getElementById('evtext') as HTMLTextAreaElement | null;
  if (box) evText = box.value;
  if (a === 'cancel') { evPreview = null; evStatus = ''; renderSheet(); return; }
  if (a === 'stop') { evBusy?.abort(); return; }
  if (a === 'apply' && evPreview) {
    const done = apply(sc, st, evPreview.checked);
    for (const t of done) { st.news.unshift({ date: st.date, text: `Scenario event: ${t}.`, tone: undefined }); (st.directorLog ||= []).unshift({ date: st.date, text: t }); }
    toast(`${done.length} change${done.length === 1 ? '' : 's'} made.`);
    evPreview = null; evText = ''; evPrompt = ''; evStatus = '';
    save(); recolor(); paintWar(); renderTop(); renderSheet();
    return;
  }
  if (a === 'prompt') {
    evPrompt = buildPrompt(sc, st, evText, true);
    try { await navigator.clipboard.writeText(evPrompt); evStatus = ''; } catch { evStatus = 'Could not copy automatically: use "Show prompt" and copy it by hand.'; }
    renderSheet(); return;
  }
  if (a === 'showprompt') { evStatus = evPrompt; renderSheet(); return; }
  if (a === 'paste') {
    const t = (document.getElementById('evpaste') as HTMLTextAreaElement | null)?.value || '';
    try { const r = readReply(parsePasted(t)); evPreview = { summary: r.summary, checked: check(sc, st, r.ops) }; evStatus = r.ops.length ? '' : 'Claude returned no changes.'; }
    catch { evStatus = 'Could not read that reply: paste Claude\'s whole answer, including the JSON.'; }
    renderSheet(); return;
  }
  if (a === 'go') {
    if (!evText.trim()) return;
    const local = parseLocal(sc, st, evText);
    // The game reads simple commands itself (instantly, and without using Claude).
    if (local) { evPreview = { summary: '', checked: check(sc, st, local) }; evStatus = sampleFn ? 'Read by the game itself. Not what you meant? Use "Ask Claude instead".' : ''; renderSheet(); return; }
    if (!sampleFn) { evStatus = localHint(sc, st, evText) + ' Or use "Copy prompt for Claude".'; renderSheet(); return; }
    return eventsAction('claude');
  }
  if (a === 'claude') {
    if (!evText.trim() || !sampleFn) return;
    const local = parseLocal(sc, st, evText);
    evBusy = new AbortController(); evStatus = 'Thinking…'; evPreview = null; renderSheet();
    try {
      const v = await sampleFn.json(buildPrompt(sc, st, evText, true), { tools: claudeTools(sc, st), signal: evBusy.signal });
      const r = readReply(v);
      evPreview = { summary: r.summary, checked: check(sc, st, r.ops) };
      evStatus = r.ops.length ? '' : (r.summary || 'Claude found nothing to change.');
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === 'not_granted' || code === 'sampling_disabled' || code === 'capability_disabled') { sampleFn = null; evStatus = 'Claude is not available here. Use "Copy prompt for Claude".'; }
      else if (code === 'rate_limited') evStatus = 'Claude is busy or your usage limit is reached: try again later.';
      else if (code === 'cancelled') evStatus = '';
      else if (local) { evPreview = { summary: '', checked: check(sc, st, local) }; evStatus = ''; }
      else evStatus = 'Claude could not turn that into changes. Try saying it more simply.';
    } finally { evBusy = null; renderSheet(); }
  }
}

// ---- Regions -------------------------------------------------------------------------------------
let focusRegion: number | null = null; // region shown in the Country tab
let showAllRegions = false;
const REGION_MODES: MapMode[] = ['regwealth', 'unrest'];
const isRegionMode = () => REGION_MODES.includes(mapMode);
/** Output per person in a region, US$ (game values, from regional shares of IMF national GDP). */
function regionGdpPc(i: number) { const v = regionValue(sc, st!, i); return v.pop > 0 ? (v.gdp * 1e9) / (v.pop * 1e6) : null; }
function regionStyle(i: number): [string, number] {
  if (mapMode === 'regwealth') {
    const v = regionGdpPc(i);
    if (v === null) return ['#000000', 0];
    return [mix(css('--ramp-lo'), css('--ramp-hi'), (Math.log10(Math.max(500, v)) - Math.log10(500)) / (5 - Math.log10(500))), 0.8];
  }
  const u = st!.reg.unrest[i];
  if (!u || u < 5) return ['#000000', 0];
  return [u < 50 ? mix(css('--ramp-lo'), css('--warn'), u / 50) : mix(css('--warn'), css('--bad'), (u - 50) / 40), 0.35 + Math.min(0.5, u / 120)];
}
function unrestLabel(u: number) { return u < 15 ? 'Calm' : u < 35 ? 'Some tension' : u < 55 ? 'Unrest' : u < 75 ? 'Serious unrest' : 'Near revolt'; }
function regionsSection(code: string): string {
  if (!st || isBreakaway(code)) return '';
  const idx = sc.regions.map((_, i) => i).filter((i) => ownerOf(sc, st!, i) === code);
  if (idx.length < 2) return '';
  const rows = idx.map((i) => ({ i, v: regionValue(sc, st!, i), u: st!.reg.unrest[i] || 0 })).sort((a, b) => b.v.pop - a.v.pop);
  const shown = showAllRegions ? rows : rows.slice(0, 8);
  return `<div><h3>Regions (${idx.length})</h3><div class="regs">${shown.map((x) => {
    const r = sc.regions[x.i];
    return `<button class="regrow" data-region="${x.i}"><span>${esc(r.name)}${r.country !== code ? ' <small class="tag">annexed</small>' : ''}${movementOf(sc, x.i) ? ' <small class="tag">movement</small>' : ''}</span>
      <span class="num">${people(x.v.pop * 1e6)}</span><span class="num">${money(x.v.gdp)}</span>${x.u >= 15 ? `<span class="dot ${x.u >= 55 ? 'bad' : 'warn'}" title="${unrestLabel(x.u)}"></span>` : '<span></span>'}</button>`;
  }).join('')}</div>
    ${rows.length > 8 ? `<button class="btn small" data-act="allregions">${showAllRegions ? 'Show fewer' : `Show all ${rows.length}`}</button>` : ''}
    <p class="src">Population: ${esc(sc.regionSources.population)}. Output: ${sc.regionSources.output[sc.regions[idx[0]].country] ? `<a href="${esc(sc.regionSources.output[sc.regions[idx[0]].country].url || '')}" target="_blank" rel="noopener">${esc(sc.regionSources.output[sc.regions[idx[0]].country].text)}</a>` : esc(sc.regionSources.outputDefault)}; scaled to the country's IMF totals.</p></div>`;
}
function regionView(i: number): string {
  const r = sc.regions[i], own = ownerOf(sc, st!, i), me = st!.player;
  const ownName = isBreakaway(own) ? movementById(sc, breakawayId(own))?.name || own : sc.countries[own]?.name || own;
  const v = regionValue(sc, st!, i), m = movementOf(sc, i), u = st!.reg.unrest[i] || 0;
  const ctl = st!.war.ctl[i];
  const src = sc.regionSources.output[r.country];
  const lines: string[] = [];
  if (own !== r.country) lines.push(`<p class="note down"><b>${isBreakaway(own) ? 'Broke away from' : `Annexed by ${esc(ownName)} from`} ${esc(sc.countries[r.country]?.name || r.country)}</b> (game).</p>`);
  if (ctl && ctl.by !== own) lines.push(`<p class="note down"><b>${Math.round(ctl.share * 100)}% held by ${esc(sc.countries[ctl.by]?.name || ctl.by)}.</b></p>`);
  const claims = (st!.war.claims || []).filter((k) => k.region === i);
  if (claims.length) lines.push(`<p class="note">Claimed by ${claims.map((k) => esc(sc.countries[k.by]?.name || k.by)).join(', ')}.</p>`);
  const ref = m && st!.reg.referendums.filter((x) => x.movement === m.id).slice(-1)[0];
  const mine = own === me;
  const act = (a: RegionAction, label: string, cls = '', extra = '') => `<button class="btn small ${cls}" data-ract="${a}:${i}">${label}${extra}</button>`;
  return `<button class="btn small" data-act="regionback">‹ ${esc(isBreakaway(own) ? ownName : sc.countries[own]?.name || own)}</button>
    <div class="head"><div><h2>${esc(r.name)}</h2><p class="gov">${esc(r.type || 'Region')} · ${flagImg(sc.countries[r.country], '')}${esc(sc.countries[r.country]?.name || r.country)}</p></div></div>
    ${lines.join('')}
    <div class="grid">
      ${kv('Population', people(v.pop * 1e6), r.pop && own === r.country ? `Wikidata${r.pop.y ? ' · ' + r.pop.y : ''}; scaled to the IMF total` : 'estimate')}
      ${kv('Output', money(v.gdp), r.outEst ? 'estimate: by population' : src ? `${src.kind === 'wikipedia' ? 'Wikipedia regional GDP' : 'Wikidata regional GDP'} share` : '')}
      ${kv('Output per person', regionGdpPc(i) ? '$' + Math.round(regionGdpPc(i)!).toLocaleString('en-US') : '—', r.outEst ? 'national average (estimate)' : 'game, from regional data')}
      ${kv('Area', Math.round(r.areaKm2).toLocaleString('en-US') + ' km²', 'Natural Earth')}
    </div>
    <div class="slider"><div class="lab"><span>Unrest (game model)</span><b>${unrestLabel(u)} · ${Math.round(u)}</b></div><div class="meter" style="--c:${u >= 55 ? 'var(--bad)' : 'var(--warn)'}"><i style="width:${Math.min(100, u)}%"></i></div></div>
    ${m ? `<div><h3>${esc(m.name)}: self-determination movement</h3>
      <p class="note">${esc(m.note)}</p>
      <p class="note">Status on 1 Oct 2026: <b>${esc(m.status)}</b>${m.autonomy ? ', with self-government' : ''}${st!.reg.granted[m.id] ? '; wider autonomy granted in the game' : ''}. Covers ${movementRegions(sc, m).length} region${movementRegions(sc, m).length === 1 ? '' : 's'}.</p>
      ${m.referendums.length ? `<p class="note">Referendums: ${m.referendums.map((x) => `<a href="${esc(x.source)}" target="_blank" rel="noopener">${x.year}: ${x.yes}% yes</a>${x.note ? ` (${esc(x.note)})` : ''}`).join(' · ')}</p>` : ''}
      ${ref ? `<p class="note"><b>${ref.held ? `Game referendum ${ref.date}: ${ref.yes}% yes` : ref.blocked ? `Referendum demand refused (${ref.date})` : `Independence referendum due ${ref.date}; about ${Math.round(yesShare(sc, st!, m))}% would vote yes now (game model)`}</b></p>` : ''}
      <p class="src">Movement strength at the start (game model) comes from its real status and its last vote: ${Math.round(movementBase(m))}. <a href="${esc(m.source)}" target="_blank" rel="noopener">Source</a></p></div>` : ''}
    ${mine ? `<div class="row">
      ${act('invest', 'Invest', '', ` · ${money((m ? movementRegions(sc, m).filter((k) => ownerOf(sc, st!, k) === me) : [i]).reduce((s, k) => s + investCost(sc, st!, k), 0))}`)}
      ${m && !st!.reg.granted[m.id] ? act('autonomy', 'Grant wider autonomy') : ''}
      ${u >= 15 ? act('crackdown', 'Crack down', 'danger') : ''}
      ${ref && !ref.held && !ref.blocked ? act('block', 'Block the referendum', 'danger') : ''}
    </div><p class="note">Investment and autonomy lower unrest over months; a crackdown suppresses it now but feeds resentment and costs you abroad (game model).</p>`
      : !isBreakaway(own) && st!.nations[own] ? `<div class="row"><button class="btn small danger" data-claim="one:${i}">Claim this province</button></div>` : ''}`;
}
function breakawayView(code: string): string {
  const m = movementById(sc, breakawayId(code));
  if (!m || !st) return '<p class="note">Nothing selected.</p>';
  const rs = sc.regions.map((_, i) => i).filter((i) => ownerOf(sc, st!, i) === code);
  const tot = rs.reduce((a, i) => { const v = regionValue(sc, st!, i); return { gdp: a.gdp + v.gdp, pop: a.pop + v.pop }; }, { gdp: 0, pop: 0 });
  const ind = st.reg.independent[m.id];
  return `<div class="head"><div><h2>${esc(m.name)}</h2><p class="gov"><span class="tag">Independent (game)</span> since ${ind ? fmtDate(ind.since) : '—'}</p></div></div>
    <p class="note">${ind?.how === 'referendum' ? `Voted to leave ${esc(orgThe(sc, m.country))} with ${ind.yes}% yes.` : `Declared independence from ${esc(orgThe(sc, m.country))}.`} The game does not yet run new states as full countries.</p>
    <div class="grid">${kv('Population', people(tot.pop * 1e6), 'game')}${kv('Output', money(tot.gdp), 'game')}${kv('Regions', String(rs.length))}</div>
    <div class="regs">${rs.map((i) => `<button class="regrow" data-region="${i}"><span>${esc(sc.regions[i].name)}</span><span></span><span></span><span></span></button>`).join('')}</div>`;
}

// ---- Territorial claims: tap provinces on the globe, then publish the claim -------------------------
let claimPicks: number[] | null = null;
function startClaim(target?: string) {
  if (!st) return;
  claimPicks = [];
  globe.regionPick = true;
  globe.select(null);
  globe.showRegionBorders(Object.keys(sc.countries).filter((c) => c !== st!.player));
  $('sheet').hidden = true;
  if (target) globe.flyTo(target);
  renderClaimbar(); paintWar(); updateInsets();
}
function endClaim() {
  claimPicks = null;
  globe.regionPick = isRegionMode();
  $('claimbar').hidden = true;
  $('sheet').hidden = false;
  paintWar(); renderSheet(); updateInsets();
}
function onRegionPick(ri: number | null) {
  if (!st || ri === null) return;
  if (!claimPicks) {
    // Province map modes: open the region's card.
    focus = ownerOf(sc, st, ri); focusRegion = ri; tab = 'country'; sheetMin = false;
    globe.select(isBreakaway(focus) && !sc.countries[focus] ? null : focus); recolor(); paintWar(); renderSheet();
    return;
  }
  const own = ownerOf(sc, st, ri);
  if (own === st.player) { toast(`${sc.regions[ri].name} is already yours.`); return; }
  if (claimsBy(sc, st, st.player).some((k) => k.region === ri)) { toast(`You already claim ${sc.regions[ri].name}.`); return; }
  const k = claimPicks.indexOf(ri);
  if (k >= 0) claimPicks.splice(k, 1); else claimPicks.push(ri);
  renderClaimbar(); paintWar();
}
function renderClaimbar() {
  if (!st || !claimPicks) return;
  const bar = $('claimbar');
  bar.hidden = false;
  const byOwner = new Map<string, string[]>();
  for (const i of claimPicks) { const o = ownerOf(sc, st, i); byOwner.set(o, [...(byOwner.get(o) || []), sc.regions[i].name]); }
  bar.innerHTML = `<b>Claim territory</b>
    <div class="picks">${claimPicks.length ? [...byOwner].map(([o, names]) => `${flagImg(sc.countries[o], '')}<b>${esc(sc.countries[o]?.name || o)}:</b> ${names.map(esc).join(', ')}`).join('<br>') : 'Turn the globe to the country and tap the states or provinces you want. Tap again to remove one.'}</div>
    ${claimPicks.length ? '<p class="note">Claiming another country\'s land in public will damage relations with it and its allies.</p>' : ''}
    <div class="row"><button class="btn small" data-claim="cancel">Cancel</button><button class="btn small danger" data-claim="publish" ${claimPicks.length ? '' : 'disabled'}>Stake claim${claimPicks.length > 1 ? ` to ${claimPicks.length} provinces` : ''}</button></div>`;
}
function publishClaims() {
  if (!st || !claimPicks?.length) return;
  const me = st.player;
  const byOwner = stakeClaims(sc, st, me, claimPicks);
  const texts: string[] = [];
  for (const [o, names] of byOwner) {
    // One-off reaction to the announcement (MODEL); the standing claim also weighs on relations.
    shiftRelation(st, me, o, -5);
    const allies = allyCountries(sc, st, o).filter((x) => x !== me);
    for (const a of allies) shiftRelation(st, me, a, -2);
    const on = sc.countries[o]?.name || o;
    texts.push(`You publicly claimed ${names.slice(0, 4).join(', ')}${names.length > 4 ? ` and ${names.length - 4} more` : ''} from ${on}. ${on} rejects the claim${allies.length ? `; its allies are alarmed` : ''}.`);
  }
  for (const t of texts) st.news.unshift({ date: st.date, text: t, tone: 'bad' });
  toast(texts.join(' '));
  save();
  endClaim();
}
function claimsSection(): string {
  if (!st) return '';
  const me = st.player;
  const mine = new Map<string, number[]>();
  for (const k of claimsBy(sc, st, me)) { const o = ownerOf(sc, st, k.region); mine.set(o, [...(mine.get(o) || []), k.region]); }
  const onMe = new Map<string, number[]>();
  for (const k of claimsOn(sc, st, me)) onMe.set(k.by, [...(onMe.get(k.by) || []), k.region]);
  const names = (rs: number[]) => rs.map((i) => esc(sc.regions[i].name)).join(', ');
  return `<div><h3>Territorial claims</h3>
    <p class="note">Stake a public claim to another country's states or provinces. Claims hurt relations while they stand; in a war your forces push for claimed provinces, and at peace you keep any claimed province you hold at least a quarter of (others need half). Game model.</p>
    <div class="row"><button class="btn small primary" data-claim="start">Claim territory</button></div>
    ${mine.size || onMe.size ? `<div class="claimlist">
      ${[...mine].map(([o, rs]) => `<div class="item"><span>${flagImg(sc.countries[o], '')}<b>Your claims on ${esc(sc.countries[o]?.name || o)}</b></span><span class="note">${names(rs)}</span><div class="row"><button class="btn small" data-claim="renounce:${o}">Renounce</button></div></div>`).join('')}
      ${[...onMe].map(([b, rs]) => `<div class="item"><span>${flagImg(sc.countries[b], '')}<b>${esc(sc.countries[b]?.name || b)} claims your land</b></span><span class="note">${names(rs)}</span></div>`).join('')}
    </div>` : ''}</div>`;
}

function runAction(action: DiploAction, target: string) {
  if (!st) return;
  const r = doAction(sc, st, action, target);
  st.news.unshift({ date: st.date, text: r.text, tone: r.tone });
  toast(r.text);
  save(); recolor(); renderSheet();
}

/** Relations between the player and another country, with the reasons and the actions available. */
function relationsBlock(code: string): string {
  if (!st || code === st.player || !st.nations[code]) return '';
  const p = relationParts(sc, st, st.player, code);
  const war = p.hostility?.level === 'war' || p.war.now;
  const meName = esc(sc.countries[st.player].name);
  const reasons: string[] = [];
  if (p.voting !== null) reasons.push(`UN voting in 2025: ${p.voting >= 0 ? '+' : ''}${p.voting}`);
  if (p.blocs.length) reasons.push(`Shared: ${p.blocs.map((b) => b.id).join(', ')} (+${Math.min(50, p.blocs.reduce((a, b) => a + b.w, 0))})`);
  if (p.trade) reasons.push(`Trade ties: +${p.trade}`);
  if (p.designation) reasons.push(`${esc(p.designation.name)}: ${p.designation.v}`);
  if (p.sanctions) reasons.push(`Sanctions: ${p.sanctions}`);
  if (p.claims) reasons.push(`Territorial claims: ${p.claims}`);
  if (p.noRelations) reasons.push('No diplomatic relations: −30');
  if (p.hostility) reasons.push(`${p.hostility.level === 'war' ? 'At war' : 'Hostile'}: ${esc(p.hostility.note)}`);
  if (p.war.now && p.hostility?.level !== 'war') reasons.push('At war since ' + p.war.since!.slice(0, 7) + ': at most −85');
  if (p.war.past) reasons.push(`Past war: ${p.war.past} (fades over 15 years)`);
  if (p.changes) reasons.push(`Your actions since Oct 2026: ${p.changes >= 0 ? '+' : ''}${p.changes}`);
  const btn = (action: DiploAction, label: string, extra = '') => {
    const cd = cooldownLeft(st!, action, code);
    return `<button class="btn small" data-diplo="${action}:${code}" ${cd ? 'disabled' : ''}>${label}${cd ? ` · ${cd} mo` : ''}${extra}</button>`;
  };
  const amt = aidAmount(st);
  const noRel = st.diplo.noRel.some((x) => x === [st!.player, code].sort().join('|'));
  const isSanctioned = sanctioned(st, st.player, code);
  const deal = st.diplo.deals.includes([st.player, code].sort().join('|'));
  const dealA = assessDeal(sc, st, code);
  return `<div class="rel"><h3>Relations with ${meName}</h3>
    <div class="relbar"><i style="left:${(p.total + 100) / 2}%"></i></div>
    <div class="row" style="justify-content:space-between"><b class="${p.total >= 8 ? 'up' : p.total <= -8 ? 'down' : ''}">${relationLabel(p.total, war)} · ${p.total > 0 ? '+' : ''}${p.total}</b><span class="note">−100 to +100 (game model)</span></div>
    <p class="note">${reasons.join(' · ')}</p>
    <div class="row">
      ${noRel ? btn('restore', 'Restore relations') : btn('visit', 'State visit')}
      ${btn('aid', `Send aid · ${money(amt)}`)}
      ${deal ? '<span class="tag ok">Trade agreement</span>' : dealA.covered ? '' : btn('deal', dealA.via && dealA.via !== code ? `Propose ${esc(sc.diplomacy.organisations.find((o) => o.id === dealA.via)?.name || dealA.via)} trade deal` : 'Propose trade deal')}
      ${btn('condemn', 'Condemn')}
      ${isSanctioned ? `<button class="btn small" data-diplo="lift:${code}">Lift ${isSanctioned.level === 'comprehensive' ? 'embargo' : 'sanctions'}</button>` : `<button class="btn small danger" data-diplo="sanction:${code}">Sanction</button>`}
      ${isSanctioned?.level === 'comprehensive' ? '' : `<button class="btn small danger" data-diplo="embargo:${code}">Full embargo</button>`}
      ${noRel ? '' : `<button class="btn small danger" data-diplo="cut:${code}">Cut relations</button>`}
      ${statesOf(st)[code] ? `<button class="btn small" data-act="recognise" data-v="${code}">${statesOf(st)[code].recognisedBy.includes(st.player) ? 'Withdraw recognition' : 'Recognise'}</button>` : ''}
      <button class="btn small danger" data-claim="start:${code}">Claim provinces</button>
      ${atWar(st, st.player, code) ? '<span class="tag war">At war</span>' : `<button class="btn small danger" data-war="declare:${code}">Declare war</button>`}
    </div>
    ${deal ? '' : assessmentBlock('Trade deal', dealA)}
    ${(() => { const t = st!.war.tension?.[tensionKey(code, st!.player)] || 0; const d = tensionDrivers(sc, st!, code, st!.player); return t >= 1 || d.delta > 0 ? assessmentBlock(`Tension towards you ${Math.round(t)}/100`, { ok: t < 50, summary: d.delta > 0 ? `Rising about ${d.delta.toFixed(1)} a month; war at 100 if ${sc.countries[code]?.name || code} is the stronger side.` : 'Easing.', reasons: d.parts.map((x) => ({ text: `${x.text}: ${x.v > 0 ? '+' : ''}${x.v.toFixed(2)}/month`, ok: x.v <= 0 })) }) : ''; })()}</div>`;
}
/** A decision's verdict and the reasons behind it (shown before the player acts). */
function assessmentBlock(title: string, a: Assessment) {
  const cls = a.covered ? '' : a.ok ? 'up' : 'down';
  return `<details class="assess"><summary><b>${esc(title)}:</b> <span class="${cls}">${esc(a.summary)}</span></summary>
    ${a.reasons.length ? `<ul>${a.reasons.map((r) => `<li class="${r.ok ? 'ok' : r.hard ? 'no hard' : 'soft'}">${r.ok ? '✓' : r.hard ? '✗' : '•'} ${esc(r.text)}</li>`).join('')}</ul>` : ''}</details>`;
}

function diplomacyView(): string {
  const me = st!.player, d = st!.diplo;
  const others = Object.keys(st!.nations).filter((c) => c !== me);
  const rels = others.map((c) => ({ c, v: relation(sc, st!, me, c) })).sort((a, b) => b.v - a.v);
  const relRow = (x: { c: string; v: number }) => `<button data-focus="${x.c}" class="relrow">${flagImg(sc.countries[x.c], '')}<span>${esc(sc.countries[x.c]?.name || x.c)}</span><span class="v ${x.v >= 8 ? 'up' : x.v <= -8 ? 'down' : ''}">${x.v > 0 ? '+' : ''}${x.v}</span></button>`;
  const mine = orgsOf(st!, me);
  const susp = Object.entries(d.suspended).filter(([, m]) => m.includes(me)).map(([id]) => id);
  const orgName = (id: string) => sc.diplomacy.organisations.find((o) => o.id === id)?.name || id;
  const joinable = Object.keys(JOINABLE).filter((id) => !mine.includes(id) && JOINABLE[id].ok(sc, me));
  const wars = sc.diplomacy.hostilities.filter((h) => h.a === me || h.b === me);
  return `${d.offers.length ? `<div><h3>Proposals</h3>${d.offers.map((o) => `<div class="offer">${flagImg(sc.countries[o.from], '')}<span><b>${esc(sc.countries[o.from]?.name)}</b> proposes a trade agreement (about +15% trade both ways).</span>
      <div class="row"><button class="btn small primary" data-offer="${o.from}:yes">Accept</button><button class="btn small" data-offer="${o.from}:no">Decline</button></div></div>`).join('')}</div>` : ''}
    ${wars.length ? `<div><h3>Wars and hostilities</h3>${wars.map((h) => { const o = h.a === me ? h.b : h.a; return `<p class="note"><b class="down">${h.level === 'war' ? 'At war with' : 'Hostile to'} ${esc(sc.countries[o]?.name || o)}.</b> ${esc(h.note)}</p>`; }).join('')}</div>` : ''}
    <div><h3>Your memberships</h3><div class="orgs">${mine.map((id) => `<div class="org"><b>${esc(orgName(id))}</b><span class="note">${membersOf(st!, id).length} members</span>
      <button class="btn small danger" data-diplo="leave:${id}">Leave</button></div>`).join('') || '<p class="note">None of the tracked organisations.</p>'}
      ${susp.map((id) => `<div class="org"><b>${esc(orgName(id))}</b><span class="note down">Suspended or frozen: ${esc(sc.diplomacy.suspended[id][me].note)}</span></div>`).join('')}</div></div>
    ${(d.accessions || []).filter((a) => a.country === me).map((a) => `<p class="note"><b>Joining ${esc(orgThe(sc, a.org))}:</b> ratification by members, ${a.until > st!.months ? `expected in about ${a.until - st!.months} months` : 'stalled until every member agrees again'}.</p>`).join('')}
    ${joinable.length ? `<div><h3>Apply to join</h3><div class="orgs">${joinable.map((id) => { const a = assessJoin(sc, st!, id), cd = cooldownLeft(st!, 'join', id); return `<div class="org"><b>${esc(orgName(id))}</b>
      ${assessmentBlock(a.ok ? 'Would accept' : 'Would refuse', a)}
      <button class="btn small ${a.ok ? 'primary' : ''}" data-diplo="join:${id}" ${cd ? 'disabled' : ''}>${cd ? `Wait ${cd} mo` : 'Apply'}</button></div>`; }).join('')}</div>
      <p class="note">Decisions follow each organisation's membership rules and its members' relations with you; nothing is left to chance. Thresholds are a game model.</p></div>` : ''}
    <div class="cols"><div><h3>Closest</h3><div class="rank">${rels.slice(0, 10).map(relRow).join('')}</div></div>
    <div><h3>Most hostile</h3><div class="rank">${rels.slice(-10).reverse().map(relRow).join('')}</div></div></div>
    <p class="src">Relations start from ${esc(sc.diplomacy.sources.voting)}, shared membership (${esc(sc.diplomacy.sources.organisations)}), sanctions, hostilities and trade; the weights and all reactions are a game model.</p>`;
}

function bindSliders() {
  if (!st) return;
  const n = st.nations[st.player];
  document.querySelectorAll<HTMLInputElement>('input[data-budget]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const k = inp.dataset.budget! as BudgetKey, v = Number(inp.value);
      n.budget[k] = v;
      $('v-' + k).textContent = `${v.toFixed(1)}% · ${money((n.gdp * v) / 100)}`;
    });
    inp.addEventListener('change', () => { save(); renderSheet(); });
  });
  document.querySelectorAll<HTMLInputElement>('input[data-tax]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const k = inp.dataset.tax! as TaxKey, v = Number(inp.value);
      n.taxes[k] = v;
      $('v-' + k).textContent = `${v.toFixed(1)}%`;
    });
    inp.addEventListener('change', () => {
      if (inp.dataset.tax === 'tariff') {
        touchAllPartners(sc, st!);
        for (const r of tariffReaction(sc, st!, Number(inp.value) - Number(inp.defaultValue))) st!.news.unshift({ date: st!.date, text: r.text, tone: r.tone });
        if (st!.news[0]?.tone === 'bad') toast(st!.news[0].text);
      }
      save(); renderSheet();
    });
  });
  const tr = document.querySelector<HTMLInputElement>('input[data-troops]');
  tr?.addEventListener('input', () => { n.targetActive = Number(tr.value); $('v-troops').textContent = people(n.targetActive); });
  tr?.addEventListener('change', save);
  document.querySelector<HTMLSelectElement>('#rankby')?.addEventListener('change', (e) => { rankMetric = (e.target as HTMLSelectElement).value; renderSheet(); });
}

// ---------------------------------------------------------------------------------------------
// Time
let acc = 0, last = performance.now();
function addDay(iso: string) { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); }
function tick() {
  const now = performance.now();
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  if (st && speed > 0) {
    acc += dt * SPEEDS[speed];
    let changedMonth = false;
    while (acc >= 1) {
      acc -= 1;
      const next = addDay(st.date);
      if (next.slice(0, 7) !== st.date.slice(0, 7)) {
        const p = st.nations[st.player];
        const before = { gdp: p.gdp, approval: p.approval, debtPct: debtPct(p) };
        const allies = new Set([st.player, ...Object.values(st.diplo.orgs).filter((m) => m.includes(st!.player)).flat()]);
        const relevant = (x: { involves: string[]; major?: boolean }) => x.major || x.involves.some((c) => c === st!.player || (allies.has(c) && x.involves.length > 1)) || x.involves.some((c) => (st!.nations[c]?.gdp || 0) > 1500);
        const world = [
          ...stepMonth(st, sc), ...diplomacyMonth(sc, st),
          ...stepWars(sc, st).filter(relevant), ...aiMonth(sc, st).filter(relevant), ...unscMonth(sc, st).filter(relevant), ...politicsMonth(sc, st).filter(relevant), ...regionsMonth(sc, st).filter(relevant), ...insurgencyMonth(sc, st).filter(relevant),
        ].map((x) => ({ text: x.text, tone: x.tone }));
        st.date = next;
        recordHistory(st);
        for (const r of [...world, ...playerReport(before, p)].reverse()) st.news.unshift({ date: st.date, ...r });
        st.news = st.news.slice(0, 120);
        changedMonth = true;
      } else st.date = next;
    }
    const d = document.getElementById('date');
    if (d) d.textContent = fmtDate(st.date);
    if (changedMonth) {
      save(); renderTop();
      // Redrawing would replace a text box the player is typing in.
      const typing = document.activeElement instanceof HTMLTextAreaElement || (document.activeElement instanceof HTMLInputElement && document.activeElement.closest('#sheet'));
      if (!typing) renderSheet();
      recolor(); paintWar();
    }
  }
  requestAnimationFrame(tick);
}

// ---------------------------------------------------------------------------------------------
// Save / load (browser storage; per device)
function save() { try { if (st) localStorage.setItem(SAVE_KEY, JSON.stringify(st)); } catch { /* storage full or blocked */ } }
function loadSave(): GameState | null {
  try {
    const s = localStorage.getItem(SAVE_KEY) || OLD_SAVE_KEYS.map((k) => localStorage.getItem(k)).find(Boolean) || null;
    return s ? migrate(JSON.parse(s) as GameState) : null;
  } catch { return null; }
}
/** Bring a saved game (any supported version) up to the current shape; null if unusable. */
function migrate(g: GameState | null): GameState | null {
  try {
    if (!g || !g.diplo || !g.war || !g.unsc || !g.player) return null;
    // Saves from phase 5 (version 4): add politics from the 1 Oct 2026 data.
    if ((g.version as number) === 4) {
      g.pol = initPolitics(sc); g.war.claims ||= []; (g as { version: number }).version = 5;
      // A save already past 2026: elections due before its date move on by whole terms (game).
      const now = g.date.slice(0, 7);
      for (const p of Object.values(g.pol)) for (const u of p.upcoming) {
        if (u.date.slice(0, 7) >= now) continue;
        const step = u.type === 'executive' ? 60 : 48;
        let [y, m] = u.date.slice(0, 7).split('-').map(Number);
        while (`${y}-${String(m).padStart(2, '0')}` < now) { const t = y * 12 + m - 1 + step; y = Math.floor(t / 12); m = (t % 12) + 1; }
        u.date = `${y}-${String(m).padStart(2, '0')}`; u.real = false;
      }
      for (const p of Object.values(g.pol)) p.upcoming.sort((a, b) => a.date.localeCompare(b.date));
    }
    // Saves from phase 6 (version 5): add regions (unrest from the 1 Oct 2026 movements).
    if ((g.version as number) === 5) { g.reg = initRegions(sc, g); g.version = 6; }
    if (g.version !== 6 || !g.pol || !g.reg) return null;
    // Saves from before insurgencies and data-based stability: add them from the 1 Oct 2026 data.
    if (!g.reg.ins) g.reg.ins = initInsurgencies(sc);
    for (const [c, n] of Object.entries(g.nations)) n.stabilityBase ??= startStability(sc, c);
    registerStates(sc, g);
    return sc.countries[g.player] ? g : null;
  } catch { return null; }
}

// ---- Game codes: move a game between the Home Screen app and the Claude version ----------------
const CLAUDE_URL = 'https://claude.ai/artifact/CQjv8FKdas2be8PoAERhwu';
const PAGES_URL = 'https://spagz11.github.io/GeoPolitical-/';
const IN_CLAUDE = 'claude' in window;
async function gameCode(g: GameState): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(g));
  const gz = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
  let bin = '';
  for (let i = 0; i < gz.length; i += 0x8000) bin += String.fromCharCode(...gz.subarray(i, i + 0x8000));
  return 'GP1:' + btoa(bin);
}
async function readGameCode(code: string): Promise<GameState | null> {
  try {
    const raw = atob(code.trim().replace(/^GP1:/, '').replace(/\s+/g, ''));
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    const text = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
    return migrate(JSON.parse(text) as GameState);
  } catch { return null; }
}
/** Copy the current game as a code (Safari needs the clipboard call made during the tap). */
async function copyGameCode(): Promise<boolean> {
  if (!st) return false;
  const p = gameCode(st);
  try {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': p.then((t) => new Blob([t], { type: 'text/plain' })) })]);
      return true;
    }
  } catch { /* try the plain way */ }
  try { await navigator.clipboard.writeText(await p); return true; } catch { return false; }
}
/** The version switch, shown on the start screen and in the Events tab. */
function versionBlock(): string {
  return `<div class="versions">
    <p class="note">${IN_CLAUDE ? 'You are playing the <b>Claude version</b>: Claude reads the commands you type in the Events tab. Satellite imagery is not available here.' : 'You are playing the <b>Home Screen version</b>. In the <b>Claude version</b> (on claude.ai), Claude reads the world events you type in the Events tab.'}</p>
    <div class="row">
      <a class="btn small" href="${IN_CLAUDE ? PAGES_URL : CLAUDE_URL}" target="_blank" rel="noopener">Open the ${IN_CLAUDE ? 'Home Screen' : 'Claude'} version</a>
      ${st ? '<button class="btn small" data-act="copycode">Copy game code</button>' : ''}
    </div>
    <details class="assess"><summary>Load a game code</summary>
      <p class="note">Copy the game code in one version, then paste it here to carry on the same game.</p>
      <textarea id="codein" rows="3" placeholder="Paste a game code (starts with GP1:)"></textarea>
      <button class="btn small primary" data-act="loadcode">Load game</button></details></div>`;
}

let originalNames: Record<string, string> | null = null;
function startGame(g: GameState) {
  st = g;
  // Names changed by scenario events belong to that game only.
  if (!originalNames) originalNames = Object.fromEntries(Object.values(sc.countries).map((c) => [c.code, c.name]));
  for (const [c, nm] of Object.entries(originalNames)) if (sc.countries[c]) sc.countries[c].name = nm;
  for (const [c, p] of Object.entries(st.pol || {})) if (p.renamed && sc.countries[c]) sc.countries[c].name = p.renamed;
  registerStates(sc, st);
  bindUnsc(st);
  st.war.truces ||= {};
  st.war.owner ||= {};
  st.war.claims ||= [];
  seedDisputes(sc, st.war);
  // Saves from before borders moved: settle wars that already ended on their final lines.
  for (const w of st.war.wars) if (w.ended && !w.ceded) { settle(sc, st as Parameters<typeof settle>[1], w); const t = settlementText(sc, w); if (t) w.outcome = (w.outcome || '') + ' ' + t; }
  territoryKey = '';
  paintWar();
  $('start').hidden = true;
  focus = st.player; tab = 'country'; speed = 0;
  globe.player = st.player;
  globe.select(st.player);
  globe.flyTo(st.player);
  recolor();
  renderTop(); renderSheet(); save();
}

// ---------------------------------------------------------------------------------------------
// Events
document.addEventListener('input', (e) => { const t = e.target as HTMLElement; if (t.id === 'evtext') evText = (t as HTMLTextAreaElement).value; });
document.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  const el = t.closest<HTMLElement>('[data-act],[data-tab],[data-mode],[data-speed],[data-focus],[data-pick],[data-diplo],[data-offer],[data-war],[data-unvote],[data-claim],[data-pol],[data-region],[data-ract],[data-ev]');
  if (!el) return;
  if (el.dataset.pick) {
    pickCode = el.dataset.pick; globe.select(pickCode); globe.flyTo(pickCode); recolor(); renderStart(($('search') as HTMLInputElement).value);
  } else if (el.dataset.mode) {
    if (el.dataset.org) blocId = el.dataset.org;
    mapMode = el.dataset.mode as MapMode;
    if (!claimPicks) {
      globe.regionPick = isRegionMode();
      // Province borders everywhere in the province modes; otherwise only where wars are fought.
      if (isRegionMode()) globe.showRegionBorders(Object.keys(sc.countries));
      else if (st) globe.showRegionBorders([...new Set(activeWars(st).flatMap((w) => [...w.attackers, ...w.defenders]))]);
    }
    recolor(); renderModes(); paintWar();
  } else if (el.dataset.speed) {
    speed = Number(el.dataset.speed); last = performance.now(); renderTop();
  } else if (el.dataset.tab) {
    tab = el.dataset.tab as typeof tab; sheetMin = false;
    if (tab === 'country' && !focus && st) focus = st.player;
    renderSheet();
  } else if (el.dataset.focus) {
    focus = el.dataset.focus; focusArea = null; focusRegion = null; tab = 'country'; sheetMin = false; globe.select(focus); globe.flyTo(focus); recolor(); renderSheet();
  } else if (el.dataset.act === 'lead' && pickCode) {
    const g = newGame(sc, pickCode); g.diplo = initDiplomacy(sc); g.war = initWars(sc); g.unsc = initUnsc(); g.pol = initPolitics(sc); g.reg = initRegions(sc, g); g.reg.ins = initInsurgencies(sc); startGame(g);
  } else if (el.dataset.act === 'resume') {
    const g = loadSave(); if (g) startGame(g);
  } else if (el.dataset.act === 'home' && st) {
    focus = st.player; tab = 'country'; sheetMin = false; globe.select(st.player); globe.flyTo(st.player); recolor(); renderSheet();
  } else if ((el.dataset.act === 'sanction' || el.dataset.act === 'lift' || el.dataset.act === 'embargo') && st && el.dataset.v) {
    runAction(el.dataset.act as DiploAction, el.dataset.v);
  } else if (el.dataset.diplo && st) {
    const [action, target] = el.dataset.diplo.split(':');
    if (action === 'cut' && el.dataset.armed !== '1') { el.dataset.armed = '1'; el.textContent = 'Tap again to confirm'; return; }
    if (action === 'leave' && el.dataset.armed !== '1') { el.dataset.armed = '1'; el.textContent = 'Tap again to leave'; return; }
    runAction(action as DiploAction, target);
  } else if (el.dataset.act === 'copycode') {
    void copyGameCode().then((ok) => toast(ok ? 'Game code copied. Open the other version and paste it under "Load a game code".' : 'Could not copy the game code here.'));
  } else if (el.dataset.act === 'loadcode') {
    const t = (document.getElementById('codein') as HTMLTextAreaElement | null)?.value || '';
    void readGameCode(t).then((g) => { if (!g) { toast('That game code could not be read. Copy it again in full.'); return; } speed = 0; startGame(g); save(); toast(`Loaded: ${sc.countries[g.player]?.name}, ${fmtDate(g.date)}.`); });
  } else if (el.dataset.ev && st) {
    void eventsAction(el.dataset.ev);
  } else if (el.dataset.region && st) {
    const i = Number(el.dataset.region), r = sc.regions[i];
    focusRegion = i; focus = ownerOf(sc, st, i); tab = 'country'; sheetMin = false;
    globe.flyToPoint(r.label[0], r.label[1], Math.min(2.2, Math.max(1.03, 1.02 + Math.sqrt(r.areaKm2) / 2500)));
    paintWar(); renderSheet();
  } else if (el.dataset.ract && st) {
    const [a, k] = el.dataset.ract.split(':');
    const r = regionAction(sc, st, Number(k), a as RegionAction);
    st.news.unshift({ date: st.date, text: r.text, tone: r.tone }); toast(r.text); save(); paintWar(); renderSheet(); renderTop();
  } else if (el.dataset.act === 'recognise' && st && el.dataset.v) {
    const r = toggleRecognition(sc, st, el.dataset.v);
    st.news.unshift({ date: st.date, text: r.text, tone: r.tone }); toast(r.text); save(); renderSheet();
  } else if (el.dataset.act === 'regionback' && st) {
    focusRegion = null; paintWar(); renderSheet();
  } else if (el.dataset.act === 'allregions') {
    showAllRegions = !showAllRegions; renderSheet();
  } else if ((el.dataset.pol === 'offensive' || el.dataset.pol === 'talks') && st) {
    const r = insurgencyAction(sc, st, el.dataset.pol);
    st.news.unshift({ date: st.date, text: r.text, tone: r.ok ? r.tone : 'bad' }); toast(r.text); save(); renderSheet();
  } else if (el.dataset.pol === 'snap' && st) {
    const r = callSnapElection(sc, st);
    st.news.unshift({ date: st.date, text: r.text, tone: r.ok ? undefined : 'bad' }); toast(r.text); save(); renderSheet();
  } else if (el.dataset.claim && st) {
    const [action, arg] = el.dataset.claim.split(':');
    if (action === 'start') startClaim(arg);
    else if (action === 'one' && arg) { startClaim(); claimPicks = [Number(arg)]; renderClaimbar(); paintWar(); }
    else if (action === 'cancel') endClaim();
    else if (action === 'publish') publishClaims();
    else if (action === 'renounce' && arg) {
      const n = renounceClaims(sc, st, st.player, arg);
      shiftRelation(st, st.player, arg, 4);
      const t = `You renounced your claim to ${n} province${n === 1 ? '' : 's'} of ${sc.countries[arg]?.name || arg}.`;
      st.news.unshift({ date: st.date, text: t, tone: 'good' }); toast(t); save(); paintWar(); renderSheet();
    }
  } else if (el.dataset.war && st) {
    const [action, arg] = el.dataset.war.split(':');
    if (action === 'declare') {
      if (el.dataset.armed !== '1') { el.dataset.armed = '1'; el.textContent = 'Tap again to declare war'; return; }
      const { war, joined } = declareWar(sc, st, st.player, arg);
      // The rest of the world reacts to aggression (MODEL).
      for (const c of aggressionReaction(sc, st, st.player, arg)) shiftRelation(st, st.player, c, -6);
      shiftRelation(st, st.player, arg, -40);
      st.nations[st.player].approval = Math.min(98, st.nations[st.player].approval + 6);
      const text = `You declared war on ${sc.countries[arg]?.name}.${joined.length ? ` ${joined.slice(0, 5).map((j) => sc.countries[j]?.name).join(', ')}${joined.length > 5 ? ` and ${joined.length - 5} more` : ''} join the war in its defence.` : ''}`;
      st.news.unshift({ date: st.date, text, tone: 'bad' }); toast(text);
      void war;
    } else if (action === 'peace') {
      const r = answerPeace(sc, st, Number(arg));
      st.news.unshift({ date: st.date, text: r.text, tone: r.ok ? 'good' : 'bad' }); toast(r.text);
    }
    save(); recolor(); paintWar(); renderSheet();
  } else if (el.dataset.unvote && st) {
    const [id, v] = el.dataset.unvote.split(':');
    st.unsc.playerVotes[Number(id)] = v as Vote; save(); renderSheet();
  } else if (el.dataset.act === 'undraft' && st) {
    const kind = ($('unkind') as unknown as HTMLSelectElement).value as DraftKind;
    const tv = ($('untarget') as unknown as HTMLSelectElement).value;
    const war = tv.startsWith('war:') ? st.war.wars.find((w) => w.id === Number(tv.slice(4))) : undefined;
    const target = war ? (kind === 'ceasefire' ? war.attackers[0] : war.attackers[0]) : tv;
    const members = councilMembers(sc, st.date);
    let sponsor = st.player;
    if (!members.includes(st.player)) {
      const friend = members.filter((m) => m !== st!.player).sort((a, b) => relation(sc, st!, st!.player, b) - relation(sc, st!, st!.player, a))[0];
      const ok = friend && Math.random() < Math.max(0, Math.min(0.9, (relation(sc, st, st.player, friend) - 10) / 50));
      if (!ok) { const text = `${sc.countries[friend]?.name || 'No council member'} declined to table your draft.`; toast(text); st.news.unshift({ date: st.date, text, tone: 'bad' }); save(); renderSheet(); return; }
      sponsor = friend;
    }
    const d = tableDraft(sc, st, kind, target, sponsor, war?.id);
    const text = `${sponsor === st.player ? 'You tabled' : `${sc.countries[sponsor]?.name} tabled`} a draft resolution: ${d.title}.`;
    st.news.unshift({ date: st.date, text }); toast(text); save(); renderSheet();
  } else if (el.dataset.offer && st) {
    const [from, ans] = el.dataset.offer.split(':');
    const r = answerOffer(sc, st, from, ans === 'yes');
    st.news.unshift({ date: st.date, text: r.text, tone: r.tone }); toast(r.text); save(); renderSheet();
  } else if (el.dataset.act === 'sheet') {
    sheetMin = !sheetMin; renderSheet();
  }
});

function onPick(code: string | null, ui: number | null) {
  focusArea = ui !== null && sc.units[ui].control ? sc.units[ui].id : null;
  if (!st) {
    if (code && sc.countries[code]?.playable) {
      pickCode = code; globe.select(code); recolor(); renderStart(($('search') as HTMLInputElement).value);
      document.querySelector(`[data-pick="${code}"]`)?.scrollIntoView({ block: 'nearest' });
    }
    return;
  }
  focus = code || st.player;
  focusRegion = null;
  globe.select(code && (!isBreakaway(code) || sc.countries[code]) ? code : null);
  recolor();
  if (code) { tab = 'country'; sheetMin = false; }
  renderSheet();
}

// ---------------------------------------------------------------------------------------------
async function boot() {
  try {
    sc = await loadScenario((p) => { $('loadbar').style.width = Math.round(p * 100) + '%'; });
  } catch (err) {
    $('loading').innerHTML = `<div class="brand">GeoPolitical</div><p>The world data did not load. Check your connection and reload the page.</p><p class="note">${esc((err as Error).message)}</p>`;
    return;
  }
  for (const c of sc.conflicts.conflicts) for (const l of c.locations) {
    const cur = worstTier.get(l);
    if (!cur || TIER_ORDER.indexOf(c.tier) < TIER_ORDER.indexOf(cur)) worstTier.set(l, c.tier);
  }
  globe = new Globe($<HTMLCanvasElement>('globe'), $<HTMLCanvasElement>('labels'), sc, globeTheme(), { onPick, onRegionPick, onImageryBlocked: () => { $('attrib').textContent = 'Satellite imagery unavailable here: plain map'; recolor(); } });
  recolor();
  renderModes();
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { globe.setTheme(globeTheme()); recolor(); renderModes(); });
  $('loading').hidden = true;
  renderStart();
  requestAnimationFrame(tick);
  (window as unknown as { gp: unknown }).gp = { sc, get st() { return st; }, globe };
}
boot();
