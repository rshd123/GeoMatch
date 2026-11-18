const express = require('express');
const { query } = require('../config/database');
const { requireManager, requireRole } = require('../middleware/auth');

const router = express.Router();

// GET /drivers - list all drivers with live locations (managers only)
router.get('/', requireManager, async (req, res) => {
  try {
    const result = await query(
      `SELECT
         dp.user_id,
         u.full_name,
         u.email,
         u.phone,
         dp.vehicle_type,
         dp.vehicle_plate,
         dp.vehicle_color,
         dp.is_available,
         dp.rating,
         dp.total_trips,
         ST_Y(dp.current_location::geometry) AS lat,
         ST_X(dp.current_location::geometry) AS lng
       FROM driver_profiles dp
       JOIN users u ON u.id = dp.user_id
       WHERE dp.current_location IS NOT NULL
       ORDER BY u.full_name`
    );

    res.json({ drivers: result.rows });
  } catch (err) {
    console.error('GET /drivers error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Driver endpoints act on the logged-in driver's own profile only.
// (The old x-driver-id header fallback is removed: it let anyone act as any driver.)
const requireDriver = requireRole('driver');
const getDriverId = (req) => req.user?.id;

// POST /drivers/profile - create or update driver profile
router.post('/profile', requireDriver, async (req, res) => {
  try {
    const driverId = getDriverId(req);
    if (!driverId) return res.status(401).json({ error: 'Unauthorized' });

    const { license_number, vehicle_type, vehicle_plate, vehicle_color } = req.body;

    const result = await query(
      `INSERT INTO driver_profiles (user_id, license_number, vehicle_type, vehicle_plate, vehicle_color)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (user_id) DO UPDATE SET
         license_number = EXCLUDED.license_number,
         vehicle_type = EXCLUDED.vehicle_type,
         vehicle_plate = EXCLUDED.vehicle_plate,
         vehicle_color = EXCLUDED.vehicle_color,
         updated_at = NOW()
       RETURNING *`,
      [driverId, license_number, vehicle_type, vehicle_plate, vehicle_color]
    );

    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('POST /drivers/profile error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /drivers/profile - get authenticated driver's profile
router.get('/profile', requireDriver, async (req, res) => {
  try {
    const driverId = getDriverId(req);
    if (!driverId) return res.status(401).json({ error: 'Unauthorized' });

    const result = await query(
      `SELECT dp.*, u.email, u.full_name, u.phone
       FROM driver_profiles dp
       JOIN users u ON u.id = dp.user_id
       WHERE dp.user_id = $1`,
      [driverId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Driver profile not found' });
    }

    res.json(result.rows[0]);
  } catch (err) {
    console.error('GET /drivers/profile error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// PUT /drivers/availability - toggle availability
router.put('/availability', requireDriver, async (req, res) => {
  try {
    const driverId = getDriverId(req);
    if (!driverId) return res.status(401).json({ error: 'Unauthorized' });

    const { is_available } = req.body;
    if (typeof is_available !== 'boolean') {
      return res.status(400).json({ error: 'is_available must be boolean' });
    }

    const result = await query(
      `UPDATE driver_profiles SET is_available = $1, updated_at = NOW() WHERE user_id = $2 RETURNING *`,
      [is_available, driverId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Driver profile not found' });
    }

    res.json(result.rows[0]);
  } catch (err) {
    console.error('PUT /drivers/availability error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// PUT /drivers/location - update current GPS location (PostGIS point)
router.put('/location', requireDriver, async (req, res) => {
  try {
    const driverId = getDriverId(req);
    if (!driverId) return res.status(401).json({ error: 'Unauthorized' });

    const { latitude, longitude, heading, speed_kmh } = req.body;
    if (typeof latitude !== 'number' || typeof longitude !== 'number') {
      return res.status(400).json({ error: 'latitude and longitude are required numbers' });
    }

    // Update current_location in driver_profiles
    const updateResult = await query(
      `UPDATE driver_profiles
       SET current_location = ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography,
           updated_at = NOW()
       WHERE user_id = $3
       RETURNING user_id, current_location`,
      [longitude, latitude, driverId]
    );

    if (updateResult.rows.length === 0) {
      return res.status(404).json({ error: 'Driver profile not found' });
    }

    // Insert into driver_locations history
    await query(
      `INSERT INTO driver_locations (driver_id, location, heading, speed_kmh)
       VALUES ($1, ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography, $4, $5)`,
      [driverId, longitude, latitude, heading ?? null, speed_kmh ?? null]
    );

    res.json({
      message: 'Location updated',
      location: updateResult.rows[0].current_location
    });
  } catch (err) {
    console.error('PUT /drivers/location error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /drivers/nearby - find nearby available drivers within radius (admin)
router.get('/nearby', requireManager, async (req, res) => {
  try {
    const lat = parseFloat(req.query.lat);
    const lng = parseFloat(req.query.lng);
    const radius = parseInt(req.query.radius) || 3000; // meters
    const limit = parseInt(req.query.limit) || 20;

    if (isNaN(lat) || isNaN(lng)) {
      return res.status(400).json({ error: 'lat and lng query params required' });
    }

    const result = await query(
      `SELECT
         dp.user_id,
         u.full_name,
         u.phone,
         dp.vehicle_type,
         dp.vehicle_plate,
         dp.vehicle_color,
         dp.rating,
         ST_AsGeoJSON(dp.current_location)::json AS geometry,
         ST_Distance(dp.current_location,
           ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography) AS distance_m
       FROM driver_profiles dp
       JOIN users u ON u.id = dp.user_id
       WHERE dp.is_available = true
         AND dp.current_location IS NOT NULL
         AND ST_DWithin(dp.current_location,
           ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography, $3)
       ORDER BY distance_m
       LIMIT $4`,
      [lng, lat, radius, limit]
    );

    const features = result.rows.map(row => ({
      type: 'Feature',
      geometry: row.geometry,
      properties: {
        driver_id: row.user_id,
        name: row.full_name,
        phone: row.phone,
        vehicle_type: row.vehicle_type,
        vehicle_plate: row.vehicle_plate,
        vehicle_color: row.vehicle_color,
        rating: row.rating,
        distance_m: Math.round(row.distance_m)
      }
    }));

    res.json({ type: 'FeatureCollection', features });
  } catch (err) {
    console.error('GET /drivers/nearby error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;