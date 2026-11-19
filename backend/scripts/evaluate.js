// End-to-end evaluation on the 26 sample messages (needs the database; AI optional).
//
//   npm run eval              with the AI (Groq)
//   npm run eval -- --no-ai   keyword fallback only, to compare
//
// RESETS the sample data first (runs the seed). Writes a report to eval/results-<mode>.json.

const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');

process.env.LOG_QUERIES = 'false';
const NO_AI = process.argv.includes('--no-ai');
if (NO_AI) process.env.GROQ_API_KEY = '';
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
if (NO_AI) process.env.GROQ_API_KEY = ''; // dotenv does not override, but be explicit

const { pool, query } = require('../config/database');
const { createFromMessage } = require('../services/requests');
const { assign, closeAssignment } = require('../services/matching');
const { hotspots, gaps, resourceSummary } = require('../services/analytics');

const MODE = NO_AI ? 'keyword' : 'ai';
const PAUSE_MS = NO_AI ? 0 : 2500; // stay under the free tier's tokens-per-minute limit
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`  ${ok ? '✓' : '✗'} ${name}${detail ? ` (${detail})` : ''}`);
};

const sameSet = (a = [], b = []) => a.length === b.length && a.every((x) => b.includes(x));

/** Score one parse against the expected answer */
const scoreParse = (m, result) => {
  const e = m.expected;
  const acc = m.accept || {};
  const p = result.parsed;
  const s = { id: m.id };
  s.is_request = (result.type === 'request') === e.is_request && (!e.is_update || result.type === 'update');
  if (!e.is_request) return s; // nothing else to compare
  const areas = acc.area || [e.area];
  s.area = areas.includes(p.area) || (e.area === null && p.area === null);
  const needs = acc.need || [e.need];
  s.need = needs.includes(p.need);
  if (acc.people_range) s.people = p.people >= acc.people_range[0] && p.people <= acc.people_range[1];
  else s.people = p.people === e.people;
  s.special_needs = sameSet(p.special_needs, e.special_needs);
  s.urgency = Math.abs(p.urgency - e.urgency) <= 1;
  s.urgency_exact = p.urgency === e.urgency;
  return s;
};

const resetSampleData = () => {
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'seeds', 'run.js')], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`Seed failed:\n${r.stdout}\n${r.stderr}`);
};

const main = async () => {
  const data = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'seeds', 'data', 'sample_messages.json'), 'utf8'));
  console.log(`\nGeoMatch evaluation, mode: ${MODE.toUpperCase()}\n`);
  console.log('Resetting sample data (seed)...');
  resetSampleData();

  // ---------------------------------------------------------------- 1. parsing
  console.log('\n1) Processing 26 sample messages');
  const byMessage = new Map(); // message id -> { result, score }
  const started = Date.now();
  for (const m of data.messages) {
    const t0 = Date.now();
    const result = await createFromMessage(m.message, { isSample: true, autoAssign: false }); // assignment is tested separately below
    const score = scoreParse(m, result);
    byMessage.set(m.id, { result, score, ms: Date.now() - t0 });
    const p = result.parsed;
    const tag = result.type === 'request'
      ? `#${result.request.id} ${p.area || '?'} | ${p.need} | ${p.people ?? '?'} ppl | u${p.urgency} | ${result.request.flood_risk} risk | P=${result.request.priority_score}` +
        (result.duplicate.is_duplicate ? ` | DUPLICATE of #${result.duplicate.duplicate_of}` : '')
      : result.type.toUpperCase() + (result.update?.matched_request_id ? ` -> request #${result.update.matched_request_id}` : '');
    const bad = Object.entries(score).filter(([k, v]) => k !== 'id' && k !== 'urgency_exact' && v === false).map(([k]) => k);
    console.log(`  msg ${String(m.id).padStart(2)} [${p.parsed_by}${p.model ? ` ${p.model.split('/')[1]}` : ''}] ${tag}${bad.length ? `   ✗ ${bad.join(', ')}` : ''}`);
    if (PAUSE_MS) await sleep(PAUSE_MS);
  }

  const scores = [...byMessage.values()].map((v) => v.score);
  const fieldAcc = {};
  for (const f of ['is_request', 'area', 'need', 'people', 'special_needs', 'urgency', 'urgency_exact']) {
    const vals = scores.map((s) => s[f]).filter((v) => v !== undefined);
    fieldAcc[f] = { correct: vals.filter(Boolean).length, total: vals.length, pct: Math.round((100 * vals.filter(Boolean).length) / vals.length) };
  }
  const parsedBy = {};
  for (const v of byMessage.values()) parsedBy[v.result.parsed.parsed_by] = (parsedBy[v.result.parsed.parsed_by] || 0) + 1;
  console.log('\n  Parsing accuracy:');
  Object.entries(fieldAcc).forEach(([f, a]) => console.log(`    ${f.padEnd(14)} ${a.correct}/${a.total} (${a.pct}%)`));
  console.log(`    parsed by: ${JSON.stringify(parsedBy)}, total ${((Date.now() - started) / 1000).toFixed(0)} s`);

  // ---------------------------------------------------------------- 2. duplicates
  console.log('\n2) Duplicate detection');
  const reqIdToMsg = new Map();
  for (const [mid, v] of byMessage) if (v.result.request) reqIdToMsg.set(v.result.request.id, mid);
  const groupOf = new Map(data.messages.map((m) => [m.id, m.duplicate_group]));
  let tp = 0; let fp = 0;
  const predicted = [];
  for (const [mid, v] of byMessage) {
    if (!v.result.duplicate?.is_duplicate) continue;
    const otherMsg = reqIdToMsg.get(v.result.duplicate.duplicate_of);
    const ok = groupOf.get(mid) && groupOf.get(mid) === groupOf.get(otherMsg);
    predicted.push({ message: mid, merged_into_message: otherMsg, correct: Boolean(ok) });
    if (ok) tp += 1; else fp += 1;
  }
  const expectedPairs = new Set(data.messages.filter((m) => m.duplicate_group).map((m) => m.duplicate_group)).size;
  const fn = expectedPairs - tp;
  const precision = tp + fp ? tp / (tp + fp) : 1;
  const recall = expectedPairs ? tp / expectedPairs : 1;
  check(`found ${tp} of ${expectedPairs} duplicate pairs`, tp === expectedPairs, `precision ${(precision * 100).toFixed(0)}%, recall ${(recall * 100).toFixed(0)}%`);
  check('no wrong merges (e.g. msg 22 Taramani Link Rd must stay separate)', fp === 0, predicted.filter((p) => !p.correct).map((p) => `msg ${p.message}->${p.merged_into_message}`).join(', '));
  const cross = predicted.find((p) => [8, 21].includes(p.message) && p.correct);
  check('differently worded duplicates merged (msgs 8 + 21)', cross);

  const upd = byMessage.get(26)?.result;
  const d1Request = byMessage.get(1)?.result.request?.id;
  check('status update (msg 26) linked to the Velachery request, not auto-closed',
    upd?.type === 'update' && upd.update.matched_request_id === d1Request,
    `matched #${upd?.update?.matched_request_id ?? 'none'}, expected #${d1Request}`);
  const noLoc = byMessage.get(17)?.result.request;
  check('message with no location saved as "unknown", not on a random spot',
    noLoc && noLoc.location_precision === 'unknown' && noLoc.lat === null, noLoc?.location_note);
  const phoneRow = (await query('SELECT contact_phone FROM help_requests WHERE id = $1', [byMessage.get(5)?.result.request?.id])).rows[0];
  check('phone number kept for call-back (msg 5)', phoneRow?.contact_phone === '9000099999', phoneRow?.contact_phone);

  // ---------------------------------------------------------------- 3. priority
  console.log('\n3) Priority order (top 6 open requests)');
  const top = (await query(
    `SELECT h.id, ca.name AS area, h.need_type, h.people_count, h.special_needs, h.flood_risk,
            relief_priority(h.urgency, h.people_count, h.special_needs, h.flood_risk, h.created_at) AS p
     FROM help_requests h LEFT JOIN chennai_areas ca ON ca.id = h.area_id
     WHERE h.status = 'new' ORDER BY p DESC LIMIT 6`
  )).rows;
  top.forEach((r) => console.log(`    #${r.id} P=${r.p} ${r.area || '?'} ${r.need_type} ${r.people_count ?? '?'} ppl [${r.special_needs.join(',')}] ${r.flood_risk}`));

  // ---------------------------------------------------------------- 4. matching + resources
  console.log('\n4) Volunteer allocation and resource tracking');
  const before = await resourceSummary();
  const assignments = [];
  for (const r of top.filter((t) => t.area).slice(0, 4)) {
    try {
      const a = await assign(r.id);
      assignments.push(a);
      console.log(`    #${r.id} -> ${a.volunteer.name} (${a.volunteer.distance_km} km, radius ${a.search_radius_m / 1000} km) reserved ${a.reserved.map((x) => `${x.resource_type} x${x.quantity}`).join(', ')}`);
      console.log(`       [${a.explanation_by}] ${a.explanation}`);
    } catch (err) {
      console.log(`    #${r.id} -> not assigned: ${err.message}`);
    }
    if (PAUSE_MS) await sleep(PAUSE_MS);
  }
  check('assigned the top requests', assignments.length >= 3, `${assignments.length} assigned`);
  const busy = (await query('SELECT COUNT(*)::int n FROM volunteers WHERE NOT is_available')).rows[0].n;
  check('assigned volunteers marked busy', busy === assignments.length + 1, `${busy} busy (incl. Deepa, unavailable in seed)`);
  const after = await resourceSummary();
  const reservedNow = Object.values(after.totals).reduce((s, t) => s + t.reserved, 0);
  const reservedExpected = assignments.flatMap((a) => a.reserved).reduce((s, x) => s + x.quantity, 0);
  check('stock reserved matches assignments', reservedNow === reservedExpected, `${reservedNow} reserved`);

  try {
    await assign(assignments[0].request_id);
    check('cannot assign the same request twice', false);
  } catch (err) {
    check('cannot assign the same request twice', err.status === 409, err.message);
  }

  if (assignments.length >= 2) {
    const done = await closeAssignment(assignments[0].assignment_id, 'completed');
    const cancelled = await closeAssignment(assignments[1].assignment_id, 'cancelled');
    const st = (await query('SELECT id, status FROM help_requests WHERE id = ANY($1::int[]) ORDER BY id',
      [[done.request_id, cancelled.request_id]])).rows;
    check('completed -> request done; cancelled -> back in the queue',
      st.find((s) => s.id === done.request_id).status === 'done' && st.find((s) => s.id === cancelled.request_id).status === 'new');
    const final = await resourceSummary();
    const finalReserved = Object.values(final.totals).reduce((s, t) => s + t.reserved, 0);
    const stillActive = assignments.slice(2).flatMap((a) => a.reserved).reduce((s, x) => s + x.quantity, 0);
    check('stock released after complete/cancel', finalReserved === stillActive, `${finalReserved} still reserved`);
    const usedUp = done.released.filter((x) => ['food_packets', 'drinking_water', 'medical_kit'].includes(x.resource_type));
    const consumedOk = usedUp.every((x) => {
      const t = x.resource_type;
      return final.totals[t].total === before.totals[t].total - usedUp.filter((u) => u.resource_type === t).reduce((s, u) => s + u.quantity, 0);
    });
    check('consumables used up on completion, boats/vehicles returned', consumedOk, done.released.map((x) => `${x.resource_type} x${x.quantity}`).join(', '));
  }

  // ---------------------------------------------------------------- 5. coverage
  console.log('\n5) Coverage: hotspots, gaps, low stock');
  const hs = await hotspots();
  hs.slice(0, 5).forEach((h) => console.log(`    hotspot ${h.area}: ${h.requests} requests, ${h.people} people`));
  check('hotspots found', hs.length > 0, `${hs.length} hotspots`);
  const g = await gaps();
  g.areas.forEach((a) => console.log(`    gap ${a.area}: ${a.requests} request(s), ${a.people} people, needs ${a.needs.join('/')}`));
  check('north Chennai (Vyasarpadi) shows as a coverage gap', g.areas.some((a) => a.area === 'Vyasarpadi'));
  const low = (await resourceSummary()).low_stock;
  check('low stock flagged at Perambur centre', low.some((l) => /Perambur/.test(l.holder)), low.map((l) => `${l.holder}: ${l.resource_type} ${l.available}`).slice(0, 4).join('; '));

  // ---------------------------------------------------------------- report
  const failed = checks.filter((c) => !c.ok);
  const report = {
    mode: MODE,
    ran_at: new Date().toISOString(),
    parsing: fieldAcc,
    parsed_by: parsedBy,
    duplicates: { expected_pairs: expectedPairs, true_positive: tp, false_positive: fp, false_negative: fn, precision, recall, predicted },
    checks,
    messages: [...byMessage.entries()].map(([id, v]) => ({ id, type: v.result.type, parsed: v.result.parsed, score: v.score, ms: v.ms })),
  };
  const outDir = path.join(__dirname, '..', 'eval');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, `results-${MODE}.json`), JSON.stringify(report, null, 2));
  console.log(`\n${failed.length ? `✗ ${failed.length} check(s) failed` : '✅ all checks passed'}. Report: eval/results-${MODE}.json\n`);
  process.exitCode = failed.length ? 1 : 0;
};

main()
  .catch((err) => {
    console.error('\n❌ Evaluation crashed:', err);
    process.exitCode = 2;
  })
  .finally(() => pool.end());
