import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Details } from '../details';

export const tempDir = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-')));

export function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
    cwd, encoding: 'utf8', stdio: 'pipe', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  });
}

/** A repository with the given files committed. */
export function repo(dir: string, files: Record<string, string>): string {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
    git(dir, '--literal-pathspecs', 'add', '-f', '--', name);
  }
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'one');
  return dir;
}

export const value = (d: Details, section: string, label: string) =>
  d.sections.find(s => s.id === section)?.rows.find(r => r.label === label)?.value;
