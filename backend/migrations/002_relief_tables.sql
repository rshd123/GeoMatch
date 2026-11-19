-- GeoMatch: Disaster Relief Coordination schema
-- Run with: npm run db:migrate
--
-- Rollback note: `npm run db:rollback` only removes this file from schema_migrations.
-- To actually undo the schema, run by hand (in this order):
--   DROP TABLE IF EXISTS assignment_resources, assignments, help_requests, resources,
--     relief_centres, volunteers, flood_zones, flooded_streets_2015, chennai_areas CASCADE;
--
-- All locations are GEOGRAPHY(..., 4326) so distances come back in metres,
-- matching the existing driver_profiles table.

-- ============================================
-- chennai_areas: known localities, used to turn "Velachery" in a message into a point
-- ============================================
CREATE TABLE chennai_areas (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) UNIQUE NOT NULL,
    tamil_name VARCHAR(100),
    aliases TEXT[] NOT NULL DEFAULT '{}',          -- other spellings, lower-case
    location GEOGRAPHY(POINT, 4326) NOT NULL,
    source VARCHAR(100) NOT NULL DEFAULT 'OpenStreetMap Nominatim'
);

-- ============================================
-- flooded_streets_2015: real crowd-sourced flooded streets, 2 Dec 2015
-- (raw input used to build flood_zones)
-- ============================================
CREATE TABLE flooded_streets_2015 (
    id SERIAL PRIMARY KEY,
    osm_id BIGINT,
    street_type VARCHAR(50),
    geom GEOGRAPHY(MULTILINESTRING, 4326) NOT NULL
);

-- ============================================
-- flood_zones: polygons with a risk level, generated from flooded_streets_2015
-- ============================================
CREATE TABLE flood_zones (
    id SERIAL PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    risk_level VARCHAR(10) NOT NULL CHECK (risk_level IN ('high', 'medium', 'low')),
    flooded_street_count INTEGER NOT NULL DEFAULT 0 CHECK (flooded_street_count >= 0),
    flooded_length_m NUMERIC(10, 1) NOT NULL DEFAULT 0 CHECK (flooded_length_m >= 0),  -- metres of flooded street inside the zone
    boundary GEOGRAPHY(MULTIPOLYGON, 4326) NOT NULL,
    source TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================
-- volunteers: people / teams who can respond
-- ============================================
CREATE TABLE volunteers (
    id SERIAL PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    phone VARCHAR(30),
    team_type VARCHAR(20) NOT NULL DEFAULT 'individual'
        CHECK (team_type IN ('individual', 'ngo', 'govt', 'community')),
    location GEOGRAPHY(POINT, 4326) NOT NULL,
    is_available BOOLEAN NOT NULL DEFAULT true,
    max_people INTEGER NOT NULL DEFAULT 4 CHECK (max_people > 0),  -- people they can move in one trip
    is_sample BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================
-- relief_centres: camps / depots that hold stock
-- ============================================
CREATE TABLE relief_centres (
    id SERIAL PRIMARY KEY,
    name VARCHAR(150) NOT NULL,
    location GEOGRAPHY(POINT, 4326) NOT NULL,
    capacity_people INTEGER CHECK (capacity_people >= 0),
    is_sample BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================
-- resources: stock held by a volunteer OR a relief centre (resource availability tracking)
-- available = quantity_total - quantity_reserved
-- ============================================
CREATE TABLE resources (
    id SERIAL PRIMARY KEY,
    resource_type VARCHAR(20) NOT NULL
        CHECK (resource_type IN ('boat', 'food_packets', 'drinking_water', 'medical_kit', 'vehicle')),
    quantity_total INTEGER NOT NULL CHECK (quantity_total >= 0),
    quantity_reserved INTEGER NOT NULL DEFAULT 0 CHECK (quantity_reserved >= 0),
    volunteer_id INTEGER REFERENCES volunteers(id) ON DELETE CASCADE,
    centre_id INTEGER REFERENCES relief_centres(id) ON DELETE CASCADE,
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    CHECK (quantity_reserved <= quantity_total),
    CHECK ((volunteer_id IS NULL) <> (centre_id IS NULL))   -- exactly one holder
);

-- ============================================
-- help_requests: one row per incoming message (after AI parsing)
-- ============================================
CREATE TABLE help_requests (
    id SERIAL PRIMARY KEY,
    raw_message TEXT NOT NULL,
    language VARCHAR(10) CHECK (language IN ('ta', 'en', 'mixed')),
    contact_phone VARCHAR(30),                       -- kept out of AI calls
    address_text TEXT,                               -- street / landmark the AI pulled out
    area_id INTEGER REFERENCES chennai_areas(id),
    location GEOGRAPHY(POINT, 4326),                 -- NULL until located
    location_precision VARCHAR(10) NOT NULL DEFAULT 'unknown'
        CHECK (location_precision IN ('exact', 'street', 'area', 'unknown')),
    need_type VARCHAR(20)
        CHECK (need_type IN ('rescue', 'food', 'water', 'medical', 'shelter', 'other')),
    people_count INTEGER CHECK (people_count > 0),
    special_needs TEXT[] NOT NULL DEFAULT '{}',      -- pregnant, elderly, infant, children, disabled, medical_condition
    urgency SMALLINT CHECK (urgency BETWEEN 1 AND 5),
    flood_risk VARCHAR(10) CHECK (flood_risk IN ('high', 'medium', 'low', 'none')),
    priority_score NUMERIC(6, 2),
    status VARCHAR(20) NOT NULL DEFAULT 'new'
        CHECK (status IN ('new', 'assigned', 'done', 'duplicate', 'cancelled')),
    duplicate_of INTEGER REFERENCES help_requests(id),
    parsed_by VARCHAR(20) CHECK (parsed_by IN ('llm', 'keyword_fallback', 'manual')),
    is_sample BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    CHECK (status <> 'duplicate' OR duplicate_of IS NOT NULL),
    CHECK (duplicate_of IS NULL OR duplicate_of <> id)
);

-- ============================================
-- assignments: which volunteer is handling which request
-- ============================================
CREATE TABLE assignments (
    id SERIAL PRIMARY KEY,
    request_id INTEGER NOT NULL REFERENCES help_requests(id) ON DELETE CASCADE,
    volunteer_id INTEGER NOT NULL REFERENCES volunteers(id),
    distance_m NUMERIC(10, 1) NOT NULL CHECK (distance_m >= 0),
    detour_m NUMERIC(10, 1) CHECK (detour_m >= 0),
    explanation TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'completed', 'cancelled')),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    completed_at TIMESTAMPTZ
);

-- resources reserved for an assignment (released when it completes / is cancelled)
CREATE TABLE assignment_resources (
    assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
    resource_id INTEGER NOT NULL REFERENCES resources(id),
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    PRIMARY KEY (assignment_id, resource_id)
);

-- ============================================
-- Indexes
-- ============================================
-- Spatial (GIST) - every location / shape we query with ST_DWithin / ST_Contains
CREATE INDEX idx_chennai_areas_location   ON chennai_areas        USING GIST (location);
CREATE INDEX idx_flooded_streets_geom     ON flooded_streets_2015 USING GIST (geom);
CREATE INDEX idx_flood_zones_boundary     ON flood_zones          USING GIST (boundary);
CREATE INDEX idx_volunteers_location      ON volunteers           USING GIST (location);
CREATE INDEX idx_relief_centres_location  ON relief_centres       USING GIST (location);
CREATE INDEX idx_help_requests_location   ON help_requests        USING GIST (location);

-- Lookups
CREATE INDEX idx_help_requests_open       ON help_requests (status, priority_score DESC);
CREATE INDEX idx_help_requests_created    ON help_requests (created_at DESC);
CREATE INDEX idx_help_requests_dup        ON help_requests (duplicate_of) WHERE duplicate_of IS NOT NULL;
CREATE INDEX idx_resources_volunteer      ON resources (volunteer_id) WHERE volunteer_id IS NOT NULL;
CREATE INDEX idx_resources_centre         ON resources (centre_id) WHERE centre_id IS NOT NULL;
CREATE INDEX idx_assignments_volunteer    ON assignments (volunteer_id, status);

-- At most one active assignment per request
CREATE UNIQUE INDEX uq_assignments_one_active ON assignments (request_id) WHERE status = 'active';
