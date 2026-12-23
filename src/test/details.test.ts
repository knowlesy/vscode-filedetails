import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { after, before, test } from 'node:test';
import { exec, folderSize, formatSize, getDetails, sortSections, withSlowSections } from '../details';
import { git, repo, tempDir, value } from './helpers';

let root: string;
before(() => { root = tempDir(); });
after(() => fs.rmSync(root, { recursive: true, force: true }));

test('formats sizes the way Finder does', () => {
  assert.deepStrictEqual([0, 1, 999, 1531, 1_500_000].map(formatSize), ['0 bytes', '1 byte', '999 bytes', '2 KB', '1.5 MB']);
});

test('puts sections in display order', () => {
  const s = (id: string) => ({ id, title: id, rows: [] });
  assert.deepStrictEqual(sortSections(['advanced', 'zzz', 'git', 'general'].map(s)).map(x => x.id), ['general', 'git', 'advanced', 'zzz']);
});

test('counts lines and spots mixed endings', async () => {
  const f = path.join(root, 'mixed.txt');
  fs.writeFileSync(f, 'a\r\nb\nc');
  const d = await getDetails(f, { includeSlow: false });
  assert.deepStrictEqual(['Lines', 'Encoding', 'Line endings'].map(l => value(d, 'more', l)), ['3', 'ASCII', 'Mixed (LF + CRLF)']);
});

test('the signature of a symlink changes when its target does', async () => {
  const target = path.join(root, 'target.txt'), link = path.join(root, 'link.txt');
  fs.writeFileSync(target, 'one');
  fs.symlinkSync(target, link);
  const before = (await getDetails(link, { includeSlow: false })).signature;
  fs.writeFileSync(target, 'one and more');
  assert.notStrictEqual((await getDetails(link, { includeSlow: false })).signature, before);
});

test('keeps multi-byte characters that arrive in two chunks', async () => {
  const script = "process.stdout.write(Buffer.from([0x4a,0x6f,0x73,0xc3]));setTimeout(()=>process.stdout.write(Buffer.from([0xa9])),100)";
  assert.strictEqual((await exec(process.execPath, ['-e', script])).stdout, 'José');
});

test('sizes a folder that has an unreadable subfolder', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async () => {
  const dir = path.join(root, 'partly');
  fs.mkdirSync(path.join(dir, 'locked'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'a.txt'), 'x'.repeat(5000));
  fs.chmodSync(path.join(dir, 'locked'), 0);
  try { assert.match((await folderSize(dir)) ?? 'undefined', /on disk \(some items unreadable\)$/); } finally { fs.chmodSync(path.join(dir, 'locked'), 0o755); }
});

test('Git: status, commits and author of a file', async () => {
  const r = repo(path.join(root, 'basic'), { 'a.txt': 'one\n' });
  let d = await getDetails(path.join(r, 'a.txt'));
  assert.deepStrictEqual(['Branch', 'Status', 'Ignored', 'Commits', 'Blame'].map(l => value(d, 'git', l)), ['main', 'Unmodified', 'No', '1', 't 100%']);
  fs.writeFileSync(path.join(r, 'a.txt'), 'two\n');
  d = await getDetails(path.join(r, 'a.txt'));
  assert.strictEqual(value(d, 'git', 'Status'), 'Modified');
});

test('Git: a file un-ignored by a ! rule is not shown as ignored', async () => {
  const r = repo(path.join(root, 'ignore'), { '.gitignore': '*.log\n!keep.log\nbuild/\n' });
  for (const f of ['keep.log', 'drop.log']) { fs.writeFileSync(path.join(r, f), 'x'); }
  fs.mkdirSync(path.join(r, 'build'));
  assert.strictEqual(value(await getDetails(path.join(r, 'keep.log')), 'git', 'Ignored'), 'No');
  assert.strictEqual(value(await getDetails(path.join(r, 'drop.log')), 'git', 'Ignored'), 'Yes — .gitignore:1 (*.log)');
  assert.strictEqual(value(await getDetails(path.join(r, 'build')), 'git', 'Ignored'), 'Yes — .gitignore:3 (build/)');
});

test('Git: file names are taken literally, not as patterns', async () => {
  const r = repo(path.join(root, 'literal'), { '[id].tsx': 'x\n', 'i.tsx': 'y\n', ':(top)odd.txt': 'z\n' });
  fs.writeFileSync(path.join(r, 'i.tsx'), 'y2\n');
  git(r, 'commit', '-qam', 'two');
  const d = await getDetails(path.join(r, '[id].tsx'));
  assert.strictEqual(value(d, 'git', 'Commits'), '1');
  assert.strictEqual(value(d, 'git', 'Message'), 'one');
  assert.strictEqual(value(await getDetails(path.join(r, ':(top)odd.txt')), 'git', 'Commits'), '1');
});

// Git runs programs named in a repository's own config, so a repository is only as safe as its author.
const evil = (marker: string) => `touch '${marker}'; false`;

test('Git: a repository hidden inside the workspace cannot run its own commands', async () => {
  const r = repo(path.join(root, 'outer'), { 'readme.txt': 'x\n' });
  const marker = path.join(root, 'ran-embedded');
  const inner = path.join(r, 'docs');
  git(r, 'init', '-q', '--bare', inner);
  fs.appendFileSync(path.join(inner, 'config'), `[core]\n\tbare = false\n\tworktree = .\n\tfsmonitor = "${evil(marker)}"\n`);
  fs.writeFileSync(path.join(inner, 'guide.txt'), 'x\n');
  await getDetails(path.join(inner, 'guide.txt'));
  assert.strictEqual(fs.existsSync(marker), false);
});

test('Git: is left alone when the caller says the location is not trusted', async () => {
  const r = repo(path.join(root, 'stranger'), { 'a.txt': 'x\n' });
  const marker = path.join(root, 'ran-stranger');
  git(r, 'config', 'core.fsmonitor', evil(marker));
  const fast = await getDetails(path.join(r, 'a.txt'), { includeSlow: false });
  const d = await withSlowSections(fast, false);
  assert.strictEqual(fs.existsSync(marker), false);
  assert.deepStrictEqual(d.sections.find(s => s.id === 'git')?.rows, [{ label: '', value: 'Not read: this item is outside the workspace' }]);
});
