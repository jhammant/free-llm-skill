import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { DEFAULT_CONFIG, validateConfig } from '../src/config.mjs';
import { resolveModel } from '../src/models.mjs';

const run = promisify(execFile);
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const readme = await readFile(join(root, 'README.md'), 'utf8');
const skill = await readFile(join(root, 'skill', 'SKILL.md'), 'utf8');
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));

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
  const repository = manifest.repository.url.replace(/^git\+|\.git$/g, '');
  assert.ok(
    [`${repository}/archive/refs/heads/main.tar.gz`, manifest.name].includes(source),
    `unexpected install source ${source}`,
  );
  assert.ok(skill.includes(`\n${command} ${source}\n`), 'SKILL.md has a different install line');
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
  for (const folder of ['.claude', '.agents']) {
    assert.equal(await readFile(join(home, folder, 'skills', 'free-llm', 'SKILL.md'), 'utf8'), skill);
  }
});

for (const shell of ['/bin/zsh', '/bin/bash']) {
  test(`the setup lines work when copied into ${shell} and keep the key out of history`, {
    skip: !existsSync(shell),
  }, async (t) => {
    // Arrange: an interactive shell with its default settings and a stand-in command.
    const home = await scratch(t);
    const key = 'gsk-not-a-real-key';
    const setup = [...section('## Install').split('\n### ')[0].matchAll(/```sh\n([\s\S]*?)```/g)]
      .slice(1)
      .map((match) => match[1])
      .join('')
      .replace(/^(read .*)$/m, `$1\n${key}`)
      .replaceAll('<paste key here>', key);
    const input = [
      'free-llm() { echo "ran<$*> key<$GROQ_API_KEY>"; }',
      setup + 'sh -c \'echo "exported<$GROQ_API_KEY>"\'',
      'echo history-starts; fc -ln -100; echo history-ends',
      'exit',
      '',
    ].join('\n');

    // Act
    const { stdout } = spawnSync(shell, shell.endsWith('zsh') ? ['-fi'] : ['--norc', '-i'], {
      cwd: home,
      env: { HOME: home, PATH: '/usr/bin:/bin', TERM: 'dumb' },
      input,
      encoding: 'utf8',
      timeout: 20_000,
    });

    // Assert
    assert.ok(stdout.includes('ran<add groq> key<>'), stdout);
    assert.ok(stdout.includes(`ran<check> key<${key}>`), stdout);
    assert.ok(stdout.includes(`ran<serve> key<${key}>`), stdout);
    assert.ok(stdout.includes(`exported<${key}>`), stdout);
    const history = stdout.slice(stdout.lastIndexOf('history-starts'), stdout.lastIndexOf('history-ends'));
    assert.ok(history.includes('free-llm add groq'), 'the shell kept no history to check');
    assert.ok(!history.includes(key), 'the key is in the shell history');
  });
}

test('no command to copy has a comment behind it, because zsh passes it on as arguments', () => {
  for (const text of [readme, skill]) {
    for (const [, commands] of text.matchAll(/```(?:sh|bash)\n([\s\S]*?)```/g)) {
      assert.doesNotMatch(commands, /^[^$\n]*\S[ \t]+#/m);
    }
  }
});

test('the skill commands leave a linked checkout alone once the old link is removed', async (t) => {
  for (const [heading, folder] of [
    ['### Use it as a Claude Code skill', '.claude'],
    ['### Use it as a Codex skill', '.agents'],
  ]) {
    // Arrange: an older install linked the skill folder to a checkout.
    const directory = await scratch(t);
    const checkout = join(directory, 'checkout');
    const installed = join(directory, folder, 'skills', 'free-llm');
    await mkdir(checkout);
    await writeFile(join(checkout, 'SKILL.md'), 'local edit');
    await mkdir(dirname(installed), { recursive: true });
    await symlink(checkout, installed);
    const text = section(heading);
    const unlink = text.match(/`(rm ~\/[^`]+)`/)?.[1];
    assert.ok(unlink, `${heading} does not say how to remove an old link`);
    const copy = firstCommands(text).replace(/"\$\(npm root -g\)\/free-llm-skill/, `"${root}`);

    // Act
    await run('/bin/sh', ['-ec', `${unlink}\n${copy}`], { env: { ...process.env, HOME: directory } });

    // Assert
    assert.equal(await readFile(join(checkout, 'SKILL.md'), 'utf8'), 'local edit');
    assert.equal(await readFile(join(installed, 'SKILL.md'), 'utf8'), skill);
  }
});

test('the setup advice keeps OpenRouter on free models', () => {
  const configuration = section('## Configuration');
  const note = (name) => configuration.match(new RegExp(`^- \\*\\*${name}:[\\s\\S]*?(?=\\n- |\\n\\n)`, 'm'))[0];
  const example = JSON.parse(configuration.match(/```json\n([\s\S]*?)```/)[1]);
  const config = validateConfig(example, { env: { OPENROUTER_API_KEY: 'not-real' } });

  // `add` can test and save a paid model, so neither guide may send people there.
  assert.doesNotMatch(section('## Install'), /free-llm add (openrouter|--all)/);
  assert.match(skill, /Do not suggest\s+`add` for OpenRouter/);
  assert.match(note('OpenRouter'), /by hand/);
  // An alias bypasses the models list, so the note has to cover both settings.
  assert.match(note('OpenRouter'), /"models": \["\*:free"\]/);
  assert.match(note('OpenRouter'), /aliases\.cheap-fast\.openrouter/);
  assert.match(resolveModel(config, 'cheap-fast').candidates[0].model, /:free$/);
  assert.equal(resolveModel(config, 'example/paid-model').ok, false);
  // `add` rejects the incomplete Cloudflare address and saves nothing to edit.
  assert.match(note('Cloudflare'), /by hand/);
});

test('the README example uses no model the providers have withdrawn', () => {
  const example = section('## Configuration').match(/```json\n([\s\S]*?)```/)[1];
  for (const withdrawn of ['llama-3.3-70b-instruct:free', 'llama-3.1-8b-instant']) {
    assert.ok(!example.includes(withdrawn), `${withdrawn} is no longer served`);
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

test('a daily allowance in Neurons is not passed off as a confirmed number of requests', async () => {
  const cloudflare = DEFAULT_CONFIG.providers.find((provider) => provider.id === 'cloudflare');
  const mirror = JSON.parse(await readFile(join(root, 'data', 'providers.json'), 'utf8'))
    .providers.find((provider) => provider.id === 'cloudflare');

  assert.equal(cloudflare.limitConfidence.rpd, 'unverified');
  assert.deepEqual(mirror.limitConfidence, cloudflare.limitConfidence);
});

test('check:publishable ignores git worktree metadata but still finds a private path', async (t) => {
  const directory = await scratch(t);
  const privatePath = ['', 'Users', 'example', 'project'].join('/');
  const check = () => run('/bin/sh', ['-c', manifest.scripts['check:publishable']], { cwd: directory });

  await writeFile(join(directory, '.git'), `gitdir: ${privatePath}/.git/worktrees/one\n`);
  await check();

  await writeFile(join(directory, 'leak.mjs'), `export const path = '${privatePath}';\n`);
  await assert.rejects(check, ({ stdout }) => stdout.includes('leak.mjs'));
});
