// Antigravity (`agy`) support: detection, the self-contained talk-like-akane plugin in ~/.gemini/config/plugins,
// its SessionStart hook contract (camelCase input, injectSteps output, timeout in seconds) and status.
// Offline and sandboxed: no real ~/.gemini is touched and no model or agy binary is ever run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeSandbox, snapshot, runHookCommand, IS_WIN } from './helpers.mjs';
import { renderAntigravityRule } from '../src/render.mjs';

const PLUGIN = ['.gemini', 'config', 'plugins', 'talk-like-akane'];
const FILE = {
  manifest: [...PLUGIN, 'plugin.json'],
  rule: [...PLUGIN, 'rules', 'AGENTS.md'],
  hooks: [...PLUGIN, 'hooks.json'],
  skill: [...PLUGIN, 'skills', 'talk-like-akane', 'SKILL.md'],
};
const CONFIG = ['.gemini', 'config', 'config.json'];

/** What an Antigravity CLI install leaves in ~/.gemini (no Gemini CLI files). */
function seedAntigravity(sb, { binary = true } = {}) {
  fs.mkdirSync(sb.p('.gemini', 'antigravity', 'builtin'), { recursive: true });
  sb.write('.gemini/config/config.json', JSON.stringify({ plugins: { swarm: { enabled: true } }, userSettings: { x: 1 } }, null, 2));
  if (binary) {
    fs.mkdirSync(sb.p('.gemini', 'bin'), { recursive: true });
    fs.writeFileSync(sb.p('.gemini', 'bin', IS_WIN ? 'agy.exe' : 'agy'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  }
}
const hookCmd = (sb, file = sb.p(...FILE.hooks)) => JSON.parse(fs.readFileSync(file, 'utf8'))['talk-like-akane'].SessionStart[0].command;
const statusOf = async (sb, extra) => {
  const r = await sb.run(['status', '--json'], extra);
  return { code: r.code, t: JSON.parse(r.out).installs[0]?.targets?.antigravity, report: JSON.parse(r.out) };
};

test('detection: ~/.gemini/bin/agy, ~/.gemini/antigravity or agy on PATH; Antigravity is never mistaken for Gemini CLI', async () => {
  const bin = makeSandbox();
  const data = makeSandbox();
  const onPath = makeSandbox();
  try {
    fs.mkdirSync(bin.p('.gemini', 'bin'), { recursive: true });
    fs.writeFileSync(bin.p('.gemini', 'bin', IS_WIN ? 'agy.exe' : 'agy'), '#!/bin/sh\n', { mode: 0o755 });
    fs.mkdirSync(data.p('.gemini', 'antigravity'), { recursive: true });
    onPath.addBinary('agy');
    for (const sb of [bin, data, onPath]) {
      const st = (await statusOf(sb)).report;
      assert.equal(st.detected.antigravity.detected, true, st.detected.antigravity.evidence);
      assert.equal(st.detected.gemini.detected, false);
      const r = await sb.run([]);
      assert.equal(r.code, 0, r.err);
      assert.deepEqual(Object.keys(sb.state().installs.user.targets), ['antigravity']);
      assert.ok(!fs.existsSync(sb.p('.gemini', 'settings.json')) && !fs.existsSync(sb.p('.gemini', 'GEMINI.md')), 'no Gemini CLI files');
    }
  } finally {
    bin.cleanup();
    data.cleanup();
    onPath.cleanup();
  }
});

test('the default install creates one self-contained plugin and leaves Antigravity\'s own config untouched', async () => {
  const sb = makeSandbox();
  try {
    seedAntigravity(sb);
    const before = snapshot(sb.p('.gemini'));
    const r = await sb.run([]);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /start `agy` as usual/);
    assert.match(r.out, /agy plugin disable talk-like-akane/);
    assert.equal(sb.read(...CONFIG), JSON.stringify({ plugins: { swarm: { enabled: true } }, userSettings: { x: 1 } }, null, 2), 'config.json not modified');
    for (const [k, v] of Object.entries(before)) assert.equal(snapshot(sb.p('.gemini'))[k], v, `${k} untouched`);

    assert.deepEqual(sb.readJson(...FILE.manifest), { name: 'talk-like-akane', author: 'talk-like-akane', homepage: 'https://github.com/DEV-asdf-516/talk-like-akane#readme' });
    const rule = sb.read(...FILE.rule);
    assert.match(rule, /^<!-- Managed by talk-like-akane v[\d.]+ \(level 5\/5, language auto\)/);
    assert.match(rule, /late 30s to early 40s/);
    assert.match(rule, /other rules \(GEMINI\.md, AGENTS\.md or other plugins\)/);
    assert.ok(!rule.includes('talk-like-akane:start'), 'a whole owned file, not a block');
    assert.ok(!rule.startsWith('---'), 'standalone AGENTS.md rules take no frontmatter');
    assert.ok(Buffer.byteLength(rule) < 24_000, 'under the 24 KB per-rule cap');

    const hooks = sb.readJson(...FILE.hooks);
    assert.deepEqual(Object.keys(hooks), ['talk-like-akane'], 'one named hook');
    assert.deepEqual(Object.keys(hooks['talk-like-akane']), ['SessionStart'], 'no per-turn events (PreInvocation, Stop...)');
    const [h] = hooks['talk-like-akane'].SessionStart;
    assert.deepEqual(Object.keys(h).sort(), ['command', 'timeout', 'type'], 'flat handler, no matcher wrapper');
    assert.equal(h.type, 'command');
    assert.equal(h.timeout, 10, 'seconds');
    assert.match(h.command, /--client antigravity --profile user --managed-by talk-like-akane$/);

    assert.match(sb.read(...FILE.skill), /^---\nname: talk-like-akane\ndescription: .*only when the user explicitly asks/);
    assert.match(sb.read(...FILE.skill), /agy plugin disable talk-like-akane/);
    assert.equal(sb.state().installs.user.shared, undefined, 'the plugin skill is not the shared .agents skill');
  } finally {
    sb.cleanup();
  }
});

test('the hook reads Antigravity\'s camelCase input and prints one injectSteps systemMessage', async () => {
  const sb = makeSandbox();
  try {
    seedAntigravity(sb);
    assert.equal((await sb.run([])).code, 0);
    const cmd = hookCmd(sb);
    const input = {
      conversationId: 'ec33ebf9',
      workspacePaths: [sb.project],
      transcriptPath: '/tmp/t.jsonl',
      artifactDirectoryPath: '/tmp/a',
      modelName: 'auto',
      lastUserInput: '',
      hookEventName: 'SessionStart',
      cwd: sb.project,
    };
    const r = runHookCommand(cmd, input);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.err, '');
    const lines = r.out.trim().split('\n');
    assert.equal(lines.length, 1);
    const payload = JSON.parse(lines[0]);
    assert.deepEqual(Object.keys(payload), ['injectSteps']);
    assert.equal(payload.injectSteps.length, 1);
    const text = payload.injectSteps[0].systemMessage.systemMessage;
    assert.match(text, /Talk Like Akane is active/);
    assert.match(text, /Full rules: the talk-like-akane Antigravity plugin rule\./);
    assert.ok(text.split(/\s+/).length < 230);
    for (const event of ['PreInvocation', 'PostInvocation', 'PreToolUse', 'Stop']) {
      assert.equal(runHookCommand(cmd, { ...input, hookEventName: event }).out, '', `${event} never injects`);
    }
    assert.equal(runHookCommand(cmd, input, { TALK_LIKE_AKANE_DISABLE: '1' }).out, '');
    assert.match(runHookCommand(cmd, 'garbage').out, /injectSteps/, 'fail-open input still works');
    fs.unlinkSync(path.join(sb.dataDir(), 'runtime', 'profiles', 'user.antigravity.json'));
    const silent = runHookCommand(cmd, input);
    assert.equal(silent.code, 0);
    assert.equal(silent.out + silent.err, '');
  } finally {
    sb.cleanup();
  }
});

test('status: REGISTERED, VERIFIED after a real run, OVERRIDDEN when the plugin is disabled in config.json', async () => {
  const sb = makeSandbox();
  try {
    seedAntigravity(sb);
    assert.equal((await sb.run([])).code, 0);
    let { code, t } = await statusOf(sb);
    assert.equal(code, 0);
    assert.equal(t.rule.state, 'ACTIVE');
    assert.match(t.rule.detail, /plugin enabled by default/);
    assert.equal(t.hook.state, 'REGISTERED');
    for (const f of Object.values(t.files)) assert.equal(f.state, 'OK');
    runHookCommand(hookCmd(sb), { hookEventName: 'SessionStart', cwd: sb.project, conversationId: 'c' });
    t = (await statusOf(sb)).t;
    assert.equal(t.hook.state, 'VERIFIED');

    const cfg = sb.readJson(...CONFIG);
    cfg.plugins['talk-like-akane'] = { enabled: false };
    sb.write('.gemini/config/config.json', JSON.stringify(cfg));
    ({ code, t } = await statusOf(sb));
    assert.equal(code, 3);
    assert.equal(t.rule.state, 'OVERRIDDEN');
    assert.equal(t.hook.state, 'OVERRIDDEN');
    assert.match(t.rule.detail, /agy plugin enable talk-like-akane/);
    const text = await sb.run(['status']);
    assert.match(text.out, /Antigravity\n {4}management skill +OK[\s\S]*plugin rule +OVERRIDDEN/);
    cfg.plugins['talk-like-akane'] = { enabled: true };
    sb.write('.gemini/config/config.json', JSON.stringify(cfg));
    assert.equal((await statusOf(sb)).t.rule.state, 'ACTIVE');
  } finally {
    sb.cleanup();
  }
});

test('set-level, set-language and update rewrite the plugin rule and profile; reinstall is idempotent', async () => {
  const sb = makeSandbox({ codex: true });
  try {
    seedAntigravity(sb);
    assert.equal((await sb.run([])).code, 0);
    const snap = snapshot(sb.home);
    assert.match((await sb.run([])).out, /Already up to date/);
    assert.deepEqual(snapshot(sb.home), snap);
    assert.equal((await sb.run(['set-level', '2'])).code, 0);
    assert.equal((await sb.run(['set-language', 'ja'])).code, 0);
    for (const text of [sb.read(...FILE.rule), sb.read('.codex', 'AGENTS.md')]) {
      assert.match(text, /current level 2\/5/);
      assert.match(text, /preferred Japanese \(ja\)/);
    }
    const prof = JSON.parse(fs.readFileSync(path.join(sb.dataDir(), 'runtime', 'profiles', 'user.antigravity.json'), 'utf8'));
    assert.equal(prof.level, 2);
    assert.match(prof.context, /teasing level 2\/5/);
    assert.match((await sb.run(['update'])).out, /Already up to date/);
  } finally {
    sb.cleanup();
  }
});

test('uninstall removes exactly the plugin and leaves Antigravity and the other clients as they were', async () => {
  const sb = makeSandbox({ codex: true });
  try {
    seedAntigravity(sb);
    const pristine = snapshot(sb.home);
    assert.equal((await sb.run([])).code, 0);
    const codexBefore = snapshot(sb.p('.codex'));
    const r = await sb.run(['uninstall', '--target', 'antigravity']);
    assert.equal(r.code, 0, r.err);
    assert.ok(!fs.existsSync(sb.p(...PLUGIN)), 'plugin folder removed');
    assert.ok(fs.existsSync(sb.p('.gemini', 'config', 'plugins')) === false, 'plugins/ created by us is removed too');
    assert.deepEqual(snapshot(sb.p('.codex')), codexBefore);
    assert.deepEqual(Object.keys(sb.state().installs.user.targets), ['codex']);
    assert.equal((await sb.run(['uninstall'])).code, 0);
    assert.deepEqual(snapshot(sb.home), pristine);
  } finally {
    sb.cleanup();
  }
});

test('a foreign talk-like-akane plugin or an edited plugin file is never overwritten or deleted', async () => {
  for (const key of ['manifest', 'rule', 'hooks', 'skill']) {
    const sb = makeSandbox();
    try {
      seedAntigravity(sb);
      sb.write(FILE[key].join('/'), 'someone else\n');
      const before = snapshot(sb.root);
      const r = await sb.run([]);
      assert.equal(r.code, 3, key);
      assert.match(r.err, /not created by talk-like-akane/);
      assert.deepEqual(snapshot(sb.root), before);
    } finally {
      sb.cleanup();
    }
  }
  const sb = makeSandbox();
  try {
    seedAntigravity(sb);
    assert.equal((await sb.run([])).code, 0);
    fs.appendFileSync(sb.p(...FILE.rule), '\n- my own rule\n');
    const before = snapshot(sb.root);
    assert.equal((await sb.run(['set-level', '1'])).code, 3);
    assert.equal((await sb.run(['uninstall'])).code, 3);
    assert.deepEqual(snapshot(sb.root), before);
    const { code, t } = await statusOf(sb);
    assert.equal(code, 3);
    assert.equal(t.rule.state, 'MODIFIED');
  } finally {
    sb.cleanup();
  }
});

test('project scope writes .agents/plugins/talk-like-akane in the repository; the user hook steps aside there', async () => {
  const sb = makeSandbox();
  try {
    seedAntigravity(sb);
    const projBefore = snapshot(sb.project);
    assert.equal((await sb.run([])).code, 0);
    const r = await sb.run(['install', '--scope', 'project', '--level', '3']);
    assert.equal(r.code, 0, r.err);
    const projHooks = path.join(sb.project, '.agents', 'plugins', 'talk-like-akane', 'hooks.json');
    assert.ok(fs.existsSync(path.join(sb.project, '.agents', 'plugins', 'talk-like-akane', 'rules', 'AGENTS.md')));
    const inProject = { hookEventName: 'SessionStart', cwd: sb.project };
    assert.equal(runHookCommand(hookCmd(sb), inProject).out, '', 'user hook steps aside');
    assert.match(runHookCommand(hookCmd(sb, projHooks), inProject).out, /teasing level 3\/5/);
    const st = JSON.parse((await sb.run(['status', '--json'])).out);
    const user = st.installs.find((i) => i.scope === 'user').targets.antigravity;
    assert.ok(user.info.some((i) => /workspace plugin with the same name/.test(i)));
    assert.equal((await sb.run(['uninstall', '--scope', 'project'])).code, 0);
    assert.deepEqual(snapshot(sb.project), projBefore);
  } finally {
    sb.cleanup();
  }
});

test('all four clients: one run installs them, any failure rolls back all four, and --target both still skips Gemini CLI and Antigravity', async () => {
  const seed = (sb) => {
    seedAntigravity(sb);
    sb.write('.gemini/installation_id', 'x\n');
    sb.write('.claude/settings.json', '{"model":"opus"}\n');
    sb.write('.codex/AGENTS.md', '# global\n');
  };
  const probe = makeSandbox({ claude: true, codex: true });
  seed(probe);
  const plan = JSON.parse((await probe.run(['install', '--dry-run', '--json'])).out);
  assert.deepEqual(plan.targets, ['claude', 'codex', 'gemini', 'antigravity']);
  const total = plan.plan.length;
  probe.cleanup();
  for (const k of [0, 1, Math.floor(total / 3), Math.floor((2 * total) / 3), total - 2, total - 1]) {
    const sb = makeSandbox({ claude: true, codex: true });
    try {
      seed(sb);
      const before = snapshot(sb.root);
      const r = await sb.run([], { faultAfterOps: k });
      assert.equal(r.code, 4, `fault after ${k}`);
      assert.deepEqual(snapshot(sb.root), before, `fault after ${k} op(s) left changes behind`);
    } finally {
      sb.cleanup();
    }
  }
  const sb = makeSandbox({ claude: true, codex: true });
  try {
    seed(sb);
    assert.equal((await sb.run(['install', '--target', 'both'])).code, 0);
    assert.deepEqual(Object.keys(sb.state().installs.user.targets), ['claude', 'codex']);
    assert.ok(!fs.existsSync(sb.p(...PLUGIN)));
    assert.equal((await sb.run([])).code, 0);
    assert.deepEqual(Object.keys(sb.state().installs.user.targets), ['claude', 'codex', 'gemini', 'antigravity']);
    assert.equal((await sb.run(['uninstall', '--target', 'all'])).code, 0);
    assert.equal(sb.state(), null);
  } finally {
    sb.cleanup();
  }
});

test('the Antigravity rule stays under 24 KB and contains no @[...] include syntax at the largest settings', () => {
  const rule = renderAntigravityRule({ client: 'antigravity', level: 5, language: 'sr-Latn-BA', version: '99.99.99' });
  assert.ok(Buffer.byteLength(rule) < 24_000, `${Buffer.byteLength(rule)} bytes`);
  assert.ok(!rule.includes('@['));
});
