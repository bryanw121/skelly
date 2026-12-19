import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RESUME_MAX_AGE_MS, resumeSearch, saveView } from '../web/resume-view.js';

const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) }; };
const T = Date.parse('2026-12-06T19:00:00Z');

test('resume: the app comes back to the event it had open after a restart while away', () => {
  const s = store();
  saveView({ search: '?view=events&region=austin&event=evt-1' }, s, T);
  assert.equal(resumeSearch({ search: '' }, s, T + 60_000), '?view=events&region=austin&event=evt-1');
});

test('resume: a link or the widget wins; an old or broken save is a fresh start', () => {
  const s = store();
  saveView({ search: '?view=events&event=evt-1' }, s, T);
  assert.equal(resumeSearch({ search: '?view=openplay' }, s, T + 1000), null, 'opened with its own address');
  assert.equal(resumeSearch({ search: '' }, s, T + RESUME_MAX_AGE_MS + 1), null, 'put away a while ago');
  assert.equal(resumeSearch({ search: '' }, s, T - 1000), null, 'a clock that went back');
  const bad = store(); bad.setItem('skelly.resume', '{nope');
  assert.equal(resumeSearch({ search: '' }, bad, T), null);
  const empty = store(); saveView({ search: '' }, empty, T);
  assert.equal(resumeSearch({ search: '' }, empty, T + 1000), null, 'nothing to put back');
  assert.equal(resumeSearch({ search: '' }, { getItem: () => { throw new Error('blocked'); } }, T), null);
});

test('resume: the app saves on leaving and restores before main.ts reads the address', () => {
  const src = readFileSync(new URL('../web/native-app.js', import.meta.url), 'utf8');
  assert.match(src, /resumeSearch\(location, localStorage\)/);
  assert.match(src, /visibilityState === 'hidden'\) keep\(\)/);
  assert.match(src, /addEventListener\('pagehide', keep\)/);
  const html = readFileSync(new URL('../vite.config.js', import.meta.url), 'utf8');
  assert.match(html, /native-app\.js"><\/script>\\n<script type="module" src="main\.ts">/, 'native-app.js runs first');
});
