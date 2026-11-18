// API integration tests. Run with `npm run test:api` (needs the database container, runs WITHOUT the AI).
// Uses a SEPARATE database `geomatch_test` (created, migrated and seeded here), so your real
// `geomatch` data is never touched.
process.env.LOG_QUERIES = 'false';
process.env.GROQ_API_KEY = '';
process.env.AI_LIMIT_PER_MIN = '1000';
process.env.CUSTOMER_LIMIT_PER_MIN = '1000';
process.env.AUTH_LIMIT_PER_MIN = '1000';
process.env.DB_NAME = 'geomatch_test';
process.env.AUTO_ASSIGN = 'false'; // most tests assign by hand; the auto-assign test switches it on
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), quiet: true }); // does not override the above

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawnSync } = require('child_process');
const { Client } = require('pg');

let server;
let base;
const tokens = {};
const testPhones = {};

const api = async (method, url, body, token) => {
  const res = await fetch(base + url, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
};
const asManager = (m, u, b) => api(m, u, b, tokens.manager);
const asCustomer = (m, u, b) => api(m, u, b, tokens.customer);

const runNode = (script, args = []) => {
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', script), ...args], { encoding: 'utf8', env: process.env });
  assert.equal(r.status, 0, `${script} failed:\n${r.stdout}\n${r.stderr}`);
};

test.before(async () => {
  // create the test database if needed
  const admin = new Client({
    host: process.env.DB_HOST, port: parseInt(process.env.DB_PORT, 10),
    user: process.env.DB_USER, password: process.env.DB_PASS, database: 'postgres',
  });
  await admin.connect();
  const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', ['geomatch_test']);
  if (!exists.rowCount) await admin.query('CREATE DATABASE geomatch_test');
  await admin.end();

  runNode('migrations/migrate.js', ['up']);
  runNode('seeds/run.js', ['--force']);

  const app = require('../index');
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://localhost:${server.address().port}/api`;

  const m = await api('POST', '/auth/login', { full_name: 'Relief Manager', phone: '9000088888', role: 'manager' });
  assert.equal(m.status, 200, JSON.stringify(m.body));
  tokens.manager = m.body.token;
  // unique test numbers each run (6xxxxxxxxx is a valid mobile prefix)
  const n = String(Date.now()).slice(-8);
  testPhones.customer = `+91 6${n}1`;
  testPhones.customer2 = `6${n}2`;
  const c = await api('POST', '/auth/login', { full_name: 'Test Customer', phone: testPhones.customer, role: 'customer' });
  assert.equal(c.status, 201, JSON.stringify(c.body)); // first login creates the account
  tokens.customer = c.body.token;
  const c2 = await api('POST', '/auth/login', { full_name: 'Other Customer', phone: testPhones.customer2, role: 'customer' });
  tokens.customer2 = c2.body.token;
  assert.equal((await asManager('POST', '/relief/rain', { active: true })).status, 200);
});

test.after(async () => {
  server?.close();
  await require('../config/database').pool.end();
});

test('auth: name + phone login, same person next time, mismatches rejected, no admin self sign-up', async () => {
  const me = await asCustomer('GET', '/auth/me');
  assert.equal(me.body.user.role, 'customer');
  assert.equal(me.body.user.full_name, 'Test Customer');
  assert.equal(me.body.user.email, undefined);

  // same person again (different spacing / capitals / phone format) -> same account, 200 not 201
  const digits = testPhones.customer.replace(/\D/g, '').slice(-10);
  const again = await api('POST', '/auth/login', { full_name: '  test   CUSTOMER ', phone: `0${digits}`, role: 'customer' });
  assert.equal(again.status, 200);
  assert.equal(again.body.user.id, me.body.user.id);

  // same phone, different name -> rejected
  assert.equal((await api('POST', '/auth/login', { full_name: 'Someone Else', phone: digits, role: 'customer' })).status, 401);
  // customer number at the admin door, admin number at the customer door
  assert.equal((await api('POST', '/auth/login', { full_name: 'Test Customer', phone: digits, role: 'manager' })).status, 403);
  assert.equal((await api('POST', '/auth/login', { full_name: 'Relief Manager', phone: '9000088888', role: 'customer' })).status, 403);
  // unknown admin -> no account is created
  const fakeAdmin = await api('POST', '/auth/login', { full_name: 'Fake Admin', phone: '9123400000', role: 'manager' });
  assert.equal(fakeAdmin.status, 401);
  assert.equal((await api('POST', '/auth/login', { full_name: 'Fake Admin', phone: '9123400000', role: 'manager' })).status, 401);
  // bad input
  assert.equal((await api('POST', '/auth/login', { full_name: 'X', phone: '9000012345', role: 'customer' })).status, 400);
  assert.equal((await api('POST', '/auth/login', { full_name: 'Valid Name', phone: '12345', role: 'customer' })).status, 400);
  assert.equal((await api('POST', '/auth/login', { full_name: 'Valid Name', phone: '9000012345', role: 'driver' })).status, 400);

  assert.equal((await api('GET', '/auth/me')).status, 401);
  assert.equal((await api('GET', '/requests', null, `${tokens.manager.slice(0, -2)}xx`)).status, 401);

  // only an admin can add an admin
  assert.equal((await asCustomer('POST', '/auth/managers', { full_name: 'M Two', phone: '9123411111' })).status, 403);
  const m2 = await asManager('POST', '/auth/managers', { full_name: 'M Two', phone: `7${String(Date.now()).slice(-9)}` });
  assert.equal(m2.status, 201);
  assert.equal(m2.body.user.role, 'manager');
});

test('roles: who can call what', async () => {
  // public
  assert.equal((await api('GET', '/flood-zones')).status, 200);
  // not logged in
  assert.equal((await api('GET', '/requests')).status, 401);
  assert.equal((await api('POST', '/requests/parse', { message: 'help' })).status, 401);
  // the old mock headers no longer work
  const fake = await fetch(`${base}/drivers`, { headers: { 'x-user-id': 'x', 'x-user-role': 'admin', 'x-admin': 'true' } });
  assert.equal(fake.status, 401);
  // customers cannot see the dashboard
  for (const url of ['/requests', '/volunteers', '/resources', '/gaps', '/stats', '/drivers']) {
    assert.equal((await asCustomer('GET', url)).status, 403, url);
  }
  assert.equal((await asCustomer('POST', '/demo/reset')).status, 403);
  // managers do not send messages (customers do)
  assert.equal((await asManager('POST', '/requests/parse', { message: 'help' })).status, 403);
  assert.equal((await asManager('GET', '/my/requests')).status, 403);
  // managers see everything
  for (const url of ['/requests', '/volunteers', '/relief-centres', '/resources', '/hotspots', '/gaps', '/stats', '/updates', '/drivers']) {
    assert.equal((await asManager('GET', url)).status, 200, url);
  }
});

test('map layers have the expected shape', async () => {
  const z = await api('GET', '/flood-zones');
  assert.equal(z.body.type, 'FeatureCollection');
  assert.ok(z.body.features.length > 400);
  assert.equal((await asManager('GET', '/volunteers')).body.volunteers.length, 13);
  assert.equal((await asManager('GET', '/drivers')).body.drivers.length, 47);
  const r = await asManager('GET', '/resources');
  assert.ok(r.body.totals.boat.available >= 1);
  assert.ok(r.body.low_stock.length >= 1);
});

test('validation errors use one format', async () => {
  const bad = await asCustomer('POST', '/requests/parse', { message: '' });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.status, 400);
  assert.equal((await asManager('GET', '/requests/abc')).status, 400);
  assert.equal((await asManager('GET', '/requests/999999')).status, 404);
  assert.equal((await asManager('GET', '/requests?status=bogus')).status, 400);
  assert.equal((await api('GET', '/nope')).status, 404);
  const badJson = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{oops' });
  assert.equal(badJson.status, 400);
});

test('customer message -> duplicate from another customer -> manager assigns -> customer sees it', async () => {
  const first = await asCustomer('POST', '/requests/parse', {
    message: 'We are stuck at Vijaya Nagar 3rd Street, Velachery. 5 of us, including a pregnant lady. Please help',
  });
  assert.equal(first.status, 201);
  const id = first.body.request.id;
  assert.equal(first.body.request.area, 'Velachery');

  const dup = await api('POST', '/requests/parse', {
    message: 'Family of 5 stuck at Vijaya Nagar 3rd Street, Velachery, one pregnant lady, please send a boat',
  }, tokens.customer2);
  assert.equal(dup.body.duplicate.duplicate_of, id);

  // each customer only sees their own requests
  const mine = await asCustomer('GET', '/my/requests');
  assert.ok(mine.body.requests.some((r) => r.id === id));
  assert.ok(!mine.body.requests.some((r) => r.id === dup.body.request.id));
  assert.equal(mine.body.requests.find((r) => r.id === id).effective_status, 'new');

  // call-back phone comes from the customer profile when the message has none
  const detail = await asManager('GET', `/requests/${id}`);
  assert.equal(detail.body.duplicates.length, 1);

  const a = await asManager('POST', `/requests/${id}/assign`, {});
  assert.equal(a.status, 201);
  assert.ok(a.body.explanation.includes(a.body.volunteer.name));

  const after = (await asCustomer('GET', '/my/requests')).body.requests.find((r) => r.id === id);
  assert.equal(after.effective_status, 'assigned');
  assert.equal(after.volunteer_name, a.body.volunteer.name);
  // the second customer's duplicate shows the same progress
  const theirs = (await api('GET', '/my/requests', null, tokens.customer2)).body.requests[0];
  assert.equal(theirs.effective_status, 'assigned');

  await asManager('POST', `/assignments/${a.body.assignment_id}/complete`);
  const done = (await asCustomer('GET', '/my/requests')).body.requests.find((r) => r.id === id);
  assert.equal(done.effective_status, 'done');
});

test('customer status update is linked, then confirmed by a manager', async () => {
  const req = await asCustomer('POST', '/requests/parse', {
    message: 'Chest-deep water in Chitra Nagar, Kotturpuram. We are 3 people, one is disabled. Need a boat immediately.',
  });
  const upd = await asCustomer('POST', '/requests/parse', {
    message: 'Update: the family of 3 in Chitra Nagar, Kotturpuram has been rescued. Thanks!',
  });
  assert.equal(upd.body.type, 'update');
  assert.equal(upd.body.update.matched_request_id, req.body.request.id);
  const u = (await asManager('GET', '/updates')).body.updates.find((x) => x.id === upd.body.update.update_id);
  assert.equal(u.request_status, 'new'); // not closed until confirmed
  assert.equal((await asManager('POST', `/updates/${u.id}/confirm`)).status, 200);
  const r = (await asCustomer('GET', '/my/requests')).body.requests.find((x) => x.id === req.body.request.id);
  assert.equal(r.effective_status, 'done');
});

test('coverage: hotspots and gaps', async () => {
  await asCustomer('POST', '/requests/parse', { message: 'More than 50 people in Kalyanapuram, Vyasarpadi have had no food.' });
  await api('POST', '/requests/parse', { message: '20 people near Vyasarpadi bus depot, no drinking water for 2 days' }, tokens.customer2);
  assert.ok((await asManager('GET', '/hotspots')).body.hotspots.some((x) => x.area === 'Vyasarpadi'));
  assert.ok((await asManager('GET', '/gaps')).body.areas.some((x) => x.area === 'Vyasarpadi'));
});

test('demo: next feeds sample messages, reset restores data (manager only)', async () => {
  const n = await asManager('POST', '/demo/next');
  assert.equal(n.body.done, false);
  const r = await asManager('POST', '/demo/reset');
  assert.equal(r.body.reset, true);
  const stats = (await asManager('GET', '/stats')).body;
  assert.equal(stats.open_requests, 0);
  assert.equal(stats.rain.active, false); // reset stops the rain
  await asManager('POST', '/relief/rain', { active: true });
});

test('auto-assign + messages + workflow: customer sends, AI assigns, both sides see every step', async () => {
  process.env.AUTO_ASSIGN = 'true';
  try {
    // an update sent before any request exists must still be visible (this was the reported bug)
    const early = await asCustomer('POST', '/requests/parse', {
      message: 'Update: the family at Gandhi Nagar, Adyar has been rescued. Thanks!',
    });
    assert.equal(early.body.type, 'update');
    assert.ok(early.body.message_id);

    const sent = await asCustomer('POST', '/requests/parse', {
      message: 'Chest-deep water at Lakshmi Nagar, Mudichur. 4 of us including an elderly man. Need a boat now.',
    });
    assert.equal(sent.status, 201);
    assert.ok(sent.body.assignment, 'a volunteer should be assigned automatically');
    const reqId = sent.body.request.id;
    assert.equal(sent.body.request.status, 'assigned');

    // the customer sees both messages, with plain status
    const mine = (await asCustomer('GET', '/my/messages')).body.messages;
    const mUpdate = mine.find((m) => m.id === early.body.message_id);
    const mReq = mine.find((m) => m.id === sent.body.message_id);
    assert.equal(mUpdate.outcome, 'update');
    assert.equal(mReq.outcome, 'request');
    assert.equal(mReq.effective_status, 'assigned');
    assert.equal(mReq.volunteer_name, sent.body.assignment.volunteer.name);

    // the admin inbox shows them with the customer's name
    const inbox = (await asManager('GET', '/messages')).body.messages;
    const inboxReq = inbox.find((m) => m.id === sent.body.message_id);
    assert.equal(inboxReq.customer_name, 'Test Customer');
    assert.ok(inbox.some((m) => m.id === early.body.message_id));

    // workflow card: every step, in order
    const card = (await asManager('GET', `/messages/${sent.body.message_id}`)).body;
    assert.equal(card.request.id, reqId);
    const steps = card.timeline.map((e) => e.event);
    assert.deepEqual(steps, ['received', 'parsed', 'located', 'duplicate_check', 'auto_assigned']);
    assert.ok(card.timeline[4].detail.explanation.includes(sent.body.assignment.volunteer.name));

    // a duplicate from another customer joins the request instead of sending a second volunteer
    const dup = await api('POST', '/requests/parse', {
      // tests run without the AI: keep the same people count so the rule-based check can match it
      message: '4 of us stuck at Lakshmi Nagar, Mudichur, chest-deep water, including an elderly man. Please send a boat',
    }, tokens.customer2);
    assert.equal(dup.body.duplicate.is_duplicate, true);
    assert.equal(dup.body.assignment, null);
    const dupCard = (await asManager('GET', `/messages/${dup.body.message_id}`)).body;
    assert.equal(dupCard.message.outcome, 'duplicate');
    assert.equal(dupCard.request.id, reqId); // shows the request it was merged into
    assert.ok(dupCard.timeline.some((e) => e.event === 'duplicate_joined'));
    assert.equal((await api('GET', '/my/messages', null, tokens.customer2)).body.messages[0].effective_status, 'assigned');

    // completing adds the last step
    const active = (await asManager('GET', `/requests/${reqId}`)).body.assignment;
    await asManager('POST', `/assignments/${active.id}/complete`);
    const tl = (await asManager('GET', `/requests/${reqId}/timeline`)).body.timeline.map((e) => e.event);
    assert.equal(tl[tl.length - 1], 'completed');

    // the update tab links to the message's workflow
    const upd = (await asManager('GET', '/updates')).body.updates.find((u) => u.id === early.body.update.update_id);
    assert.equal(upd.message_id, early.body.message_id);

    // a request with no volunteer nearby is recorded, not failed
    const far = await asCustomer('POST', '/requests/parse', { message: '30 people in Kalyanapuram, Vyasarpadi with no food since yesterday' });
    assert.equal(far.status, 201);
    const farTl = (await asManager('GET', `/requests/${far.body.request.id}/timeline`)).body.timeline.map((e) => e.event);
    assert.ok(farTl.includes('auto_assigned') || farTl.includes('no_volunteer'));
  } finally {
    process.env.AUTO_ASSIGN = 'false';
  }
});

test('nearby riders: customers only, no contact details, assigned volunteer marked', async () => {
  // a customer with no located request and no location: empty, not an error
  const fresh = await api('POST', '/auth/login', { full_name: 'Fresh Customer', phone: `8${String(Date.now()).slice(-9)}`, role: 'customer' });
  const none = await api('GET', '/my/nearby', null, fresh.body.token);
  assert.equal(none.status, 200);
  assert.equal(none.body.centre, null);

  assert.equal((await asManager('GET', '/my/nearby')).status, 403);
  assert.equal((await api('GET', '/my/nearby')).status, 401);
  assert.equal((await asCustomer('GET', '/my/nearby?lat=19.07&lng=72.87')).status, 422); // Mumbai
  assert.equal((await asCustomer('GET', '/my/nearby?lat=abc&lng=80.2')).status, 400);

  // browser location in Velachery
  const here = await asCustomer('GET', '/my/nearby?lat=12.9775&lng=80.2207');
  assert.equal(here.status, 200);
  assert.ok(here.body.riders.length > 0);
  assert.ok(here.body.riders.every((r) => Number(r.distance_km) <= 5));
  assert.ok(here.body.riders.some((r) => r.kind === 'volunteer') && here.body.riders.some((r) => r.kind === 'driver'));
  const json = JSON.stringify(here.body);
  assert.ok(!/phone|\+91|90000/.test(json), 'no phone numbers in the response');

  // after an automatic assignment, the volunteer coming to this customer is marked and listed first
  process.env.AUTO_ASSIGN = 'true';
  try {
    const sent = await api('POST', '/requests/parse', {
      message: 'Water entering our house at Gandhi Nagar, Adyar. 2 elderly people, need a boat to get out.',
    }, fresh.body.token);
    const near = await api('GET', '/my/nearby', null, fresh.body.token);
    assert.ok(near.body.centre);
    if (sent.body.assignment) {
      assert.equal(near.body.riders[0].coming_to_you, true);
      assert.equal(near.body.riders[0].name, sent.body.assignment.volunteer.name);
    }
    assert.equal(near.body.riders.filter((r) => r.coming_to_you).length, sent.body.assignment ? 1 : 0);
  } finally {
    process.env.AUTO_ASSIGN = 'false';
  }
});

test('simulate heavy rain: messages wait until an admin starts it, then run in arrival order', async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  assert.equal((await asCustomer('POST', '/relief/rain', { active: true })).status, 403); // customers cannot start it
  assert.equal((await asManager('POST', '/relief/rain', { active: 'yes' })).status, 400);

  const off = await asManager('POST', '/relief/rain', { active: false });
  assert.equal(off.body.active, false);

  const before = (await asManager('GET', '/stats')).body;
  const first = await asCustomer('POST', '/requests/parse', { message: 'Saidapet Jones Road near the bridge, 2 old people stuck, water entering the house.' });
  const second = await api('POST', '/requests/parse', { message: '6 of us at Kandhanchavadi, Perungudi, with a 4 month old baby. Need milk powder and food' }, tokens.customer2);
  assert.equal(first.status, 202);
  assert.equal(first.body.type, 'pending');
  assert.equal(second.body.type, 'pending');

  // nothing processed: no new requests, both sides see "pending"
  await sleep(300);
  const during = (await asManager('GET', '/stats')).body;
  assert.equal(during.open_requests + during.assigned_requests, before.open_requests + before.assigned_requests);
  assert.equal(during.rain.pending, 2);
  const mine = (await asCustomer('GET', '/my/messages')).body.messages.find((m) => m.id === first.body.message_id);
  assert.equal(mine.outcome, 'pending');
  assert.equal(mine.request_id, null);
  const inbox = (await asManager('GET', '/messages')).body.messages.find((m) => m.id === first.body.message_id);
  assert.equal(inbox.outcome, 'pending');

  // start: the worker processes the queue in arrival order
  const on = await asManager('POST', '/relief/rain', { active: true });
  assert.equal(on.body.active, true);
  for (let i = 0; i < 50 && (await asManager('GET', '/relief/rain')).body.pending > 0; i++) await sleep(100);
  assert.equal((await asManager('GET', '/relief/rain')).body.pending, 0);

  const a = (await asManager('GET', `/messages/${first.body.message_id}`)).body;
  const b = (await asManager('GET', `/messages/${second.body.message_id}`)).body;
  assert.equal(a.message.outcome, 'request');
  assert.equal(b.message.outcome, 'request');
  assert.ok(a.message.request_id < b.message.request_id, 'processed in the order they arrived');
  const received = a.timeline.find((e) => e.event === 'received');
  assert.ok(received.detail.received_at, 'timeline shows when it really arrived');
  assert.ok(received.detail.waited_s >= 0);

  // while rain is on and the queue is empty, new messages are processed straight away
  const live = await asCustomer('POST', '/requests/parse', { message: 'Medavakkam Jalladianpet - 8 people need drinking water, no water for 2 days' });
  assert.equal(live.status, 201);
  assert.equal(live.body.type, 'request');
});
