import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const generator = fileURLToPath(new URL('../../generate-release-notes-import.mjs', import.meta.url));
const bump = fileURLToPath(new URL('../../version-bump.mjs', import.meta.url));

function fixture(t) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'tasknotes-release-notes-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const write = (file, value) => writeFileSync(path.join(cwd, file), JSON.stringify(value));
  const read = file => readFileSync(path.join(cwd, file), 'utf8');
  mkdirSync(path.join(cwd, 'docs/releases'), { recursive: true });
  mkdirSync(path.join(cwd, 'src'));
  write('manifest.json', { version: '5.0.0-beta.7', minAppVersion: '1.13.1' });
  write('versions.json', {});
  for (const version of ['4.14.0', '5.0.0-beta.6', '5.0.0-beta.7']) {
    writeFileSync(path.join(cwd, `docs/releases/${version}.md`), `# ${version}\n`);
  }
  const run = (script, env = {}) => execFileSync(process.execPath, [script], {
    cwd,
    env: { ...process.env, GIT_DIR: path.join(cwd, 'no-git-repository'), ...env },
  });
  return { read, write, run };
}

test('an untagged current release is bundled first with historical dates intact without Git', t => {
  const { read, write, run } = fixture(t);
  write('release-dates.json', { '5.0.0-beta.6': '2026-10-23T23:08:36+11:00' });
  run(generator);
  const generated = read('src/releaseNotes.ts');
  assert.match(generated, /import releaseNotes0 from "\.\.\/docs\/releases\/5\.0\.0-beta\.7\.md"/);
  assert.match(generated, /version: "5\.0\.0-beta\.7",\s+content: releaseNotes0,\s+date: null,\s+isCurrent: true/);
  assert.match(generated, /date: "2026-10-23T23:08:36\+11:00"/);
  assert.ok(!generated.includes('4.14.0'), 'older major releases stay outside the bundle');
});

test('version preparation records the date once and rebuilds preserve it', t => {
  const { read, write, run } = fixture(t);
  write('release-dates.json', {});
  const version = '5.0.0-beta.7';
  const env = { npm_package_version: version };
  run(bump, env);
  const date = JSON.parse(read('release-dates.json'))[version];
  assert.equal(new Date(date).toISOString(), date);
  run(generator, { TZ: 'UTC' });
  const before = read('src/releaseNotes.ts');
  assert.ok(before.includes(`date: "${date}"`));
  run(bump, env);
  run(generator, { TZ: 'Australia/Melbourne' });
  assert.equal(read('src/releaseNotes.ts'), before);
});

test('every bundled release has a committed timestamp with a time zone', () => {
  const dates = JSON.parse(readFileSync('release-dates.json', 'utf8'));
  const { version } = JSON.parse(readFileSync('manifest.json', 'utf8'));
  const major = version.split('.')[0];
  for (const file of readdirSync('docs/releases')) {
    if (!file.startsWith(major + '.') || !file.endsWith('.md')) continue;
    const date = dates[file.slice(0, -3)];
    assert.match(date, /(?:Z|[+-]\d\d:\d\d)$/, file);
    assert.ok(Number.isFinite(Date.parse(date)), file);
  }
});
