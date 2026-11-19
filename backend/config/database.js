const { Pool } = require('pg');
require('dotenv').config({ quiet: true });

// Set LOG_QUERIES=false to silence per-query logs (e.g. for tests and scripts)
const LOG_QUERIES = process.env.LOG_QUERIES !== 'false';

const pool = new Pool({
  host: process.env.DB_HOST,
  port: parseInt(process.env.DB_PORT),
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 2000,
});

pool.on('connect', () => {
  if (LOG_QUERIES) console.log('Connected to PostgreSQL');
});

pool.on('error', (err) => {
  console.error('Unexpected database error', err);
  process.exit(-1);
});

const query = async (text, params) => {
  const start = Date.now();
  const res = await pool.query(text, params);
  const duration = Date.now() - start;
  if (LOG_QUERIES) console.log('Executed query', { text: text.substring(0, 100), duration, rows: res.rowCount });
  return res;
};

const getClient = async () => {
  const client = await pool.connect();
  const originalQuery = client.query.bind(client);
  const originalRelease = client.release.bind(client);

  client.query = async (...args) => {
    const start = Date.now();
    const res = await originalQuery(...args);
    const duration = Date.now() - start;
    if (LOG_QUERIES) console.log('Client query', { text: String(args[0]?.text ?? args[0]).substring(0, 100), duration, rows: res.rowCount });
    return res;
  };

  client.release = () => {
    client.query = originalQuery;
    client.release = originalRelease;
    return originalRelease();
  };

  return client;
};

const testConnection = async () => {
  try {
    const res = await pool.query('SELECT NOW() as current_time, version()');
    console.log('Database connection successful:', res.rows[0].current_time);
    console.log('PostgreSQL version:', res.rows[0].version.split(' ')[0]);
    return true;
  } catch (err) {
    console.error('Database connection failed:', err.message);
    return false;
  }
};

module.exports = {
  pool,
  query,
  getClient,
  testConnection,
};