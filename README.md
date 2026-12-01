# GeoPolitical

A grand strategy simulation of the real world on a 3D globe, starting on **1 October 2026**.
Real borders, real leaders, real economies and real armed forces, with every figure traceable to
its source. Built as a web app that runs on phones (add it to the home screen) and desktops.

## Play

- Live site (after GitHub Pages is switched on, see below): https://spagz11.github.io/GeoPolitical-/
- On iPhone: open the site in Safari → Share → **Add to Home Screen**. It then opens full screen like an app.

## What is in this first version

- 3D globe with Natural Earth 1:50m borders: drag to turn, pinch or scroll to zoom, double-tap to zoom in, tap a country to select it.
- Map modes: political, GDP per person, growth, debt, defence spending, approval.
- Country cards for every country: leaders on 1 Oct 2026, government type, capital, currency, economy, armed forces, land borders.
- Pick any of 193 countries and run time forward (pause, 1, 6 or 20 days per second).
- Budget: set tax level and six spending areas; the model reacts with growth, inflation, unemployment, debt, approval and stability.
- Military: troop targets, readiness, equipment and a comparable power index.
- World rankings and a news feed. Games save automatically in the browser.

## Data sources

| Data | Source | Notes |
|---|---|---|
| Borders | [Natural Earth](https://www.naturalearthdata.com) 1:50m admin-0 | Public domain. Internationally recognised borders; areas of military control are not shown yet. |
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

(`NODE_USE_ENV_PROXY` is only needed behind an HTTPS proxy; `NODE_PATH` points at a global Playwright
install, used to turn the Wikimedia flag SVGs into PNGs.) Downloads are cached in `.cache/`.

## Deploy

`.github/workflows/deploy.yml` builds and publishes to GitHub Pages on every push to `main`.
One-time setup: repository **Settings → Pages → Build and deployment → Source: GitHub Actions**.

See [docs/ROADMAP.md](docs/ROADMAP.md) for where the game is heading.
