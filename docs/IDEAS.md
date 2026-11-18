# GeoMatch — Enhancement Ideas (noted 2026-11-18)

Context: at review 0 the guide said the project is too simple ("like Swiggy/Zomato/Uber/Ola — add something novel").

## Idea A — Flood-aware matching for Chennai (parked, come back to it)

Pitch: *"When Chennai floods, Ola/Uber surge prices or drivers log off. GeoMatch uses real flood-hazard data to dispatch only through safe zones — and AI explains every decision."*

1. Flood-aware matching — skip drivers in high-risk zones when raining, penalise moderate-risk.
2. Live rain detection — Open-Meteo (free, no key) + "simulate heavy rain" demo toggle.
3. Safe pickup suggestion — move pickup out of a hazard zone to the nearest safe point.
4. Tamil/English AI booking assistant — LLM (Groq free tier) extracts pickup/drop → geocode → match. *Not novel by itself (Ola's Kruti did chat booking, reportedly suspended).*
5. AI explanation of each match — "Assigned Ravi; skipped 2 closer drivers in Velachery flood zone."

Data: OpenCity Chennai Flood Hazard Zones (high/mod/low, public domain, KML) + GCC flood hotspots 2015/2020.
PostGIS: ST_Contains, ST_Intersects, ST_DWithin.
vs Google Maps: Maps routes an already-assigned driver; GeoMatch decides *which* driver and *where* to pick up (dispatch, not navigation).
Future work: rain-based demand forecasting; flood-risk Random Forest trained on 2015 flood points.

## Idea B — Features live abroad but not in India

| Feature | Where | India status |
|---|---|---|
| Uber Route Share — fixed-corridor pooled cars, shared stops, ~50% cheaper | 7 US cities (May 2025) | Not in India (Uber Pool discontinued; Uber Shuttle is buses) |
| Via-style microtransit — dynamic pooled rides with "virtual stops" a block or two away | US, Germany (Berlin: 5,000 virtual stops) | None found |
| Rider-side Women Preferences — rider can request a woman driver | US + ~41 countries | Only driver-side option + Moto Women (Bengaluru bikes) |

Already in India (don't pitch as new): Uber for Teens, Wait & Save, Price Lock, Uber Senior/Pet, WAV (Bengaluru), driver-side women-only option.

Best fit: **Corridor pool with virtual stops for Chennai's OMR/GST commute** — corridor = buffered LineString, riders matched with ST_DWithin to the line, ordered with ST_LineLocatePoint, nearby pickups merged into virtual stops with ST_ClusterDBSCAN.

## Idea C — Beyond rides (delivery, logistics, emergency): abroad but not in India

| Feature | Where | India status |
|---|---|---|
| Green / eco delivery slots — slot marked green (and cheaper) when a van is already delivering near you | UK: Ocado, Sainsbury's, Tesco, Morrisons | Not found in search (not checked app-by-app) |
| Commuter crowd-shipping (Roadie) — people already driving that way carry parcels | US (150k drivers) | Only gig-rider crowdsourcing (Shadowfax); traveller model (BECK Friends) is old, current status unknown |
| CPR responder alerts (GoodSAM, PulsePoint) — alert nearest trained volunteer + nearest defibrillator | UK, Australia, NZ, US | Not found |
| Surplus food rescue (Too Good To Go) | Europe, US | Not officially; small clones (Replate, Pick'n'Treat) |

Pick: **Green delivery slots** — for each time slot, ST_Distance to the nearest already-scheduled delivery; < 1 km → green slot + discount; show km and CO2 saved.
| Postman checks on elderly people on their round ("Veiller sur mes parents") | France: La Poste, since 2016, ~50,000 seniors, 300+ visits/day; Japan Post has a similar service | Not found |
| Bike Angels — riders earn points for moving shared bikes from full stations to empty ones | US: Citi Bike NYC (~30% of rebalancing) | Not found for Yulu etc. (not checked directly) |
| DoubleDash — add items from another nearby store to the same order, same rider | US: DoorDash, since 2021 | Not found for Swiggy/Zomato |
| Smart loading zones — delivery vans book curb space in an app before arriving | US: Coord (Aspen, Nashville, Omaha…), 2020–21 | Not found |

Second pick: **Delivery-rider elder check-in** — family books a check-on-my-parent visit; matched to a delivery rider already passing nearby (ST_DWithin to rider's route).

## ★ Final direction (2026-11-18): Detour-aware matching — "use trips already happening"

One engine that ties the abroad ideas together (Roadie, green slots, Route Share, DoubleDash, La Poste check-ins all = give a task to someone already passing by).

- Uber/Swiggy: send an **idle** vehicle from point A to the task (point matching).
- GeoMatch: find a vehicle whose **current route** passes near the task, rank by extra detour (route matching).
- Same engine, three uses: parcel pickup, grocery/food add-on, check on elderly parent.
- PostGIS: route = LineString; ST_DWithin(route, task) to filter; ST_LineLocatePoint to check the task is ahead, not behind; detour ≈ 2 × ST_Distance(route, task).
- Demo: Chennai map, drivers with live routes (OMR, GST, Anna Salai); click to add a task; compare "nearest idle driver" vs "driver already passing" → km saved, CO2 saved, cost saved.
- Links to literature: paper [1] (greedy insertion), paper [9] (crowdsourced last-mile).
- Phase 2: flood-aware layer (Idea A), LLM task entry.
- AI (no training, LLM via Groq free tier): (1) Tamil/English job entry → LLM extracts job type, pickup, drop, urgency; (2) LLM sets matching rules per job (urgent medicine → allow bigger detour, groceries → small); (3) LLM explains each match; (4) elder check-in: rider's short note → LLM writes a report to the family in Tamil/English.
- Extra passenger mid-trip (ride pooling): same engine, job = new rider; extra checks = free seat, first rider opted in, delay for first rider ≤ ~5 min; fare split by shared km (ST_Length of the shared part). India status: Uber Pool stopped 2020 (no revival, only Group Rides with known people); Ola Share relaunched Aug 2024 in Bengaluru only; Rapido auto-pool in Bengaluru; Chennai share-autos are informal (no app). Regulators (Karnataka, Delhi) have pushed back on pooling before.

## Checked 3 options from the team (2026-11-18)
- Blood donor matching — ❌ already exists: Friends2Support (~400k donors), e-RaktKosh (govt), Simply Blood, SAVIOUR, Donor On Call.
- Smart medicine access — ❌ already exists: Apollo store locator (stock at nearby outlets), Jan Aushadhi Sugam (govt), Gomeds, DavaNinja + 1mg/PharmEasy/Apollo delivery.
- ✅ Disaster relief coordination (Chennai floods) — 2015 and 2023 relief was coordinated over WhatsApp/X; no evidence of a dedicated app that matches requests to volunteers or removes duplicates. Fits Idea A data (OpenCity flood hazard zones).
  - AI: read messy Tamil/English WhatsApp messages → structured request (need, people, urgency, location); flag duplicates; explain priority.
  - PostGIS: ST_DWithin (nearest volunteer with the right resource), ST_Contains (inside flood zone), ST_ClusterDBSCAN (hotspots), coverage gaps (areas with requests but no volunteers), duplicate check = same need within ~200 m.
  - Links to the "trips already happening" engine: a boat already heading to Velachery picks up nearby requests on the way.
