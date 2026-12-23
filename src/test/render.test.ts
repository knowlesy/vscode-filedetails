import * as assert from 'assert';
import { test } from 'node:test';
import { Details, Row } from '../details';
import { globToRegExp, matchExclude } from '../glob';
import { stripJsonc } from '../iconTheme';
import { esc, renderCompare, renderDetails, renderValue } from '../render';
import { shellHtml } from '../webview';

const details = (sections: [string, Row[]][], extra: Partial<Details> = {}): Details => ({
  path: '/x', name: 'x', isDirectory: false, headerSize: '', headerModified: '', tags: [], signature: '', xattrs: [], complete: true,
  sections: sections.map(([id, rows]) => ({ id, title: id, rows })), ...extra,
});

test('escapes every value it renders', () => {
  const bad = `<img src=x onerror="a('b')">&`;
  const html = [
    renderDetails({ details: details([[bad, [{ label: bad, value: bad, full: bad, open: bad }, { label: bad, value: bad, action: bad }]]], { path: bad, name: bad, tags: [bad], headerSize: bad, headerModified: bad }) }).html,
    renderCompare([{ details: details([[bad, [{ label: bad, value: bad }]]], { path: bad, name: bad }) }], bad).html,
    renderValue({ label: '', value: bad }),
  ].join('');
  assert.ok(!html.includes('<img src=x'));
  assert.ok(!html.includes('onerror="'));
  assert.ok(html.includes(esc(bad)));
});

test('the page only runs its own script', () => {
  const html = shellHtml('csp:');
  const nonce = /<script nonce="([^"]+)">/.exec(html)![1];
  assert.match(html, new RegExp(`default-src 'none'.*script-src 'nonce-${nonce}'`));
  assert.ok(!/script-src[^;]*unsafe/.test(html));
});

test('compare keeps repeated rows and one heading per section', () => {
  const a = details([['more', [{ label: 'Where from', value: 'u1' }, { label: 'Where from', value: 'u2' }]], ['advanced', [{ label: 'Inode', value: '1' }]]]);
  const b = details([['more', [{ label: 'Where from', value: 'u1' }, { label: 'Pages', value: '3' }]], ['advanced', [{ label: 'Inode', value: '2' }]]]);
  const { html } = renderCompare([{ details: a }, { details: b }], '');
  assert.ok(html.includes('u1') && html.includes('u2'));
  assert.strictEqual(html.split('>more</td>').length - 1, 1);
  assert.ok(html.indexOf('Pages') < html.indexOf('>advanced</td>'));
});

test('matches exclude patterns like VS Code', () => {
  const never = () => false;
  assert.strictEqual(matchExclude('a/node_modules/b.js', { '**/node_modules': true }, never), '**/node_modules');
  assert.strictEqual(matchExclude('src/a.js', { '**/*.{ts,js}': true }, never), '**/*.{ts,js}');
  assert.strictEqual(matchExclude('src/a.js', { '**/*.js': { when: '$(basename).ts' } }, (d, n) => d === 'src' && n === 'a.ts'), '**/*.js');
  assert.strictEqual(matchExclude('src/a.js', { '**/*.js': false }, never), undefined);
});

test('a malformed exclude pattern matches nothing instead of failing', () => {
  for (const bad of ['{a,b', '[z-a]']) { assert.strictEqual(globToRegExp(bad).test('a'), false); }
});

test('strips comments and trailing commas from JSON', () => {
  assert.deepStrictEqual(JSON.parse(stripJsonc('{ // c\n "a": "//x", /* y */ "b": [1,], }')), { a: '//x', b: [1] });
});
