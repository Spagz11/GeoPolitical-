# GeoPolitical — notes for contributors and AI assistants

A real-world grand strategy simulation on a 3D globe. Scenario start: 1 October 2026.
The owner is building this to become a detailed, in-depth game; early playtests may be simpler.

## Rules from the owner
- Real data only: real borders, leaders, economies and military figures, each with its source and year.
  Never invent a figure and present it as data. Values the game models must be labelled "game model" in the UI.
- Start fresh: do not reuse code or data from the owner's separate `chronoglobe-` project.
- Clean, minimal look (light and dark themes), phone first (owner plays on iPhone 16 Pro Max).
- The end goal is depth; see docs/ROADMAP.md.
- Standing approval: when work is finished, merge it into `main` (which deploys to GitHub Pages) and give the owner the live link: https://spagz11.github.io/GeoPolitical-/

## Layout
- `index.html`, `src/` — the app (Vite + TypeScript + three.js, no framework).
  - `src/globe.ts` — globe rendering, labels, touch controls, picking. Countries are transparent overlays over the imagery; colour and opacity per map unit go through a palette texture. Control areas are extra map units (`status: 'control'`) drawn hatched, with their rings as front lines.
  - `src/tiles.ts` — satellite tile layer (EOX Sentinel-2 cloudless, Web Mercator tiles on the sphere, level of detail, ancestor fallback while loading).
  - `src/sim/model.ts` — the simulation (economy, money, trade, oil, military). Pure data in, data out; no DOM.
  - `src/sim/diplomacy.ts` — relations, organisations, diplomatic actions and AI reactions. Relations = data-based components + `st.diplo.rel` changes; lasting trade effects go through `st.flowMods`.
  - `src/sim/war.ts` — wars by province (`st.war.ctl` = region index → holder and share), casualties, exhaustion, peace and truces. At peace, provinces held ≥50% pass to the holder (`st.war.owner`, region index → owner) and the border moves; the globe redraws affected countries' borders from province outlines (`setTerritory`).
  - `src/sim/ai.ts` — AI governments' own goals each month (defence, budgets, trade deals, sanctions, wars, peace, BRICS, scheduled events).
  - `src/sim/politics.ts` — parliaments, governments, elections, coalitions, leadership challenges, protests, coups (`st.pol`). Territorial claims live in `st.war.claims` (war.ts) and in relations (diplomacy.ts).
  - `src/sim/regions.ts` — regional unrest, movements, autonomy, referendums, secession (owner code `@<movement id>`), uprisings (`st.reg`). Seceded movements become full countries (`createState`, stored in `st.reg.states` and re-added to `sc.countries` by `registerStates` on load). Region output/population move with `transferRegion` (war.ts).
  - `src/sim/director.ts` — Events tab: operations (`Op`), checking, applying, the built-in parser and the prompt/tools for Claude (`sample` capability in the artifact build).
  - `src/sim/internal.ts` — stability-driven insurgencies (`st.reg.ins`) and civil wars: rebels become a state (`@R<n>`, tracked in `st.reg.rebels`) and a `civil` war; WGI stability from `public/data/stability.json` (`fetch-stability.mjs`).
  - `src/sim/unsc.ts` — UN Security Council: members (real to 2028, then game elections), presidency, drafts, votes, vetoes.
  - `src/main.ts` — UI, game loop, saving (localStorage key `geopolitical.save.v6`; v4 and v5 saves are migrated).
  - `src/data.ts` — scenario types and loader.
- `scripts/` — data pipeline (see README). Outputs are committed in `public/data/` and `public/flags/`.
- `data-overrides/leaders-2026-10.json` — leaders checked by hand against news reports (with source links). Wikidata is the fallback.
- `data-overrides/economy-2026-10.json` (tax corrections, euro-area members) and `data-overrides/trade-2026-10.json` (Brent price, US tariff level, sanctions in force), all with sources.
- `public/data/economy.json` (tax rates, ratings, central bank rates, energy, policy facts) and `public/data/trade.json` (bilateral goods trade, $bn) come from `fetch-economy.mjs` and `fetch-trade.mjs`.
- Saves are versioned (`GameState.version` 6, localStorage key `geopolitical.save.v6`; `loadSave` migrates v4 and v5); bump both when the state shape changes.
- `data-overrides/diplomacy-2026-10.json` — organisations tracked, membership corrections and suspensions, treaties, hostilities, pairs without relations, Russia's unfriendly-countries list (all sourced). The UN voting CSV has Windows line endings.
- `data-overrides/control-2026-10.json` — Sudan control by state, Natural Earth breakaway areas to use, the start-date briefing and areas described but not drawn, all with sources.
- `data-overrides/military-2026-10.json` — equipment fixes, nuclear warheads (SIPRI 2026), UNSC members and presidency, with sources. `public/data/regions.*` (Natural Earth admin-1, from build-regions.mjs, needs `.cache/control.geojson`).
- `data-overrides/politics-2026-10.json` — chamber choices, name aliases, party-leader fixes, extra legislatures and elections, with sources. `public/data/politics.json` comes from `fetch-politics.mjs`.
- `data-overrides/trade-agreements-2026-10.json` → `public/data/agreements.json` (build-agreements.mjs); `data-overrides/movements-2026-10.json` → `public/data/movements.json`; region population/output shares are added to `regions.json` by build-region-stats.mjs (run it after build-regions.mjs, which rewrites regions.json).
- Diplomatic decisions (joining, trade deals, peace, allies joining wars) are deterministic with reasons (`assessJoin`, `assessDeal`, `peaceThreshold`); keep them that way, the owner asked for no dice.
- `data-overrides/disputes-2026-10.json` → `public/data/disputes.json` (build-region-stats.mjs): real territorial claims, seeded into `st.war.claims`. AI wars come from `tensionMonth` in ai.ts (no dice).
- Artifact build: `node scripts/build-artifact.mjs` after `npm run build` → `dist-artifact/` (published with capabilities `{sample:{}}` at https://claude.ai/artifact/CQjv8FKdas2be8PoAERhwu). Artifacts serve no .bin, so those ship as `.b64.txt`.
- Borders are Natural Earth 1:10m (build-geometry.mjs, mapshaper 30% keep-shapes). build-regions.mjs keeps the existing order of `regions.json` and appends new regions at the end, because saves store region indices.
- War kinds: `limited` (border war, ends at `until`, no capitulation, no allies), `civil`; AI attackers settle once `goalsMet`. Nuclear pairs only get border wars.
- Base map = internationally recognised borders (Crimea → Ukraine, Golan → Syria are moved in build-geometry.mjs); de facto control is the overlay layer.
- `.github/workflows/deploy.yml` — GitHub Pages deploy on push to `main`.

## Gotchas
- Node's built-in fetch ignores HTTPS_PROXY: run data scripts with `NODE_USE_ENV_PROXY=1`.
- Wikipedia's api.php is heavily rate-limited here; fetch-politics.mjs reads old revisions through index.php (history page → `action=raw&oldid=`), which is not.
- zenodo.org, OECD, Eurostat and the WTO are not reachable from this environment; Wikipedia, Wikidata, the World Bank and GitHub are.
- Wikimedia thumbnails (thumb.wikimedia.org) may be blocked; flags are downloaded as SVG from upload.wikimedia.org and rendered to PNG with Playwright (`NODE_PATH=$(npm root -g)`).
- three.js colour management is switched off on purpose so CSS colours appear unchanged on the globe.
- Natural Earth abbreviates some names; `merge-countries.mjs` picks the shortest unabbreviated name.
- Overlays and lines sit only metres above the surface (the camera can come down to ~8 km); the ocean sphere just below writes depth so far-side overlays stay hidden. Tiles do not write depth.
- GDP is in 2026 dollars (real growth only), so debt is deflated by inflation each month (capped at 10%/yr); don't add inflation to GDP.
- War casualties are Lanchester-style (`CASUALTY_RATE`, calibrated to ~30k/month for Russia–Ukraine); fronts accelerate with superiority; amphibious reach `SEA_REACH_KM` needs sea control; capitulation at 85% of population occupied.
- Annexed provinces are drawn by a separate mesh that writes the stencil buffer; the country overlay skips stencilled pixels (renderer needs `stencil: true`).
- Testing imagery with Playwright here needs `proxy: { server: process.env.HTTPS_PROXY }` and `ignoreHTTPSErrors` (test only).

## Check before committing
`npm run build` (type-checks, then builds).
