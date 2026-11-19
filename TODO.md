# GeoMatch: Disaster Relief Coordination — Build Plan (TODO)

**Project:** connect people needing emergency help with nearby volunteers and available resources (Chennai floods).
**The 5 core features (from the team's Option 2):**
1. Emergency request prioritization → Phase 4
2. Volunteer allocation → Phase 4
3. Resource availability tracking → Phase 1 + 4 (stock of boats, food packets, medical kits)
4. Geographic coverage mapping → Phase 4 + 6 (hotspots and gaps)
5. Duplicate request detection → Phase 4

**Flow:**
**Flow:** help message → AI reads it → duplicates merged → priority from flood zones → nearest right volunteer assigned → AI explains → live map.
Ideas and research: see `docs/IDEAS.md`.

**Status (2026-11-18):** Phases 0–6 done and tested. Messages are English only; frontend is JSX. Phase 7 (optional extras) / Phase 8 (demo, docs, slides) next.

---

## Phase 0: Setup and cleanup (existing code)
- [x] Fix `backend/.env.example`: `DB_PORT=5433` (Docker maps the database to 5433); add `GROQ_API_KEY=`
- [x] Delete the empty `backend/migrations/001_init.sql`
- [x] Move `seed_drivers.sql` out of `migrations/` into `backend/seeds/` (the migration runner currently runs it as a migration)
- [x] Add `backend/seeds/run.js` and an `npm run db:seed` script
- [x] Add `backend/services/` and `backend/seeds/` folders
- [x] Added `npm run db:setup` (migrate + seed)
- [x] Keep the existing drivers route and map working (do not break it)

## Phase 1: Database (PostGIS)
New migration `002_relief_tables.sql`:
- [x] `flood_zones` (name, risk_level high/medium/low, polygon geography)
- [x] `chennai_areas` (area name, centre point; used to find locations from text)
- [x] `volunteers` (name, phone, location, resources array: boat / food / medical / vehicle, capacity, is_available)
- [x] `help_requests` (raw message, language, location, area, need, people_count, special_needs, urgency, priority_score, status new/assigned/done/duplicate, duplicate_of, created_at)
- [x] `resources` (type: boat / food_packets / medical_kit / vehicle, quantity available, quantity reserved, held by volunteer or relief centre, location)
- [x] `assignments` (request, volunteer, resource used, distance_m, detour_m, explanation, created_at)
- [x] GIST spatial indexes on every location and polygon column
- [x] Rollback note in the file header (the runner only removes history, it does not undo schema changes)

## Phase 2: Data (all free, no keys)
- [x] Flood zones: OpenCity blocks automated downloads (Cloudflare), so used **real** crowd-sourced flooded streets of 2 Dec 2015 (github.com/sreejithr/chennai-floods, MIT; 2,256 streets) instead of hand-drawn polygons
  - PostGIS builds 461 zones on a 500 m hexagon grid: 139 high, 161 medium, 161 low
  - ⚠️ Known gap: outer suburbs are under-reported (Mudichur has 9 flooded streets within 3 km vs Velachery 448), so Mudichur shows no risk though it flooded badly. Fix options in the report-back
- [x] `chennai_areas`: 47 areas, real OSM Nominatim coordinates, Tamil names + aliases (Tamil names need checking by a Tamil speaker)
- [x] 13 sample volunteers (1 unavailable), 4 relief centres (Perambur low on stock), 31 stock rows; north Chennai left without volunteers on purpose (coverage gap)
- [x] 26 sample messages (`seeds/data/sample_messages.json`) with expected answers: 4 duplicate groups (rewritten in English only on 2026-11-18), 1 non-request, 1 status update, 1 with no location
- [x] `seeds/data/SOURCES.md`: what is real vs sample, licences, limits

## Phase 3: AI service (Groq, free tier, no training) ✅
- [x] `backend/services/llm.js`: Groq client (built-in fetch, no new packages), 15 s timeout, waits on rate limits, falls back from `gpt-oss-120b` to `gpt-oss-20b` (set in `.env` as `GROQ_MODEL` / `GROQ_FALLBACK_MODEL`)
- [x] `parseMessage()`: message → JSON (area, address, people, need, special needs, urgency, summary), every answer checked by `parserSchema.js`
- [x] `explainAssignment()`: one short English sentence; volunteer name filled in locally, never sent to the AI
- [x] `sameSituation()`: duplicate check; `updateMatches()`: links "they were rescued" updates to a request
- [x] Keyword fallback (`keywordParser.js`) + rule-based duplicate check, so the app works with the AI down
- [x] Phone numbers and emails removed before any AI call (`privacy.js`); phone kept in `contact_phone` for call-back
- [x] Prompts treat messages as untrusted data (ignore instructions inside them)
- [x] English only (team decision, 2026-11-18)

## Phase 4: Matching logic (PostGIS) ✅
- [x] Location from AI area → `chennai_areas` centre point, with a note ("approximate, about 1-2 km"); no area → saved as `unknown`, flagged for call-back
- [x] Flood-zone check: highest risk within 500 m of the area centre (`ST_DWithin` on `flood_zones`)
- [x] Priority score 0-100 as SQL functions (`relief_priority`, `relief_priority_breakdown` in migration 003): urgency 40 + people 15 + special needs 20 + flood risk 15 + waiting time 10
- [x] Duplicate check: `ST_DWithin` 200 m, last 48 h, then AI (or rule) decides; merge keeps the earlier request and the most serious details
- [x] Volunteer matching: free + holds a suitable resource (`needed_resources()`, boats only in flood zones), nearest first, capacity and medical-kit adjustments, search radius widens 3 → 6 → 12 → 25 km
- [x] Resource tracking: assign reserves stock, complete uses up consumables and returns boats/vehicles, cancel releases everything and puts the request back in the queue; low-stock warnings
- [x] Hotspots: `ST_ClusterDBSCAN` (1.5 km) over open requests
- [x] Coverage gaps: open requests with no free suitable volunteer within 3 km, grouped by area
- [x] Assign / complete / cancel / merge each run in one transaction with row locks; AI calls happen outside transactions
- [x] Status updates stored in `request_updates`, matched to a request, never auto-closed (coordinator confirms)

### Phase 3–4 test results (2026-11-18, 26 sample messages, `npm run eval`)
| | With AI | Keyword fallback only |
|---|---|---|
| Request vs not-a-request | 100% | 100% |
| Area | 100% | 100% |
| Need | 100% | 92% |
| People | 100% | 83% |
| Special needs | 92% | 92% |
| Urgency (±1) | 100% | 92% |
| Duplicates found (4 pairs) | 4/4, 0 wrong merges | 4/4, 0 wrong merges |
| Update linked to its request | ✓ | ✓ |
| All 17 matching/stock/coverage checks | ✓ | ✓ |

Unit tests: 12/12 (`npm test`). Reports: `backend/eval/results-ai.json`, `results-keyword.json`.
Notes: with English-only messages the word-overlap rule also catches the duplicates; the AI still does better on need, people and urgency. Requests located only by area share one point, so hotspots group by area.

## Phase 5: API (Express, `/api/...`) ✅
- [x] `POST /requests/parse` (rate-limited to protect the free AI quota, `AI_LIMIT_PER_MIN`, default 20)
- [x] `GET /requests`, `GET /requests/:id` (with merged duplicates + assignment), `GET /requests/:id/candidates`
- [x] `POST /requests/:id/assign`, `PUT /requests/:id/status`, `POST /assignments/:id/complete|cancel`
- [x] `GET /updates`, `POST /updates/:id/confirm` (coordinator confirms "they were rescued")
- [x] `GET /volunteers`, `/relief-centres`, `/resources`, `/flood-zones` (GeoJSON, cached), `/hotspots`, `/gaps`, `/stats`
- [x] `GET /weather`: live Chennai rainfall from Open-Meteo (free, no key, cached 10 min)
- [x] `POST /demo/reset`, `POST /demo/next` ("simulate heavy rain"); reset disabled when `NODE_ENV=production`
- [x] One error format `{ error: { status, message } }`, JSON 404 for unknown `/api` routes, 50 kb body limit
- [x] `docs/ENDPOINTS.md` rewritten to match the real routes
- [x] API integration tests: 6/6 (`npm run test:api`, needs the database, runs without AI, wipes relief data)

## Phase 6: Frontend (React + Leaflet, **JSX, no TypeScript**) ✅
- [x] Switched the frontend to plain JSX (team decision): removed TypeScript, `tsconfig.json`, `tsc` build step
- [x] Map layers: flood-zone hexagons (red/orange/yellow), request pins by priority, volunteer icons by resource (grey when busy), relief centres, hotspot circles, coverage gaps (dashed red outline); layer toggles + legend
- [x] "Incoming help message" box with example messages and a result card (AI vs keyword fallback, duplicate notice)
- [x] Request list sorted by live priority, merged-duplicate / gap / needs-location chips, coverage-gap banner
- [x] Detail panel: message, AI summary, priority breakdown bars, merged duplicates, ranked volunteers with Assign, AI explanation, Complete / Unassign, Mark resolved / Cancel
- [x] Top bar: open, assigned, people waiting, free volunteers, duplicates merged, live rain, AI on/off
- [x] Resources tab (available vs reserved, low stock) and Updates tab (confirm & close)
- [x] "Simulate heavy rain": feeds the 26 sample messages one every 4 s, with a rain effect on the map; "Reset demo"
- [x] Live-drivers map kept as a second tab (`#drivers`)
- [x] Checked in headless Chrome: select → candidates → assign → explanation, resources tab, drivers tab, no console errors; `npm run build` passes
- Known: requests are placed at area centres, so pins in one area are spread out slightly for clicking (display only)

## Phase 7: Extras beyond the 5 core features (optional, only if time allows)
- [ ] One volunteer trip covers several nearby requests (route-based matching, `ST_LineLocatePoint`)
- [ ] Pooled rescue: several families in one boat or vehicle along the same route
- [ ] Routes from OSRM public demo server (non-commercial, max 1 request per second)

## Phase 8: Demo, docs and checks
- [ ] Demo script (3 minutes) and a reset command that restores the sample data
- [ ] Test the full flow: message → pin → duplicate → assign → explanation
- [ ] Update `docs/CONTEXT.md` (it stops mid-sentence) and the README
- [x] `docs/ENDPOINTS.md` (done in Phase 5)
- [ ] Update the slides' abstract, add a research-gap slide (existing systems vs GeoMatch), remove the "avoid ML" sentence
- [ ] Evaluation numbers: matching time, duplicate-merge accuracy on the sample set, average distance vs nearest-volunteer-only

---

## Not building yet (say "future work")
- Real WhatsApp connection (needs the paid, approved Business API)
- Volunteer mobile app with live GPS (volunteers are simulated)
- SMS alerts, rain-forecast-based pre-flood check-ins, flood-risk ML model

## Things I need from you
1. A free Groq key in `backend/.env` as `GROQ_API_KEY=...` (don't paste it in chat)
2. Docker running (`docker compose up`)
3. Your call on the live-drivers map: keep it, or replace it

## Honest notes
- Flood and message data are **sample/synthetic** unless the OpenCity file loads; the slides must say so.
- Disaster-relief apps already exist (Kerala Rescue, CrowdSource Rescue). Our difference is AI message reading, automatic duplicate merging, flood-zone priority and automatic matching.
- Estimated time: Phases 0–6 about 4–5 hours; Phase 7 about 2 more.
