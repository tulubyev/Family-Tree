'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { Pool } = require('pg');
(async () => {
  if (!process.env.DATABASE_URL) throw Error('DATABASE_URL is required');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock(763515830)');
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    for (const name of ['001_initial.sql', '002_sessions.sql', '003_person_photos.sql', '004_registration.sql']) {
      const existing = await client.query('SELECT 1 FROM schema_migrations WHERE name=$1',[name]);
      if (existing.rowCount) continue;
      const sql = await fs.readFile(path.join(__dirname,'..','db',name),'utf8');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations(name) VALUES($1)',[name]);
      console.log('Применена миграция',name);
    }
  } catch(e) { await client.query('ROLLBACK').catch(()=>{});throw e; }
  finally { await client.query('SELECT pg_advisory_unlock(763515830)').catch(()=>{});client.release();await pool.end(); }
})().catch(e=>{console.error('Ошибка миграции:',e.message);process.exitCode=1});
