# Seed data: sources and what is real vs sample

| File / table | Real or sample | Source | Licence |
|---|---|---|---|
| `chennai_flooded_streets_2015.geojson` → `flooded_streets_2015` | **Real** (crowd-sourced) | Streets reported flooded on 2 Dec 2015, from [github.com/sreejithr/chennai-floods](https://github.com/sreejithr/chennai-floods) (`data/chennai-dec2.geojson`). Street lines come from OpenStreetMap. | Repo: MIT. Street geometry © OpenStreetMap contributors, [ODbL](https://opendatacommons.org/licenses/odbl/) |
| `flood_zones` | **Derived** from the row above | Built by `../02_build_flood_zones.sql`: 500 m hexagon grid, risk level = rank of flooded street length per cell | Same as above |
| `01_chennai_areas.sql` → `chennai_areas` | **Real** coordinates | OpenStreetMap Nominatim search (Nov 2026). Tamil names and aliases added by hand: **have a Tamil speaker check them** | © OpenStreetMap contributors, ODbL |
| `03_volunteers_resources.sql` → `volunteers`, `relief_centres`, `resources` | **Sample** (made up) | Written by the team. Fake names and phone numbers, `is_sample = true` | n/a |
| `sample_messages.json` | **Sample** (made up) | Written by the team in Tamil, English and mixed. Real street names, made-up people and situations | n/a |

## Cleaning applied to the 2015 file
- Kept only features with `is_flooded = true` (dropped 48 marked not flooded).
- Dropped 46 features outside the Chennai box (lng 79.9–80.4, lat 12.7–13.3): stray points in the original file.
- Kept only `osm_id` and street type; rounded coordinates to 6 decimals (about 0.1 m).
- Result: 2,256 flooded street segments.

## Limits to state in the report
- The flood data is **one day in 2015**. It shows where streets flooded then, not a hydrological model, and newer drains or construction can change things. The newer official OpenCity "Chennai Flood Hazard Zones" map (public domain, updated Nov 2025) could replace it, but its site blocks automated downloads; it can be downloaded by hand from data.opencity.in and loaded the same way.
- Crowd-sourced reports are uneven: areas with more active reporters look more flooded.
- Area points are area **centres**. A request located only by area name is accurate to roughly 1–2 km.

## Attribution line for the app / slides
> Flood data: crowd-sourced Chennai flooded streets, 2 Dec 2015 (sreejithr/chennai-floods). Map data © OpenStreetMap contributors.
