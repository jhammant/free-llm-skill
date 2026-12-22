import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { DEFAULT_CONFIG } from '../src/config.mjs';

const run = promisify(execFile);
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const readme = await readFile(join(root, 'README.md'), 'utf8');

function section(heading) {
  const start = readme.indexOf(`\n${heading}\n`);
  assert.notEqual(start, -1, `README has no "${heading}" section`);
  const body = readme.slice(start + heading.length + 2);
  const level = heading.match(/^#+/)[0].length;
  const end = body.search(new RegExp(`^#{1,${level}} `, 'm'));
  return end < 0 ? body : body.slice(0, end);
}

function firstCommands(text) {
  return text.match(/```(?:sh|bash)\n([\s\S]*?)```/)[1];
}

async function scratch(t) {
  const directory = await mkdtemp(join(tmpdir(), 'free-llm-readme-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test('the README install and skill commands work from an empty home folder', async (t) => {
  // Arrange: this checkout stands in for the published download.
  const directory = await scratch(t);
  const home = join(directory, 'home');
  const prefix = join(directory, 'prefix');
  await mkdir(home);
  await mkdir(join(prefix, 'lib'), { recursive: true });
  const env = {
    HOME: home,
    PATH: [join(prefix, 'bin'), dirname(process.execPath), '/usr/bin', '/bin'].join(delimiter),
    npm_config_prefix: prefix,
    npm_config_cache: join(directory, 'cache'),
    npm_config_offline: 'true',
  };
  const packed = await run('npm', ['pack', '--json', '--pack-destination', directory], {
    cwd: root,
    env,
  });
  const archive = join(directory, JSON.parse(packed.stdout)[0].filename);
  const install = firstCommands(section('## Install'));
  const download = /^(npm install -g.*) (\S+)$/m;
  const [, command, source] = install.match(download);
  // npm 12 refuses to install from a web address without this option.
  if (source.startsWith('https:')) assert.match(command, / --allow-remote=root$/);

  // Act
  const installed = await run('/bin/sh', ['-ec', install.replace(download, `$1 '${archive}'`)], {
    cwd: home,
    env,
  });
  await run('/bin/sh', ['-ec', firstCommands(section('### Use it as a Claude Code skill'))], {
    cwd: home,
    env,
  });
  await run('/bin/sh', ['-ec', firstCommands(section('### Use it as a Codex skill'))], {
    cwd: home,
    env,
  });

  // Assert
  for (const provider of DEFAULT_CONFIG.providers) {
    assert.ok(installed.stdout.includes(`○ ${provider.id}\t`), `check does not list ${provider.id}`);
  }
  const skill = await readFile(join(root, 'skill', 'SKILL.md'), 'utf8');
  for (const folder of ['.claude', '.agents']) {
    assert.equal(await readFile(join(home, folder, 'skills', 'free-llm', 'SKILL.md'), 'utf8'), skill);
  }
});

test('the README limits table matches the built-in catalogue and marks unconfirmed figures', () => {
  const marks = { verified: '', unverified: ' (unverified)', assumed: ' (assumed)' };
  const rows = section('## Configuration')
    .split('\n')
    .filter((line) => /^\| .*`[A-Z_]+`/.test(line))
    .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));
  const expected = DEFAULT_CONFIG.providers.map((provider) => [
    provider.label,
    `\`${provider.id}\``,
    `\`${provider.apiKeyEnv}\``,
    ...['rpm', 'rpd', 'tpm'].map((name) => {
      const limit = provider.limits[name];
      if (limit == null) return '—';
      return limit.toLocaleString('en-US') + marks[provider.limitConfidence[name] ?? 'unverified'];
    }),
  ]);
  assert.deepEqual(rows, expected);
});

test('check:publishable ignores git worktree metadata but still finds a private path', async (t) => {
  const directory = await scratch(t);
  const { scripts } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  const privatePath = ['', 'Users', 'example', 'project'].join('/');
  const check = () => run('/bin/sh', ['-c', scripts['check:publishable']], { cwd: directory });

  await writeFile(join(directory, '.git'), `gitdir: ${privatePath}/.git/worktrees/one\n`);
  await check();

  await writeFile(join(directory, 'leak.mjs'), `export const path = '${privatePath}';\n`);
  await assert.rejects(check, ({ stdout }) => stdout.includes('leak.mjs'));
});
