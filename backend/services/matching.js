// Volunteer allocation + resource reservation.
//
// findCandidates(): free volunteers holding a resource this need requires, nearest first,
//                   widening the search radius until someone is found.
// assign():         one transaction: lock request + volunteer + stock, reserve stock, save assignment.
// complete()/cancel(): release reserved stock (consumables are used up on completion).

const { query, getClient } = require('../config/database');
const { explainAssignment } = require('./ai');
const { logEvent } = require('./events');

const SEARCH_RADII_M = [3000, 6000, 12000, 25000];
const CONSUMABLE = new Set(['food_packets', 'drinking_water', 'medical_kit']);
const UNIT_RESOURCES = new Set(['boat', 'vehicle']); // one per trip
const DEFAULT_PEOPLE = 10; // stock to reserve per request when the number of people is unknown

const httpError = (status, message) => Object.assign(new Error(message), { status });

/** How much of each resource type to reserve for a request */
const quantityFor = (type, request) => {
  if (UNIT_RESOURCES.has(type) || type === 'medical_kit') return 1;
  return request.people_count || DEFAULT_PEOPLE; // food packets / water: one per person
};

const candidatesWithin = async (requestId, radiusM, limit) => {
  const { rows } = await query(
    `WITH req AS (
       SELECT h.*, needed_resources(h.need_type, h.flood_risk) AS needed
       FROM help_requests h WHERE h.id = $1
     ),
     stock AS (
       SELECT r.volunteer_id, r.resource_type, (r.quantity_total - r.quantity_reserved) AS available
       FROM resources r
       WHERE r.volunteer_id IS NOT NULL AND r.quantity_total - r.quantity_reserved > 0
     )
     SELECT v.id, v.name, v.team_type, v.max_people,
            ROUND(ST_Distance(v.location, req.location)::numeric) AS distance_m,
            ST_Y(v.location::geometry) AS lat, ST_X(v.location::geometry) AS lng,
            jsonb_object_agg(s.resource_type, s.available) AS available,
            array_agg(s.resource_type) FILTER (WHERE s.resource_type = ANY(req.needed)) AS matching_resources,
            bool_or(s.resource_type = 'medical_kit') AS has_medical_kit
     FROM req
     JOIN volunteers v ON v.is_available AND ST_DWithin(v.location, req.location, $2)
     JOIN stock s ON s.volunteer_id = v.id
     GROUP BY v.id, req.location, req.needed
     HAVING bool_or(s.resource_type = ANY(req.needed))
     ORDER BY distance_m
     LIMIT $3`,
    [requestId, radiusM, limit]
  );
  return rows;
};

/**
 * Score: distance in km, adjusted for fit (lower is better).
 *   +2 km  rescue, but the volunteer cannot take everyone in one trip
 *   -1 km  rescue with pregnant / elderly / medical / infant people, and the volunteer has a medical kit
 */
const scoreCandidate = (cand, request) => {
  const km = Number(cand.distance_m) / 1000;
  const capacityOk = request.need_type !== 'rescue' || !request.people_count || cand.max_people >= request.people_count;
  const medicalHelps =
    request.need_type === 'rescue' && cand.has_medical_kit &&
    (request.special_needs || []).some((s) => ['pregnant', 'elderly', 'medical_condition', 'infant'].includes(s));
  const score = km + (capacityOk ? 0 : 2) - (medicalHelps ? 1 : 0);
  const reasons = [`${km.toFixed(1)} km away`, `has ${cand.matching_resources.join(', ')}`];
  if (!capacityOk) reasons.push(`can take only ${cand.max_people} of ${request.people_count} people per trip`);
  if (medicalHelps) reasons.push('also carries a medical kit');
  return { ...cand, distance_km: Number(km.toFixed(2)), capacity_ok: capacityOk, score: Number(score.toFixed(2)), reasons };
};

/**
 * @returns {{ request, radius_m, candidates: Array }} candidates best first; empty if nobody within 25 km
 */
const findCandidates = async (requestId, { limit = 5 } = {}) => {
  const { rows } = await query(
    'SELECT id, need_type, flood_risk, people_count, special_needs, status, location IS NOT NULL AS has_location FROM help_requests WHERE id = $1',
    [requestId]
  );
  const request = rows[0];
  if (!request) throw httpError(404, 'Request not found');
  if (!request.has_location) throw httpError(422, 'Request has no location yet: confirm the area first');

  for (const radius of SEARCH_RADII_M) {
    const found = await candidatesWithin(requestId, radius, limit * 2);
    if (found.length) {
      const ranked = found.map((c) => scoreCandidate(c, request)).sort((a, b) => a.score - b.score).slice(0, limit);
      return { request, radius_m: radius, candidates: ranked };
    }
  }
  return { request, radius_m: SEARCH_RADII_M[SEARCH_RADII_M.length - 1], candidates: [] };
};

/**
 * Assign a volunteer (the best candidate unless volunteerId is given).
 * @returns {{ assignment_id, volunteer, reserved, explanation, explanation_by, alternatives }}
 */
const assign = async (requestId, { volunteerId, by = 'manager' } = {}) => {
  const { request, radius_m, candidates } = await findCandidates(requestId, { limit: 5 });
  if (request.status !== 'new') throw httpError(409, `Request is already ${request.status}`);
  const chosen = volunteerId ? candidates.find((c) => c.id === Number(volunteerId)) : candidates[0];
  if (!chosen) {
    throw httpError(409, volunteerId
      ? 'That volunteer is not free, too far, or has no suitable resource for this request'
      : 'No free volunteer with a suitable resource within 25 km (coverage gap)');
  }

  const client = await getClient();
  let assignmentId;
  const reserved = [];
  try {
    await client.query('BEGIN');
    const reqRow = await client.query(
      `SELECT h.*, needed_resources(h.need_type, h.flood_risk) AS needed
       FROM help_requests h WHERE h.id = $1 FOR UPDATE`,
      [requestId]
    );
    const req = reqRow.rows[0];
    if (req.status !== 'new') throw httpError(409, `Request is already ${req.status}`);

    const volRow = await client.query('SELECT id, is_available FROM volunteers WHERE id = $1 FOR UPDATE', [chosen.id]);
    if (!volRow.rows[0]?.is_available) throw httpError(409, 'Volunteer was just assigned elsewhere: try again');

    const stock = await client.query(
      `SELECT id, resource_type, quantity_total - quantity_reserved AS available
       FROM resources WHERE volunteer_id = $1 ORDER BY id FOR UPDATE`,
      [chosen.id]
    );
    const byType = new Map(stock.rows.filter((r) => r.available > 0).map((r) => [r.resource_type, r]));

    // main resource: first type in the needed list the volunteer has
    const mainType = req.needed.find((t) => byType.has(t));
    if (!mainType) throw httpError(409, 'Volunteer no longer has a suitable resource');
    const toReserve = [mainType];
    if (chosen.reasons.includes('also carries a medical kit') && mainType !== 'medical_kit') toReserve.push('medical_kit');

    const ins = await client.query(
      `INSERT INTO assignments (request_id, volunteer_id, distance_m) VALUES ($1, $2, $3) RETURNING id`,
      [requestId, chosen.id, chosen.distance_m]
    );
    assignmentId = ins.rows[0].id;

    for (const type of toReserve) {
      const row = byType.get(type);
      const qty = Math.min(quantityFor(type, req), row.available);
      await client.query(
        'UPDATE resources SET quantity_reserved = quantity_reserved + $2, updated_at = NOW() WHERE id = $1',
        [row.id, qty]
      );
      await client.query(
        'INSERT INTO assignment_resources (assignment_id, resource_id, quantity) VALUES ($1, $2, $3)',
        [assignmentId, row.id, qty]
      );
      reserved.push({ resource_type: type, quantity: qty, short_by: Math.max(0, quantityFor(type, req) - qty) });
    }

    await client.query(`UPDATE help_requests SET status = 'assigned', updated_at = NOW() WHERE id = $1`, [requestId]);
    await client.query('UPDATE volunteers SET is_available = false, updated_at = NOW() WHERE id = $1', [chosen.id]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  // AI explanation after commit: a slow AI call must not hold row locks
  const full = (await query(
    'SELECT people_count, special_needs, flood_risk, need_type, language, priority_score FROM help_requests WHERE id = $1',
    [requestId]
  )).rows[0];
  const others = candidates.filter((c) => c.id !== chosen.id);
  const facts = {
    need: full.need_type,
    people: full.people_count,
    special_needs: full.special_needs,
    flood_risk: full.flood_risk,
    distance_km: chosen.distance_km,
    resources: reserved.map((r) => r.resource_type),
    capacity: chosen.max_people,
    capacity_ok: chosen.capacity_ok,
    other_options: others.length ? `${others.length} other volunteer(s), nearest ${others[0].distance_km} km` : 'none within search radius',
    search_radius_km: radius_m / 1000,
    language: 'en',
  };
  const explanation = await explainAssignment(facts, chosen.name);
  await query('UPDATE assignments SET explanation = $2 WHERE id = $1', [assignmentId, explanation.text]);
  await logEvent(requestId, by === 'auto' ? 'auto_assigned' : 'assigned', {
    by,
    volunteer: chosen.name,
    distance_km: chosen.distance_km,
    reasons: chosen.reasons,
    reserved,
    explanation: explanation.text,
    explanation_by: explanation.by,
    search_radius_km: radius_m / 1000,
    alternatives: others.map((c) => ({ name: c.name, distance_km: c.distance_km })),
  });

  return {
    assignment_id: assignmentId,
    request_id: Number(requestId),
    volunteer: { id: chosen.id, name: chosen.name, distance_km: chosen.distance_km, reasons: chosen.reasons },
    reserved,
    explanation: explanation.text,
    explanation_by: explanation.by,
    search_radius_m: radius_m,
    alternatives: others.map((c) => ({ id: c.id, name: c.name, distance_km: c.distance_km, score: c.score })),
  };
};

/** Finish or cancel an active assignment and release its stock */
const closeAssignment = async (assignmentId, outcome) => {
  if (!['completed', 'cancelled'].includes(outcome)) throw httpError(400, 'outcome must be completed or cancelled');
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const a = (await client.query('SELECT * FROM assignments WHERE id = $1 FOR UPDATE', [assignmentId])).rows[0];
    if (!a) throw httpError(404, 'Assignment not found');
    if (a.status !== 'active') throw httpError(409, `Assignment is already ${a.status}`);

    const items = (await client.query(
      `SELECT ar.resource_id, ar.quantity, r.resource_type
       FROM assignment_resources ar JOIN resources r ON r.id = ar.resource_id
       WHERE ar.assignment_id = $1 FOR UPDATE OF r`,
      [assignmentId]
    )).rows;
    for (const it of items) {
      const usedUp = outcome === 'completed' && CONSUMABLE.has(it.resource_type);
      await client.query(
        `UPDATE resources SET quantity_reserved = quantity_reserved - $2,
                quantity_total = quantity_total - $3, updated_at = NOW()
         WHERE id = $1`,
        [it.resource_id, it.quantity, usedUp ? it.quantity : 0]
      );
    }
    await client.query(
      `UPDATE assignments SET status = $2, completed_at = NOW() WHERE id = $1`,
      [assignmentId, outcome]
    );
    // completed -> request done; cancelled -> request goes back to the queue
    await client.query(
      `UPDATE help_requests SET status = $2, updated_at = NOW() WHERE id = $1`,
      [a.request_id, outcome === 'completed' ? 'done' : 'new']
    );
    await client.query('UPDATE volunteers SET is_available = true, updated_at = NOW() WHERE id = $1', [a.volunteer_id]);
    const vol = (await client.query('SELECT name FROM volunteers WHERE id = $1', [a.volunteer_id])).rows[0];
    const usedUp = (i) => outcome === 'completed' && CONSUMABLE.has(i.resource_type);
    await logEvent(a.request_id, outcome === 'completed' ? 'completed' : 'unassigned', {
      volunteer: vol?.name,
      used: items.filter(usedUp).map((i) => `${i.resource_type} x${i.quantity}`),
      returned: items.filter((i) => !usedUp(i)).map((i) => `${i.resource_type} x${i.quantity}`),
    }, { db: client });
    await client.query('COMMIT');
    return { assignment_id: a.id, request_id: a.request_id, outcome, released: items };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
};

module.exports = { findCandidates, assign, closeAssignment, scoreCandidate, quantityFor, SEARCH_RADII_M };
