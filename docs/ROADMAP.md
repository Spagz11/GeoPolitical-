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
- AI governments pursuing their own goals and UN Security Council votes and vetoes were added in 0.5.
- Still to add: recognition of states (Taiwan, Kosovo, Palestine), General Assembly votes, embassies and summits as events, per-partner tariffs set by the player.

## 0.5 — Armed forces in depth (done)
- Equipment by type (tanks, armoured vehicles, artillery, aircraft, helicopters, ships, submarines) from the IISS Military Balance as tabulated on Wikipedia; nuclear warheads from the SIPRI Yearbook 2026.
- Wars fought province by province (Natural Earth admin-1) from the real front on 1 Oct 2026: moving fronts, casualties, war-weariness, alliances joining in defence, peace on current lines, truces.
- AI governments with their own goals: arming when threatened, mobilising, budget repair, trade deals, sanctions, wars against weaker hostile neighbours, peace when exhausted, BRICS expansion, scheduled real changes.
- UN Security Council: real members and terms, rotating presidency, drafts, votes and P5 vetoes, yearly elections.
- Still to add: bases and deployments abroad, arms sales (SIPRI transfers), supply and terrain, naval blockades, nuclear use and deterrence, General Assembly votes.

## 0.6 — Domestic politics (done)
- Lower house of every country with seats by party (158 countries), governing parties, last and next election, voting system; party colours, left–right alignment and leaders from Wikidata.
- Scheduled national elections from the 2026–2027 electoral calendars; regime type from the EIU Democracy Index 2025.
- Elections driven by approval (vote swings, winner's bonus under first-past-the-post, mid-term losses), coalition building, term limits, leadership challenges, protests, snap elections and coups.
- Territorial claims: stake public claims on other countries' provinces from the globe; claims hurt relations, steer war goals and decide what a peace settlement keeps. AI countries claim land before attacking.
- Still to add: upper houses and indirect presidential elections, named candidates, policy platforms that change what a new government does, referendums, real opinion polls as the starting approval.

## 0.7 — Regions (done)
- Population of 4,580 first-level regions (Wikidata, 3,851 with a value) and their share of national output (Wikipedia regional GDP tables for 15 large economies, Wikidata for China, Canada and others; population share elsewhere, marked as an estimate).
- Annexation and secession carry a region's people and output with it; occupied and annexed regions resist.
- 24 real self-determination movements (Scotland, Catalonia, Quebec, Kurdistan Region, Bougainville, Balochistan, Tigray…) with their status and past referendums.
- Regional unrest, investment, autonomy and crackdowns; independence referendums in democracies, declarations of independence where the state is weak; uprisings in annexed land.
- Map modes for wealth and unrest by region; a card for every region.
- Decisions are explained, not rolled: joining organisations follows their accession rules (eligibility, democracy, members' vetoes, ratification time), trade deals follow willingness and real trade agreements in force (customs unions negotiate as one), peace follows war-weariness.
- Breakaway states become full countries run by the game: their regions' people and output, a share of the parent's debt and forces, their own government and elections, and recognition by other countries (you can recognise them too).
- Still to add: regional elections, regional GDP for more countries (OECD, Eurostat), refugees and migration between regions.

## 0.8 — Tension, events and Claude (done)
- Deterministic tension between countries from real grievances (claims, hostility, relations) with clashes and wars; flashpoints list.
- Real territorial disputes of 1 Oct 2026 as standing claims; losers of wars keep claiming lost land.
- Events tab: typed commands become checked operations (war, peace, secession, transfers, claims, coups, leaders, memberships, shocks); read by the game, by Claude in the artifact version, or by pasting a prompt into the Claude app.

## 0.9 — Wars and internal conflict (done)
- Starting stability from World Bank WGI political stability (2024); insurgencies seeded from real ongoing conflicts.
- Civil wars: insurgency plus a shock (coup, lost war, collapse, mass protests) splits off a rebel state that fights the government; rebels can win, lose or freeze the war.
- Border wars (short limited clashes), war goals (attackers settle once they hold their claims), stalemate and post-war weariness, nuclear pairs limited to border wars.
- Relations: at war at most −85 (border war −60); past wars weigh for 15 years.
- Events tab: local parser handles forms of government (kingdom, empire, theocracy…), renaming, unification/annexation, civil wars, revolutions, insurgency, several commands at once.
- Borders upgraded to Natural Earth 1:10m so they match the imagery.

## Later — Eras
- Additional start dates (for example 1914, 1939, 1962, 1991, 2001), each with period borders, leaders and economies from historical datasets (CShapes 2.0, Maddison Project, Correlates of War).

## Platform
- Offline play (service worker), cloud saves across devices, and optionally an App Store build with Capacitor.
