// Domestic politics on 1 Oct 2026: national legislatures (lower house), seats by party and
// governing parties, the last and next election, scheduled national elections 2026–2028 and the
// regime type.
//  - Legislatures: Wikidata "legislative body" (P194) and its chambers (P527), lower house chosen.
//  - Seats, groups, election dates, voting system: the chamber's English Wikipedia infobox, revision
//    as of 1 Oct 2026 (composition templates are fetched at the same date).
//  - Party colours and leaders: Wikidata (P465 colour, P488 chairperson) via the party's article.
//  - Election calendar: Wikipedia "20xx national electoral calendar", revisions as of 1 Oct 2026.
//  - Regime type: EIU Democracy Index as tabulated on Wikipedia, revision as of 1 Oct 2026.
// Corrections: data-overrides/politics-2026-10.json.
// Writes public/data/politics.json.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const CACHE = path.join(ROOT, '.cache', 'politics');
fs.mkdirSync(CACHE, { recursive: true });
const OUT = path.join(ROOT, 'public', 'data', 'politics.json');
const START = '2026-10-01T00:00:00Z';
const UA = { 'User-Agent': 'GeoPoliticalDataBuild/0.1 (open-source game data build)' };
const countries = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'countries.json'), 'utf8')).countries;
const overrides = JSON.parse(fs.readFileSync(path.join(ROOT, 'data-overrides', 'politics-2026-10.json'), 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- Polite fetching with cache --------------------------------------------------------------------
let lastReq = 0;
async function getJson(url, cacheName, opts = {}) {
  const f = path.join(CACHE, cacheName.replace(/[^\w.-]+/g, '_').slice(0, 180) + '.json');
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  for (let attempt = 0; attempt < 8; attempt++) {
    const wait = lastReq + 1500 - Date.now();
    if (wait > 0) await sleep(wait);
    lastReq = Date.now();
    try {
      const r = await fetch(url, { headers: { ...UA, ...(opts.headers || {}) }, method: opts.body ? 'POST' : 'GET', body: opts.body });
      const t = await r.text();
      if (r.ok && (t.startsWith('{') || t.startsWith('['))) { fs.writeFileSync(f, t); return JSON.parse(t); }
      console.warn(`  ${r.status} for ${cacheName}, retrying`);
    } catch (e) { console.warn(`  ${e.message} for ${cacheName}, retrying`); }
    await sleep(15000 * (attempt + 1));
  }
  throw new Error('failed: ' + url);
}
async function getText(url, cacheName) {
  const f = path.join(CACHE, cacheName.replace(/[^\w.-]+/g, '_').slice(0, 180) + '.txt');
  if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8');
  for (let attempt = 0; attempt < 8; attempt++) {
    const wait = lastReq + 1200 - Date.now();
    if (wait > 0) await sleep(wait);
    lastReq = Date.now();
    try {
      const r = await fetch(url, { headers: UA });
      if (r.ok || r.status === 404) { const t = r.ok ? await r.text() : ''; fs.writeFileSync(f, t); return t; }
      console.warn(`  ${r.status} for ${cacheName}, retrying`);
    } catch (e) { console.warn(`  ${e.message} for ${cacheName}, retrying`); }
    await sleep(10000 * (attempt + 1));
  }
  throw new Error('failed: ' + url);
}
/** Wikitext of a page as it stood on 1 Oct 2026 (the last revision before that date). */
async function wikitext(title, depth = 0) {
  const t = title.replace(/ /g, '_');
  const hist = await getText(`https://en.wikipedia.org/w/index.php?title=${encodeURIComponent(t)}&action=history&offset=20261001000000&limit=1`, 'hist-' + title);
  const id = hist.match(/data-mw-revid="(\d+)"/)?.[1];
  if (!id) return null;
  const date = hist.match(/mw-changeslist-date[^>]*>\d{1,2}:\d{2}, (\d{1,2} \w+ \d{4})/)?.[1] || '';
  const text = await getText(`https://en.wikipedia.org/w/index.php?action=raw&oldid=${id}`, 'rev-' + id);
  const redirect = text.match(/^#REDIRECT\s*\[\[([^\]|#]+)/i);
  if (redirect && depth < 3) return wikitext(redirect[1], depth + 1);
  return { title: title.replace(/_/g, ' '), revid: +id, timestamp: parseDate(date) || '2026-10-01', text };
}
async function sparql(q, name) {
  const d = await getJson('https://query.wikidata.org/sparql', 'wd-' + name, { headers: { Accept: 'application/sparql-results+json', 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'query=' + encodeURIComponent(q) });
  return d.results.bindings;
}

// ---- Wikitext helpers ------------------------------------------------------------------------------
/** Value of a template parameter, balancing nested {{ }} and [[ ]]. */
function infobox(text, name = 'Infobox legislature') {
  const i = text.search(new RegExp('\\{\\{\\s*' + name.replace(/ /g, '[ _]'), 'i'));
  if (i < 0) return null;
  let depth = 0, j = i;
  for (; j < text.length - 1; j++) {
    if (text[j] === '{' && text[j + 1] === '{') { depth++; j++; } else if (text[j] === '}' && text[j + 1] === '}') { depth--; j++; if (!depth) break; }
  }
  const body = text.slice(i + 2, j - 1);
  const params = {};
  let d = 0, cur = '', parts = [];
  for (let k = 0; k < body.length; k++) {
    const c = body[k], n = body[k + 1];
    if ((c === '{' && n === '{') || (c === '[' && n === '[')) { d++; cur += c + n; k++; continue; }
    if ((c === '}' && n === '}') || (c === ']' && n === ']')) { d--; cur += c + n; k++; continue; }
    if (c === '|' && d === 0) { parts.push(cur); cur = ''; continue; }
    cur += c;
  }
  parts.push(cur);
  for (const p of parts.slice(1)) { const e = p.indexOf('='); if (e > 0) params[p.slice(0, e).trim()] = p.slice(e + 1).trim(); }
  return params;
}
/** Remove templates with these names, balancing nested braces. */
function dropTemplates(s, names) {
  const re = new RegExp('\\{\\{\\s*(?:' + names + ')\\s*[|}]', 'i');
  let out = s, m;
  while ((m = re.exec(out))) {
    let depth = 0, j = m.index;
    for (; j < out.length - 1; j++) {
      if (out[j] === '{' && out[j + 1] === '{') { depth++; j++; } else if (out[j] === '}' && out[j + 1] === '}') { depth--; j++; if (!depth) break; }
    }
    out = out.slice(0, m.index) + out.slice(j + 1);
  }
  return out;
}
const stripRefs = (s) => dropTemplates(
  s.replace(/<ref[^>]*\/>/g, '').replace(/<ref[\s\S]*?<\/ref>/g, '').replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<noinclude>[\s\S]*?<\/noinclude>/g, '').replace(/<\/?includeonly>/g, '')
    // Party link templates → plain wiki links.
    .replace(/\{\{\s*(?:party index link|party link|political party link|party name with colou?r)\s*\|\s*([^|}]+?)\s*\|\s*([^|}]+?)\s*\}\}/gi, '[[$1|$2]]')
    .replace(/\{\{\s*(?:party index link|party link|political party link|party name with colou?r)\s*\|\s*([^|}]+?)\s*\}\}/gi, '[[$1]]'),
  'efn|efn-ua|efn-lr|efn-la|refn|notetag|sfn|cn|citation needed|ref label|efn-lg|nb|note');
// Expand innermost templates: text-carrying ones (legend, nowrap…) keep their last parameter; others go.
const KEEP = /^(legend|legend2|legend inline|nowrap|nobr|small|big|lang|lang-[a-z]+|transl|abbr|tooltip|nowrap begin|ill|interlanguage link|plainlist|unbulleted|ubl|flatlist|hlist|center)$/i;
const untemplate = (s) => { let t = s, prev; do { prev = t; t = t.replace(/\{\{([^{}]*)\}\}/g, (_, inner) => { const parts = inner.split('|'); const name = parts[0].trim(); if (!KEEP.test(name)) return ''; const params = parts.slice(1).filter((x) => !/^\s*(style|border|text|outline)\s*=/.test(x)); return params.length ? params[params.length - 1] : ''; }); } while (t !== prev); return t; };
const plain = (s) => untemplate(stripRefs(s || '').replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')).replace(/&nbsp;/g, ' ').replace(/'''?/g, '').replace(/<br\s*\/?>/g, ' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
/** First date in text → 'YYYY-MM-DD', 'YYYY-MM' or 'YYYY'. */
function parseDate(s) {
  const t = plain(s).toLowerCase();
  let m = t.match(/(\d{1,2})\s+(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{4})/);
  if (m) return `${m[3]}-${String(MONTHS.indexOf(m[2]) + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = t.match(/(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2}),\s+(\d{4})/);
  if (m) return `${m[3]}-${String(MONTHS.indexOf(m[1]) + 1).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  m = t.match(/(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{4})/);
  if (m) return `${m[2]}-${String(MONTHS.indexOf(m[1]) + 1).padStart(2, '0')}`;
  m = t.match(/\b(19|20)\d{2}\b/);
  return m ? m[0] : null;
}

// Named colours used by legend templates.
const NAMED = { red: '#e53935', blue: '#1e66d0', green: '#2e9d4a', yellow: '#f2c200', orange: '#f28c00', purple: '#7b3fa0', grey: '#9e9e9e', gray: '#9e9e9e', black: '#222222', white: '#eeeeee', pink: '#e86fa5', brown: '#8d5524', darkred: '#8b0000', darkblue: '#00008b', lightblue: '#7fb2e5', navy: '#001f5b', teal: '#008080', gold: '#d4af37', cyan: '#00b5d6', maroon: '#800000', lime: '#7cc142', olive: '#808000', silver: '#bdbdbd' };
/**
 * Seats by party from a political_groups value (or the text of a composition template):
 * one line per party with a link or name and a seat count; headings mark government/opposition.
 */
function parseGroups(src) {
  const items = [];
  let side = null;
  const HEAD = /^(his majesty'?s |her majesty'?s |hm )?(government|governing|ruling|coalition|majority|minority|cabinet|official opposition|opposition|other opposition|confidence and supply|supported by|support|others|other parties|non-?aligned|crossbench|presiding|speaker)/i;
  const lines = stripRefs(src).replace(/<br\s*\/?>/gi, '\n').replace(/\}\}\s*(?=\{\{\s*legend)/gi, '}}\n').split('\n');
  let block = 0;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || /^\{\|\s*$|^\|\}|^!/.test(line)) continue;
    const depth = (line.match(/^[*#:]+/)?.[0].length) || 0;
    const body = line.replace(/^[*#:;]+\s*/, '');
    const text = plain(body).replace(/^[|*\s]+/, '');
    const links = [...body.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g)].filter((m) => !/^(file|image):/i.test(m[1]));
    const firstLink = links[0];
    const label0 = firstLink ? (firstLink[2] || firstLink[1]).trim() : text.replace(/[(:]\s*\d.*$/, '').trim();
    // Headings: bold or ';' lines, government/opposition labels, cabinets and ministries.
    const bold = /^('''|;|\{\{\s*nowrap\s*\|\s*''')/i.test(body) && !/\{\{\s*(legend|color box|colorbox|party colou?r)/i.test(line);
    const isHead = bold || HEAD.test(plain(label0)) || /majesty's/i.test(label0) || (firstLink && /cabinet|government|ministry|opposition/i.test(firstLink[1]));
    if (isHead) {
      block++;
      const h = (label0 + ' ' + text).toLowerCase();
      side = /opposition/.test(h) ? 'opposition' : /confidence|support/.test(h) ? 'support' : /government|governing|ruling|coalition|cabinet|ministry|majority/.test(h) ? 'government' : null;
      continue;
    }
    const nums = [...text.matchAll(/[(:]\s*(\d{1,4})\s*(?:seats?|members?|mps?|deputies)?\s*\)?/gi)].map((m) => +m[1]);
    if (!nums.length) continue;
    const seats = nums[nums.length - 1];
    const link = firstLink ? firstLink[1].trim() : null;
    let label = label0;
    if (!firstLink) { const pm = line.match(/\{\{\s*(?:party name with colou?r|party shading|legend)\|[^|}]*\|([^|}]+)/i); if (pm && !/\d/.test(pm[1])) label = plain(pm[1]); }
    label = label.replace(/\s*\(.*\)$/, '').replace(/[:\s]+$/, '').trim();
    if (!label || /^(total|vacant|vacancies|speaker|\d+)$/i.test(label) || /^vacan/i.test(text) || label.length > 90) continue;
    let color = null;
    const hex = line.match(/#([0-9a-f]{6}|[0-9a-f]{3})\b/i);
    if (hex) color = '#' + (hex[1].length === 3 ? hex[1].split('').map((c) => c + c).join('') : hex[1]).toLowerCase();
    else { const nm = line.match(/\{\{\s*(?:legend|color box|colorbox)\s*\|\s*([a-z]+)\s*[|}]/i); if (nm && NAMED[nm[1].toLowerCase()]) color = NAMED[nm[1].toLowerCase()]; }
    items.push({ name: label, link, seats, color, side, depth, block });
  }
  return nestAndMerge(items);
}
function nestAndMerge(items) {
  // Nested lists: a parent whose children add up to it is replaced by the children; otherwise
  // the children are sub-groups and are dropped.
  const out = [];
  for (let k = 0; k < items.length; k++) {
    const it = items[k];
    let end = k + 1;
    while (end < items.length && items[end].depth > it.depth && items[end].block === it.block) end++;
    const kids = items.slice(k + 1, end).filter((x) => x.depth === it.depth + 1);
    if (kids.length) {
      const sum = kids.reduce((s, x) => s + x.seats, 0);
      if (Math.abs(sum - it.seats) <= Math.max(1, it.seats * 0.05)) out.push(...kids.map((x) => ({ ...x, side: x.side ?? it.side })));
      else out.push(it);
      k = end - 1;
    } else out.push(it);
  }
  const m = new Map();
  for (const p of out) { const key = p.link || p.name; const e = m.get(key); if (e) e.seats += p.seats; else m.set(key, { name: p.name, link: p.link, seats: p.seats, color: p.color, side: p.side }); }
  return [...m.values()];
}

const decode = (s) => s.replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&#039;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
/** Seats by party from the rendered infobox (templates expanded by Wikipedia). */
function parseGroupsHtml(html) {
  const i = html.search(/>\s*Political groups\s*</);
  if (i < 0) return [];
  let seg = html.slice(i, i + 40000);
  const end = seg.search(/>\s*(Length of term|Term length|Elections|Voting system|Salary|Committees|Meeting place|Joint committees)\s*</);
  if (end > 0) seg = seg.slice(0, end);
  seg = seg.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<sup[\s\S]*?<\/sup>/g, '');
  const parts = seg.split(/(?=<li[ >])|<br\s*\/?>|<\/p>|<\/div>|<\/dd>|<\/li>/);
  const items = [];
  let depth = 0, side = null;
  const HEAD = /^(his majesty'?s |her majesty'?s |hm )?(government|governing|ruling|coalition|majority|minority|cabinet|official opposition|opposition|other opposition|confidence and supply|supported by|support|others|other parties|non-?aligned|crossbench|presiding|speaker)/i;
  for (const part of parts) {
    const opens = (part.match(/<ul[ >]/g) || []).length, closes = (part.match(/<\/ul>/g) || []).length;
    const lineDepth = depth + (/^<li/.test(part) ? 0 : 0);
    depth += opens - closes;
    const text = decode(part.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const a = part.match(/<a [^>]*href="(?:\.\/|\/wiki\/)([^"#?]+)[^"]*"[^>]*>([\s\S]*?)<\/a>/);
    const link = a ? decodeURIComponent(a[1]).replace(/_/g, ' ') : null;
    const label0 = a ? decode(a[2].replace(/<[^>]+>/g, '')).trim() : text.replace(/\(\s*\d.*$/, '').trim();
    const nums = [...text.matchAll(/\(\s*(\d{1,4})\s*(?:seats?|members?)?\s*\)|:\s*(\d{1,4})\s*$/g)].map((m) => +(m[1] || m[2]));
    const bold = /^\s*<b>|^\s*<li[^>]*>\s*<b>/.test(part);
    if (HEAD.test(label0) || HEAD.test(text) || (link && /cabinet|government|ministry/i.test(link)) || (bold && !/background/.test(part))) {
      const h = text.toLowerCase();
      side = /opposition/.test(h) ? 'opposition' : /confidence|support/.test(h) ? 'support' : /government|governing|ruling|coalition|cabinet|ministry|majority/.test(h) ? 'government' : null;
      continue;
    }
    if (!nums.length || !label0 || label0.length > 90 || /^(total|vacant|vacancies|speaker)$/i.test(label0)) continue;
    const col = part.match(/background(?:-color)?\s*:\s*(#[0-9a-f]{3,6})/i);
    const color = col ? (col[1].length === 4 ? '#' + col[1].slice(1).split('').map((c) => c + c).join('') : col[1]).toLowerCase() : null;
    items.push({ name: label0.replace(/\s*\(.*\)$/, ''), link, seats: nums[nums.length - 1], color, side, depth: lineDepth });
  }
  return nestAndMerge(items);
}

// ---- 1. Lower houses from Wikidata ------------------------------------------------------------------
console.log('Legislatures (Wikidata)…');
const legRows = await sparql(`SELECT ?iso ?leg ?legArt ?part ?partArt ?lower ?upper WHERE {
  ?c wdt:P298 ?iso; wdt:P194 ?leg.
  OPTIONAL { ?legArt schema:about ?leg; schema:isPartOf <https://en.wikipedia.org/>. }
  OPTIONAL { ?leg wdt:P527 ?part. ?partArt schema:about ?part; schema:isPartOf <https://en.wikipedia.org/>.
    OPTIONAL { ?part wdt:P31/wdt:P279* wd:Q375928. BIND(1 AS ?lower) }
    OPTIONAL { ?part wdt:P31/wdt:P279* wd:Q637846. BIND(1 AS ?upper) } }
}`, 'legislatures2');
const title = (u) => decodeURIComponent(u.replace('https://en.wikipedia.org/wiki/', '')).replace(/_/g, ' ');
const chamberOf = {};
for (const code of Object.keys(countries)) {
  if (overrides.chamber[code]) { chamberOf[code] = overrides.chamber[code]; continue; }
  const rows = legRows.filter((r) => r.iso.value === code);
  if (!rows.length) continue;
  const parts = rows.filter((r) => r.partArt && !/^(member|members|people's deputy|list of|speaker)|committee|caucus|constituenc|election/i.test(title(r.partArt.value)));
  const bicameral = parts.some((r) => r.upper);
  const lower = parts.find((r) => r.lower) || (bicameral ? parts.find((r) => !r.upper && /assembly|house|chamber|congress|deput|representatives|duma|sejm|majlis|lok sabha|bundestag|commons|parliament/i.test(title(r.partArt.value))) : null);
  chamberOf[code] = lower ? title(lower.partArt.value) : rows[0].legArt ? title(rows[0].legArt.value) : null;
}
console.log(`  ${Object.values(chamberOf).filter(Boolean).length} chambers`);

// ---- 2. Chamber infoboxes as of 1 Oct 2026 ---------------------------------------------------------
console.log('Chamber infoboxes (Wikipedia, 1 Oct 2026)…');
const legislatures = {};
for (const [code, t] of Object.entries(chamberOf)) {
  if (!t) continue;
  const page = await wikitext(t);
  if (!page) { console.warn('  no page', code, t); continue; }
  const ib = infobox(page.text) || infobox(page.text, 'Infobox parliament') || infobox(page.text, 'Infobox house of parliament');
  if (!ib) { console.warn('  no infobox', code, t); continue; }
  let groupsSrc = ib.political_groups1 || ib.political_groups || ib.political_groups2 || '';
  let groups = parseGroups(groupsSrc);
  // Composition kept in a template: fetch that template as of the same date.
  const tm = groupsSrc.match(/^\s*\{\{\s*([^|}]+?)\s*(?:\|([^}]*))?\}\}\s*$/);
  if (groups.length < 2 && tm && !/^(legend|plainlist|ubl|unbulleted list)/i.test(tm[1])) {
    const tp = await wikitext('Template:' + tm[1]);
    if (tp) {
      let src = tp.text.replace(/<noinclude>[\s\S]*?<\/noinclude>/g, '').replace(/<\/?includeonly>/g, '');
      // A #switch keyed on the first parameter (e.g. Commons/Lords): take that branch.
      if (tm[2] && /#switch/.test(src)) { const key = tm[2].split('|')[0].trim(); const b = src.split(new RegExp('\\n\\s*\\|\\s*' + key + '\\s*=', 'i'))[1]; if (b) src = b.split(/\n\s*\|\s*[A-Za-z ]+\s*=/)[0]; }
      groups = parseGroups(src);
    }
  }
  const seats = +(plain(ib.seats1 || ib.members || ib.seats || '').match(/\d[\d,]*/)?.[0].replace(/,/g, '') || 0) || groups.reduce((s, g) => s + g.seats, 0);
  // Keep the breakdown only when it adds up to the chamber (within 6%). Otherwise try the rendered
  // page, where Wikipedia has expanded the composition templates (at their current version).
  // Vacant seats are common (e.g. Ukraine's occupied constituencies), so 80–106% of the chamber is accepted.
  const fits = (gs) => { const sum = gs.reduce((a, g) => a + g.seats, 0); return gs.length >= 1 && sum > 0 && (!seats || (sum >= seats * 0.8 && sum <= seats * 1.06)); };
  let rendered = false;
  if (!fits(groups)) {
    const html = await getText(`https://en.wikipedia.org/w/index.php?oldid=${page.revid}&action=render`, 'render-' + page.revid);
    const hg = parseGroupsHtml(html);
    if (fits(hg)) { groups = hg; rendered = true; }
    else { console.warn(`  ${code} no breakdown that adds up (wikitext ${groups.reduce((a, g) => a + g.seats, 0)}, html ${hg.reduce((a, g) => a + g.seats, 0)} of ${seats})`); groups = []; }
  }
  legislatures[code] = {
    name: plain(ib.name) || page.title, article: page.title, revision: page.revid, revisionDate: page.timestamp.slice(0, 10),
    houseType: plain(ib.house_type || ''), seats, termLength: plain(ib.term_length || '').slice(0, 60),
    lastElection: parseDate(ib.last_election1 || ib.last_election || ''), nextElection: parseDate(ib.next_election1 || ib.next_election || ''),
    votingSystem: plain(ib.voting_system1 || ib.voting_system || '').slice(0, 120), groups, rendered, vacant: Math.max(0, seats - groups.reduce((a, g) => a + g.seats, 0)),
  };
}
console.log(`  ${Object.keys(legislatures).length} legislatures, ${Object.values(legislatures).filter((l) => l.groups.length >= 2).length} with seats by party`);

// ---- 3. Party colours, alignment and leaders from Wikidata ------------------------------------------
console.log('Parties (Wikidata)…');
const links = [...new Set(Object.values(legislatures).flatMap((l) => l.groups.map((g) => g.link).filter(Boolean)))];
const party = {};
for (let i = 0; i < links.length; i += 150) {
  const vals = links.slice(i, i + 150).map((l) => `<https://en.wikipedia.org/wiki/${encodeURIComponent(l.replace(/ /g, '_')).replace(/%2F/g, '/').replace(/%3A/g, ':').replace(/%2C/g, ',').replace(/%27/g, "'").replace(/%28/g, '(').replace(/%29/g, ')')}>`).join(' ');
  const rows = await sparql(`SELECT ?art ?p ?color ?alignLabel ?leaderLabel ?start ?rank WHERE {
    VALUES ?art { ${vals} } ?art schema:about ?p.
    OPTIONAL { ?p wdt:P465 ?color. }
    OPTIONAL { ?p wdt:P1387 ?align. }
    OPTIONAL { ?p p:P488 ?st. ?st ps:P488 ?leader; wikibase:rank ?rank. FILTER(?rank != wikibase:DeprecatedRank) OPTIONAL { ?st pq:P580 ?start. } OPTIONAL { ?st pq:P582 ?end. } FILTER(!BOUND(?end) || ?end > "2026-10-01"^^xsd:dateTime) FILTER(!BOUND(?start) || ?start <= "2026-10-01"^^xsd:dateTime) FILTER NOT EXISTS { ?leader wdt:P570 ?died } }
    SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
  }`, 'parties3-' + i);
  for (const r of rows) {
    const k = title(r.art.value);
    const e = (party[k] ||= { color: null, align: [], leader: null, leaderSince: null, leaderPreferred: false });
    if (r.color && !e.color) e.color = '#' + r.color.value.toLowerCase();
    if (r.alignLabel && !e.align.includes(r.alignLabel.value)) e.align.push(r.alignLabel.value);
    // Leader: the statement Wikidata marks preferred, else the most recent one.
    if (r.leaderLabel) {
      const pref = r.rank?.value.endsWith('PreferredRank');
      if ((pref && !e.leaderPreferred) || (pref === e.leaderPreferred && (!e.leader || (r.start && (!e.leaderSince || r.start.value > e.leaderSince))))) { e.leader = r.leaderLabel.value; e.leaderSince = r.start?.value || null; e.leaderPreferred = !!pref; }
    }
  }
}
// Left–right position −3…+3 from Wikidata political alignment.
const POS = [['far-left', -3], ['left-wing', -2], ['centre-left', -1], ['center-left', -1], ['centre-right', 1], ['center-right', 1], ['right-wing', 2], ['far-right', 3], ['big tent', 0], ['centrism', 0], ['centre', 0], ['center', 0], ['radical centre', 0], ['syncretic', 0]];
for (const l of Object.values(legislatures)) for (const g of l.groups) {
  const p = g.link && party[g.link];
  if (!p) continue;
  g.color ||= p.color;
  const al = p.align.map((a) => a.toLowerCase());
  const pos = al.map((a) => POS.find(([k]) => a === k || a.startsWith(k))?.[1]).filter((v) => v !== undefined);
  if (pos.length) g.position = Math.round((pos.reduce((s, v) => s + v, 0) / pos.length) * 10) / 10;
  if (p.leader && !/^Q\d+$/.test(p.leader)) g.leader = p.leader;
}

// ---- 4. Election calendar 2026–2028 ------------------------------------------------------------------
console.log('Electoral calendars…');
const nameToCode = new Map();
for (const [code, c] of Object.entries(countries)) { nameToCode.set(c.name.toLowerCase(), code); if (c.officialName) nameToCode.set(c.officialName.toLowerCase(), code); }
for (const [n, code] of Object.entries(overrides.names)) nameToCode.set(n.toLowerCase(), code);
const findCode = (s) => { const k = s.toLowerCase().replace(/^the /, '').trim(); return nameToCode.get(k) || nameToCode.get('the ' + k) || null; };
const elections = [];
const unmatched = new Set();
for (const year of [2026, 2027, 2028]) {
  const page = await wikitext(`${year} national electoral calendar`);
  if (!page) continue;
  let month = null, date = null;
  for (const raw of page.text.split('\n')) {
    const mh = raw.match(/^==\s*([A-Za-z]+)\s*==/);
    if (mh) { month = MONTHS.indexOf(mh[1].toLowerCase()); date = null; continue; }
    if (month < 0 || month === null || !/^\*/.test(raw)) continue;
    const line = stripRefs(raw);
    const dm = line.match(/^\*+\s*(?:'')?(?:\[\[)?(\d{1,2})(?:[–-]\d{1,2})?\s+[A-Za-z]+(?:\]\])?(?:'')?\s*:/);
    const monthOnly = /^\*\s*(?:'')?[A-Z][a-z]+(?:'')?\s*:/.test(line);
    if (dm) date = `${year}-${String(month + 1).padStart(2, '0')}-${dm[1].padStart(2, '0')}`;
    else if (monthOnly) date = `${year}-${String(month + 1).padStart(2, '0')}`;
    const rest = line.replace(/^\*+\s*/, '').replace(/^(?:'')?(?:\[\[)?\d{1,2}(?:[–-]\d{1,2})?\s+[A-Za-z]+(?:\]\])?(?:'')?\s*:\s*/, '').replace(/^(?:'')?[A-Z][a-z]+(?:'')?\s*:\s*/, '');
    const cm = rest.match(/^(?:'')?\[\[(?:Elections in )?([^\]|]+)(?:\|([^\]]+))?\]\]/);
    if (!cm || !date) continue;
    if (/^''/.test(rest)) continue; // italics: territories and unrecognised states
    const cname = (cm[2] || cm[1]).trim();
    const code = findCode(cname);
    if (!code) { unmatched.add(cname); continue; }
    const after = rest.slice(cm[0].length);
    const kinds = [...after.matchAll(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g)].map((m) => ({ link: m[1], label: (m[2] || m[1]).trim() }));
    for (const k of kinds) {
      const L = k.label.toLowerCase(), A = k.link.toLowerCase();
      // The game models lower houses and single-round results: skip upper houses and run-offs.
      if (/second round|2nd round|run-?off|\(2nd|second phase|third phase|3rd phase|2nd phase/.test(L)) continue;
      if (/senate|upper house|council of states|house of lords|federation council|house of councillors/.test(L) && !/president|chamber|house of representatives|assembly|parliament|congress|deputies|general/.test(L)) continue;
      const type = /referendum/.test(L + A) ? 'referendum' : /president|presidential/.test(L + A) && !/general/.test(A) ? 'executive' : /general/.test(A) && /president/.test(L) ? 'general' : 'legislative';
      elections.push({ date, country: code, type, body: plain(k.label), article: k.link, source: `${page.title} (Wikipedia, revision ${page.timestamp.slice(0, 10)})` });
    }
  }
}
if (unmatched.size) console.log('  unmatched names:', [...unmatched].join('; '));
console.log(`  ${elections.length} elections`);

// ---- 5. Regime type: EIU Democracy Index -------------------------------------------------------------
console.log('Democracy Index…');
const regime = {};
const di = await wikitext('The Economist Democracy Index');
let diEdition = null;
if (di) {
  // The table by region gives the latest edition first: rank, country, regime type, score.
  const table = di.text.split(/==\s*Components\s*==/)[0];
  diEdition = table.match(/!\s*(\d{4}) rank/)?.[1] || null;
  for (const m of table.matchAll(/\{\{flaglist\|([^|}]+)[^}]*\}\}\s*\n\|\s*(Full democracy|Flawed democracy|Hybrid regime|Authoritarian)\s*\n\|\s*\{\{Democracy color cell\|([\d.]+)/gi)) {
    const code = findCode(m[1]);
    if (!code || regime[code]) continue;
    regime[code] = { type: m[2].toLowerCase() === 'authoritarian' ? 'authoritarian' : m[2].toLowerCase(), score: +m[3] };
  }
}
console.log(`  ${Object.keys(regime).length} countries (edition ${diEdition})`);

// ---- Overrides and output -----------------------------------------------------------------------------
for (const [code, o] of Object.entries(overrides.legislatures || {})) legislatures[code] = { ...legislatures[code], ...o };
for (const e of overrides.elections || []) elections.push(e);
for (const [code, m] of Object.entries(overrides.partyLeaders || {})) for (const g of legislatures[code]?.groups || []) if (m[g.name]) g.leader = m[g.name].leader;
for (const [code, list] of Object.entries(overrides.government || {})) {
  const l = legislatures[code];
  if (l) for (const g of l.groups) if (list.includes(g.link || g.name)) g.side = 'government';
}
elections.sort((a, b) => a.date.localeCompare(b.date));
fs.writeFileSync(OUT, JSON.stringify({
  asOf: '2026-10-01',
  sources: {
    legislatures: 'Wikidata (legislative body) and each chamber\'s English Wikipedia infobox, revisions as of 1 Oct 2026',
    parties: 'Wikidata: party colour (P465), political alignment (P1387), chairperson (P488)',
    calendar: 'Wikipedia "2026/2027/2028 national electoral calendar", revisions as of 1 Oct 2026',
    regime: `The Economist Intelligence Unit Democracy Index${diEdition ? ' ' + diEdition : ''}, as tabulated on Wikipedia (revision as of 1 Oct 2026)`,
    regimeUrl: 'https://en.wikipedia.org/wiki/The_Economist_Democracy_Index',
  },
  legislatures, elections, regime,
}));
console.log('wrote', path.relative(ROOT, OUT), (fs.statSync(OUT).size / 1e3).toFixed(0) + ' kB');
