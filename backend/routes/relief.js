// Disaster relief API, mounted at /api.
// Access: flood-zones + weather are public; customers send messages and see their own requests;
// everything else is managers only.
// Errors: throw an Error with .status; index.js turns it into { error: { message, status } }.

const fs = require('fs');
const path = require('path');
const express = require('express');
const { query } = require('../config/database');
const requests = require('../services/requests');
const matching = require('../services/matching');
const analytics = require('../services/analytics');
const { isConfigured, PRIMARY_MODEL } = require('../services/llm');
const { requireManager, requireCustomer } = require('../middleware/auth');
const { logEvent, getTimeline } = require('../services/events');
const rainMode = require('../services/rainMode');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

const httpError = (status, message) => Object.assign(new Error(message), { status });

const idParam = (req, name = 'id') => {
  const id = Number(req.params[name]);
  if (!Number.isInteger(id) || id <= 0) throw httpError(400, `${name} must be a positive integer`);
  return id;
};

// ---------------------------------------------------------------------------
// Simple in-memory rate limit for endpoints that call the AI (protects the free Groq quota)
const AI_LIMIT_PER_MIN = parseInt(process.env.AI_LIMIT_PER_MIN, 10) || 20;
let aiWindow = { start: Date.now(), count: 0 };
const aiRateLimit = (req, res, next) => {
  if (Date.now() - aiWindow.start > 60_000) aiWindow = { start: Date.now(), count: 0 };
  aiWindow.count += 1;
  if (aiWindow.count > AI_LIMIT_PER_MIN) {
    res.set('Retry-After', '60');
    throw httpError(429, `Too many messages: limit is ${AI_LIMIT_PER_MIN} per minute`);
  }
  next();
};

// Per-customer limit on top of the global one, so one person cannot use up the AI quota
const CUSTOMER_LIMIT_PER_MIN = parseInt(process.env.CUSTOMER_LIMIT_PER_MIN, 10) || 5;
const customerWindows = new Map();
const customerRateLimit = (req, res, next) => {
  const now = Date.now();
  const w = customerWindows.get(req.user.id);
  if (!w || now - w.start > 60_000) customerWindows.set(req.user.id, { start: now, count: 1 });
  else if (++w.count > CUSTOMER_LIMIT_PER_MIN) {
    res.set('Retry-After', '60');
    throw httpError(429, `You can send ${CUSTOMER_LIMIT_PER_MIN} messages a minute. Please wait a moment.`);
  }
  if (customerWindows.size > 10_000) customerWindows.clear();
  next();
};

// ---------------------------------------------------------------------------
// Help requests

// Customers send help messages (linked to their account; their profile phone is used for call-back)
router.post('/requests/parse', requireCustomer, customerRateLimit, aiRateLimit, async (req, res) => {
  const { message } = req.body || {};
  if (typeof message !== 'string' || !message.trim()) throw httpError(400, 'message (text) is required');
  // Rain mode off (or older messages still waiting): queue it. Nothing is processed until an admin
  // starts "Simulate heavy rain"; then messages are handled in arrival order.
  const rain = await rainMode.status();
  if (!rain.active || rain.pending > 0) {
    const messageId = await requests.queueMessage(message, { customerId: req.user.id });
    if (rain.active) rainMode.kick();
    return res.status(202).json({ type: 'pending', message_id: messageId, rain_active: rain.active });
  }
  const me = (await query('SELECT phone FROM users WHERE id = $1', [req.user.id])).rows[0];
  const result = await requests.createFromMessage(message, { customerId: req.user.id, contactPhone: me?.phone || null });
  res.status(result.type === 'request' ? 201 : 200).json(result);
});

// Every message a customer sent and what happened to it (requests, duplicates, updates, not-a-request)
const MESSAGE_COLUMNS = `
  m.id, m.raw_message, m.outcome, m.created_at, m.request_id, m.update_id, m.parsed, m.ai_error,
  h.status AS request_status, h.duplicate_of, ca.name AS area, h.need_type, h.people_count,
  COALESCE(o.status, h.status) AS effective_status,
  a.status AS assignment_status, v.name AS volunteer_name,
  ROUND((a.distance_m / 1000)::numeric, 1) AS volunteer_distance_km, a.explanation,
  u.is_confirmed AS update_confirmed`;
const MESSAGE_JOINS = `
  FROM customer_messages m
  LEFT JOIN help_requests h ON h.id = m.request_id
  LEFT JOIN help_requests o ON o.id = h.duplicate_of
  LEFT JOIN chennai_areas ca ON ca.id = COALESCE(o.area_id, h.area_id)
  LEFT JOIN LATERAL (
    SELECT * FROM assignments x WHERE x.request_id = COALESCE(h.duplicate_of, h.id)
    ORDER BY x.created_at DESC LIMIT 1
  ) a ON true
  LEFT JOIN volunteers v ON v.id = a.volunteer_id
  LEFT JOIN request_updates u ON u.id = m.update_id`;

router.get('/my/messages', requireCustomer, async (req, res) => {
  const { rows } = await query(
    `SELECT ${MESSAGE_COLUMNS} ${MESSAGE_JOINS} WHERE m.customer_id = $1 ORDER BY m.created_at DESC LIMIT 100`,
    [req.user.id]
  );
  res.json({ messages: rows });
});

// Riders near a customer: free volunteers + available drivers within 5 km, and the volunteer
// coming to them. Centre = ?lat&lng (browser location, must be in Chennai) or the customer's
// latest located request. No phone numbers or other contact details are returned.
const NEARBY_RADIUS_M = 5000;
const inChennai = (lat, lng) => lat > 12.7 && lat < 13.35 && lng > 79.9 && lng < 80.4;

router.get('/my/nearby', requireCustomer, async (req, res) => {
  const qLat = Number(req.query.lat);
  const qLng = Number(req.query.lng);
  let centre = null;
  let source = null;
  if (req.query.lat !== undefined || req.query.lng !== undefined) {
    if (!Number.isFinite(qLat) || !Number.isFinite(qLng)) throw httpError(400, 'lat and lng must be numbers');
    if (!inChennai(qLat, qLng)) throw httpError(422, 'Your location is outside Chennai: nearby riders are shown for Chennai only');
    centre = { lat: qLat, lng: qLng };
    source = 'your location';
  }

  // the volunteer assigned to this customer's most recent active request (if any)
  const mine = (await query(
    `SELECT COALESCE(h.duplicate_of, h.id) AS request_id, ca.name AS area,
            ST_Y(COALESCE(o.location, h.location)::geometry) AS lat,
            ST_X(COALESCE(o.location, h.location)::geometry) AS lng,
            a.volunteer_id
     FROM help_requests h
     LEFT JOIN help_requests o ON o.id = h.duplicate_of
     LEFT JOIN chennai_areas ca ON ca.id = COALESCE(o.area_id, h.area_id)
     LEFT JOIN assignments a ON a.request_id = COALESCE(h.duplicate_of, h.id) AND a.status = 'active'
     WHERE h.customer_id = $1 AND COALESCE(o.location, h.location) IS NOT NULL
     ORDER BY h.created_at DESC LIMIT 1`,
    [req.user.id]
  )).rows[0];
  if (!centre && mine) {
    centre = { lat: mine.lat, lng: mine.lng };
    source = `your latest request (${mine.area}, area centre)`;
  }
  if (!centre) return res.json({ centre: null, radius_m: NEARBY_RADIUS_M, riders: [] });

  const { rows } = await query(
    `WITH c AS (SELECT ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography AS g)
     SELECT 'volunteer' AS kind, v.id::text AS id, v.name, v.team_type AS vehicle_type,
            COALESCE((SELECT array_agg(DISTINCT r.resource_type) FROM resources r
                      WHERE r.volunteer_id = v.id AND r.quantity_total - r.quantity_reserved > 0), '{}') AS resources,
            COALESCE(v.id = $4::int, false) AS coming_to_you, v.is_available,
            ST_Y(v.location::geometry) AS lat, ST_X(v.location::geometry) AS lng,
            ROUND((ST_Distance(v.location, c.g) / 1000)::numeric, 1) AS distance_km
     FROM volunteers v, c
     WHERE (v.is_available OR v.id = $4::int) AND ST_DWithin(v.location, c.g, $3)
     UNION ALL
     SELECT 'driver', dp.user_id::text, NULL, dp.vehicle_type, '{}', false, dp.is_available,
            ST_Y(dp.current_location::geometry), ST_X(dp.current_location::geometry),
            ROUND((ST_Distance(dp.current_location, c.g) / 1000)::numeric, 1)
     FROM driver_profiles dp, c
     WHERE dp.is_available AND dp.current_location IS NOT NULL AND ST_DWithin(dp.current_location, c.g, $3)
     ORDER BY coming_to_you DESC, distance_km
     LIMIT 40`,
    [centre.lat, centre.lng, NEARBY_RADIUS_M, mine?.volunteer_id ?? null]
  );
  res.json({ centre, source, radius_m: NEARBY_RADIUS_M, riders: rows });
});

// A customer's own requests and what is happening with each (duplicates show the merged request's status)
router.get('/my/requests', requireCustomer, async (req, res) => {
  const { rows } = await query(
    `SELECT h.id, h.raw_message, h.created_at, h.status, h.need_type, h.people_count, h.flood_risk,
            ca.name AS area, h.duplicate_of,
            COALESCE(o.status, h.status) AS effective_status,
            a.status AS assignment_status, v.name AS volunteer_name,
            ROUND((a.distance_m / 1000)::numeric, 1) AS volunteer_distance_km,
            a.created_at AS assigned_at, a.completed_at
     FROM help_requests h
     LEFT JOIN chennai_areas ca ON ca.id = h.area_id
     LEFT JOIN help_requests o ON o.id = h.duplicate_of
     LEFT JOIN LATERAL (
       SELECT * FROM assignments x
       WHERE x.request_id = COALESCE(h.duplicate_of, h.id)
       ORDER BY x.created_at DESC LIMIT 1
     ) a ON true
     LEFT JOIN volunteers v ON v.id = a.volunteer_id
     WHERE h.customer_id = $1
     ORDER BY h.created_at DESC
     LIMIT 50`,
    [req.user.id]
  );
  res.json({ requests: rows });
});

router.get('/requests', requireManager, async (req, res) => {
  const allowed = ['new', 'assigned', 'done', 'duplicate', 'cancelled'];
  const statuses = String(req.query.status || 'new,assigned').split(',').map((s) => s.trim()).filter(Boolean);
  if (!statuses.every((s) => allowed.includes(s))) throw httpError(400, `status must be from: ${allowed.join(', ')}`);
  const limit = Math.min(parseInt(req.query.limit, 10) || 200, 500);
  res.json({ requests: await requests.listRequests({ statuses, limit }) });
});

router.get('/requests/:id', requireManager, async (req, res) => {
  const id = idParam(req);
  const request = await requests.getRequest(id);
  if (!request) throw httpError(404, 'Request not found');
  const [dups, assignment] = await Promise.all([
    query(
      `SELECT id, raw_message, duplicate_reason, created_at FROM help_requests
       WHERE duplicate_of = $1 ORDER BY created_at`,
      [id]
    ),
    query(
      `SELECT a.id, a.status, a.distance_m, a.explanation, a.created_at, a.completed_at,
              v.id AS volunteer_id, v.name AS volunteer_name,
              COALESCE(json_agg(json_build_object('resource_type', r.resource_type, 'quantity', ar.quantity))
                       FILTER (WHERE ar.resource_id IS NOT NULL), '[]') AS reserved
       FROM assignments a
       JOIN volunteers v ON v.id = a.volunteer_id
       LEFT JOIN assignment_resources ar ON ar.assignment_id = a.id
       LEFT JOIN resources r ON r.id = ar.resource_id
       WHERE a.request_id = $1
       GROUP BY a.id, v.id
       ORDER BY a.created_at DESC LIMIT 1`,
      [id]
    ),
  ]);
  // who sent it and which message created it (for the workflow card opened from a map pin)
  const origin = (await query(
    `SELECT m.id AS message_id, u.full_name AS customer_name, u.phone AS customer_phone
     FROM help_requests h
     LEFT JOIN users u ON u.id = h.customer_id
     LEFT JOIN LATERAL (SELECT id FROM customer_messages WHERE request_id = h.id ORDER BY id LIMIT 1) m ON true
     WHERE h.id = $1`,
    [id]
  )).rows[0] || {};
  res.json({ request, duplicates: dups.rows, assignment: assignment.rows[0] || null, ...origin });
});

router.get('/requests/:id/candidates', requireManager, async (req, res) => {
  res.json(await matching.findCandidates(idParam(req), { limit: 5 }));
});

router.post('/requests/:id/assign', requireManager, aiRateLimit, async (req, res) => {
  const volunteerId = req.body?.volunteer_id;
  if (volunteerId !== undefined && !Number.isInteger(Number(volunteerId))) throw httpError(400, 'volunteer_id must be an integer');
  res.status(201).json(await matching.assign(idParam(req), { volunteerId }));
});

router.put('/requests/:id/status', requireManager, async (req, res) => {
  const { status } = req.body || {};
  await requests.updateStatus(idParam(req), status);
  res.json({ request: await requests.getRequest(idParam(req)) });
});

// Every incoming customer message (the admin inbox)
router.get('/messages', requireManager, async (req, res) => {
  const limit = Math.min(parseInt(req.query.limit, 10) || 100, 300);
  const { rows } = await query(
    `SELECT ${MESSAGE_COLUMNS}, cu.full_name AS customer_name, cu.phone AS customer_phone
     ${MESSAGE_JOINS}
     LEFT JOIN users cu ON cu.id = m.customer_id
     ORDER BY m.created_at DESC LIMIT $1`,
    [limit]
  );
  res.json({ messages: rows });
});

// One message and its whole workflow: what the customer sent -> AI -> location -> duplicates -> volunteer -> done
router.get('/messages/:id', requireManager, async (req, res) => {
  const id = idParam(req);
  const { rows } = await query(
    `SELECT ${MESSAGE_COLUMNS}, cu.full_name AS customer_name, cu.phone AS customer_phone,
            u.request_id AS update_request_id, u.match_reason AS update_match_reason
     ${MESSAGE_JOINS}
     LEFT JOIN users cu ON cu.id = m.customer_id
     WHERE m.id = $1`,
    [id]
  );
  const message = rows[0];
  if (!message) throw httpError(404, 'Message not found');
  // the request whose story to show: the one this message created, the one it was merged into,
  // or the one a status update is about
  const requestId = message.duplicate_of || message.request_id || message.update_request_id || null;
  const [timeline, ownTimeline] = await Promise.all([
    requestId ? getTimeline(requestId) : [],
    message.duplicate_of ? getTimeline(message.request_id) : [],
  ]);
  res.json({
    message,
    request: requestId ? await requests.getRequest(requestId) : null,
    timeline,
    duplicate_timeline: ownTimeline, // steps of the duplicate itself before it was merged
  });
});

router.get('/requests/:id/timeline', requireManager, async (req, res) => {
  res.json({ timeline: await getTimeline(idParam(req)) });
});

// ---------------------------------------------------------------------------
// "Simulate heavy rain": start / stop processing customer messages

router.get('/relief/rain', requireAuth, async (req, res) => {
  res.json(await rainMode.status());
});

router.post('/relief/rain', requireManager, async (req, res) => {
  const { active } = req.body || {};
  if (typeof active !== 'boolean') throw httpError(400, 'active must be true or false');
  res.json(await rainMode.setActive(active));
});

// ---------------------------------------------------------------------------
// Assignments

router.post('/assignments/:id/complete', requireManager, async (req, res) => {
  res.json(await matching.closeAssignment(idParam(req), 'completed'));
});

router.post('/assignments/:id/cancel', requireManager, async (req, res) => {
  res.json(await matching.closeAssignment(idParam(req), 'cancelled'));
});

// ---------------------------------------------------------------------------
// Status updates ("they were rescued") waiting for a coordinator

router.get('/updates', requireManager, async (req, res) => {
  const { rows } = await query(
    `SELECT u.id, u.raw_message, u.request_id, u.match_reason, u.is_confirmed, u.created_at,
            h.status AS request_status, ca.name AS area,
            (SELECT m.id FROM customer_messages m WHERE m.update_id = u.id LIMIT 1) AS message_id
     FROM request_updates u
     LEFT JOIN help_requests h ON h.id = u.request_id
     LEFT JOIN chennai_areas ca ON ca.id = h.area_id
     ORDER BY u.is_confirmed, u.created_at DESC LIMIT 50`
  );
  res.json({ updates: rows });
});

// Confirming an update closes its request (through the assignment if one is active)
router.post('/updates/:id/confirm', requireManager, async (req, res) => {
  const id = idParam(req);
  const u = (await query('SELECT * FROM request_updates WHERE id = $1', [id])).rows[0];
  if (!u) throw httpError(404, 'Update not found');
  if (u.is_confirmed) throw httpError(409, 'Update already confirmed');
  if (!u.request_id) throw httpError(422, 'Update is not linked to a request');
  const active = (await query(`SELECT id FROM assignments WHERE request_id = $1 AND status = 'active'`, [u.request_id])).rows[0];
  if (active) await matching.closeAssignment(active.id, 'completed');
  else await requests.updateStatus(u.request_id, 'done');
  await query('UPDATE request_updates SET is_confirmed = true WHERE id = $1', [id]);
  await logEvent(u.request_id, 'update_confirmed', { update_id: id, message: u.raw_message, by: 'manager' });
  res.json({ update_id: id, request_id: u.request_id, closed: true });
});

// ---------------------------------------------------------------------------
// Map layers and coverage

router.get('/volunteers', requireManager, async (req, res) => {
  const { rows } = await query(
    `SELECT v.id, v.name, v.team_type, v.is_available, v.max_people,
            ST_Y(v.location::geometry) AS lat, ST_X(v.location::geometry) AS lng,
            COALESCE(json_agg(json_build_object(
              'resource_type', r.resource_type,
              'available', r.quantity_total - r.quantity_reserved,
              'reserved', r.quantity_reserved)) FILTER (WHERE r.id IS NOT NULL), '[]') AS resources,
            (SELECT a.request_id FROM assignments a WHERE a.volunteer_id = v.id AND a.status = 'active' LIMIT 1) AS active_request_id
     FROM volunteers v LEFT JOIN resources r ON r.volunteer_id = v.id
     GROUP BY v.id ORDER BY v.name`
  );
  res.json({ volunteers: rows });
});

router.get('/relief-centres', requireManager, async (req, res) => {
  const { rows } = await query(
    `SELECT c.id, c.name, c.capacity_people, ST_Y(c.location::geometry) AS lat, ST_X(c.location::geometry) AS lng
     FROM relief_centres c ORDER BY c.name`
  );
  res.json({ centres: rows });
});

router.get('/resources', requireManager, async (req, res) => {
  res.json(await analytics.resourceSummary());
});

// GeoJSON is cached: zones only change when the seed runs
let zonesCache = null;
router.get('/flood-zones', async (req, res) => {
  if (!zonesCache || Date.now() - zonesCache.at > 10 * 60 * 1000) {
    const { rows } = await query(
      `SELECT json_build_object(
         'type', 'FeatureCollection',
         'features', COALESCE(json_agg(json_build_object(
           'type', 'Feature',
           'geometry', ST_AsGeoJSON(boundary, 5)::json,
           'properties', json_build_object('id', id, 'name', name, 'risk_level', risk_level,
                                           'flooded_length_m', flooded_length_m)
         )), '[]')
       ) AS fc
       FROM flood_zones`
    );
    zonesCache = { at: Date.now(), body: rows[0].fc };
  }
  res.set('Cache-Control', 'public, max-age=600').json(zonesCache.body);
});

router.get('/hotspots', requireManager, async (req, res) => {
  const epsM = Math.min(Math.max(parseInt(req.query.eps_m, 10) || 1500, 100), 10000);
  const minPoints = Math.min(Math.max(parseInt(req.query.min_points, 10) || 2, 2), 50);
  res.json({ eps_m: epsM, min_points: minPoints, hotspots: await analytics.hotspots({ epsM, minPoints }) });
});

router.get('/gaps', requireManager, async (req, res) => {
  const radiusM = Math.min(Math.max(parseInt(req.query.radius_m, 10) || 3000, 500), 20000);
  res.json(await analytics.gaps({ radiusM }));
});

router.get('/stats', requireManager, async (req, res) => {
  const { rows } = await query(
    `SELECT
       COUNT(*) FILTER (WHERE status = 'new')::int AS open_requests,
       COUNT(*) FILTER (WHERE status = 'assigned')::int AS assigned_requests,
       COUNT(*) FILTER (WHERE status = 'done')::int AS done_requests,
       COUNT(*) FILTER (WHERE status = 'duplicate')::int AS duplicates_merged,
       COALESCE(SUM(people_count) FILTER (WHERE status IN ('new', 'assigned')), 0)::int AS people_waiting,
       COUNT(*) FILTER (WHERE status IN ('new', 'assigned') AND location IS NULL)::int AS need_location,
       (SELECT COUNT(*)::int FROM volunteers WHERE is_available) AS free_volunteers,
       (SELECT COUNT(*)::int FROM volunteers) AS total_volunteers,
       (SELECT COUNT(*)::int FROM request_updates WHERE NOT is_confirmed) AS pending_updates
     FROM help_requests`
  );
  res.json({ ...rows[0], rain: await rainMode.status(), ai: { configured: isConfigured(), model: PRIMARY_MODEL } });
});

// ---------------------------------------------------------------------------
// Live rainfall for Chennai from Open-Meteo (free, no key, non-commercial use; CC BY 4.0)
let weatherCache = null;
router.get('/weather', async (req, res) => {
  if (!weatherCache || Date.now() - weatherCache.at > 10 * 60 * 1000) {
    const url = 'https://api.open-meteo.com/v1/forecast?latitude=13.08&longitude=80.27'
      + '&current=precipitation,rain&hourly=precipitation&forecast_hours=6&timezone=Asia%2FKolkata';
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (!r.ok) throw new Error(`Open-Meteo ${r.status}`);
      const j = await r.json();
      const next6h = (j.hourly?.precipitation || []).reduce((s, v) => s + (v || 0), 0);
      weatherCache = {
        at: Date.now(),
        body: {
          rain_mm_now: j.current?.precipitation ?? null,
          rain_mm_next_6h: Number(next6h.toFixed(1)),
          observed_at: j.current?.time ?? null,
          source: 'Open-Meteo (CC BY 4.0)',
        },
      };
    } catch (err) {
      return res.json({ rain_mm_now: null, rain_mm_next_6h: null, error: `Weather unavailable: ${err.message}` });
    }
  }
  res.json(weatherCache.body);
});

// ---------------------------------------------------------------------------
// Demo: reset sample data and feed the sample messages one by one ("simulate heavy rain")
const samples = () =>
  JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'seeds', 'data', 'sample_messages.json'), 'utf8')).messages;
let demoCursor = 0;

// Wipes ALL relief data (including requests typed in during the demo), so it is disabled in production.
router.post('/demo/reset', requireManager, async (req, res) => {
  if (process.env.NODE_ENV === 'production') throw httpError(403, 'Demo reset is disabled in production');
  const { spawnSync } = require('child_process');
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'seeds', 'run.js'), '--force'], { encoding: 'utf8' });
  if (r.status !== 0) {
    const reason = [r.stdout, r.stderr].join('\n').split('\n').find((l) => l.includes('❌')) || 'see server log';
    console.error(r.stdout, r.stderr);
    throw httpError(500, `Reset failed: ${reason.trim()}`);
  }
  demoCursor = 0;
  zonesCache = null;
  res.json({ reset: true, sample_messages: samples().length });
});

router.post('/demo/next', requireManager, aiRateLimit, async (req, res) => {
  const all = samples();
  if (demoCursor >= all.length) return res.json({ done: true, total: all.length });
  const m = all[demoCursor];
  demoCursor += 1;
  const result = await requests.createFromMessage(m.message, { isSample: true });
  res.json({ done: false, index: demoCursor, total: all.length, message: m.message, result });
});

module.exports = router;
