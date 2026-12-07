# GeoPolitical

A grand strategy simulation of the real world on a 3D globe, starting on **1 October 2026**.
Real borders, real leaders, real economies and real armed forces, with every figure traceable to
its source. Built as a web app that runs on phones (add it to the home screen) and desktops.

## Play

- Live site (after GitHub Pages is switched on, see below): https://spagz11.github.io/GeoPolitical-/
- On iPhone: open the site in Safari → Share → **Add to Home Screen**. It then opens full screen like an app.

## What is in this first version

- 3D globe with Sentinel-2 satellite imagery (10 m per pixel, loaded tile by tile as you zoom) and Natural Earth 1:10m borders: drag to turn, pinch or scroll to zoom, double-tap to zoom in, tap a country or area to select it.
- Who controls what on 1 Oct 2026: Russian-occupied Ukraine and the contested front line, breakaway regions, Israeli-held Golan, Moroccan-administered Western Sahara, and RSF-held and contested states of Sudan — hatched on the map with front lines, and listed on each country with area and source.
- The 48 active armed conflicts on 1 Oct 2026, tiered by deaths, on each country card and in the World tab, plus a sourced briefing on the situation at the start (Iran war and Hormuz, Ukraine, Gaza, Sudan, Venezuela).
- Map modes: satellite (with control areas), conflicts, GDP per person, growth, debt, defence spending, approval.
- Country cards for every country: leaders on 1 Oct 2026, government type, capital, currency, economy, armed forces, land borders.
- Pick any of 193 countries and run time forward (pause, 1, 6 or 20 days per second).
- Economy: set the top income tax, corporate tax, VAT and your average tariff (all starting at the real rates) and six spending areas (health, education and defence start from data). Revenue follows each country's real tax structure. Central banks set their own rates from the real starting rate (one ECB rate for the 21 euro countries); credit ratings start from S&P/Fitch/Moody's and are reviewed every six months; borrowing costs follow both.
- Trade: real 2025 goods trade with every partner (UN Comtrade), sanctions in force on 1 Oct 2026, and buttons to impose or lift sanctions; tariff changes shrink imports and hit partners' exports.
- Diplomacy: 24 alliances and blocs with their membership on 1 Oct 2026 (NATO, EU, BRICS, SCO, CSTO, AU, ASEAN, GCC, G7, G20, OPEC and more, including suspensions), bilateral defence treaties, and a relations score between every pair of countries built from 2025 UN voting, shared membership, sanctions, hostilities and trade. Actions: state visits, aid, trade deals, condemnations, sanctions, cutting or restoring relations, joining or leaving organisations. AI governments retaliate against tariffs and sanctions, allies take sides, and friendly partners propose trade deals.
- Energy and oil: oil and gas production and use per country; Brent starts at its real $102.59 with the Strait of Hormuz closed, and oil exporters and importers gain or lose as the price moves.
- Military: equipment by type, nuclear warheads, troop targets, readiness and a comparable power index.
- War: casualties follow the firepower each side faces (a much stronger army loses far fewer), outmatched countries capitulate, and forces with control of the sea can cross straits to islands. Fronts move province by province from the real lines of 1 Oct 2026 (Ukraine, Iran); declare war, watch casualties and war-weariness, and offer peace on current lines. Allies with defence treaties join in.
- AI governments pursue their own goals with each other: they arm up, mobilise, fix budgets, sign trade deals, sanction rivals, start wars against weaker hostile neighbours and sue for peace.
- Politics tab: each country's parliament (seats by party as a half-circle chart), government and opposition, leaders now, regime type and the next scheduled elections. Elections follow approval; governments can lose, coalitions form, leaders face challenges, protests grow and coups can happen. Call a snap election in your own country.
- Territorial claims: tap **Claim territory** (Military tab or a country card), turn the globe to a country and tap the states or provinces you want, then stake the claim. It damages relations while it stands; in a war your forces push for the claimed provinces, and at peace you keep claimed provinces you hold at least a quarter of.
- Regions: every state or province has a card with its population, output and unrest; map modes show wealth and unrest by region. 24 real self-determination movements (Scotland, Catalonia, Quebec, Kurdistan Region, Bougainville and others) can push for independence referendums or break away; you can invest, grant autonomy or crack down. A region that breaks away becomes a new country the game runs like any other, with its own government, elections and recognition by other countries. Land taken in war carries its people and output with it, and annexed regions resist.
- No dice for diplomatic decisions: before you apply to an organisation or propose a trade deal, the game shows whether it would succeed and why (eligibility, democracy, each member's veto, ratification time; trade agreements already in force; customs unions such as the EU negotiating as one).
- Events tab: type what should happen ("California secedes from the United States", "coup in Venezuela", "Germany demands pre-war borders from Poland") and confirm the changes. Simple commands are read by the game; for anything else, copy a prompt into the Claude app and paste its reply back, or play the claude.ai artifact version, where Claude reads commands directly on your own Claude account. A game code (Copy game code / Load a game code, on the start screen and in the Events tab) carries a game between the two versions.
- Tension and war: countries' tension towards each other builds from hostile relations, real territorial claims and hostility, faster with a military edge or an autocratic government, slower against nuclear powers and alliances; at 75 there are border clashes and at 100 the stronger side attacks. The World tab lists the flashpoints.
- UN Security Council tab: the real council for 2026–27 with Greece presiding in October 2026, drafts on wars, ceasefires and humanitarian aid, votes and vetoes; you can table drafts or ask an ally to.
- World rankings and a news feed. Games save automatically in the browser.

## Data sources

| Data | Source | Notes |
|---|---|---|
| Satellite imagery | [Sentinel-2 cloudless 2025](https://s2maps.eu) by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2025) | CC BY-NC-SA 4.0: fine for this free game. For commercial use, switch `IMAGERY` in `src/tiles.ts` to the 2016 layer (CC BY 4.0) or license from EOX. |
| Borders | [Natural Earth](https://www.naturalearthdata.com) 1:10m admin-0 (simplified with mapshaper, topology kept) | Public domain. Matches the satellite coastlines to within a few hundred metres. Drawn as internationally recognised borders: Crimea is moved back to Ukraine and the Golan Heights to Syria; who actually holds them is shown by the control layer. |
| Control areas, Ukraine | [DeepStateMap.Live](https://deepstatemap.live), snapshot of 30 Sep 2026 | Occupied and grey-zone layers only. |
| Breakaway and administered areas | Natural Earth 1:10m breakaway & disputed areas | Abkhazia, South Ossetia, Transnistria, Golan Heights, Western Sahara. |
| Control areas, Sudan | News reports, Sept–Oct 2026 (see `data-overrides/control-2026-10.json`) | State level only. |
| Active conflicts | Wikipedia "List of ongoing armed conflicts", revision of 29 Sep 2026 | Figures there are cited to ACLED and UCDP. |
| Tax rates (corporate, top income, VAT) | Wikipedia "List of countries by tax rates", revision of 2 Sep 2026 | Corrections in `data-overrides/economy-2026-10.json` (e.g. Ukraine VAT 20%, PwC). |
| Credit ratings | Wikipedia "List of countries by credit rating", revision of 30 Sep 2026 (S&P, Moody's, Fitch) | |
| Central bank rates | Wikipedia "List of countries by central bank interest rates", revision of 30 Sep 2026 | Euro area: 21 members incl. Bulgaria (2026). |
| Health and education spending, tax structure, tariffs | World Bank WDI | Tax structure is central government; used as proportions. |
| Bilateral goods trade | UN Comtrade (public API), 2025 where reported, else 2024/2023; non-reporters from partners' reports | |
| Energy | Our World in Data energy dataset (Energy Institute Statistical Review, EIA) | Latest year per country. |
| Alliance and bloc membership | Wikidata "member of" (P463) valid on 1 Oct 2026, corrected against news (`data-overrides/diplomacy-2026-10.json`) | e.g. Armenia's frozen CSTO role, AU suspensions, Moldova leaving the CIS in 2027. |
| UN General Assembly voting | Bailey, Strezhnev & Voeten ideal points, Harvard Dataverse doi:10.7910/DVN/LEJUQZ (July 2026 release, 2025 session) | |
| Treaties, hostilities, missing diplomatic relations, Russia's "unfriendly countries" list | Checked by hand with sources in `data-overrides/diplomacy-2026-10.json` | |
| Oil price, US tariffs, sanctions | News and official sources, see `data-overrides/trade-2026-10.json` | Brent $102.59 (29 Sep 2026); US effective tariff 11% (Yale Budget Lab); sanctions on Russia, Belarus, Iran, North Korea, Cuba, Venezuela (partly eased). |
| Political stability | World Bank Worldwide Governance Indicators, political stability estimate (GOV_WGI_PV.EST), 2024, via `scripts/fetch-stability.mjs` | Sets each country's starting stability and insurgency risk; later changes are the game model. |
| GDP, growth, inflation, unemployment, debt, deficits, population | IMF World Economic Outlook, October 2026 (DataMapper API) | 2026 values; 2027 projections guide the trend. |
| Government revenue and spending | IMF Fiscal Monitor; interest from IMF Public Finances in Modern History | |
| Military spending | [SIPRI Military Expenditure Database](https://www.sipri.org/databases/milex) 1949–2025 (v1.2) | 2025 values. |
| Active, reserve and paramilitary personnel | IISS *The Military Balance* 2024/2025, as tabulated on Wikipedia | Edition year shown per country. |
| Equipment (tanks, artillery, aircraft, ships…) | IISS *The Military Balance*, as tabulated on Wikipedia "List of countries by level of military equipment" | Rows dated 2020–2024; Russia's tanks corrected in `data-overrides/military-2026-10.json`. |
| Nuclear warheads | SIPRI Yearbook 2026 (France and UK: 2025 edition) | `data-overrides/military-2026-10.json`. |
| UN Security Council members and presidency | UN, Security Council Report, PassBlue (elections of 2024–2026) | Members to 2028; later seats are elected by the game. |
| Provinces for wars | Natural Earth 1:10m admin-1 (public domain) | Starting occupation from the control layer. |
| Parliaments (seats by party, governing parties, election dates, voting system) | Each lower house's English Wikipedia infobox, revision as of 1 Oct 2026 (chamber from Wikidata "legislative body") | Where the infobox needs templates expanded, the rendered page is used (templates at their current version); corrections in `data-overrides/politics-2026-10.json`. |
| Party colours, alignment and leaders | Wikidata (P465, P1387, P488) | Leaders who have died are excluded; Lega corrected by hand. |
| Scheduled national elections | Wikipedia "2026 / 2027 national electoral calendar", revisions as of 1 Oct 2026 | 2028 US and Philippine elections from statutory dates; later elections follow term lengths (game). |
| Regime type | EIU Democracy Index 2025, as tabulated on Wikipedia (revision as of 1 Oct 2026) | |
| Region population | Wikidata "population" (P1082), most recent value per region, via Natural Earth's Wikidata IDs | Scaled to the IMF national total; regions without a value share the rest by area (estimate). |
| Region output | Wikipedia "list of … by GDP" pages (as of 1 Oct 2026) for the US, India, Germany, Japan, China, Turkey, Indonesia, Italy, Canada, Australia, Poland, Thailand, Nigeria, Pakistan, Malaysia; Wikidata regional GDP for others | Elsewhere output is assumed proportional to population (marked as an estimate). |
| Self-determination movements | Checked by hand with sources (`data-overrides/movements-2026-10.json`) | Status on 1 Oct 2026 and past referendums. |
| Trade agreements in force | Checked by hand with a source per agreement (`data-overrides/trade-agreements-2026-10.json`) | 79 agreements; not exhaustive. |
| Territorial claims between states | Checked by hand with sources (`data-overrides/disputes-2026-10.json`) | Essequibo, Kashmir, Arunachal Pradesh, Taiwan, Kosovo, Russia's claimed Ukrainian oblasts. |
| Leaders, government type, capital, currency, flag | Wikidata, filtered to office holders on 1 Oct 2026 | Changes in 2025–26 checked by hand against news reports: `data-overrides/leaders-2026-10.json`. |
| Area, life expectancy, urbanisation, internet use, trade | World Bank World Development Indicators | Most recent year available. |

Values the game invents (approval, stability, readiness, equipment value, military power, borrowing
costs, rating changes, how the economy responds to policy, front movement, casualties, war-weariness, AI decisions, Security Council votes, election results (including the cost of ruling and long-serving leaders standing down), coalitions, protests and coups, regional unrest, referendum results and secession) are labelled **game model** in the
interface; budget categories and tax rates without data are tagged **estimate**.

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

```bash
NODE_USE_ENV_PROXY=1 npm run data:economy
```

```bash
NODE_USE_ENV_PROXY=1 npm run data:trade
```

```bash
NODE_USE_ENV_PROXY=1 npm run data:diplomacy
```

```bash
NODE_USE_ENV_PROXY=1 npm run data:military
```

```bash
NODE_USE_ENV_PROXY=1 npm run data:regions
```

```bash
NODE_USE_ENV_PROXY=1 npm run data:politics
```

```bash
NODE_USE_ENV_PROXY=1 npm run data:region-stats
```

```bash
npm run data:agreements
```

Run `NODE_USE_ENV_PROXY=1 npm run data:control` before `data:geo`: the control areas are built into the globe geometry. `data:trade` makes a few hundred requests to UN Comtrade and takes about 15 minutes the first time (results are cached in `.cache/comtrade/`).

(`NODE_USE_ENV_PROXY` is only needed behind an HTTPS proxy; `NODE_PATH` points at a global Playwright
install, used to turn the Wikimedia flag SVGs into PNGs.) Downloads are cached in `.cache/`.

## Claude artifact version

```bash
npm run build && node scripts/build-artifact.mjs
```

Packs `dist/` into `dist-artifact/` for publishing as a claude.ai artifact with the `sample` capability (binary data as base64 text; satellite imagery is blocked there, so the map falls back to plain colours).

## Deploy

`.github/workflows/deploy.yml` builds and publishes to GitHub Pages on every push to `main`.
One-time setup: repository **Settings → Pages → Build and deployment → Source: GitHub Actions**.

See [docs/ROADMAP.md](docs/ROADMAP.md) for where the game is heading.
