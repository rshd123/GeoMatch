// Help requests: message -> parse (AI) -> locate -> flood risk -> priority -> save -> duplicate check.

const { query, getClient } = require('../config/database');
const { parseMessage, sameSituation, updateMatches } = require('./ai');
const { getAreas, locate } = require('./areas');
const { logEvent } = require('./events');

const DUPLICATE_RADIUS_M = 200;
const DUPLICATE_WINDOW = '48 hours';
const MAX_DUPLICATE_CHECKS = 5; // AI calls per new request, nearest first

const REQUEST_COLUMNS = `
  h.id, h.raw_message, h.language, h.address_text, h.area_id, ca.name AS area,
  ST_Y(h.location::geometry) AS lat, ST_X(h.location::geometry) AS lng,
  h.location_precision, h.location_note, h.need_type, h.people_count, h.people_is_estimate,
  h.special_needs, h.urgency, h.flood_risk, h.summary, h.status, h.duplicate_of, h.duplicate_reason,
  h.merged_count, h.parsed_by, h.is_sample, h.created_at, h.updated_at,
  relief_priority(h.urgency, h.people_count, h.special_needs, h.flood_risk, h.created_at) AS priority_score,
  relief_priority_breakdown(h.urgency, h.people_count, h.special_needs, h.flood_risk, h.created_at) AS priority_breakdown`;

const getRequest = async (id, db = { query }) => {
  const { rows } = await db.query(
    `SELECT ${REQUEST_COLUMNS} FROM help_requests h LEFT JOIN chennai_areas ca ON ca.id = h.area_id WHERE h.id = $1`,
    [id]
  );
  return rows[0] || null;
};

/** Open requests, highest live priority first (priority grows with waiting time) */
const listRequests = async ({ statuses = ['new', 'assigned'], limit = 200 } = {}) => {
  const { rows } = await query(
    `SELECT ${REQUEST_COLUMNS}
     FROM help_requests h LEFT JOIN chennai_areas ca ON ca.id = h.area_id
     WHERE h.status = ANY($1::text[])
     ORDER BY priority_score DESC, h.created_at
     LIMIT $2`,
    [statuses, limit]
  );
  return rows;
};

const insertRequest = async ({ message, phone, parsed, loc, isSample, customerId }) => {
  const { rows } = await query(
    `WITH area AS (
       SELECT location FROM chennai_areas WHERE id = $5
     ),
     risk AS (
       SELECT COALESCE((
         SELECT z.risk_level FROM flood_zones z, area
         WHERE ST_DWithin(z.boundary, area.location, $15)
         ORDER BY CASE z.risk_level WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END
         LIMIT 1), 'none') AS level
     )
     INSERT INTO help_requests (
       raw_message, language, contact_phone, address_text, area_id, location, location_precision,
       location_note, need_type, people_count, people_is_estimate, special_needs, urgency,
       flood_risk, priority_score, summary, parsed_by, is_sample, customer_id
     )
     SELECT $1, $2, $3, $4, $5, (SELECT location FROM area), $6, $7, $8, $9, $10, $11::text[], $12::smallint,
            risk.level,
            relief_priority($12::smallint, $9, $11::text[], risk.level, NOW()),
            $13, $14, $16, $17
     FROM risk
     RETURNING id`,
    [
      message, parsed.language, phone, parsed.address, loc.area_id, loc.precision, loc.note,
      parsed.need, parsed.people, parsed.people_is_estimate, parsed.special_needs, parsed.urgency,
      parsed.summary, parsed.parsed_by, loc.risk_radius_m, isSample, customerId || null,
    ]
  );
  return rows[0].id;
};

/** Earlier open requests within 200 m that could be the same situation, nearest first */
const duplicateCandidates = async (request) => {
  if (request.lat == null) return [];
  const { rows } = await query(
    `SELECT ${REQUEST_COLUMNS}
     FROM help_requests h LEFT JOIN chennai_areas ca ON ca.id = h.area_id,
          (SELECT location FROM help_requests WHERE id = $1) me
     WHERE h.id <> $1
       AND h.status IN ('new', 'assigned')
       AND h.duplicate_of IS NULL
       AND h.created_at <= (SELECT created_at FROM help_requests WHERE id = $1)
       AND h.created_at > NOW() - INTERVAL '${DUPLICATE_WINDOW}'
       AND h.location IS NOT NULL
       AND ST_DWithin(h.location, me.location, $2)
     ORDER BY ST_Distance(h.location, me.location), h.created_at
     LIMIT $3`,
    [request.id, DUPLICATE_RADIUS_M, MAX_DUPLICATE_CHECKS]
  );
  return rows;
};

/** Merge `dup` into the earlier request `orig`, keeping the most serious details of both */
const mergeDuplicate = async (dupId, origId, reason) => {
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      'SELECT id, status, duplicate_of FROM help_requests WHERE id = ANY($1::int[]) FOR UPDATE',
      [[dupId, origId]]
    );
    const orig = rows.find((r) => r.id === origId);
    if (!orig || !['new', 'assigned'].includes(orig.status) || orig.duplicate_of) {
      await client.query('ROLLBACK');
      return false; // original closed or merged meanwhile: keep the new one as its own request
    }
    await client.query(
      `UPDATE help_requests o SET
         people_count  = CASE WHEN o.people_count IS NULL THEN d.people_count
                              WHEN d.people_count IS NULL THEN o.people_count
                              ELSE GREATEST(o.people_count, d.people_count) END,
         special_needs = ARRAY(SELECT DISTINCT unnest(o.special_needs || d.special_needs)),
         urgency       = GREATEST(o.urgency, d.urgency),
         address_text  = COALESCE(o.address_text, d.address_text),
         merged_count  = o.merged_count + 1,
         updated_at    = NOW()
       FROM help_requests d
       WHERE o.id = $1 AND d.id = $2`,
      [origId, dupId]
    );
    await client.query(
      `UPDATE help_requests o
       SET priority_score = relief_priority(o.urgency, o.people_count, o.special_needs, o.flood_risk, o.created_at)
       WHERE o.id = $1`,
      [origId]
    );
    await client.query(
      `UPDATE help_requests SET status = 'duplicate', duplicate_of = $2, duplicate_reason = $3, updated_at = NOW()
       WHERE id = $1`,
      [dupId, origId, reason]
    );
    await client.query('COMMIT');
    return true;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
};

/** Run the duplicate check for a saved request. AI calls happen outside any transaction. */
const checkDuplicate = async (request) => {
  const candidates = await duplicateCandidates(request);
  const checked = [];
  for (const cand of candidates) {
    const verdict = await sameSituation(cand, request);
    checked.push({ request_id: cand.id, ...verdict });
    if (verdict.same) {
      const reason = `Same as request #${cand.id}: ${verdict.reason} (${verdict.by}, confidence ${verdict.confidence})`;
      const merged = await mergeDuplicate(request.id, cand.id, reason);
      if (merged) return { is_duplicate: true, duplicate_of: cand.id, reason, checked };
    }
  }
  return { is_duplicate: false, duplicate_of: null, reason: null, checked };
};

/** Status update ("they were rescued"): find the request it is about; a coordinator confirms */
const recordUpdate = async ({ message, parsed, loc, isSample, customerId }) => {
  let match = null;
  if (loc.area_id) {
    const { rows } = await query(
      `SELECT ${REQUEST_COLUMNS} FROM help_requests h LEFT JOIN chennai_areas ca ON ca.id = h.area_id
       WHERE h.area_id = $1 AND h.status IN ('new', 'assigned') AND h.duplicate_of IS NULL
       ORDER BY h.created_at DESC LIMIT $2`,
      [loc.area_id, MAX_DUPLICATE_CHECKS]
    );
    for (const cand of rows) {
      const verdict = await updateMatches(message, cand);
      if (verdict.same) {
        match = { request_id: cand.id, reason: verdict.reason, by: verdict.by };
        break;
      }
    }
  }
  const { rows } = await query(
    `INSERT INTO request_updates (raw_message, request_id, match_reason, is_sample, customer_id)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [message, match?.request_id || null, match ? `${match.reason} (${match.by})` : 'No matching open request found', isSample, customerId || null]
  );
  return { update_id: rows[0].id, matched_request_id: match?.request_id || null, needs_confirmation: true };
};

/** Save every customer message with what it turned out to be (shown to the customer and the admin) */
const saveMessage = async ({
  customerId, text, outcome, requestId = null, updateId = null, parsed, aiError, isSample, existingMessageId = null,
}) => {
  if (existingMessageId) {
    // a queued (pending) message is now processed: fill in the same row
    const { rows } = await query(
      `UPDATE customer_messages
       SET outcome = $2, request_id = $3, update_id = $4, parsed = $5, ai_error = $6, processed_at = NOW()
       WHERE id = $1 RETURNING id`,
      [existingMessageId, outcome, requestId, updateId, JSON.stringify(parsed), aiError]
    );
    return rows[0].id;
  }
  const { rows } = await query(
    `INSERT INTO customer_messages (customer_id, raw_message, outcome, request_id, update_id, parsed, ai_error, is_sample, processed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW()) RETURNING id`,
    [customerId, text, outcome, requestId, updateId, JSON.stringify(parsed), aiError, isSample]
  );
  return rows[0].id;
};

/** Store a message without processing it (rain mode is off). Returns the message id. */
const queueMessage = async (message, { customerId = null, isSample = false } = {}) => {
  const text = String(message || '').trim();
  if (!text) throw Object.assign(new Error('Message is empty'), { status: 400 });
  if (text.length > 2000) throw Object.assign(new Error('Message is too long (max 2000 characters)'), { status: 400 });
  const { rows } = await query(
    `INSERT INTO customer_messages (customer_id, raw_message, outcome, is_sample) VALUES ($1, $2, 'pending', $3) RETURNING id`,
    [customerId, text, isSample]
  );
  return rows[0].id;
};

const autoAssignEnabled = () => process.env.AUTO_ASSIGN !== 'false';

/**
 * Full pipeline for one incoming message:
 *   save message -> AI reads it -> locate + flood risk + priority -> duplicate check -> auto-assign volunteer
 * Every step is written to request_events (the workflow card).
 *
 * @param {string} message
 * @param {{ isSample?: boolean, customerId?: string, contactPhone?: string, autoAssign?: boolean,
 *           existingMessageId?: number, receivedAt?: string }} opts
 *   customerId: account that sent it; contactPhone: used when the message has no phone number;
 *   autoAssign: assign the best volunteer straight away (default: on, unless AUTO_ASSIGN=false);
 *   existingMessageId / receivedAt: process a message that was queued while rain mode was off
 * @returns {{ type: 'request'|'update'|'ignored', message_id, parsed, ai_error, request?, duplicate?, assignment?, update? }}
 */
const createFromMessage = async (
  message,
  {
    isSample = false, customerId = null, contactPhone = null, autoAssign = autoAssignEnabled(),
    existingMessageId = null, receivedAt = null,
  } = {}
) => {
  const text = String(message || '').trim();
  if (!text) throw Object.assign(new Error('Message is empty'), { status: 400 });
  if (text.length > 2000) throw Object.assign(new Error('Message is too long (max 2000 characters)'), { status: 400 });

  const areas = await getAreas();
  const { parsed, phones, ai_error } = await parseMessage(text, areas);
  const loc = await locate(parsed);
  const common = { customerId, text, parsed, aiError: ai_error, isSample, existingMessageId };

  if (parsed.is_update) {
    const update = await recordUpdate({ message: text, parsed, loc, isSample, customerId });
    const messageId = await saveMessage({
      ...common, outcome: 'update', requestId: update.matched_request_id, updateId: update.update_id,
    });
    if (update.matched_request_id) {
      await logEvent(update.matched_request_id, 'update_received', { message: text, update_id: update.update_id }, { messageId });
    }
    return { type: 'update', message_id: messageId, parsed, ai_error, update };
  }
  if (!parsed.is_request) {
    const messageId = await saveMessage({ ...common, outcome: 'ignored' });
    return { type: 'ignored', message_id: messageId, parsed, ai_error, reason: 'Not a help request (warning, news or thanks)' };
  }

  const id = await insertRequest({ message: text, phone: phones[0] || contactPhone || null, parsed, loc, isSample, customerId });
  const messageId = await saveMessage({ ...common, outcome: 'request', requestId: id });
  const ev = (event, detail) => logEvent(id, event, detail, { messageId });

  await ev('received', {
    message: text,
    from: customerId ? 'customer' : 'sample data',
    // queued while rain mode was off: show when it really arrived and how long it waited
    received_at: receivedAt,
    waited_s: receivedAt ? Math.max(0, Math.round((Date.now() - new Date(receivedAt).getTime()) / 1000)) : null,
  });
  await ev('parsed', {
    by: parsed.parsed_by, model: parsed.model || null, ai_error,
    area: parsed.area, address: parsed.address, people: parsed.people, people_is_estimate: parsed.people_is_estimate,
    need: parsed.need, special_needs: parsed.special_needs, urgency: parsed.urgency, summary: parsed.summary,
  });
  const request = await getRequest(id);
  await ev('located', {
    area: request.area, precision: request.location_precision, note: request.location_note,
    flood_risk: request.flood_risk, priority: request.priority_breakdown,
  });

  const duplicate = await checkDuplicate(request);
  await ev('duplicate_check', {
    is_duplicate: duplicate.is_duplicate,
    duplicate_of: duplicate.duplicate_of,
    compared: duplicate.checked.map((c) => ({ request_id: c.request_id, same: c.same, confidence: c.confidence, reason: c.reason, by: c.by })),
  });

  let assignment = null;
  if (duplicate.is_duplicate) {
    await query(`UPDATE customer_messages SET outcome = 'duplicate' WHERE id = $1`, [messageId]);
    await logEvent(duplicate.duplicate_of, 'duplicate_joined', { from_request: id, message: text, reason: duplicate.reason }, { messageId });
  } else if (autoAssign) {
    if (request.lat == null) {
      await ev('no_volunteer', { reason: 'Location unknown: call the customer back to confirm the area' });
    } else {
      try {
        // required here (not at the top) to keep the module load order simple
        assignment = await require('./matching').assign(id, { by: 'auto' });
      } catch (err) {
        if (!err.status || err.status >= 500) console.error(`auto-assign #${id} failed:`, err);
        await ev('no_volunteer', { reason: err.message });
      }
    }
  }

  return { type: 'request', message_id: messageId, parsed, ai_error, request: await getRequest(id), duplicate, assignment };
};

const updateStatus = async (id, status) => {
  if (!['done', 'cancelled'].includes(status)) {
    throw Object.assign(new Error('status must be done or cancelled'), { status: 400 });
  }
  const current = (await query('SELECT status FROM help_requests WHERE id = $1', [id])).rows[0];
  if (!current) throw Object.assign(new Error('Request not found'), { status: 404 });
  if (current.status === 'assigned') {
    // stock is reserved: it must be released through the assignment
    throw Object.assign(new Error('Request has an active assignment: complete or cancel the assignment instead'), { status: 409 });
  }
  const { rows } = await query(
    `UPDATE help_requests SET status = $2, updated_at = NOW()
     WHERE id = $1 AND status = 'new' RETURNING id`,
    [id, status]
  );
  if (!rows.length) throw Object.assign(new Error(`Request is already ${current.status}`), { status: 409 });
  await logEvent(id, 'closed', { status, by: 'manager' });
  return true;
};

module.exports = {
  createFromMessage,
  queueMessage,
  getRequest,
  listRequests,
  checkDuplicate,
  mergeDuplicate,
  updateStatus,
  DUPLICATE_RADIUS_M,
};
