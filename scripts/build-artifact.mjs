// Packs the built game (dist/) as a claude.ai artifact (dist-artifact/): the artifact host wraps the
// page in its own document skeleton, so index.html becomes the head's title, links and scripts
// followed by the body markup. Everything else is copied as published files. Run after `npm run build`.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const src = path.join(ROOT, 'dist'), out = path.join(ROOT, 'dist-artifact');
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(src, out, { recursive: true });
for (const f of ['manifest.webmanifest']) fs.rmSync(path.join(out, f), { force: true });
// Artifacts serve no binary data types: ship .bin files as base64 text (data.ts reads either).
for (const f of fs.readdirSync(path.join(out, 'data')).filter((x) => x.endsWith('.bin'))) {
  const p = path.join(out, 'data', f);
  fs.writeFileSync(p + '.b64.txt', fs.readFileSync(p).toString('base64'));
  fs.rmSync(p);
}
const html = fs.readFileSync(path.join(src, 'index.html'), 'utf8');
const head = html.match(/<head>([\s\S]*?)<\/head>/)[1];
const body = html.match(/<body>([\s\S]*?)<\/body>/)[1];
const keep = head.split('\n').map((l) => l.trim()).filter((l) => /^<title>|fonts\.googleapis|fonts\.gstatic|<script type="module"|rel="stylesheet" crossorigin href="\.\/assets/.test(l));
fs.writeFileSync(path.join(out, 'index.html'), keep.join('\n') + '\n' + body.trim() + '\n');
const files = [];
(function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name !== 'index.html' || d !== out) files.push(path.relative(out, p)); } })(out);
fs.writeFileSync(path.join(out, 'files.json'), JSON.stringify(Object.fromEntries(files.map((f) => [f, 'dist-artifact/' + f])), null, 0));
console.log(`${files.length} files besides index.html`);
