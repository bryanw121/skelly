#!/usr/bin/env node
// Send the push notifications that are due (#376), and new events picked for a phone (#416): run every 15 minutes by
// .github/workflows/push.yml. Env: DATABASE_URL (owner), APNS_KEY_P8 (the .p8 text),
// APNS_KEY_ID, APPLE_TEAM_ID. Without the APNs key it does nothing and says so.
import { connect } from '../lib/db.js';
import { apnsSender } from '../lib/apns.js';
import { runPush, runTest } from '../lib/push-job.js';
import { runPicks } from '../lib/picks-job.js';
import { timeZoneOf } from '../lib/regions.js';

const { DATABASE_URL, APNS_KEY_P8, APNS_KEY_ID, APPLE_TEAM_ID } = process.env;
if (!DATABASE_URL || !APNS_KEY_P8 || !APNS_KEY_ID) {
  console.log('::notice::Push not sent: DATABASE_URL, APNS_KEY_P8 or APNS_KEY_ID is not set.');
  process.exit(0);
}
const db = await connect(DATABASE_URL);
const sender = apnsSender({ key: APNS_KEY_P8, keyId: APNS_KEY_ID, teamId: APPLE_TEAM_ID || '82WZPXAN6U' });
try {
  if (process.env.PUSH_TEST === 'true') {
    // Run workflow with "Send a test" ticked: one test alert to every registered phone.
    const t = await runTest({ db, sender });
    console.log(`push test: ${t.phones} phones, ${t.sent} sent, ${t.failed} failed, ${t.forgotten} forgotten; ${t.saves} saved items between them`);
    if (t.phones && !t.sent) process.exitCode = 1;
  } else {
  const out = await runPush({ db, sender, zoneOf: timeZoneOf });
  console.log(`push: ${out.reminders} reminders, ${out.changes} moved/cancelled, ${out.failed} failed, ${out.forgotten} phones forgotten`);
  // Picked for you (#416), after the reminders so that nothing wrong with it can hold one up.
  const p = await runPicks({ db, sender, zoneOf: timeZoneOf });
  console.log(p.waiting ? 'picks: push_picks is not there yet (the next refresh adds it)' : `picks: ${p.phones} phones with picks on, ${p.sent} sent, ${p.failed} failed, ${p.forgotten} forgotten`);
  if (out.failed + p.failed && !out.reminders && !out.changes && !p.sent) process.exitCode = 1; // everything failed: the key or Apple is wrong
  }
} finally {
  sender.close();
  await db.end?.();
}
