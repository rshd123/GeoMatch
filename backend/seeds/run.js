// Seed / reset the GeoMatch database with demo data.
//
//   npm run db:seed            load (or reload) all sample data
//   npm run db:seed -- --force also wipe relief tables that contain non-sample (real) rows
//
// Everything runs in ONE transaction: if any step fails, nothing changes.
// Run `npm run db:migrate` first.

const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const SEEDS_DIR = __dirname;
const FORCE = process.argv.includes('--force');

const pool = new Pool({
  host: process.env.DB_HOST,
  port: parseInt(process.env.DB_PORT, 10),
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME,
});

const readSql = (file) => fs.readFileSync(path.join(SEEDS_DIR, file), 'utf8');

// Demo login accounts (login = name + phone). Created only if the phone number is not taken.
// For the demo only: anyone who knows a name + phone can log in, so change these before real use.
const DEMO_ACCOUNTS = [
  { full_name: 'Relief Manager', phone: '9000088888', role: 'manager' },
  { full_name: 'Demo Customer', phone: '9000077777', role: 'customer' },
];

const demoAccounts = async (client) => {
  let created = 0;
  for (const a of DEMO_ACCOUNTS) {
    const r = await client.query(
      `INSERT INTO users (full_name, phone, phone_norm, role)
       SELECT $1::varchar, $2::varchar, $3::varchar, $4::varchar
       WHERE NOT EXISTS (
         SELECT 1 FROM users WHERE phone_norm = $3 AND role IN ('customer', 'manager', 'admin')
       )`,
      [a.full_name, `+91 ${a.phone.slice(0, 5)} ${a.phone.slice(5)}`, a.phone, a.role]
    );
    created += r.rowCount;
    // demo accounts belong to the seed: keep their name as listed above (it is part of the login)
    await client.query('UPDATE users SET full_name = $1 WHERE phone_norm = $2 AND role = $3', [a.full_name, a.phone, a.role]);
  }
  return `${created} created, ${DEMO_ACCOUNTS.length - created} already existed`;
};

// Relief tables wiped on every seed, children first.
const RELIEF_TABLES = [
  'request_events',
  'customer_messages',
  'request_updates',
  'assignment_resources',
  'assignments',
  'help_requests',
  'resources',
  'relief_centres',
  'volunteers',
  'flood_zones',
  'flooded_streets_2015',
];

const guardRealData = async (client) => {
  const { rows } = await client.query(`
    SELECT
      (SELECT COUNT(*) FROM help_requests  WHERE NOT is_sample)::int AS requests,
      (SELECT COUNT(*) FROM volunteers     WHERE NOT is_sample)::int AS volunteers,
      (SELECT COUNT(*) FROM relief_centres WHERE NOT is_sample)::int AS centres,
      (SELECT COUNT(*) FROM request_updates WHERE NOT is_sample)::int AS updates,
      (SELECT COUNT(*) FROM customer_messages WHERE NOT is_sample)::int AS messages
  `);
  const real = rows[0];
  const total = real.requests + real.volunteers + real.centres + real.updates + real.messages;
  if (total > 0 && !FORCE) {
    throw new Error(
      `Found non-sample data (requests: ${real.requests}, volunteers: ${real.volunteers}, ` +
        `centres: ${real.centres}, updates: ${real.updates}, messages: ${real.messages}). Seeding would delete it. ` +
        'Re-run with --force if that is intended.'
    );
  }
};

const resetRelief = async (client) => {
  await client.query(`TRUNCATE ${RELIEF_TABLES.join(', ')} RESTART IDENTITY CASCADE`);
  // reset = rain stops: new messages wait until an admin starts "Simulate heavy rain" again
  await client.query(
    `INSERT INTO app_settings (key, value) VALUES ('rain_active', 'false')
     ON CONFLICT (key) DO UPDATE SET value = 'false', updated_at = NOW()`
  );
};

const loadFloodedStreets = async (client) => {
  const file = path.join(SEEDS_DIR, 'data', 'chennai_flooded_streets_2015.geojson');
  const geojson = fs.readFileSync(file, 'utf8');
  const res = await client.query(
    `INSERT INTO flooded_streets_2015 (osm_id, street_type, geom)
     SELECT (f->'properties'->>'osm_id')::bigint,
            f->'properties'->>'street_type',
            ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(f->>'geometry'), 4326))::geography
     FROM jsonb_array_elements($1::jsonb->'features') AS f`,
    [geojson]
  );
  return `${res.rowCount} streets`;
};

const STEPS = [
  { name: 'Check for real (non-sample) data', run: guardRealData },
  { name: 'Reset relief tables', run: resetRelief },
  { name: 'Chennai areas', run: (c) => c.query(readSql('01_chennai_areas.sql')) },
  { name: 'Live-map drivers (one per Chennai area)', run: (c) => c.query(readSql('seed_drivers.sql')) },
  { name: 'Demo login accounts (manager + customer)', run: demoAccounts },
  { name: 'Flooded streets, 2 Dec 2015', run: loadFloodedStreets },
  { name: 'Build flood zones (hex grid)', run: (c) => c.query(readSql('02_build_flood_zones.sql')) },
  { name: 'Volunteers, relief centres, resources', run: (c) => c.query(readSql('03_volunteers_resources.sql')) },
];

const summary = async (client) => {
  const { rows } = await client.query(`
    SELECT 'chennai_areas' AS t, COUNT(*)::int AS n FROM chennai_areas
    UNION ALL SELECT 'flooded_streets_2015', COUNT(*) FROM flooded_streets_2015
    UNION ALL SELECT 'flood_zones (high)',   COUNT(*) FROM flood_zones WHERE risk_level = 'high'
    UNION ALL SELECT 'flood_zones (medium)', COUNT(*) FROM flood_zones WHERE risk_level = 'medium'
    UNION ALL SELECT 'flood_zones (low)',    COUNT(*) FROM flood_zones WHERE risk_level = 'low'
    UNION ALL SELECT 'volunteers',           COUNT(*) FROM volunteers
    UNION ALL SELECT 'relief_centres',       COUNT(*) FROM relief_centres
    UNION ALL SELECT 'resources',            COUNT(*) FROM resources
  `);
  console.log('\nSummary:');
  rows.forEach((r) => console.log(`  ${r.t.padEnd(24)} ${r.n}`));

  const top = await client.query(`
    SELECT name, COUNT(*)::int AS cells, ROUND(SUM(flooded_length_m) / 1000, 1) AS km
    FROM flood_zones WHERE risk_level = 'high'
    GROUP BY name ORDER BY km DESC LIMIT 8
  `);
  console.log('\nAreas with the most high-risk flood cells (2015 data):');
  top.rows.forEach((r) => console.log(`  ${r.name.padEnd(18)} ${r.cells} cells, ${r.km} km flooded street`));
};

const main = async () => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const step of STEPS) {
      process.stdout.write(`▶  ${step.name}... `);
      const result = await step.run(client);
      console.log(`✓${typeof result === 'string' ? ` (${result})` : ''}`);
    }
    await summary(client);
    await client.query('COMMIT');
    console.log('\n✅ Seed completed');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error(`\n❌ Seed failed, nothing was changed: ${err.message}`);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
};

main();
