// Output (GDP / gross regional product) of first-level regions, from Wikipedia's "list of …
// by GDP" pages for the largest economies, each read at its revision as of 1 Oct 2026.
// Only shares within each country are used (the game scales them to the IMF national GDP), so
// currencies and price bases do not matter. A page is used only when it covers at least 70% of
// the country's Natural Earth regions. Writes .cache/region-gdp-wikipedia.json.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const CACHE = path.join(ROOT, '.cache', 'regiongdp');
fs.mkdirSync(CACHE, { recursive: true });
const UA = { 'User-Agent': 'GeoPoliticalDataBuild/0.1 (open-source game data build)' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PAGES = {
  USA: 'List of U.S. states and territories by GDP',
  IND: 'List of Indian states and union territories by GDP',
  RUS: 'List of federal subjects of Russia by GRP',
  BRA: 'List of Brazilian states by gross domestic product',
  DEU: 'List of German states by GRP',
  JPN: 'List of Japanese prefectures by GDP',
  MEX: 'List of Mexican states by GDP',
  TUR: 'List of Turkish provinces by GDP',
  AUS: 'List of Australian states and territories by gross state product',
  KOR: 'List of South Korean regions by GDP',
  NGA: 'List of Nigerian states by GDP',
  ZAF: 'List of South African provinces by gross domestic product',
  ARG: 'List of Argentine provinces by gross domestic product',
  PAK: 'List of Pakistani provinces by gross domestic product',
  CHN: 'List of Chinese administrative divisions by GDP',
  CAN: 'List of Canadian provinces and territories by gross domestic product',
  POL: 'List of Polish voivodeships by GDP',
  THA: 'List of Thai provinces by GPP',
  COL: 'List of Colombian departments by GDP',
  IDN: 'List of Indonesian provinces by GDP',
  UKR: 'List of Ukrainian oblasts by GDP',
  IRN: 'List of Iranian provinces by GDP',
  ESP: 'List of Spanish autonomous communities by GDP',
  ITA: 'List of Italian regions by GDP',
  FRA: 'List of French regions by GDP',
  VNM: 'List of Vietnamese provinces by GDP',
  PHL: 'List of Philippine provinces by GDP',
  SAU: 'List of Saudi Arabian regions by GDP',
  EGY: 'List of Egyptian governorates by GDP',
  KAZ: 'List of regions of Kazakhstan by GRP',
  CHL: 'List of Chilean regions by GDP',
  PER: 'List of Peruvian regions by GDP',
  MYS: 'List of Malaysian states by GDP',
};

async function getText(url, name) {
  const f = path.join(CACHE, name.replace(/[^\w.-]+/g, '_').slice(0, 180) + '.txt');
  if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8');
  for (let a = 0; a < 6; a++) {
    await sleep(800);
    const r = await fetch(url, { headers: UA });
    if (r.ok || r.status === 404) { const t = r.ok ? await r.text() : ''; fs.writeFileSync(f, t); return t; }
    await sleep(8000 * (a + 1));
  }
  throw new Error('failed ' + url);
}
async function wikitext(title, depth = 0) {
  const t = title.replace(/ /g, '_');
  const hist = await getText(`https://en.wikipedia.org/w/index.php?title=${encodeURIComponent(t)}&action=history&offset=20261001000000&limit=1`, 'hist-' + t);
  const id = hist.match(/data-mw-revid="(\d+)"/)?.[1];
  if (!id) return null;
  const text = await getText(`https://en.wikipedia.org/w/index.php?action=raw&oldid=${id}`, 'rev-' + id);
  const red = text.match(/^#REDIRECT\s*\[\[([^\]|#]+)/i);
  if (red && depth < 3) return wikitext(red[1], depth + 1);
  return { title: title.replace(/_/g, ' '), revid: +id, text };
}

// ---- Wikitext table parsing -------------------------------------------------------------------------
const KEEP = /^(nts|ntsh|n|formatnum|nowrap|small|sort|sortname|flagicon|flag|flagcountry|abbr|change|decrease|increase|steady)$/i;
function untemplate(s) {
  let t = s, prev;
  do {
    prev = t;
    t = t.replace(/\{\{([^{}]*)\}\}/g, (_, inner) => {
      const parts = inner.split('|'); const name = parts[0].trim();
      if (/^(sort|sortname)$/i.test(name)) return parts.slice(2).join(' ') || parts[1] || '';
      if (/^(increase|decrease|steady|change)$/i.test(name)) return '';
      if (!KEEP.test(name)) return '';
      const params = parts.slice(1).filter((x) => !/=/.test(x));
      return params.length ? params[params.length - 1] : '';
    });
  } while (t !== prev);
  return t;
}
const stripRefs = (s) => s.replace(/<ref[^>]*\/>/g, '').replace(/<ref[\s\S]*?<\/ref>/g, '').replace(/<!--[\s\S]*?-->/g, '');
/** Split on '|' or '||' outside [[ ]] and {{ }}. */
function splitTop(s, sep) {
  const out = []; let d = 0, cur = '';
  for (let i = 0; i < s.length; i++) {
    const two = s.slice(i, i + 2);
    if (two === '[[' || two === '{{') { d++; cur += two; i++; continue; }
    if (two === ']]' || two === '}}') { d--; cur += two; i++; continue; }
    if (d === 0 && s.slice(i, i + sep.length) === sep) { out.push(cur); cur = ''; i += sep.length - 1; continue; }
    cur += s[i];
  }
  out.push(cur);
  return out;
}
/** Cell content without attributes ("style=… | content"). */
function cellBody(c) {
  const parts = splitTop(c, '|');
  if (parts.length > 1 && /=/.test(parts[0]) && !/\[\[|\{\{/.test(parts[0])) return parts.slice(1).join('|');
  return c;
}
function parseTables(text) {
  const tables = [];
  let i = 0;
  while ((i = text.indexOf('{|', i)) >= 0) {
    const end = text.indexOf('\n|}', i);
    if (end < 0) break;
    const body = text.slice(i, end);
    i = end + 3;
    const rows = body.split(/\n\|-[^\n]*/).slice(1).map((r) => {
      const cells = [];
      for (const line of r.split('\n')) {
        const l = line.trim();
        if (!l || l.startsWith('|+')) continue;
        if (l[0] !== '|' && l[0] !== '!') { if (cells.length) cells[cells.length - 1].text += ' ' + l; continue; }
        const head = l[0] === '!';
        for (const c of splitTop(l.slice(1), head ? '!!' : '||').flatMap((x) => (head ? splitTop(x, '||') : [x]))) cells.push({ head, text: cellBody(c).trim() });
      }
      return cells;
    }).filter((r) => r.length);
    tables.push(rows);
  }
  return tables;
}
const plain = (s) => untemplate(stripRefs(s)).replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/'''?/g, '').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim();
const links = (s) => [...s.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g)].map((m) => m[1].trim());
function num(s) {
  const t = plain(s).replace(/[−–]/g, '-').replace(/[,\s]/g, '').replace(/^[^\d-]+/, '');
  const m = t.match(/^-?\d+(\.\d+)?/);
  return m ? +m[0] : null;
}
const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/\b(the|state|states|province|provinces|oblast|krai|kray|republic|of|region|prefecture|governorate|department|voivodeship|autonomous|okrug|federal|city|district|territory|capital|economy|special|administrative|municipality|metropolitan|county)\b/g, '')
  .replace(/[^a-z]/g, '');

// ---- Natural Earth regions ------------------------------------------------------------------------------
const ne = JSON.parse(fs.readFileSync(path.join(ROOT, '.cache', 'ne10_admin1.geojson'), 'utf8')).features;
const wd = JSON.parse(fs.readFileSync(path.join(ROOT, '.cache', 'region-stats-wikidata.json'), 'utf8'));
// Pages whose tables do not line up with the regions when parsed (values checked by hand).
const REJECT = { COL: 'values misaligned (Guainía shown as a quarter of output)', PER: 'values do not match the regions', ARG: 'no output column lines up with the provinces' };
const out = {};
for (const [code, title] of Object.entries(PAGES)) {
  if (REJECT[code]) { console.log(code, 'rejected:', REJECT[code]); continue; }
  const page = await wikitext(title);
  if (!page) { console.log(code, 'no page'); continue; }
  const regs = ne.filter((f) => f.properties.adm0_a3 === code || (code === 'CHN' && false)).map((f) => {
    const p = f.properties, w = wd[p.wikidataid] || {};
    const names = new Set([p.name, p.name_en, p.woe_name, p.gn_name, ...(p.name_alt || '').split('|'), w.article].filter(Boolean).map(norm).filter((x) => x.length >= 3));
    const arts = new Set([w.article, p.wikipedia ? decodeURIComponent(p.wikipedia.split('/wiki/')[1] || '').replace(/_/g, ' ') : null].filter(Boolean).map((x) => x.toLowerCase()));
    return { id: p.adm1_code, names, arts };
  });
  if (!regs.length) continue;
  let best = null;
  for (const rows of parseTables(page.text)) {
    const header = rows.find((r) => r.every((c) => c.head)) || [];
    const hdr = header.map((c) => plain(c.text).toLowerCase());
    const matched = [];
    for (const r of rows) {
      if (r.every((c) => c.head)) continue;
      let ni = -1, reg = null;
      for (let k = 0; k < r.length && !reg; k++) {
        const L = links(r[k].text).map((x) => x.toLowerCase().replace(/^economy of /, ''));
        const P = norm(plain(r[k].text));
        reg = regs.find((g) => L.some((x) => g.arts.has(x) || g.names.has(norm(x)))) || (P.length >= 3 ? regs.find((g) => g.names.has(P)) : null) || null;
        if (reg) ni = k;
      }
      if (reg) matched.push({ reg, r, ni });
    }
    if (matched.length < regs.length * 0.5) continue;
    // Value column: the first column after the name that most matched rows fill with a number,
    // skipping per-person, growth, share and rank columns.
    const maxCols = Math.max(...matched.map((m) => m.r.length));
    let col = -1, colCount = 0;
    for (let k = 0; k < maxCols; k++) {
      const h = hdr[k] || '';
      if (/capita|per person|growth|change|share|%|rank|population|hdi|ppp|area|density|usd per|real/.test(h)) continue;
      // A header that is there must name output (rejects population columns with numeric headers).
      if (h && !/^column/.test(h) && !/gdp|grp|gsp|gpp|gsdp|gross|product|output|nominal|million|billion|bil\.|mil\.|\d{4}/.test(h)) continue;
      if (/^[\d,.\s]+$/.test(h) && !/^(19|20)\d\d$/.test(h.trim())) continue;
      const vals = matched.map((m) => (k > m.ni && m.r[k] ? num(m.r[k].text) : null)).filter((v) => v !== null && v > 0);
      if (vals.length > colCount * 1.2) { col = k; colCount = vals.length; }
    }
    if (col < 0) continue;
    const vals = {};
    for (const m of matched) { const v = m.r[col] ? num(m.r[col].text) : null; if (v && v > 0 && !vals[m.reg.id]) vals[m.reg.id] = v; }
    const n = Object.keys(vals).length;
    if (!best || n > best.n) best = { n, vals, header: hdr[col] || `column ${col + 1}` };
  }
  if (!best || best.n < regs.length * 0.7) { console.log(code, `not used (${best ? best.n : 0} of ${regs.length} regions)`); continue; }
  const tot = Object.values(best.vals).reduce((a, b) => a + b, 0);
  out[code] = { source: `Wikipedia, "${page.title}" (revision ${page.revid}, as of 1 Oct 2026), column "${best.header}"`, url: `https://en.wikipedia.org/w/index.php?oldid=${page.revid}`, shares: Object.fromEntries(Object.entries(best.vals).map(([k, v]) => [k, v / tot])), covered: best.n, regions: regs.length };
  console.log(code, `${best.n} of ${regs.length} regions, column "${best.header}"`);
}
fs.writeFileSync(path.join(ROOT, '.cache', 'region-gdp-wikipedia.json'), JSON.stringify(out));
