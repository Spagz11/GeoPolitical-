# GeoPolitical

A grand strategy simulation of the real world on a 3D globe, starting on **1 October 2026**.
Real borders, real leaders, real economies and real armed forces, with every figure traceable to
its source. Built as a web app that runs on phones (add it to the home screen) and desktops.

## Play

- Live site (after GitHub Pages is switched on, see below): https://spagz11.github.io/GeoPolitical-/
- On iPhone: open the site in Safari → Share → **Add to Home Screen**. It then opens full screen like an app.

## What is in this first version

- 3D globe with Sentinel-2 satellite imagery (10 m per pixel, loaded tile by tile as you zoom) and Natural Earth 1:50m borders: drag to turn, pinch or scroll to zoom, double-tap to zoom in, tap a country or area to select it.
- Who controls what on 1 Oct 2026: Russian-occupied Ukraine and the contested front line, breakaway regions, Israeli-held Golan, Moroccan-administered Western Sahara, and RSF-held and contested states of Sudan — hatched on the map with front lines, and listed on each country with area and source.
- The 48 active armed conflicts on 1 Oct 2026, tiered by deaths, on each country card and in the World tab, plus a sourced briefing on the situation at the start (Iran war and Hormuz, Ukraine, Gaza, Sudan, Venezuela).
- Map modes: satellite (with control areas), conflicts, GDP per person, growth, debt, defence spending, approval.
- Country cards for every country: leaders on 1 Oct 2026, government type, capital, currency, economy, armed forces, land borders.
- Pick any of 193 countries and run time forward (pause, 1, 6 or 20 days per second).
- Budget: set tax level and six spending areas; the model reacts with growth, inflation, unemployment, debt, approval and stability.
- Military: troop targets, readiness, equipment and a comparable power index.
- World rankings and a news feed. Games save automatically in the browser.

## Data sources

| Data | Source | Notes |
|---|---|---|
| Satellite imagery | [Sentinel-2 cloudless 2025](https://s2maps.eu) by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2025) | CC BY-NC-SA 4.0: fine for this free game. For commercial use, switch `IMAGERY` in `src/tiles.ts` to the 2016 layer (CC BY 4.0) or license from EOX. |
| Borders | [Natural Earth](https://www.naturalearthdata.com) 1:50m admin-0 | Public domain. Drawn as internationally recognised borders: Crimea is moved back to Ukraine and the Golan Heights to Syria; who actually holds them is shown by the control layer. |
| Control areas, Ukraine | [DeepStateMap.Live](https://deepstatemap.live), snapshot of 30 Sep 2026 | Occupied and grey-zone layers only. |
| Breakaway and administered areas | Natural Earth 1:50m breakaway & disputed areas | Abkhazia, South Ossetia, Transnistria, Golan Heights, Western Sahara. |
| Control areas, Sudan | News reports, Sept–Oct 2026 (see `data-overrides/control-2026-10.json`) | State level only. |
| Active conflicts | Wikipedia "List of ongoing armed conflicts", revision of 29 Sep 2026 | Figures there are cited to ACLED and UCDP. |
| GDP, growth, inflation, unemployment, debt, deficits, population | IMF World Economic Outlook, October 2026 (DataMapper API) | 2026 values; 2027 projections guide the trend. |
| Government revenue and spending | IMF Fiscal Monitor; interest from IMF Public Finances in Modern History | |
| Military spending | [SIPRI Military Expenditure Database](https://www.sipri.org/databases/milex) 1949–2025 (v1.2) | 2025 values. |
| Active, reserve and paramilitary personnel | IISS *The Military Balance* 2024/2025, as tabulated on Wikipedia | Edition year shown per country. |
| Leaders, government type, capital, currency, flag | Wikidata, filtered to office holders on 1 Oct 2026 | Changes in 2025–26 checked by hand against news reports: `data-overrides/leaders-2026-10.json`. |
| Area, life expectancy, urbanisation, internet use, trade | World Bank World Development Indicators | Most recent year available. |

Values the game invents (approval, stability, readiness, equipment value, military power, and the split
of spending between categories) are labelled **game model** in the interface.

## Develop

```bash
npm install
npm run dev
```

Open the address Vite prints. `npm run build` writes the site to `dist/`.

## Data pipeline

The files in `public/data/` and `public/flags/` are generated and committed, so the site builds without
network access. To rebuild them:

```bash
npm run data:geo
```

```bash
NODE_USE_ENV_PROXY=1 npm run data:stats
```

```bash
NODE_USE_ENV_PROXY=1 npm run data:leaders
```

```bash
NODE_USE_ENV_PROXY=1 NODE_PATH=$(npm root -g) npm run data:merge
```

```bash
NODE_USE_ENV_PROXY=1 npm run data:conflicts
```

Run `NODE_USE_ENV_PROXY=1 npm run data:control` before `data:geo`: the control areas are built into the globe geometry.

(`NODE_USE_ENV_PROXY` is only needed behind an HTTPS proxy; `NODE_PATH` points at a global Playwright
install, used to turn the Wikimedia flag SVGs into PNGs.) Downloads are cached in `.cache/`.

## Deploy

`.github/workflows/deploy.yml` builds and publishes to GitHub Pages on every push to `main`.
One-time setup: repository **Settings → Pages → Build and deployment → Source: GitHub Actions**.

See [docs/ROADMAP.md](docs/ROADMAP.md) for where the game is heading.
