// What changed on a hand-checked session's page (#504, Dec 22): the watcher only kept a hash, so
// "its source page changed" never said what changed, and someone had to open the page to find out
// (a scheduled run often can't). Now the watcher keeps the page's text and the report quotes the
// sentences that came and went.

/** The most page text kept per watched page (characters). */
export const MAX_TEXT = 20_000;
/** At most this many sentences quoted each way, each cut to `MAX_SENTENCE` characters. */
export const MAX_LINES = 4;
export const MAX_SENTENCE = 160;

/** A page's visible text (scripts, styles and tags removed, spaces folded). */
export const pageText = (html) => html
  .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '')
  .replace(/<[^>]+>/g, ' ')
  .replace(/\s+/g, ' ');

const BLOCK = /<\/?(?:p|div|h[1-6]|li|ul|ol|br|tr|td|th|table|section|article|header|footer|nav|main|aside|figure|figcaption|blockquote|dt|dd|hr)\b[^>]*>/gi;

/** The text as kept, one block per line (a heading isn't run into its paragraph), capped. */
export const keptText = (html) => html
  .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '')
  .replace(BLOCK, '\n')
  .replace(/<[^>]+>/g, ' ')
  .split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean)
  .join('\n').slice(0, MAX_TEXT);

const sentences = (text) => text.split(/\n|(?<=[.!?])\s+|\s+[|·•]\s+/).map((s) => s.trim()).filter(Boolean);
const cut = (s) => (s.length > MAX_SENTENCE ? `${s.slice(0, MAX_SENTENCE - 1)}…` : s);

/**
 * The sentences only in `after` (added) and only in `before` (removed), in page order, at most
 * MAX_LINES each. `null` when the old text isn't known (the first watch, or kept before this).
 */
export function pageDiff(before, after) {
  if (typeof before !== 'string' || typeof after !== 'string') return null;
  const a = sentences(before), b = sentences(after);
  const inA = new Set(a), inB = new Set(b);
  const only = (xs, other) => [...new Set(xs.filter((s) => !other.has(s)))];
  const added = only(b, inA), removed = only(a, inB);
  return {
    added: added.slice(0, MAX_LINES).map(cut), removed: removed.slice(0, MAX_LINES).map(cut),
    more: Math.max(0, added.length - MAX_LINES) + Math.max(0, removed.length - MAX_LINES),
  };
}

/** One line for the report, or '' when there's nothing to say. */
export function diffLine(diff) {
  if (!diff) return '';
  const q = (xs) => xs.map((s) => `“${s}”`).join(', ');
  const parts = [];
  if (diff.added.length) parts.push(`new: ${q(diff.added)}`);
  if (diff.removed.length) parts.push(`gone: ${q(diff.removed)}`);
  if (diff.more) parts.push(`and ${diff.more} more`);
  return parts.length ? `What changed, ${parts.join('; ')}.` : 'Its text is the same sentences in another order.';
}
