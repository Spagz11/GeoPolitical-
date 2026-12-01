# Roadmap

The goal is a detailed, in-depth simulation of the real world. Version 0.1 is the foundation: the
globe, the data pipeline and a monthly national model. Each milestone below adds a system, always
seeded from real, sourced data, with modelled values labelled as such.

## 0.2 — Who controls what (done)
- Satellite imagery globe.
- Control on 1 Oct 2026: Ukraine (DeepStateMap), breakaway and administered areas, Sudan by state.
- 48 active conflicts with tiers and death tolls; starting-situation briefing.
- Still to add: Gaza's yellow line, Israel's zone in southern Syria, Myanmar and the Sahel (needs sub-national control data); conflict belligerents (not just locations); effects of war on the simulation (front lines moving, occupation, refugees, blockades such as Hormuz on trade and oil prices).

## 0.3 — Real budgets and economies (done)
- Real tax rates and tax structure; health, education and defence spending from data.
- Bilateral trade (UN Comtrade 2025), sanctions in force, player tariffs and sanctions.
- Credit ratings (S&P/Fitch/Moody's), central bank rates with a Taylor-rule central bank, ECB for the euro area.
- Energy balances and an oil price that starts at the real level with Hormuz closed.
- Still to add: social protection and infrastructure spending from COFOG/ILO data (currently estimates); exchange rates and currency crises; per-partner tariffs and retaliation by AI governments; a default and IMF-programme path; gas and LNG prices; the IMF's own oil-price assumption.

## 0.4 — Diplomacy (done)
- 24 alliances and blocs with real membership on 1 Oct 2026, bilateral defence treaties.
- Relations between every pair of countries from UN voting (2025), membership, sanctions, hostilities, trade.
- Actions: state visits, aid, trade deals, condemnation, sanctions, cutting/restoring relations, joining/leaving organisations.
- AI reactions: tariff retaliation, counter-sanctions, allies taking sides, trade-deal proposals.
- Still to add: AI governments pursuing their own goals with each other (alliances shifting without the player), recognition of states (Taiwan, Kosovo, Palestine), UN votes and Security Council vetoes, embassies and summits as events, per-partner tariffs set by the player.

## 0.5 — Armed forces in depth
- Equipment by type (tanks, artillery, combat aircraft, ships, submarines, air defence, drones) from the IISS Military Balance and SIPRI arms transfers.
- Nuclear arsenals (FAS / SIPRI Yearbook).
- Bases at home and abroad; deployments; arms sales.
- War: mobilisation, fronts along real terrain, supply, casualties, occupation, peace deals.

## 0.6 — Domestic politics
- Real parties, parliament seat counts and scheduled election dates.
- Elections, coalitions, leadership challenges, protests, coups.
- Leader traits and term limits; succession.

## 0.7 — Regions
- First-level regions (states, provinces) from Natural Earth admin-1, with population and output, so wars, unrest and secession happen region by region.

## Later — Eras
- Additional start dates (for example 1914, 1939, 1962, 1991, 2001), each with period borders, leaders and economies from historical datasets (CShapes 2.0, Maddison Project, Correlates of War).

## Platform
- Offline play (service worker), cloud saves across devices, and optionally an App Store build with Capacitor.
