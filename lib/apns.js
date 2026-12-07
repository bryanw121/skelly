// Apple Push Notification service (#376): send one alert to one phone over HTTP/2, signed with an
// APNs auth key (.p8, ES256). TestFlight and App Store builds both use the production host.
// connect() is passed in so test/push.test.mjs runs it against a fake Apple.
import { createSign } from 'node:crypto';
import http2 from 'node:http2';

export const APNS_HOST = 'https://api.push.apple.com';
export const TOPIC = 'com.skellyevents.skelly';

const b64u = (b) => Buffer.from(b).toString('base64url');

/** A provider token (valid an hour; Apple asks for a new one at most every 20 minutes). */
export function apnsToken({ key, keyId, teamId, now = Date.now() }) {
  const head = b64u(JSON.stringify({ alg: 'ES256', kid: keyId }));
  const body = b64u(JSON.stringify({ iss: teamId, iat: Math.floor(now / 1000) }));
  const sig = createSign('SHA256').update(`${head}.${body}`).sign({ key, dsaEncoding: 'ieee-p1363' });
  return `${head}.${body}.${b64u(sig)}`;
}

/** The payload: the alert, and the page a tap opens (web/push.ts reads `open`). */
export const apnsPayload = ({ title, body, open }) => ({ aps: { alert: { title, body }, sound: 'default' }, open });

/**
 * A sender that keeps one connection for a run. send(token, msg) → { ok } or { ok: false, gone,
 * reason }: gone means the token is dead (the app was deleted or notifications turned off) and the
 * device should be forgotten.
 */
export function apnsSender({ key, keyId, teamId, host = APNS_HOST, connect = (h) => http2.connect(h) }) {
  let session = null;
  const jwt = apnsToken({ key, keyId, teamId });
  const open = () => { if (!session || session.closed || session.destroyed) { session = connect(host); session.on('error', () => {}); } return session; };
  return {
    send(token, msg) {
      return new Promise((resolve) => {
        const req = open().request({
          ':method': 'POST', ':path': `/3/device/${token}`,
          authorization: `bearer ${jwt}`, 'apns-topic': TOPIC, 'apns-push-type': 'alert', 'apns-priority': '10',
          'content-type': 'application/json',
        });
        let status = 0, text = '';
        req.setEncoding('utf8');
        req.on('response', (h) => { status = Number(h[':status']); });
        req.on('data', (c) => { text += c; });
        req.on('end', () => {
          if (status === 200) return resolve({ ok: true });
          let reason = '';
          try { reason = JSON.parse(text).reason ?? ''; } catch {}
          resolve({ ok: false, status, reason, gone: status === 410 || reason === 'BadDeviceToken' || reason === 'Unregistered' || reason === 'DeviceTokenNotForTopic' });
        });
        req.on('error', (e) => resolve({ ok: false, status: 0, reason: e.message, gone: false }));
        req.end(JSON.stringify(apnsPayload(msg)));
      });
    },
    close() { session?.close(); },
  };
}
