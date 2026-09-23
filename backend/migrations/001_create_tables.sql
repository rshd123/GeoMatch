-- GeoMatch Initial Schema Migration
-- Run: psql -U postgres -d geomatch -f migrations/001_create_tables.sql

-- Enable PostGIS extension (required for geography/geometry types)
CREATE EXTENSION IF NOT EXISTS postgis;

-- ============================================
-- users table: core authentication & roles
-- ============================================
CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email VARCHAR(255) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    full_name VARCHAR(255),
    phone VARCHAR(50),
    role VARCHAR(20) CHECK (role IN ('driver', 'customer', 'admin')) NOT NULL DEFAULT 'customer',
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================
-- driver_profiles: driver-specific data + live location (PostGIS)
-- ============================================
CREATE TABLE driver_profiles (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    license_number VARCHAR(100),
    vehicle_type VARCHAR(50),          -- car, bike, scooter, van
    vehicle_plate VARCHAR(20),         -- license plate
    vehicle_color VARCHAR(30),         -- vehicle color
    current_location GEOGRAPHY(POINT, 4326),
    is_available BOOLEAN DEFAULT false,
    rating DECIMAL(3,2) DEFAULT 5.00,
    total_trips INTEGER DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================
-- service_zones: geofence polygons for service areas
-- ============================================
CREATE TABLE service_zones (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) NOT NULL,
    boundary GEOGRAPHY(POLYGON, 4326) NOT NULL,
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================
-- trips: ride/delivery requests with pickup/dropoff points
-- ============================================
CREATE TABLE trips (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id UUID REFERENCES users(id) ON DELETE SET NULL,
    driver_id UUID REFERENCES users(id) ON DELETE SET NULL,
    pickup_location GEOGRAPHY(POINT, 4326) NOT NULL,
    dropoff_location GEOGRAPHY(POINT, 4326),
    status VARCHAR(30) CHECK (status IN (
        'pending',
        'searching',
        'assigned',
        'driver_en_route',
        'arrived',
        'in_progress',
        'completed',
        'cancelled'
    )) DEFAULT 'pending',
    distance_km DECIMAL(8,2),
    estimated_fare DECIMAL(10,2),
    actual_fare DECIMAL(10,2),
    requested_at TIMESTAMPTZ DEFAULT NOW(),
    assigned_at TIMESTAMPTZ,
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    cancelled_at TIMESTAMPTZ,
    cancellation_reason TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================
-- driver_locations: historical GPS tracking for analytics
-- ============================================
CREATE TABLE driver_locations (
    id BIGSERIAL PRIMARY KEY,
    driver_id UUID REFERENCES users(id) ON DELETE CASCADE,
    location GEOGRAPHY(POINT, 4326) NOT NULL,
    heading DECIMAL(5,2),               -- degrees 0-360
    speed_kmh DECIMAL(6,2),
    recorded_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================
-- Indexes for spatial queries (critical for performance)
-- ============================================
-- Driver current location lookup (ST_DWithin)
CREATE INDEX idx_driver_profiles_location ON driver_profiles USING GIST (current_location);

-- Trip pickup location queries
CREATE INDEX idx_trips_pickup ON trips USING GIST (pickup_location);

-- Driver location history time-series queries
CREATE INDEX idx_driver_locations_driver_time ON driver_locations (driver_id, recorded_at DESC);

-- Service zone boundary containment checks
CREATE INDEX idx_service_zones_boundary ON service_zones USING GIST (boundary);

-- Trip status lookups
CREATE INDEX idx_trips_status ON trips (status);
CREATE INDEX idx_trips_customer ON trips (customer_id);
CREATE INDEX idx_trips_driver ON trips (driver_id);