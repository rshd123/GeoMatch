const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({
  host: process.env.DB_HOST,
  port: parseInt(process.env.DB_PORT),
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME,
});

const MIGRATIONS_DIR = __dirname;

const runMigrations = async () => {
  const client = await pool.connect();
  
  try {
    // Create migrations tracking table
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id SERIAL PRIMARY KEY,
        filename VARCHAR(255) UNIQUE NOT NULL,
        executed_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);

    // Get list of migration files
    const files = fs.readdirSync(MIGRATIONS_DIR)
      .filter(f => f.endsWith('.sql'))
      .sort();

    // Get already executed migrations
    const executed = await client.query('SELECT filename FROM schema_migrations');
    const executedSet = new Set(executed.rows.map(r => r.filename));

    for (const file of files) {
      if (executedSet.has(file)) {
        console.log(`⏭  Skipping ${file} (already executed)`);
        continue;
      }

      console.log(`▶  Running ${file}...`);
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
        await client.query('COMMIT');
        console.log(`✓  Completed ${file}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }

    console.log('\n✅ All migrations completed successfully');
  } catch (err) {
    console.error('\n❌ Migration failed:', err.message);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
};

const rollbackLast = async () => {
  const client = await pool.connect();
  
  try {
    const result = await client.query(`
      SELECT filename FROM schema_migrations 
      ORDER BY executed_at DESC LIMIT 1
    `);
    
    if (result.rows.length === 0) {
      console.log('No migrations to rollback');
      return;
    }

    const lastMigration = result.rows[0].filename;
    console.log(`Rolling back ${lastMigration}...`);
    
    // For safety, we only track - actual rollback SQL would need separate down files
    await client.query('DELETE FROM schema_migrations WHERE filename = $1', [lastMigration]);
    console.log(`✓ Removed ${lastMigration} from migration history`);
    console.log('⚠  Note: Schema changes were NOT reverted. Create down migrations for full rollback.');
  } catch (err) {
    console.error('Rollback failed:', err.message);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
};

const status = async () => {
  const client = await pool.connect();
  
  try {
    const files = fs.readdirSync(MIGRATIONS_DIR)
      .filter(f => f.endsWith('.sql'))
      .sort();

    const executed = await client.query('SELECT filename, executed_at FROM schema_migrations ORDER BY executed_at');
    const executedMap = new Map(executed.rows.map(r => [r.filename, r.executed_at]));

    console.log('\n📋 Migration Status:');
    console.log('─'.repeat(60));
    
    for (const file of files) {
      const executedAt = executedMap.get(file);
      if (executedAt) {
        console.log(`✓  ${file}  (executed: ${executedAt})`);
      } else {
        console.log(`○  ${file}  (pending)`);
      }
    }
    console.log('─'.repeat(60));
  } catch (err) {
    console.error('Status check failed:', err.message);
  } finally {
    client.release();
    await pool.end();
  }
};

// CLI
const command = process.argv[2];

switch (command) {
  case 'up':
    runMigrations().catch(() => process.exit(1));
    break;
  case 'down':
    rollbackLast().catch(() => process.exit(1));
    break;
  case 'status':
    status().catch(() => process.exit(1));
    break;
  default:
    console.log(`
Usage: node migrate.js <command>

Commands:
  up      Run pending migrations
  down    Remove last migration from history (does NOT revert schema)
  status  Show migration status
    `);
    process.exit(1);
}