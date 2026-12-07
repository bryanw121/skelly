// Set a TestFlight build's "What to Test" through the App Store Connect API. fetch and sleep are
// passed in so test/release-notes.test.mjs runs it against a fake Apple.
import { createSign } from 'node:crypto';

const b64u = (b) => Buffer.from(b).toString('base64url');

/** A 15-minute App Store Connect token (ES256). */
export function ascToken({ key, keyId, issuer, now = Date.now() }) {
  const t = Math.floor(now / 1000);
  const head = b64u(JSON.stringify({ alg: 'ES256', kid: keyId, typ: 'JWT' }));
  const body = b64u(JSON.stringify({ iss: issuer, iat: t, exp: t + 15 * 60, aud: 'appstoreconnect-v1' }));
  const sig = createSign('SHA256').update(`${head}.${body}`).sign({ key, dsaEncoding: 'ieee-p1363' });
  return `${head}.${body}.${b64u(sig)}`;
}

/** Waits up to `waitMs` for Apple to list the build, then sets its notes. Returns what happened. */
export async function setWhatToTest({ notes, build, bundle, key, keyId, issuer, waitMs = 1_800_000, fetch = globalThis.fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const asc = async (path, init = {}) => {
    const r = await fetch(`https://api.appstoreconnect.apple.com${path}`, { ...init, headers: { authorization: `Bearer ${ascToken({ key, keyId, issuer })}`, 'content-type': 'application/json' } });
    const j = r.status === 204 ? null : await r.json().catch(() => null);
    if (!r.ok) throw new Error(`${init.method ?? 'GET'} ${path.split('?')[0]}: HTTP ${r.status} ${JSON.stringify(j?.errors?.[0]?.detail ?? '')}`);
    return j;
  };
  const app = (await asc(`/v1/apps?filter[bundleId]=${encodeURIComponent(bundle)}&limit=1`)).data?.[0];
  if (!app) throw new Error(`no app with bundle id ${bundle}`);
  let found = null;
  for (const end = Date.now() + waitMs; ;) {
    found = (await asc(`/v1/builds?filter[app]=${app.id}&filter[version]=${encodeURIComponent(build)}&limit=1`)).data?.[0] ?? null;
    if (found || Date.now() >= end) break;
    await sleep(30_000);
  }
  if (!found) return 'not-listed';
  const loc = (await asc(`/v1/builds/${found.id}/betaBuildLocalizations`)).data?.find((l) => l.attributes.locale === 'en-US');
  if (loc) {
    await asc(`/v1/betaBuildLocalizations/${loc.id}`, { method: 'PATCH', body: JSON.stringify({ data: { type: 'betaBuildLocalizations', id: loc.id, attributes: { whatsNew: notes } } }) });
    return 'updated';
  }
  await asc('/v1/betaBuildLocalizations', { method: 'POST', body: JSON.stringify({ data: { type: 'betaBuildLocalizations', attributes: { locale: 'en-US', whatsNew: notes }, relationships: { build: { data: { type: 'builds', id: found.id } } } } }) });
  return 'created';
}
