-- Build flood_zones from the real 2015 flooded streets.
--
-- Method (all inside PostGIS):
--   1. Project streets to UTM zone 44N (EPSG:32644, metres) so lengths and grid sizes are accurate.
--   2. Cover the area with a hexagon grid (500 m edge, about 0.65 km² per cell).
--   3. For each cell, measure how many metres of flooded street fall inside it.
--   4. Keep cells with at least 300 m of flooded street.
--   5. Risk level by rank of flooded length: top 30% = high, next 35% = medium, rest = low.
--   6. Name each cell after the nearest Chennai area (needs chennai_areas loaded first).
--
-- Why a grid and not clustering: flooded streets touch at junctions, so clustering tends to
-- chain them into one city-sized zone. A grid keeps zones small and comparable.

DELETE FROM flood_zones;

WITH streets AS (
    SELECT ST_Transform(geom::geometry, 32644) AS g
    FROM flooded_streets_2015
),
bounds AS (
    SELECT ST_SetSRID(ST_Extent(g)::geometry, 32644) AS b FROM streets
),
grid AS (
    SELECT h.i, h.j, h.geom AS cell
    FROM bounds, ST_HexagonGrid(500, bounds.b) AS h
),
cells AS (
    SELECT grid.i, grid.j, grid.cell,
           COUNT(*) AS street_count,
           SUM(ST_Length(ST_Intersection(s.g, grid.cell))) AS flooded_m
    FROM grid
    JOIN streets s ON ST_Intersects(s.g, grid.cell)
    GROUP BY grid.i, grid.j, grid.cell
    HAVING SUM(ST_Length(ST_Intersection(s.g, grid.cell))) >= 300
),
ranked AS (
    SELECT cells.*, PERCENT_RANK() OVER (ORDER BY flooded_m) AS pr
    FROM cells
)
INSERT INTO flood_zones (name, risk_level, flooded_street_count, flooded_length_m, boundary, source)
SELECT
    COALESCE(a.name, 'Unnamed') AS name,
    CASE WHEN r.pr >= 0.70 THEN 'high'
         WHEN r.pr >= 0.35 THEN 'medium'
         ELSE 'low' END AS risk_level,
    r.street_count,
    ROUND(r.flooded_m::numeric, 1),
    ST_Multi(ST_Transform(r.cell, 4326))::geography,
    'Derived from crowd-sourced flooded streets of 2 Dec 2015 (github.com/sreejithr/chennai-floods, MIT; '
      || 'street geometry (c) OpenStreetMap contributors, ODbL). 500 m hexagon grid.'
FROM ranked r
LEFT JOIN LATERAL (
    SELECT ca.name
    FROM chennai_areas ca
    ORDER BY ca.location <-> ST_Transform(ST_Centroid(r.cell), 4326)::geography
    LIMIT 1
) a ON true;
