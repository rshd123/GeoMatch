// Request timeline: one row per step, shown as the workflow card.
// Logging is best-effort: a failed log line must never break the actual relief work.

const { query } = require('../config/database');

/**
 * @param {number} requestId
 * @param {string} event   received | parsed | located | duplicate_check | duplicate_joined | merged_into |
 *                         auto_assigned | assigned | no_volunteer | completed | unassigned | closed |
 *                         update_received | update_confirmed
 * @param {object} detail  anything useful to show (fields, distances, explanation, ...)
 * @param {object} [opts]  { messageId, db } db = a transaction client, so the event commits with the change
 */
const logEvent = async (requestId, event, detail = {}, { messageId = null, db = null } = {}) => {
  if (!requestId) return;
  try {
    await (db || { query }).query(
      'INSERT INTO request_events (request_id, message_id, event, detail) VALUES ($1, $2, $3, $4)',
      [requestId, messageId, event, JSON.stringify(detail)]
    );
  } catch (err) {
    if (db) throw err; // inside a transaction: let the caller roll back cleanly
    console.error(`request_events: could not log ${event} for #${requestId}:`, err.message);
  }
};

const getTimeline = async (requestId) => {
  const { rows } = await query(
    `SELECT e.id, e.event, e.detail, e.created_at, e.message_id
     FROM request_events e WHERE e.request_id = $1 ORDER BY e.id`,
    [requestId]
  );
  return rows;
};

module.exports = { logEvent, getTimeline };
