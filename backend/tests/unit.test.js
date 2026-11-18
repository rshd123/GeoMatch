// Unit tests: no database, no AI. Run with `npm test`.
const test = require('node:test');
const assert = require('node:assert/strict');

const { redactContacts } = require('../services/privacy');
const { normaliseParse, buildAreaIndex, matchArea } = require('../services/parserSchema');
const { keywordParse } = require('../services/keywordParser');
const { scoreCandidate, quantityFor } = require('../services/matching');
const { heuristicSame, templateExplanation } = require('../services/ai');

const AREAS = [
  { name: 'Velachery', tamil_name: 'வேளச்சேரி', aliases: ['velachery', 'velacheri'] },
  { name: 'T. Nagar', tamil_name: 'தியாகராய நகர்', aliases: ['t nagar', 'tnagar'] },
  { name: 'Kotturpuram', tamil_name: 'கோட்டூர்புரம்', aliases: ['kotturpuram'] },
  { name: 'Mudichur', tamil_name: 'முடிச்சூர்', aliases: ['mudichur'] },
  { name: 'Madipakkam', tamil_name: 'மடிப்பாக்கம்', aliases: ['madipakkam'] },
];
const areaIndex = buildAreaIndex(AREAS);

test('privacy: phone numbers removed and kept aside, small numbers untouched', () => {
  const { text, phones } = redactContacts('Madipakkam Ram Nagar 3rd street, 5 people. Call 90000 99999 or +91 98400-12345');
  assert.equal(phones.length, 2);
  assert.ok(!text.includes('99999') && !text.includes('12345'));
  assert.ok(text.includes('3rd street') && text.includes('5 people'));
  assert.equal(redactContacts('mail me at a.b@example.com').text, 'mail me at [email]');
});

test('areas: spellings, Tamil names and dots all map to one name', () => {
  assert.equal(matchArea('T Nagar', areaIndex), 'T. Nagar');
  assert.equal(matchArea('t.nagar', areaIndex), 'T. Nagar');
  assert.equal(matchArea('Atlantis', areaIndex), null);
});

test('validator: bad AI output becomes safe defaults', () => {
  const p = normaliseParse(
    { is_request: 'yes', area: 'Velachery', people: -3, need: 'boat please', urgency: 9, special_needs: ['pregnant', 'vip'], summary: 'null' },
    { text: 'x', areaIndex, parsedBy: 'llm' }
  );
  assert.equal(p.is_request, true);       // non-boolean -> default true
  assert.equal(p.area, 'Velachery');
  assert.equal(p.people, null);           // negative -> null
  assert.equal(p.need, 'other');          // unknown need -> other
  assert.equal(p.urgency, 3);             // out of range -> default
  assert.deepEqual(p.special_needs, ['pregnant']);
  assert.equal(p.summary, null);
});

test('validator: an update is never also a request', () => {
  const p = normaliseParse({ is_request: true, is_update: true }, { text: 'x', areaIndex, parsedBy: 'llm' });
  assert.equal(p.is_request, false);
  assert.equal(p.is_update, true);
});

test('keyword fallback: rescue with pregnant woman', () => {
  const r = keywordParse('We are stuck at Vijaya Nagar 3rd Street, Velachery. 5 of us, including a pregnant lady. Please help', AREAS);
  assert.equal(r.area, 'Velachery');
  assert.equal(r.people, 5);
  assert.equal(r.need, 'rescue');
  assert.ok(r.special_needs.includes('pregnant'));
  assert.equal(r.urgency, 5);
});

test('keyword fallback: families estimated as 4 people each', () => {
  const r = keywordParse('10 families stuck in Lakshmi Nagar, Mudichur. There are children with us.', AREAS);
  assert.equal(r.area, 'Mudichur');
  assert.equal(r.people, 40);
  assert.equal(r.people_is_estimate, true);
  assert.ok(r.special_needs.includes('children'));
});

test('keyword fallback: warnings and updates are not requests', () => {
  assert.equal(keywordParse('Stay safe Chennai! Avoid Velachery main road', AREAS).is_request, false);
  const u = keywordParse('Update: the Velachery family has been rescued', AREAS);
  assert.equal(u.is_update, true);
  assert.equal(u.is_request, false);
});

test('matching: capacity and medical kit change the score', () => {
  const request = { need_type: 'rescue', people_count: 5, special_needs: ['pregnant'] };
  const small = scoreCandidate({ distance_m: '1000', max_people: 2, matching_resources: ['boat'], has_medical_kit: false }, request);
  const fits = scoreCandidate({ distance_m: '2500', max_people: 8, matching_resources: ['boat'], has_medical_kit: true }, request);
  assert.equal(small.capacity_ok, false);
  assert.equal(small.score, 3);   // 1 km + 2 penalty
  assert.equal(fits.score, 1.5);  // 2.5 km - 1 bonus
  assert.ok(fits.score < small.score, 'a boat that fits everyone and carries a medical kit should win');
});

test('matching: stock quantities per request', () => {
  assert.equal(quantityFor('boat', { people_count: 12 }), 1);
  assert.equal(quantityFor('food_packets', { people_count: 12 }), 12);
  assert.equal(quantityFor('food_packets', { people_count: null }), 10);
});

test('duplicates: rule-based fallback', () => {
  const a = { area: 'Kotturpuram', need_type: 'rescue', address_text: 'Chitra Nagar', people_count: 3 };
  assert.equal(heuristicSame(a, { ...a, address_text: 'Chitra Nagar' }).same, true);
  assert.equal(heuristicSame(a, { ...a, address_text: 'Gandhi Nagar' }).same, false);
  assert.equal(heuristicSame(a, { ...a, people_count: 9 }).same, false);
});

test('duplicates: rule-based fallback uses message words when there is no address', () => {
  const base = { area: 'Vyasarpadi', need_type: 'food', address_text: null, people_count: 50 };
  const m1 = { ...base, raw_message: 'Vyasarpadi Kalyanapuram - over 50 people without food for 2 days, no one has reached us' };
  const m2 = { ...base, raw_message: 'Kalyanapuram, Vyasarpadi: over 50 people without food for 2 days, nobody came' };
  const other = { ...base, raw_message: 'Vyasarpadi bus depot: 50 people sheltering, need rice and dal' };
  assert.equal(heuristicSame(m1, m2).same, true);
  assert.equal(heuristicSame(m1, other).same, false);
});

test('explanation template never needs the AI', () => {
  const s = templateExplanation({ distance_km: 1.2, resources: ['boat'], capacity: 8, capacity_ok: true, people: 5,
    special_needs: ['pregnant'], flood_risk: 'high', other_options: '2 other volunteer(s), nearest 3.4 km' });
  assert.match(s, /\{VOLUNTEER\} chosen: 1\.2 km away with boat/);
  assert.match(s, /pregnant/);
});

test('login: phone numbers normalised, names compared loosely', () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-secret';
  const { normalisePhone, normaliseName } = require('../services/auth');
  for (const p of ['+91 98400 12345', '+91-98400-12345', '09840012345', '9840012345', '919840012345']) {
    assert.equal(normalisePhone(p), '9840012345', p);
  }
  for (const bad of ['12345', '1234567890', '+1 555 123 4567', '', null, '98400 1234']) {
    assert.equal(normalisePhone(bad), null, String(bad));
  }
  assert.equal(normaliseName('  Ravi   KUMAR '), normaliseName('ravi kumar'));
});
