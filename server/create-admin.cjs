'use strict';
const { Pool } = require('pg');
const { hashPassword } = require('./security.cjs');
(async () => {
  const email = process.env.FAMILY_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.FAMILY_ADMIN_PASSWORD;
  if (!process.env.DATABASE_URL || !email || !password || password.length < 12) throw Error('Set DATABASE_URL, FAMILY_ADMIN_EMAIL and FAMILY_ADMIN_PASSWORD (at least 12 characters).');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const inserted = await client.query('INSERT INTO accounts(email,password_hash,email_verified_at) VALUES ($1,$2,now()) RETURNING id',[email,await hashPassword(password)]);
    const archive = await client.query('INSERT INTO archives(name) VALUES ($1) RETURNING id',['Семейный архив']);
    await client.query('INSERT INTO archive_members(archive_id,account_id,role) VALUES($1,$2,$3)',[archive.rows[0].id,inserted.rows[0].id,'owner']);
    await client.query('COMMIT');
    console.log('Администратор и архив созданы.');
  } catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); await pool.end(); }
})().catch(e => { console.error('Ошибка создания администратора:', e.message); process.exitCode = 1; });
