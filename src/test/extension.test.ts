import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { after, before, test } from 'node:test';
import { git, repo, tempDir } from './helpers';
import { createStub, rowValue, Uri } from './vscodeStub';

// Set EXTENSION_ENTRY to run these against an unpacked .vsix.
const entry = process.env.EXTENSION_ENTRY ?? path.join(__dirname, '..', 'extension.js');

let root: string;
const { state, start } = createStub();
let view: Awaited<ReturnType<typeof start>>;

before(async () => { root = tempDir(); state.folders = [path.join(root, 'ws')]; repo(state.folders[0], { 'a.txt': 'one\n' }); view = await start(entry); });
after(() => fs.rmSync(root, { recursive: true, force: true }));

const until = async <T>(what: string, f: () => T | undefined): Promise<T> => {
  for (let i = 0; i < 200; i++) { const v = f(); if (v) { return v; } await new Promise(r => setTimeout(r, 50)); }
  throw new Error('never happened: ' + what);
};
/** Runs `act`, then waits for a render with Git and Security filled in. */
const rendered = async (act: () => unknown): Promise<string> => {
  view.posted.length = 0;
  await act();
  return until('render', () => view.posted.find(m => m.type === 'render' && !m.html.includes('Loading…'))?.html);
};
const show = (p: string) => rendered(() => state.commands['fileDetails.show'](Uri.file(p)));
const click = async (action: string, id: string) => {
  view.posted.length = 0;
  view.send({ type: 'action', action });
  const m = await until(action, () => view.posted.filter(x => x.type === 'fill')[1]);
  return />([^<]*)</.exec(m.values[id])![1];
};

test('shows a file, and its Git status after a commit', async () => {
  const f = path.join(root, 'ws', 'a.txt');
  assert.strictEqual(rowValue(await show(f), 'Status'), 'Unmodified');
  fs.writeFileSync(f, 'two\n');
  assert.strictEqual(rowValue(await show(f), 'Status'), 'Modified');
  git(path.dirname(f), 'commit', '-qam', 'two');
  const html = await show(f);
  assert.strictEqual(rowValue(html, 'Status'), 'Unmodified');
  assert.strictEqual(rowValue(html, 'Message'), 'two');
});

test('drops the checksums of a symlink when its target changes', async () => {
  const target = path.join(root, 'ws', 't.txt'), link = path.join(root, 'ws', 'l.txt');
  fs.writeFileSync(target, 'one');
  fs.symlinkSync(target, link);
  await show(link);
  assert.strictEqual(await click('hashes', 'md5'), 'f97c5d29941bfb1b2fdab0874906ab82');
  assert.strictEqual(rowValue(await show(link), 'MD5'), 'f97c5d29941bfb1b2fdab0874906ab82');
  fs.writeFileSync(target, 'changed');
  assert.strictEqual(rowValue(await show(link), 'MD5'), 'Calculate…');
});

test('Refresh forgets a calculated folder size', async () => {
  const dir = path.join(root, 'ws', 'dir');
  fs.mkdirSync(path.join(dir, 'sub'), { recursive: true });
  await show(dir);
  assert.match(await click('folderSize', 'folderSize'), /on disk/);
  assert.strictEqual(rowValue(await rendered(() => state.commands['fileDetails.refresh']()), 'Size'), 'Calculate…');
});

test('a new line-count limit applies straight away', async () => {
  const f = path.join(root, 'ws', 'lines.txt');
  fs.writeFileSync(f, 'x\n'.repeat(50));
  assert.strictEqual(rowValue(await show(f), 'Lines'), '50');
  state.config['fileDetails.lineCountMaxBytes'] = 10;
  const html = await rendered(() => state.configListeners.forEach(l => l({ affectsConfiguration: (s: string) => s === 'fileDetails' })));
  delete state.config['fileDetails.lineCountMaxBytes'];
  assert.strictEqual(rowValue(html, 'Lines'), undefined);
});

test('does not run Git in a repository outside the workspace', async () => {
  const r = repo(path.join(root, 'stranger'), { 'a.txt': 'x\n' });
  const marker = path.join(root, 'ran');
  git(r, 'config', 'core.fsmonitor', `touch '${marker}'; false`);
  await show(path.join(r, 'a.txt'));
  assert.strictEqual(fs.existsSync(marker), false);
});

test('asks before opening anything that would run', { skip: process.platform !== 'darwin' }, async () => {
  const at = (n: string) => path.join(root, 'ws', n);
  fs.mkdirSync(at('Tool.app'));
  fs.mkdirSync(at('Job.workflow'));
  fs.writeFileSync(at('x.terminal'), '');
  fs.symlinkSync(at('x.terminal'), at('notes.txt'));
  fs.writeFileSync(at('plain.txt'), '');
  for (const n of ['Tool.app', 'Job.workflow', 'x.terminal', 'notes.txt', 'plain.txt']) {
    view.send({ type: 'openNative', target: at(n) });
    await until(n, () => state.warnings.some(w => w.includes(n)) || state.opened.includes(at(n)) || undefined);
  }
  assert.deepStrictEqual(state.opened, [at('plain.txt')]);
});

test('compares two files', async () => {
  const [a, b] = ['c1.txt', 'c2.txt'].map(n => path.join(root, 'ws', n));
  fs.writeFileSync(a, 'same');
  fs.writeFileSync(b, 'same');
  await state.commands['fileDetails.compare'](undefined, [Uri.file(a), Uri.file(b)]);
  const p = state.panels[0];
  await p.send({ type: 'ready' });
  assert.ok(p.posted[0].html.includes('Contents identical (SHA-256 match)'));
});
