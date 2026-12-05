#!/usr/bin/env node
// Make or revoke a Skelly API key (lib/gate.js). Needs DATABASE_URL (the owner role), so it runs
// on a trusted machine, never in a public workflow log: the key is printed once and only its
// hash is stored.
//   node scripts/api-key.mjs create --label vteam --plan partner
//   node scripts/api-key.mjs revoke key_abc123
//   node scripts/api-key.mjs list
import { randomBytes } from 'node:crypto';
import { loadEnv } from '../lib/paths.js';
import { connect, redact } from '../lib/db.js';
import { newApiKey, PLANS } from '../lib/gate.js';

loadEnv();
const [cmd, ...rest] = process.argv.slice(2);
const opt = (name) => { const i = rest.indexOf(`--${name}`); return i >= 0 ? rest[i + 1] : null; };
if (!process.env.DATABASE_URL) { console.error('DATABASE_URL is not set.'); process.exit(1); }
const db = await connect(process.env.DATABASE_URL);
try {
  if (cmd === 'create') {
    const label = opt('label'), plan = opt('plan') ?? 'free';
    if (!label || !PLANS[plan]) throw new Error(`usage: create --label <who> [--plan ${Object.keys(PLANS).join('|')}]`);
    const { key, hash, prefix } = newApiKey();
    const id = `key_${randomBytes(6).toString('hex')}`;
    await db.query('insert into api_keys (id, hash, prefix, label, plan) values ($1, $2, $3, $4, $5)', [id, hash, prefix, label, plan]);
    console.log(`${id} (${plan}, ${label})\nKey, shown once: ${key}`);
  } else if (cmd === 'revoke') {
    const rows = await db.query('update api_keys set revoked_at = now() where id = $1 and revoked_at is null returning id', [rest[0]]);
    console.log(rows.length ? `Revoked ${rest[0]}.` : 'No such active key.');
  } else if (cmd === 'list') {
    for (const k of await db.query('select id, prefix, label, plan, created_at, revoked_at from api_keys order by created_at')) console.log(`${k.id} ${k.prefix}… ${k.plan} ${k.label}${k.revoked_at ? ' (revoked)' : ''}`);
  } else {
    throw new Error('usage: create | revoke <id> | list');
  }
} catch (e) {
  console.error(redact(e.message));
  process.exitCode = 1;
} finally {
  await db.end();
}
