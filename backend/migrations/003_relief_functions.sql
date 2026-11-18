-- GeoMatch: rules used by matching, priority and coverage-gap queries.
-- Kept in SQL so the API, map and analytics all use exactly the same rules.
--
-- Rollback (by hand):
--   DROP TABLE IF EXISTS request_updates;
--   DROP FUNCTION IF EXISTS relief_priority(smallint, integer, text[], text, timestamptz);
--   DROP FUNCTION IF EXISTS relief_priority_breakdown(smallint, integer, text[], text, timestamptz);
--   DROP FUNCTION IF EXISTS needed_resources(text, text);

-- ============================================
-- needed_resources: which resource types can serve a need
-- (a volunteer must hold at least one of them)
-- ============================================
CREATE OR REPLACE FUNCTION needed_resources(need text, flood_risk text)
RETURNS text[]
LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE need
        -- in a flood zone only a boat gets through; elsewhere a vehicle can do it
        WHEN 'rescue'  THEN CASE WHEN flood_risk IN ('high', 'medium')
                                 THEN ARRAY['boat']
                                 ELSE ARRAY['boat', 'vehicle'] END
        WHEN 'medical' THEN ARRAY['medical_kit']
        WHEN 'food'    THEN ARRAY['food_packets']
        WHEN 'water'   THEN ARRAY['drinking_water']
        WHEN 'shelter' THEN ARRAY['vehicle', 'boat']
        ELSE                ARRAY['boat', 'vehicle', 'food_packets', 'drinking_water', 'medical_kit']
    END
$$;

-- ============================================
-- relief_priority_breakdown: priority score 0-100 with each part shown
--   urgency        up to 40   (AI urgency 1-5)
--   people         up to 15   (log scale, 50+ people = max; unknown = 3)
--   special needs  up to 20   (pregnant 10, infant 8, disabled 8, elderly 6, medical 6, children 5)
--   flood risk     up to 15   (high 15, medium 9, low 4)
--   waiting time   up to 10   (+1 per 10 minutes waiting)
-- ============================================
CREATE OR REPLACE FUNCTION relief_priority_breakdown(
    urgency smallint, people integer, special_needs text[], flood_risk text, created_at timestamptz
)
RETURNS jsonb
LANGUAGE sql STABLE AS $$
    WITH parts AS (
        SELECT
            COALESCE(urgency, 3) / 5.0 * 40 AS p_urgency,
            CASE WHEN people IS NULL THEN 3
                 ELSE 15 * ln(1 + LEAST(people, 50)) / ln(51) END AS p_people,
            LEAST(20, COALESCE((
                SELECT SUM(CASE s WHEN 'pregnant' THEN 10 WHEN 'infant' THEN 8 WHEN 'disabled' THEN 8
                                  WHEN 'elderly' THEN 6 WHEN 'medical_condition' THEN 6 WHEN 'children' THEN 5
                                  ELSE 0 END)
                FROM unnest(COALESCE(special_needs, '{}')) AS s
            ), 0)) AS p_special,
            CASE flood_risk WHEN 'high' THEN 15 WHEN 'medium' THEN 9 WHEN 'low' THEN 4 ELSE 0 END AS p_flood,
            LEAST(10, GREATEST(0, EXTRACT(EPOCH FROM (NOW() - COALESCE(created_at, NOW()))) / 600.0)) AS p_wait
    )
    SELECT jsonb_build_object(
        'urgency',       ROUND(p_urgency::numeric, 1),
        'people',        ROUND(p_people::numeric, 1),
        'special_needs', ROUND(p_special::numeric, 1),
        'flood_risk',    ROUND(p_flood::numeric, 1),
        'waiting',       ROUND(p_wait::numeric, 1),
        'total',         ROUND(LEAST(100, p_urgency + p_people + p_special + p_flood + p_wait)::numeric, 2)
    )
    FROM parts
$$;

CREATE OR REPLACE FUNCTION relief_priority(
    urgency smallint, people integer, special_needs text[], flood_risk text, created_at timestamptz
)
RETURNS numeric
LANGUAGE sql STABLE AS $$
    SELECT (relief_priority_breakdown(urgency, people, special_needs, flood_risk, created_at) ->> 'total')::numeric
$$;

-- ============================================
-- request_updates: status messages such as "they have been rescued".
-- Matched to a request but never closes it automatically: a coordinator confirms.
-- ============================================
CREATE TABLE request_updates (
    id SERIAL PRIMARY KEY,
    raw_message TEXT NOT NULL,
    request_id INTEGER REFERENCES help_requests(id) ON DELETE SET NULL,   -- best match, may be NULL
    match_reason TEXT,
    is_confirmed BOOLEAN NOT NULL DEFAULT false,
    is_sample BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX idx_request_updates_request ON request_updates (request_id);

-- duplicates and AI notes need somewhere to live on the request
ALTER TABLE help_requests
    ADD COLUMN people_is_estimate BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN summary TEXT,                 -- short English summary from the parser
    ADD COLUMN location_note TEXT,           -- e.g. "approximate: area centre, about 1-2 km"
    ADD COLUMN duplicate_reason TEXT,        -- why it was merged
    ADD COLUMN merged_count INTEGER NOT NULL DEFAULT 0;  -- how many duplicates were merged into this one
