// Read each listing page when it's due, not all of them at once (#231, step 3), and ask the site
// "has it changed?" instead of downloading it again (step 1's conditional requests). Pure; lib/http.js
// applies it to requests made with { revisit: true } inside a crawl session, and keeps the pages in
// public/data/page-cache.json between runs.
//
// Each page has its own interval, like a search crawler's revisit policy: a page that changed comes
// back sooner (x0.7), one that answered the same three times in a row later (x1.5), always within
// its host's revisitH [min, max] hours (config/hosts.json). A page not due is answered from the kept
// copy, so the readers see the same page and nothing is dropped; a 304 counts as "the same".
import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';

export const REVISIT_DEFAULT_H = [2, 24];
export const START_H = 4; // a page seen for the first time
const SAME_RUNS = 3;
const MAX_BODY = 2_000_000; // a bigger page isn't kept (it's read each time it's due)
const FORGET_MS = 14 * 864e5; // a page no reader asked for in two weeks is dropped

export const hashOf = (text) => createHash('sha256').update(String(text)).digest('hex').slice(0, 16);
export const pack = (text) => gzipSync(Buffer.from(String(text))).toString('base64');
export const unpack = (b64) => gunzipSync(Buffer.from(b64, 'base64')).toString();

/** The host's [min, max] revisit hours. */
export const revisitHours = (rule) => (Array.isArray(rule?.revisitH) && rule.revisitH.length === 2 ? rule.revisitH : REVISIT_DEFAULT_H);

/** Whether the page must be fetched now (no copy kept, or its time has come). */
export const isDue = (entry, now) => !entry?.body || !entry.nextDue || Date.parse(entry.nextDue) <= now;

/** Headers asking "has it changed?" for a kept page. */
export const conditionalHeaders = (entry) => ({
  ...(entry?.etag ? { 'if-none-match': entry.etag } : {}),
  ...(entry?.lastModified ? { 'if-modified-since': entry.lastModified } : {}),
});

/**
 * The page's entry after an answer: `status` 304 (unchanged) or 200 with `text` and `headers`.
 * Returns the new entry (or null when nothing should be kept).
 */
export function afterRead(entry, { status, text, headers = {} }, { rule, now }) {
  const [minH, maxH] = revisitHours(rule);
  const clamp = (h) => Math.min(maxH, Math.max(minH, h));
  const prev = entry ?? null;
  let intervalH = prev?.intervalH ?? clamp(START_H), same = prev?.same ?? 0, body = prev?.body ?? null, hash = prev?.hash ?? null;
  if (status === 304 && prev?.body) same++;
  else {
    const h = hashOf(text);
    if (prev && h === prev.hash) same++;
    else { if (prev) intervalH = clamp(intervalH * 0.7); same = 0; }
    hash = h;
    body = String(text).length <= MAX_BODY ? pack(text) : null;
  }
  if (same >= SAME_RUNS) { intervalH = clamp(intervalH * 1.5); same = 0; }
  if (!body) return null;
  const etag = status === 304 ? prev?.etag : headers.etag ?? null;
  const lastModified = status === 304 ? prev?.lastModified : headers['last-modified'] ?? null;
  return { hash, body, intervalH: Math.round(intervalH * 100) / 100, same, readAt: new Date(now).toISOString(), nextDue: new Date(now + intervalH * 3600e3).toISOString(), usedAt: new Date(now).toISOString(), ...(etag ? { etag } : {}), ...(lastModified ? { lastModified } : {}) };
}

/** Pages no reader asked for in two weeks are dropped. */
export const prunePages = (pages, now) => Object.fromEntries(Object.entries(pages ?? {}).filter(([, e]) => e?.usedAt && now - Date.parse(e.usedAt) < FORGET_MS));
