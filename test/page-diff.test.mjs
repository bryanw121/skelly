import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageText, keptText, pageDiff, diffLine, MAX_LINES, MAX_SENTENCE, MAX_TEXT } from '../lib/page-diff.js';

test('page diff: the watcher reads a page the way it always did, so no kept hash changes', () => {
  const html = '<div><h1>Rink</h1>\n<p>Open 3pm–10pm.</p><script>var x=1</script><style>p{}</style></div>';
  const before = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.equal(pageText(html), before);
});

test('page diff: the sentences that came and went are named, in page order (#504)', () => {
  const was = 'Ice Rink. Weekdays 3pm to 10pm. Tickets $25 – $33. Holidays 10am to 10pm.';
  const now = 'Ice Rink. Weekdays 3pm to 10pm. Tickets $28 – $35. Closed Dec 25.';
  const d = pageDiff(was, now);
  assert.deepEqual(d, { added: ['Tickets $28 – $35.', 'Closed Dec 25.'], removed: ['Tickets $25 – $33.', 'Holidays 10am to 10pm.'], more: 0 });
  assert.equal(diffLine(d), 'What changed, new: “Tickets $28 – $35.”, “Closed Dec 25.”; gone: “Tickets $25 – $33.”, “Holidays 10am to 10pm.”.');
});

test('page diff: without the old text nothing is claimed; a reorder is said as one', () => {
  assert.equal(pageDiff(undefined, 'a. b.'), null);
  assert.equal(diffLine(null), '');
  assert.equal(diffLine(pageDiff('A. B.', 'B. A.')), 'Its text is the same sentences in another order.');
});

test('page diff: quotes stay short and the kept text has a cap', () => {
  const many = Array.from({ length: MAX_LINES + 3 }, (_, i) => `Line ${i} ${'x'.repeat(MAX_SENTENCE)}.`).join(' ');
  const d = pageDiff('', many);
  assert.equal(d.added.length, MAX_LINES);
  assert.equal(d.more, 3);
  assert.ok(d.added.every((s) => s.length <= MAX_SENTENCE && s.endsWith('…')));
  assert.match(diffLine(d), /and 3 more\.$/);
  assert.equal(keptText(`<p>  ${'y'.repeat(MAX_TEXT + 10)} </p>`).length, MAX_TEXT);
});

test('page diff: the kept text has one block per line, without scripts or styles', () => {
  assert.equal(keptText('<h1>Ice  Rink</h1><p>Open <b>3pm</b>.<br>Closed Dec 25</p><script>x</script><style>p{}</style>'), 'Ice Rink\nOpen 3pm .\nClosed Dec 25');
});
