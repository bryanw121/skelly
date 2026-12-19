// Every button does something, and says what where it is drawn (#191). Taps used to be handled by one
// listener on the whole page that matched data-* attributes, so a button whose attribute nothing
// matched looked fine and did nothing (the topics on the map's event cards, until Dec 19 2026), and
// one tap could be handled twice (a city in Where? was also taken for the map's bubble).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { outLink } from '../web/usage-taps.ts';

const files = (dir) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? files(p) : /\.(js|tsx?)$/.test(n) ? [p] : [];
});

/** The buttons drawn in this source that nothing handles: no onClick, not a form's submit, and not data-close (web/sheets.ts). */
export function deadButtons(text, name = 'x.tsx') {
  const src = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX), dead = [];
  const visit = (n) => {
    if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && n.tagName.getText() === 'button') {
      const attrs = Object.fromEntries(n.attributes.properties.filter(ts.isJsxAttribute).map((a) => [a.name.getText(), a.initializer?.getText() ?? true]));
      if (!attrs.onClick && attrs.type !== '"submit"' && attrs['data-close'] !== true) dead.push(`${name}:${src.getLineAndCharacterOfPosition(n.getStart()).line + 1}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(src);
  return dead;
}

test('every button a component draws has its own handler', () => {
  assert.deepEqual(deadButtons('const a = <p><button type="button" data-topic="x">Food</button><button onClick={f}>ok</button><button type="submit" /><button data-close>✕</button></p>;'), ['x.tsx:1']);
  assert.deepEqual(files('web').filter((f) => f.endsWith('.tsx')).flatMap((f) => deadButtons(readFileSync(f, 'utf8'), f)), []);
});

test('nothing listens to the whole page\'s taps, except the usage counts', () => {
  const on = files('web').filter((f) => /(document|document\.body|window)\.addEventListener\(\s*'(click|pointerup|touchend)'/.test(readFileSync(f, 'utf8')));
  assert.deepEqual(on.map((f) => f.replaceAll('\\', '/')), ['web/usage-taps.ts'], 'give the control its own onClick instead');
});

test('a link out is counted as Instagram, a map, a sign-up or a page', () => {
  assert.deepEqual(outLink('https://www.instagram.com/p/abc/', true), { link: 'instagram', source: 'instagram.com' });
  assert.deepEqual(outLink('https://www.google.com/maps/dir/?api=1', false), { link: 'map', source: 'google.com' });
  assert.deepEqual(outLink('https://maps.apple.com/directions?destination=x', false).link, 'map');
  assert.deepEqual(outLink('https://docs.google.com/forms/d/1', true), { link: 'book', source: 'docs.google.com' });
  assert.deepEqual(outLink('https://example.test/e', false), { link: 'page', source: 'example.test' });
});
