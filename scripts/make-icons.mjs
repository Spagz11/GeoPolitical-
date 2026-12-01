// Renders the app icons (public/icon-192.png, icon-512.png, apple-touch-icon.png) from an inline SVG.
// Run with NODE_PATH=$(npm root -g) so the preinstalled Playwright is found.
import { createRequire } from 'node:module';
import path from 'node:path';
const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="#e8eef3"/>
  <defs><radialGradient id="o" cx="40%" cy="35%" r="70%"><stop offset="0" stop-color="#d6e6f2"/><stop offset="1" stop-color="#9fbfd8"/></radialGradient>
  <clipPath id="c"><circle cx="256" cy="256" r="176"/></clipPath></defs>
  <circle cx="256" cy="256" r="176" fill="url(#o)"/>
  <g clip-path="url(#c)" stroke="#ffffff" stroke-width="5" stroke-linejoin="round">
    <path d="M120 150 L210 120 L260 160 L240 230 L170 250 L130 210 Z" fill="#cfe2b6"/>
    <path d="M260 160 L340 130 L400 190 L360 240 L290 230 L240 230 Z" fill="#f5d8a6"/>
    <path d="M170 250 L240 230 L290 230 L300 320 L230 380 L180 330 Z" fill="#2f6fe0"/>
    <path d="M290 230 L360 240 L410 300 L360 370 L300 320 Z" fill="#f1bcae"/>
    <path d="M230 380 L300 320 L360 370 L320 440 L240 440 Z" fill="#c3cfee"/>
  </g>
  <circle cx="256" cy="256" r="176" fill="none" stroke="#14202b" stroke-opacity=".12" stroke-width="4"/>
</svg>`;
const b = await chromium.launch();
const p = await b.newPage();
for (const [name, size] of [['icon-512.png', 512], ['icon-192.png', 192], ['apple-touch-icon.png', 180]]) {
  await p.setViewportSize({ width: size, height: size });
  await p.setContent(`<style>body{margin:0}</style>${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}`);
  await p.screenshot({ path: path.join(ROOT, 'public', name) });
}
await b.close();
console.log('icons written');
