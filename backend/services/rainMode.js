// "Simulate heavy rain": the switch that starts the relief operation.
//
//   OFF: customer messages are saved as 'pending' (nothing is processed)
//   ON : a worker processes pending messages one by one, oldest first
//        (AI -> locate -> duplicates -> auto-assign), then new messages as they arrive
//
// One worker per server process; the switch itself is stored in app_settings.

const { query } = require('../config/database');
const { createFromMessage } = require('./requests');

let working = false;
let current = null; // message id being processed right now

const isActive = async () => {
  const { rows } = await query(`SELECT value FROM app_settings WHERE key = 'rain_active'`);
  return rows[0]?.value === true;
};

const pendingCount = async () => {
  const { rows } = await query(`SELECT COUNT(*)::int AS n FROM customer_messages WHERE outcome = 'pending'`);
  return rows[0].n;
};

const status = async () => ({
  active: await isActive(),
  pending: await pendingCount(),
  processing_message_id: current,
});

/** Take the oldest pending message and process it. Returns false when the queue is empty. */
const processNext = async () => {
  const { rows } = await query(
    `SELECT m.id, m.raw_message, m.customer_id, m.is_sample, m.created_at, u.phone
     FROM customer_messages m LEFT JOIN users u ON u.id = m.customer_id
     WHERE m.outcome = 'pending'
     ORDER BY m.created_at, m.id LIMIT 1`
  );
  const m = rows[0];
  if (!m) return false;
  current = m.id;
  try {
    await createFromMessage(m.raw_message, {
      customerId: m.customer_id,
      contactPhone: m.phone,
      isSample: m.is_sample,
      existingMessageId: m.id,
      receivedAt: m.created_at,
    });
  } catch (err) {
    // never block the queue on one bad message: mark it so it is not retried forever
    console.error(`rain worker: message #${m.id} failed:`, err.message);
    await query(
      `UPDATE customer_messages SET outcome = 'ignored', ai_error = $2, processed_at = NOW() WHERE id = $1`,
      [m.id, `Processing failed: ${err.message}`.slice(0, 500)]
    );
  } finally {
    current = null;
  }
  return true;
};

/** Work through the queue while rain mode is on. Safe to call many times: only one worker runs. */
const kick = () => {
  if (working) return;
  working = true;
  (async () => {
    try {
      while ((await isActive()) && (await processNext())) {
        /* next message */
      }
    } catch (err) {
      console.error('rain worker stopped:', err.message);
    } finally {
      working = false;
    }
  })();
};

const setActive = async (active) => {
  await query(
    `INSERT INTO app_settings (key, value, updated_at) VALUES ('rain_active', $1, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [JSON.stringify(Boolean(active))]
  );
  if (active) kick();
  return status();
};

/** On server start: if rain was left on with messages waiting, carry on */
const resume = async () => {
  try {
    if (await isActive()) kick();
  } catch (err) {
    console.error('rain worker: could not resume:', err.message);
  }
};

module.exports = { isActive, setActive, status, kick, resume, pendingCount };
