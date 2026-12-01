// Gemini CLI support: detection, GEMINI.md block, settings.json SessionStart hook, folder trust diagnostics,
// the .agents/skills management skill shared with Codex, and the schema 1 -> 2 state migration.
// Offline and sandboxed: no real HOME, ~/.gemini or ~/.agents is ever touched, and no model is called.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeSandbox, snapshot, runHookCommand, ourHookCommand, trustGeminiFolder, GEMINI_SOURCES, IS_WIN } from './helpers.mjs';
import { renderSkill, renderAgentsBlock, renderHookContext } from '../src/render.mjs';
import { buildHookCommand, GEMINI_HOOK_NAME } from '../src/hooks.mjs';
import { sha256 } from '../src/util.mjs';
import * as P from '../src/paths.mjs';

const SKILL = ['.agents', 'skills', 'talk-like-akane', 'SKILL.md'];
const GEMINI_MD = ['.gemini', 'GEMINI.md'];
const GEMINI_SETTINGS = ['.gemini', 'settings.json'];
const START = '<!-- talk-like-akane:start -->';

const geminiGroups = (sb, file = sb.p(...GEMINI_SETTINGS)) => JSON.parse(fs.readFileSync(file, 'utf8')).hooks.SessionStart;
const geminiCmd = (sb, file) => ourHookCommand(geminiGroups(sb, file), 'gemini');
const statusJson = async (sb, extra) => JSON.parse((await sb.run(['status', '--json'], extra)).out);
const profile = (sb, client, id = 'user') => JSON.parse(fs.readFileSync(path.join(sb.dataDir(), 'runtime', 'profiles', `${id}.${client}.json`), 'utf8'));
const planFor = async (sb, argv) => JSON.parse((await sb.run([...argv, '--dry-run', '--json'])).out).plan;

/** Rewrite a fresh Codex install into exactly what talk-like-akane 0.1.5 left behind (schema 1). */
function downgradeToV015(sb) {
  const file = P.statePath(sb.ctx());
  const st = JSON.parse(fs.readFileSync(file, 'utf8'));
  const inst = st.installs.user;
  const shared = inst.shared[0];
  const oldSkill = renderSkill({ client: 'codex', level: 5, language: 'auto', version: '0.1.5' });
  fs.writeFileSync(shared.path, oldSkill);
  inst.targets.codex.files = { skill: { path: shared.path, sha256: sha256(oldSkill), createdFile: shared.createdFile } };
  inst.targets.codex.createdDirs = [...shared.createdDirs, ...inst.targets.codex.createdDirs];
  delete inst.shared;
  inst.version = '0.1.5';
  st.schema = 1;
  fs.writeFileSync(file, JSON.stringify(st, null, 2) + '\n');
  return st;
}

// ---------------- detection and CLI targets ----------------

test('Gemini CLI binary only: the default install picks Gemini CLI alone and activates it with GEMINI.md + SessionStart', async () => {
  const sb = makeSandbox({ gemini: true });
  try {
    const r = await sb.run([]);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(Object.keys(sb.state().installs.user.targets), ['gemini']);
    assert.ok(!fs.existsSync(sb.p('.claude')) && !fs.existsSync(sb.p('.codex')), 'Claude Code and Codex untouched');
    const md = sb.read(...GEMINI_MD);
    assert.match(md, /^<!-- talk-like-akane:start -->\n<!-- Managed by talk-like-akane v[\d.]+ \(level 5\/5, language auto\)/);
    assert.match(md, /## Akane persona \(talk-like-akane\)/);
    assert.match(md, /late 30s to early 40s/);
    assert.match(md, /other GEMINI\.md context \(inside or outside this file\)/);
    assert.match(md, /<!-- talk-like-akane:end -->\n$/);
    assert.equal(geminiGroups(sb).length, 1);
    assert.ok(fs.existsSync(sb.p(...SKILL)), 'management skill in ~/.agents/skills');
    assert.match(r.out, /Gemini CLI/);
    assert.match(r.out, /start `gemini` as usual/);
    assert.match(r.out, /SessionStart reminder runs in folders you trust/);
    assert.equal(sb.state().schema, 2);
  } finally {
    sb.cleanup();
  }
});

test('detection: a Gemini CLI config directory counts, a bare or Antigravity-owned ~/.gemini does not', async () => {
  const marker = makeSandbox({ geminiDir: true });
  const settingsOnly = makeSandbox();
  const antigravity = makeSandbox();
  const bare = makeSandbox();
  try {
    assert.equal((await marker.run([])).code, 0);
    assert.deepEqual(Object.keys(marker.state().installs.user.targets), ['gemini']);

    settingsOnly.write('.gemini/settings.json', '{"ui":{"theme":"Default"}}\n');
    assert.equal((await settingsOnly.run([])).code, 0);
    assert.deepEqual(Object.keys(settingsOnly.state().installs.user.targets), ['gemini']);

    // An Antigravity-only ~/.gemini is Antigravity, not Gemini CLI: no settings.json or GEMINI.md appears.
    for (const d of ['antigravity', 'bin', 'config']) fs.mkdirSync(antigravity.p('.gemini', d), { recursive: true });
    antigravity.write('.gemini/config/config.json', '{"plugins":{"swarm":{"enabled":true}}}');
    const r = await antigravity.run([]);
    assert.equal(r.code, 0, r.out + r.err);
    assert.deepEqual(Object.keys(antigravity.state().installs.user.targets), ['antigravity']);
    assert.ok(!fs.existsSync(antigravity.p(...GEMINI_SETTINGS)) && !fs.existsSync(antigravity.p(...GEMINI_MD)));
    const st = await statusJson(antigravity);
    assert.equal(st.detected.gemini.detected, false);
    assert.equal(st.detected.gemini.unrecognizedConfigDir, true);

    fs.mkdirSync(bare.p('.gemini'));
    const before = snapshot(bare.root);
    const b = await bare.run([]);
    assert.equal(b.code, 2, b.out + b.err);
    assert.match(b.err, /Gemini CLI: {2}.*holds no Gemini CLI files \(another tool such as Antigravity may own it\)/);
    assert.deepEqual(snapshot(bare.root), before, 'nothing written');
  } finally {
    marker.cleanup();
    settingsOnly.cleanup();
    antigravity.cleanup();
    bare.cleanup();
  }
});

test('all three clients detected: one default run installs Claude Code, Codex and Gemini CLI', async () => {
  const sb = makeSandbox({ claude: true, codex: true, gemini: true });
  try {
    const r = await sb.run([]);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(Object.keys(sb.state().installs.user.targets), ['claude', 'codex', 'gemini']);
    assert.match(r.out, /start `claude`, `codex` or `gemini` as usual/);
    assert.equal(sb.readJson('.claude', 'settings.json').outputStyle, 'Akane');
    assert.match(sb.read('.codex', 'AGENTS.md'), /talk-like-akane:start/);
    assert.match(sb.read(...GEMINI_MD), /talk-like-akane:start/);
  } finally {
    sb.cleanup();
  }
});

test('--target both keeps its 0.1.x meaning (Claude Code + Codex) even when Gemini CLI is detected', async () => {
  const sb = makeSandbox({ claude: true, codex: true, gemini: true });
  try {
    const r = await sb.run(['install', '--target', 'both']);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(Object.keys(sb.state().installs.user.targets), ['claude', 'codex']);
    assert.ok(!fs.existsSync(sb.p('.gemini')), 'Gemini CLI untouched');
    // Later: Gemini CLI added on its own, then `both` maintenance must still leave it alone.
    assert.equal((await sb.run(['install', '--target', 'gemini'])).code, 0);
    const gBefore = snapshot(sb.p('.gemini'));
    assert.equal((await sb.run(['set-level', '2', '--target', 'both'])).code, 0);
    assert.deepEqual(snapshot(sb.p('.gemini')), gBefore, 'set-level --target both did not touch Gemini CLI');
    assert.match(sb.read('.codex', 'AGENTS.md'), /current level 2\/5/);
    assert.equal(profile(sb, 'gemini').level, 5);
    const un = await sb.run(['uninstall', '--target', 'both']);
    assert.equal(un.code, 0, un.err);
    assert.deepEqual(Object.keys(sb.state().installs.user.targets), ['gemini']);
    assert.ok(fs.existsSync(sb.p(...SKILL)), 'shared skill kept for Gemini CLI');
  } finally {
    sb.cleanup();
  }
});

test('--target gemini and --target all install even when not detected (with a warning)', async () => {
  const a = makeSandbox({ claude: true });
  const b = makeSandbox();
  try {
    const r = await a.run(['install', '--target', 'gemini']);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /Gemini CLI was not detected; installed anyway/);
    assert.ok(!fs.existsSync(a.p('.claude')));
    assert.deepEqual(Object.keys(a.state().installs.user.targets), ['gemini']);
    const all = await b.run(['install', '--target', 'all']);
    assert.equal(all.code, 0, all.err);
    assert.deepEqual(Object.keys(b.state().installs.user.targets), ['claude', 'codex', 'gemini', 'antigravity']);
    assert.equal((all.out.match(/was not detected; installed anyway/g) ?? []).length, 4);
  } finally {
    a.cleanup();
    b.cleanup();
  }
});

test('maintenance commands with --target gemini/all never install a client that is not installed', async () => {
  const sb = makeSandbox({ claude: true, gemini: true });
  try {
    assert.equal((await sb.run(['install', '--target', 'claude'])).code, 0);
    const before = snapshot(sb.root);
    for (const argv of [['update', '--target', 'gemini'], ['set-level', '2', '--target', 'gemini'], ['uninstall', '--target', 'gemini']]) {
      const r = await sb.run(argv);
      assert.equal(r.code, 2, argv.join(' '));
      assert.match(r.err, /not installed for Gemini CLI/);
    }
    assert.deepEqual(snapshot(sb.root), before);
    assert.equal((await sb.run(['update', '--target', 'all'])).code, 0);
    assert.equal((await sb.run(['set-language', 'ja', '--target', 'all'])).code, 0);
    assert.deepEqual(Object.keys(sb.state().installs.user.targets), ['claude']);
    assert.ok(!fs.existsSync(sb.p('.gemini')), 'Gemini CLI was not installed by a maintenance command');
  } finally {
    sb.cleanup();
  }
});

test('help, invalid targets and status JSON: new fields are added, existing ones keep their shape', async () => {
  const sb = makeSandbox({ claude: true, codex: true, gemini: true });
  try {
    const help = await sb.run(['--help']);
    assert.match(help.out, /Claude Code, Codex, Gemini CLI and Antigravity/);
    assert.match(help.out, /--target auto\|claude\|codex\|gemini\|antigravity\|both\|all/);
    assert.match(help.out, /both = Claude Code \+ Codex; all = every supported client/);
    const bad = await sb.run(['install', '--target', 'gemini-api']);
    assert.equal(bad.code, 1);
    assert.match(bad.err, /auto, claude, codex, gemini, antigravity, both, all/);
    assert.equal((await sb.run([])).code, 0);
    const st = await statusJson(sb);
    for (const c of ['claude', 'codex', 'gemini', 'antigravity']) {
      assert.deepEqual(['binary', 'configDir', 'configDirExists', 'detected', 'evidence'].filter((k) => !(k in st.detected[c])), [], c);
    }
    const t = st.installs[0].targets;
    assert.deepEqual(Object.keys(t), ['claude', 'codex', 'gemini']);
    assert.ok(t.claude.outputStyle && t.claude.hook && t.claude.files.skill && t.claude.files.style);
    assert.ok(t.codex.agents && t.codex.hook && t.codex.files.skill);
    assert.equal(t.codex.files.skill.state, 'OK');
    assert.deepEqual(t.codex.files.skill.sharedWith, ['gemini']);
    assert.equal(t.gemini.files.skill.state, 'OK');
    assert.equal(t.gemini.memory.state, 'ACTIVE');
    assert.ok(['REGISTERED', 'TRUST_PENDING'].includes(t.gemini.hook.state));
    const text = await sb.run(['status']);
    assert.match(text.out, /Gemini CLI\n {4}management skill +OK +~.*SKILL\.md \(shared with Codex\)/);
    assert.match(text.out, /GEMINI\.md block +ACTIVE/);
  } finally {
    sb.cleanup();
  }
});

test('re-install is idempotent; set-level, set-language and update reach all three clients alike and keep the saved values', async () => {
  const sb = makeSandbox({ claude: true, codex: true, gemini: true });
  try {
    assert.equal((await sb.run([])).code, 0);
    const snap = snapshot(sb.home);
    const again = await sb.run([]);
    assert.match(again.out, /Already up to date/);
    assert.deepEqual(snapshot(sb.home), snap);

    assert.equal((await sb.run(['set-level', '3'])).code, 0);
    assert.equal((await sb.run(['set-language', 'ja'])).code, 0);
    for (const text of [sb.read('.claude', 'output-styles', 'akane.md'), sb.read('.codex', 'AGENTS.md'), sb.read(...GEMINI_MD)]) {
      assert.match(text, /current level 3\/5/);
      assert.match(text, /### Language: preferred Japanese \(ja\)/);
    }
    for (const c of ['claude', 'codex', 'gemini']) {
      const p = profile(sb, c);
      assert.equal(p.level, 3);
      assert.equal(p.language, 'ja');
      assert.match(p.context, /teasing level 3\/5/);
    }
    assert.equal(sb.read(...GEMINI_MD).split(START).length - 1, 1, 'one block only');
    assert.equal(geminiGroups(sb).length, 1, 'one hook group only');
    const up = await sb.run(['update']);
    assert.equal(up.code, 0);
    assert.match(up.out, /Already up to date/);
    assert.equal(sb.state().installs.user.level, 3);
    assert.equal(sb.state().installs.user.language, 'ja');
    assert.equal((await sb.run([])).code, 0);
    assert.equal(sb.state().installs.user.level, 3, 'plain re-run keeps the saved level');
  } finally {
    sb.cleanup();
  }
});

test('GEMINI_CLI_HOME moves the Gemini CLI files (and its .agents skill alias) under $GEMINI_CLI_HOME', async () => {
  const sb = makeSandbox({ codex: true, gemini: true });
  const gHome = path.join(sb.root, 'gemini home');
  const env = { GEMINI_CLI_HOME: gHome };
  try {
    sb.env.GEMINI_CLI_HOME = gHome;
    const r = await sb.run([], { env });
    assert.equal(r.code, 0, r.err);
    assert.match(fs.readFileSync(path.join(gHome, '.gemini', 'GEMINI.md'), 'utf8'), /talk-like-akane:start/);
    assert.equal(geminiGroups(sb, path.join(gHome, '.gemini', 'settings.json')).length, 1);
    assert.ok(!fs.existsSync(sb.p('.gemini')), 'the real ~/.gemini is not used');
    // Codex keeps $HOME/.agents/skills; Gemini CLI reads $GEMINI_CLI_HOME/.agents/skills: two files, one consumer each.
    const shared = sb.state().installs.user.shared;
    assert.equal(shared.length, 2);
    assert.deepEqual(shared.map((s) => s.consumers).sort(), [['codex'], ['gemini']]);
    assert.ok(fs.existsSync(sb.p(...SKILL)));
    assert.ok(fs.existsSync(path.join(gHome, ...SKILL)));
    const st = await statusJson(sb, { env });
    assert.ok(st.installs[0].targets.gemini.info.some((i) => /GEMINI_CLI_HOME is set/.test(i)));
    assert.equal((await sb.run(['uninstall', '--target', 'gemini'], { env })).code, 0);
    assert.ok(!fs.existsSync(path.join(gHome, ...SKILL)), 'Gemini-only skill removed');
    assert.ok(!fs.existsSync(path.join(gHome, '.gemini')), 'created .gemini directory removed');
    assert.ok(fs.existsSync(sb.p(...SKILL)), 'Codex skill kept');
  } finally {
    sb.cleanup();
  }
});

test('a relative GEMINI_CLI_HOME is refused for Gemini CLI and does not break other clients', async () => {
  const sb = makeSandbox({ claude: true });
  try {
    const env = { GEMINI_CLI_HOME: 'relative/dir' };
    const before = snapshot(sb.root);
    const r = await sb.run(['install', '--target', 'gemini'], { env });
    assert.equal(r.code, 1);
    assert.match(r.err, /GEMINI_CLI_HOME="relative\/dir" is not an absolute path/);
    assert.deepEqual(snapshot(sb.root), before);
    const ok = await sb.run([], { env });
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(Object.keys(sb.state().installs.user.targets), ['claude']);
    assert.match((await sb.run(['status'], { env })).out, /Gemini CLI: no \(GEMINI_CLI_HOME="relative\/dir" is not an absolute path/);
  } finally {
    sb.cleanup();
  }
});

test('project scope writes .gemini/settings.json, GEMINI.md and .agents/skills inside the repository only and uninstalls cleanly', async () => {
  const sb = makeSandbox({ gemini: true, codex: true });
  try {
    fs.writeFileSync(path.join(sb.project, 'GEMINI.md'), '# project notes\n');
    const projBefore = snapshot(sb.project);
    const homeBefore = snapshot(sb.home);
    const r = await sb.run(['install', '--scope', 'project']);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /\.gemini\/, AGENTS\.md, GEMINI\.md/);
    const proj = (...x) => path.join(sb.project, ...x);
    assert.match(fs.readFileSync(proj('GEMINI.md'), 'utf8'), /^# project notes\n\n<!-- talk-like-akane:start -->/);
    const groups = JSON.parse(fs.readFileSync(proj('.gemini', 'settings.json'), 'utf8')).hooks.SessionStart;
    assert.match(groups[0].hooks[0].command, /--client gemini --profile p-[0-9a-f]{12} /);
    assert.equal(sb.state().installs[`project:${fs.realpathSync(sb.project)}`].shared[0].consumers.length, 2);
    const dataRel = path.relative(sb.home, sb.dataDir());
    for (const k of Object.keys(snapshot(sb.home)).filter((x) => !(x in homeBefore))) {
      assert.ok(k === dataRel || k.startsWith(dataRel + path.sep) || dataRel.startsWith(k + path.sep), `unexpected change in home: ${k}`);
    }
    const st = (await statusJson(sb, { cwd: path.join(sb.project) })).installs[0].targets.gemini;
    assert.equal(st.memory.state, 'TRUST_PENDING', 'project GEMINI.md needs a trusted folder');
    trustGeminiFolder(sb, fs.realpathSync(sb.project));
    const st2 = (await statusJson(sb)).installs[0].targets.gemini;
    assert.equal(st2.memory.state, 'ACTIVE');
    assert.equal(st2.hook.state, 'REGISTERED');
    const un = await sb.run(['uninstall', '--scope', 'project']);
    assert.equal(un.code, 0, un.err);
    assert.deepEqual(snapshot(sb.project), projBefore);
  } finally {
    sb.cleanup();
  }
});

// ---------------- GEMINI.md ----------------

test('existing GEMINI.md: BOM, CRLF and a missing final newline are kept; uninstall restores it byte for byte', async () => {
  const sb = makeSandbox({ gemini: true });
  try {
    const original = '\uFEFF# my global rules\r\nAlways use pnpm.';
    sb.write('.gemini/GEMINI.md', original);
    assert.equal((await sb.run([])).code, 0);
    const md = sb.read(...GEMINI_MD);
    assert.ok(md.startsWith('\uFEFF# my global rules\r\nAlways use pnpm.\r\n\r\n<!-- talk-like-akane:start -->\r\n'));
    assert.ok(!/[^\r]\n/.test(md), 'CRLF throughout');
    assert.equal((await sb.run(['set-level', '2'])).code, 0);
    assert.ok(sb.read(...GEMINI_MD).startsWith('\uFEFF# my global rules\r\nAlways use pnpm.\r\n\r\n'));
    assert.equal((await sb.run(['uninstall'])).code, 0);
    assert.equal(sb.read(...GEMINI_MD), original);
  } finally {
    sb.cleanup();
  }
});

test('a block in the middle of GEMINI.md is replaced in place; text before and after it survives update and uninstall', async () => {
  const sb = makeSandbox({ gemini: true });
  try {
    sb.write('.gemini/GEMINI.md', '# before\n');
    assert.equal((await sb.run([])).code, 0);
    fs.appendFileSync(sb.p(...GEMINI_MD), '\n# after (added later)\n');
    assert.equal((await sb.run(['set-level', '1'])).code, 0);
    const md = sb.read(...GEMINI_MD);
    assert.match(md, /^# before\n\n<!-- talk-like-akane:start -->[\s\S]*current level 1\/5[\s\S]*<!-- talk-like-akane:end -->\n\n# after \(added later\)\n$/);
    assert.equal((await sb.run(['uninstall'])).code, 0);
    assert.equal(sb.read(...GEMINI_MD), '# before\n\n# after (added later)\n');
  } finally {
    sb.cleanup();
  }
});

test('a GEMINI.md created by talk-like-akane is deleted on uninstall; one with other content is kept', async () => {
  const sb = makeSandbox({ gemini: true });
  try {
    const before = snapshot(sb.home);
    assert.equal((await sb.run([])).code, 0);
    fs.appendFileSync(sb.p(...GEMINI_MD), '\n# my own note\n');
    assert.equal((await sb.run(['uninstall'])).code, 0);
    assert.equal(sb.read(...GEMINI_MD), '\n# my own note\n', 'user text kept, block removed');
    fs.unlinkSync(sb.p(...GEMINI_MD));
    fs.rmdirSync(sb.p('.gemini'));
    assert.deepEqual(snapshot(sb.home), before);

    assert.equal((await sb.run([])).code, 0);
    assert.equal((await sb.run(['uninstall'])).code, 0);
    assert.deepEqual(snapshot(sb.home), before, 'created files and directories are all removed');
  } finally {
    sb.cleanup();
  }
});

test('damaged, duplicate, unrecorded or hand-edited GEMINI.md blocks stop the run with nothing changed', async () => {
  for (const content of [`x\n${START}\nno end\n`, `<!-- talk-like-akane:end -->\n${START}\n`, `${START}\na\n<!-- talk-like-akane:end -->\n${START}\nb\n<!-- talk-like-akane:end -->\n`, `${START}\nsomeone else's block\n<!-- talk-like-akane:end -->\n`]) {
    const sb = makeSandbox({ gemini: true });
    try {
      sb.write('.gemini/GEMINI.md', content);
      const before = snapshot(sb.root);
      const r = await sb.run([]);
      assert.equal(r.code, 3, content);
      assert.match(r.err, /damaged or duplicate|did not record/);
      assert.deepEqual(snapshot(sb.root), before);
    } finally {
      sb.cleanup();
    }
  }
  const sb = makeSandbox({ gemini: true });
  try {
    assert.equal((await sb.run([])).code, 0);
    const f = sb.p(...GEMINI_MD);
    fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('### Hard boundaries', '### Hard boundaries\n- my rule'));
    const before = snapshot(sb.root);
    const up = await sb.run(['set-level', '2']);
    assert.equal(up.code, 3);
    assert.match(up.err, /edited by hand/);
    const un = await sb.run(['uninstall']);
    assert.equal(un.code, 3);
    assert.deepEqual(snapshot(sb.root), before);
    const st = await sb.run(['status']);
    assert.equal(st.code, 3);
    assert.match(st.out, /GEMINI\.md block +MODIFIED/);
  } finally {
    sb.cleanup();
  }
});

test('symlinked GEMINI.md and settings.json keep their links; dangling links and directories abort', { skip: IS_WIN }, async () => {
  const sb = makeSandbox({ gemini: true });
  try {
    const real = path.join(sb.root, 'dotfiles', 'gemini.md');
    const realSettings = path.join(sb.root, 'dotfiles', 'gemini-settings.json');
    fs.mkdirSync(path.dirname(real), { recursive: true });
    fs.writeFileSync(real, '# shared\n');
    fs.writeFileSync(realSettings, '{"ui":{"theme":"Atom One"}}\n');
    fs.mkdirSync(sb.p('.gemini'), { recursive: true });
    fs.symlinkSync(real, sb.p(...GEMINI_MD));
    fs.symlinkSync(realSettings, sb.p(...GEMINI_SETTINGS));
    const r = await sb.run([]);
    assert.equal(r.code, 0, r.err);
    assert.ok(fs.lstatSync(sb.p(...GEMINI_MD)).isSymbolicLink());
    assert.ok(fs.lstatSync(sb.p(...GEMINI_SETTINGS)).isSymbolicLink());
    assert.match(fs.readFileSync(real, 'utf8'), /^# shared\n\n<!-- talk-like-akane:start -->/);
    assert.equal((await sb.run(['uninstall'])).code, 0);
    assert.equal(fs.readFileSync(real, 'utf8'), '# shared\n');
    assert.equal(fs.readFileSync(realSettings, 'utf8'), '{"ui":{"theme":"Atom One"}}\n');
  } finally {
    sb.cleanup();
  }
  for (const make of [(f, root) => fs.symlinkSync(path.join(root, 'nowhere.md'), f), (f) => fs.mkdirSync(f)]) {
    const bad = makeSandbox({ gemini: true });
    try {
      fs.mkdirSync(bad.p('.gemini'), { recursive: true });
      make(bad.p(...GEMINI_MD), bad.root);
      const before = snapshot(bad.root);
      const r = await bad.run([]);
      assert.equal(r.code, 3, r.err);
      assert.match(r.err, /broken symlink|not a regular file/);
      assert.deepEqual(snapshot(bad.root), before);
    } finally {
      bad.cleanup();
    }
  }
});

test('GEMINI.md linked to the Codex AGENTS.md cannot carry two blocks: conflict, nothing changed', { skip: IS_WIN }, async () => {
  const sb = makeSandbox({ codex: true, gemini: true });
  try {
    sb.write('.codex/AGENTS.md', '# one file for every agent\n');
    fs.mkdirSync(sb.p('.gemini'), { recursive: true });
    fs.symlinkSync(sb.p('.codex', 'AGENTS.md'), sb.p(...GEMINI_MD));
    const before = snapshot(sb.root);
    const r = await sb.run([]);
    assert.equal(r.code, 3, r.out + r.err);
    assert.match(r.err, /managed for both Codex and Gemini CLI/);
    assert.match(r.err, /--target codex|--target gemini/);
    assert.deepEqual(snapshot(sb.root), before);
  } finally {
    sb.cleanup();
  }
});

test('context.fileName without GEMINI.md is NEEDS_VERIFICATION (never ACTIVE) and is never changed by talk-like-akane', async () => {
  const sb = makeSandbox({ gemini: true });
  try {
    sb.write('.gemini/settings.json', '{\n  "context": { "fileName": "AGENTS.md" }\n}\n');
    assert.equal((await sb.run([])).code, 0);
    assert.deepEqual(sb.readJson(...GEMINI_SETTINGS).context, { fileName: 'AGENTS.md' }, 'setting left alone');
    let t = (await statusJson(sb)).installs[0].targets.gemini;
    assert.equal(t.memory.state, 'NEEDS_VERIFICATION');
    assert.match(t.memory.detail, /context\.fileName in .*settings\.json is "AGENTS\.md".*add "GEMINI\.md" to context\.fileName/);
    const s = sb.readJson(...GEMINI_SETTINGS);
    s.context.fileName = ['AGENTS.md', 'GEMINI.md'];
    sb.write('.gemini/settings.json', JSON.stringify(s, null, 2));
    t = (await statusJson(sb)).installs[0].targets.gemini;
    assert.equal(t.memory.state, 'ACTIVE');
    // A project setting wins over the user one (in a trusted folder).
    trustGeminiFolder(sb, sb.project);
    sb.write(path.join(sb.project, '.gemini', 'settings.json'), '{"context":{"fileName":["CONTEXT.md"]}}');
    t = (await statusJson(sb)).installs[0].targets.gemini;
    assert.equal(t.memory.state, 'NEEDS_VERIFICATION');
    assert.match(t.memory.detail, /project[\\/]\.gemini[\\/]settings\.json/);
  } finally {
    sb.cleanup();
  }
});

test('user-scope status mentions project GEMINI.md files that are read after the global one', async () => {
  const sb = makeSandbox({ gemini: true });
  try {
    assert.equal((await sb.run([])).code, 0);
    fs.writeFileSync(path.join(sb.project, 'GEMINI.md'), '# be formal\n');
    const t = (await statusJson(sb)).installs[0].targets.gemini;
    assert.ok(t.info.some((i) => /project context .*GEMINI\.md.* loaded after the global GEMINI\.md/.test(i)));
    assert.ok(t.info.some((i) => /\/memory show/.test(i)));
  } finally {
    sb.cleanup();
  }
});

// ---------------- settings.json SessionStart hook ----------------

test('Gemini CLI hook group: no matcher, a name, timeout 10000 ms; Claude Code and Codex keep matcher + timeout 10', async () => {
  const sb = makeSandbox({ claude: true, codex: true, gemini: true });
  try {
    assert.equal((await sb.run([])).code, 0);
    const [g] = geminiGroups(sb);
    assert.deepEqual(Object.keys(g), ['hooks'], 'no matcher, no sequential');
    assert.equal(g.hooks.length, 1);
    assert.deepEqual(Object.keys(g.hooks[0]).sort(), ['command', 'name', 'timeout', 'type']);
    assert.equal(g.hooks[0].name, GEMINI_HOOK_NAME);
    assert.equal(g.hooks[0].type, 'command');
    assert.equal(g.hooks[0].timeout, 10000);
    assert.match(g.hooks[0].command, /--client gemini --profile user --managed-by talk-like-akane$/);
    for (const [rel, client] of [[['.claude', 'settings.json'], 'claude'], [['.codex', 'hooks.json'], 'codex']]) {
      const [cg] = sb.readJson(...rel).hooks.SessionStart;
      assert.equal(cg.matcher, 'startup|resume|clear|compact|fork', client);
      assert.equal(cg.hooks[0].timeout, 10, client);
      assert.ok(!('name' in cg.hooks[0]), client);
    }
  } finally {
    sb.cleanup();
  }
});

test('existing Gemini CLI settings, hooks and hooksConfig survive install and uninstall byte for byte', async () => {
  const sb = makeSandbox({ gemini: true });
  try {
    const other = { matcher: 'startup', hooks: [{ name: 'other-tool', type: 'command', command: 'echo other', timeout: 5000 }] };
    const original =
      JSON.stringify(
        {
          ui: { theme: 'GitHub' },
          hooksConfig: { enabled: true, notifications: false },
          hooks: { SessionStart: [other], BeforeTool: [{ matcher: 'write_file', hooks: [{ type: 'command', command: 'guard.sh' }] }] },
          mcpServers: { x: { command: 'srv' } },
        },
        null,
        4,
      ) + '\n';
    sb.write('.gemini/settings.json', original);
    assert.equal((await sb.run([])).code, 0);
    const s = sb.readJson(...GEMINI_SETTINGS);
    assert.deepEqual(s.hooks.SessionStart[0], other, 'foreign hook first and untouched');
    assert.equal(s.hooks.SessionStart.length, 2);
    assert.deepEqual(s.hooksConfig, { enabled: true, notifications: false });
    assert.equal(s.hooks.BeforeTool[0].hooks[0].command, 'guard.sh');
    assert.match(sb.read(...GEMINI_SETTINGS), /^ {4}"ui"/m, '4-space indentation kept');
    for (const argv of [[], ['update'], ['set-level', '1'], ['set-language', 'ko']]) assert.equal((await sb.run(argv)).code, 0);
    assert.equal(sb.readJson(...GEMINI_SETTINGS).hooks.SessionStart.length, 2, 'never duplicated');
    assert.ok(!JSON.stringify(sb.readJson(...GEMINI_SETTINGS).hooks.BeforeAgent ?? []).includes('talk-like-akane'), 'no per-turn hook');
    assert.equal((await sb.run(['uninstall'])).code, 0);
    assert.equal(sb.read(...GEMINI_SETTINGS), original);
  } finally {
    sb.cleanup();
  }
});

test('settings.json with comments (valid for Gemini CLI) or invalid JSON is a conflict; the hint shows how to install the others', async () => {
  const sb = makeSandbox({ claude: true, codex: true, gemini: true });
  try {
    sb.write('.gemini/settings.json', '{\n  // my theme\n  "ui": { "theme": "GitHub" }\n}\n');
    const before = snapshot(sb.root);
    const r = await sb.run([]);
    assert.equal(r.code, 3);
    assert.match(r.err, /contains comments\. Gemini CLI accepts them, but talk-like-akane would lose them/);
    assert.match(r.err, /install --target both/);
    assert.deepEqual(snapshot(sb.root), before);
    const both = await sb.run(['install', '--target', 'both']);
    assert.equal(both.code, 0, both.err);
    sb.write('.gemini/settings.json', '{"hooks": [');
    const bad = await sb.run(['install', '--target', 'gemini']);
    assert.equal(bad.code, 3);
    assert.match(bad.err, /not valid JSON/);
  } finally {
    sb.cleanup();
  }
});

test('hand-edited or duplicate Gemini CLI hook entries are a conflict, not rewritten', async () => {
  const sb = makeSandbox({ gemini: true });
  try {
    assert.equal((await sb.run([])).code, 0);
    const s = sb.readJson(...GEMINI_SETTINGS);
    s.hooks.SessionStart[0].hooks[0].timeout = 60000;
    sb.write('.gemini/settings.json', JSON.stringify(s, null, 2));
    const before = snapshot(sb.root);
    const r = await sb.run(['set-level', '3']);
    assert.equal(r.code, 3);
    assert.match(r.err, /edited after installation/);
    assert.deepEqual(snapshot(sb.root), before);
    s.hooks.SessionStart[0].hooks[0].timeout = 10000;
    s.hooks.SessionStart.push(JSON.parse(JSON.stringify(s.hooks.SessionStart[0])));
    sb.write('.gemini/settings.json', JSON.stringify(s, null, 2));
    const d = await sb.run([]);
    assert.equal(d.code, 3);
    assert.match(d.err, /2 talk-like-akane SessionStart entries/);
  } finally {
    sb.cleanup();
  }
});

test('the Gemini CLI hook prints exactly one parsable JSON payload for startup, resume, clear and unknown sources', async () => {
  const sb = makeSandbox({ gemini: true });
  try {
    assert.equal((await sb.run([])).code, 0);
    const cmd = geminiCmd(sb);
    for (const source of [...GEMINI_SOURCES, 'something-new', undefined]) {
      const input = { session_id: `s-${source}`, transcript_path: '/tmp/t.json', cwd: sb.project, hook_event_name: 'SessionStart', timestamp: '2026-12-01T00:00:00Z', source };
      const r = runHookCommand(cmd, input);
      assert.equal(r.code, 0, `${source}: ${r.err}`);
      assert.equal(r.err, '', 'no stderr (Gemini CLI would show it as a message)');
      const lines = r.out.trim().split('\n');
      assert.equal(lines.length, 1);
      const payload = JSON.parse(lines[0]);
      assert.deepEqual(Object.keys(payload), ['hookSpecificOutput']);
      assert.equal(payload.hookSpecificOutput.hookEventName, 'SessionStart');
      const ctx = payload.hookSpecificOutput.additionalContext;
      assert.match(ctx, /Talk Like Akane is active/);
      assert.match(ctx, /Full rules: the talk-like-akane block in GEMINI\.md\./);
      assert.ok(!/[<>]/.test(ctx), 'no angle brackets (Gemini CLI escapes them inside <hook_context>)');
      const words = ctx.split(/\s+/).length;
      assert.ok(words > 60 && words < 230, `compact reminder, got ${words} words`);
    }
    assert.equal(runHookCommand(cmd, { hook_event_name: 'SessionStart', source: 'startup' }, { TALK_LIKE_AKANE_DISABLE: '1' }).out, '');
    assert.equal(runHookCommand(cmd, { hook_event_name: 'BeforeAgent', prompt: 'hi' }).out, '', 'only SessionStart injects');
  } finally {
    sb.cleanup();
  }
});

test('the Gemini CLI hook fails open: no profile, garbage stdin and bad args give exit 0 and silence', async () => {
  const sb = makeSandbox({ gemini: true });
  try {
    assert.equal((await sb.run([])).code, 0);
    const cmd = geminiCmd(sb);
    assert.match(runHookCommand(cmd, 'not json').out, /Akane/);
    fs.unlinkSync(path.join(sb.dataDir(), 'runtime', 'profiles', 'user.gemini.json'));
    const r = runHookCommand(cmd, { hook_event_name: 'SessionStart', source: 'startup' });
    assert.equal(r.code, 0);
    assert.equal(r.out, '');
    assert.equal(r.err, '');
    const marker = JSON.parse(fs.readFileSync(path.join(sb.dataDir(), 'runtime', 'markers', 'user.gemini.json'), 'utf8'));
    assert.equal(marker.reason, 'profile-missing');
    assert.deepEqual(Object.keys(marker).sort(), ['at', 'client', 'error', 'injected', 'profile', 'reason', 'schema', 'source'], 'no prompt, session id or transcript recorded');
  } finally {
    sb.cleanup();
  }
});

test('user + project installs: the user-scope Gemini CLI hook steps aside inside the project (one reminder only)', async () => {
  const sb = makeSandbox({ gemini: true });
  try {
    assert.equal((await sb.run([])).code, 0);
    assert.equal((await sb.run(['install', '--scope', 'project', '--level', '2'])).code, 0);
    const userCmd = geminiCmd(sb);
    const projCmd = geminiCmd(sb, path.join(sb.project, '.gemini', 'settings.json'));
    const inProject = { hook_event_name: 'SessionStart', source: 'startup', cwd: sb.project };
    assert.equal(runHookCommand(userCmd, inProject).out, '');
    assert.match(runHookCommand(projCmd, inProject).out, /teasing level 2\/5/);
    assert.match(runHookCommand(userCmd, { ...inProject, cwd: sb.root }).out, /teasing level 5\/5/);
  } finally {
    sb.cleanup();
  }
});

test('status: TRUST_PENDING, REGISTERED, VERIFIED only after registration, and OVERRIDDEN by trust or hooksConfig', async () => {
  const sb = makeSandbox({ gemini: true });
  try {
    // A marker left over from before this registration must not count.
    fs.mkdirSync(path.join(sb.dataDir(), 'runtime', 'markers'), { recursive: true });
    fs.writeFileSync(path.join(sb.dataDir(), 'runtime', 'markers', 'user.gemini.json'), JSON.stringify({ schema: 1, client: 'gemini', profile: 'user', at: '2000-01-01T00:00:00.000Z', injected: true, reason: 'main-session' }));
    assert.equal((await sb.run([])).code, 0);
    const hook = async (extra) => (await statusJson(sb, extra)).installs[0].targets.gemini.hook;

    let h = await hook();
    assert.equal(h.state, 'TRUST_PENDING', 'stale marker ignored, folder not decided');
    assert.match(h.detail, /no Gemini CLI folder-trust decision yet/);
    assert.equal((await sb.run(['status'])).code, 0, 'TRUST_PENDING is not a degraded state');

    trustGeminiFolder(sb, path.dirname(sb.project), 'TRUST_FOLDER');
    assert.equal((await hook()).state, 'REGISTERED', 'a trusted parent covers subfolders');
    trustGeminiFolder(sb, sb.project, 'DO_NOT_TRUST');
    h = await hook();
    assert.equal(h.state, 'OVERRIDDEN', 'the longest matching rule wins');
    assert.match(h.detail, /DO_NOT_TRUST/);
    assert.equal((await sb.run(['status'])).code, 3);
    assert.equal((await hook({ env: { GEMINI_CLI_TRUST_WORKSPACE: 'true' } })).state, 'REGISTERED');

    sb.write('.gemini/settings.json', JSON.stringify({ ...sb.readJson(...GEMINI_SETTINGS), security: { folderTrust: { enabled: false } } }, null, 2));
    assert.equal((await hook()).state, 'REGISTERED', 'folder trust switched off');

    const cmd = geminiCmd(sb);
    runHookCommand(cmd, { hook_event_name: 'SessionStart', source: 'resume', cwd: sb.project });
    h = await hook();
    assert.equal(h.state, 'VERIFIED');
    assert.match(h.detail, /source: resume/);

    const s = sb.readJson(...GEMINI_SETTINGS);
    sb.write('.gemini/settings.json', JSON.stringify({ ...s, hooksConfig: { disabled: [GEMINI_HOOK_NAME] } }, null, 2));
    h = await hook();
    assert.equal(h.state, 'OVERRIDDEN');
    assert.match(h.detail, /hooksConfig\.disabled/);
    sb.write(sb.geminiSystemPaths.settings, '{"hooksConfig":{"enabled":false}}');
    h = await hook();
    assert.equal(h.state, 'OVERRIDDEN');
    assert.match(h.detail, /hooksConfig\.enabled is false in .*gemini-settings\.json/);
  } finally {
    sb.cleanup();
  }
});

test('a "$" in the runtime path is refused for Gemini CLI (it would expand it as a variable)', { skip: IS_WIN }, async () => {
  const sb = makeSandbox({ gemini: true, claude: true, dataDirName: 'data$HOME' });
  try {
    const before = snapshot(sb.root);
    const r = await sb.run([]);
    assert.equal(r.code, 3);
    assert.match(r.err, /contains "\$", which Gemini CLI would expand/);
    assert.match(r.err, /--target claude/);
    assert.deepEqual(snapshot(sb.root), before);
  } finally {
    sb.cleanup();
  }
  assert.throws(() => buildHookCommand({ platform: 'win32', env: {} }, 'C:\\a$b\\hook-runner.mjs', 'gemini', 'user'), /unsafe in hook commands/);
  assert.equal(
    buildHookCommand({ platform: 'win32', env: {} }, 'C:\\Users\\Jane Doe\\AppData\\Local\\talk-like-akane\\runtime\\hook-runner.mjs', 'gemini', 'user'),
    'node "C:/Users/Jane Doe/AppData/Local/talk-like-akane/runtime/hook-runner.mjs" --client gemini --profile user --managed-by talk-like-akane',
  );
});

// ---------------- shared .agents/skills management skill ----------------

test('Codex + Gemini CLI: the shared SKILL.md is planned once and its text does not depend on which client installed it', async () => {
  const sb = makeSandbox({ codex: true, gemini: true });
  const solo = makeSandbox({ codex: true });
  try {
    const plan = await planFor(sb, ['install']);
    const skillOps = plan.filter((o) => o.file === sb.p(...SKILL));
    assert.equal(skillOps.length, 1, 'one write for two consumers');
    assert.match(skillOps[0].label, /shared by Codex \+ Gemini CLI/);
    assert.equal((await sb.run([])).code, 0);
    assert.equal((await solo.run([])).code, 0);
    assert.equal(sb.read(...SKILL), solo.read(...SKILL), 'same text with one or two consumers');
    const text = sb.read(...SKILL);
    assert.match(text, /^---\nname: talk-like-akane\ndescription: .*only when the user explicitly asks/);
    assert.match(text, /AGENTS\.md/);
    assert.match(text, /GEMINI\.md/);
    assert.ok(!text.includes('{{'), 'no unfilled placeholders');
    const shared = sb.state().installs.user.shared;
    assert.equal(shared.length, 1);
    assert.deepEqual(shared[0].consumers, ['codex', 'gemini']);
  } finally {
    sb.cleanup();
    solo.cleanup();
  }
});

test('removing Gemini CLI keeps Codex intact (and the other way round); only the last consumer deletes the skill', async () => {
  for (const [first, second] of [['gemini', 'codex'], ['codex', 'gemini']]) {
    const sb = makeSandbox({ codex: true, gemini: true });
    try {
      sb.write('.codex/AGENTS.md', '# codex rules\n');
      sb.write('.gemini/GEMINI.md', '# gemini rules\n');
      const before = snapshot(sb.home);
      assert.equal((await sb.run([])).code, 0);
      const keep = second === 'codex' ? ['.codex'] : ['.gemini'];
      const keptBefore = snapshot(sb.p(...keep));
      const skillBefore = sb.read(...SKILL);
      const r = await sb.run(['uninstall', '--target', first]);
      assert.equal(r.code, 0, r.err);
      assert.match(r.out, new RegExp(`kept the shared management skill .*: ${second === 'codex' ? 'Codex' : 'Gemini CLI'} still uses it`));
      assert.equal(sb.read(...SKILL), skillBefore, `${first} removal kept the skill`);
      assert.deepEqual(snapshot(sb.p(...keep)), keptBefore, `${second} files untouched`);
      const st = sb.state().installs.user;
      assert.deepEqual(Object.keys(st.targets), [second]);
      assert.deepEqual(st.shared[0].consumers, [second]);
      const status = (await statusJson(sb)).installs[0].targets[second];
      assert.equal(status.files.skill.state, 'OK');
      assert.equal((await sb.run(['uninstall'])).code, 0);
      assert.ok(!fs.existsSync(sb.p('.agents')), 'last consumer removed the skill and the directories it created');
      assert.deepEqual(snapshot(sb.home), before);
    } finally {
      sb.cleanup();
    }
  }
});

test('a foreign or user-edited shared skill is never replaced or deleted', async () => {
  const foreign = makeSandbox({ gemini: true });
  try {
    foreign.write('.agents/skills/talk-like-akane/SKILL.md', 'another vendor\n');
    const before = snapshot(foreign.root);
    const r = await foreign.run([]);
    assert.equal(r.code, 3);
    assert.match(r.err, /not created by talk-like-akane/);
    assert.deepEqual(snapshot(foreign.root), before);
  } finally {
    foreign.cleanup();
  }
  const sb = makeSandbox({ codex: true, gemini: true });
  try {
    assert.equal((await sb.run([])).code, 0);
    fs.appendFileSync(sb.p(...SKILL), '\nmy tweak\n');
    const frozen = snapshot(sb.root);
    for (const argv of [['update', '--target', 'gemini'], ['set-language', 'ko']]) {
      const r = await sb.run(argv);
      assert.equal(r.code, 3, argv.join(' '));
      assert.match(r.err, /modified after talk-like-akane installed it/);
    }
    assert.deepEqual(snapshot(sb.root), frozen, 'an edited shared skill blocks rewrites, like any managed file');
    // Not the last consumer: removing Gemini CLI leaves the edited file alone.
    assert.equal((await sb.run(['uninstall', '--target', 'gemini'])).code, 0);
    assert.match(sb.read(...SKILL), /my tweak/);
    const before = snapshot(sb.root);
    const last = await sb.run(['uninstall', '--target', 'codex']);
    assert.equal(last.code, 3);
    assert.match(last.err, /modified after installation/);
    assert.deepEqual(snapshot(sb.root), before);
    const st = (await statusJson(sb)).installs[0].targets.codex;
    assert.equal(st.files.skill.state, 'MODIFIED');
  } finally {
    sb.cleanup();
  }
});

// ---------------- 0.1.5 state migration ----------------

test('a 0.1.5 Codex-only install (state schema 1) upgrades losslessly when Gemini CLI is added', async () => {
  const sb = makeSandbox({ codex: true, gemini: true });
  try {
    sb.write('.codex/AGENTS.md', '# codex rules\n');
    const pristine = snapshot(sb.home);
    assert.equal((await sb.run(['install', '--target', 'codex'])).code, 0);
    const v015 = downgradeToV015(sb);
    assert.equal(v015.schema, 1);
    assert.ok(v015.installs.user.targets.codex.files.skill, 'fixture has the 0.1.5 shape');

    // Read-only commands load schema 1 without writing anything.
    const frozen = snapshot(sb.root);
    const st = await statusJson(sb);
    assert.equal(st.installs[0].targets.codex.files.skill.state, 'OK');
    assert.equal(st.installs[0].outdated, true);
    assert.equal((await sb.run(['install', '--target', 'gemini', '--dry-run'])).code, 0);
    assert.deepEqual(snapshot(sb.root), frozen, 'status and --dry-run wrote nothing');

    const r = await sb.run(['install', '--target', 'gemini']);
    assert.equal(r.code, 0, r.err);
    const state = sb.state();
    assert.equal(state.schema, 2);
    const inst = state.installs.user;
    assert.deepEqual(Object.keys(inst.targets), ['codex', 'gemini']);
    assert.equal(inst.targets.codex.files.skill, undefined, 'moved out of the Codex record');
    assert.equal(inst.shared.length, 1);
    assert.deepEqual(inst.shared[0].consumers, ['codex', 'gemini']);
    assert.ok(inst.shared[0].createdDirs.includes(sb.p('.agents')), 'directories created by 0.1.5 are owned by the shared record');
    assert.equal(inst.shared[0].sha256, sha256(fs.readFileSync(sb.p(...SKILL))));
    assert.match(sb.read(...SKILL), /GEMINI\.md/, 'shared text replaced the 0.1.5 Codex-only text');
    assert.equal(inst.targets.codex.agents.blockSha256, v015.installs.user.targets.codex.agents.blockSha256, 'Codex block untouched by a Gemini-only install');

    assert.equal((await sb.run(['update'])).code, 0);
    assert.equal((await sb.run(['uninstall', '--target', 'gemini'])).code, 0);
    assert.ok(fs.existsSync(sb.p(...SKILL)));
    assert.equal((await sb.run(['uninstall'])).code, 0);
    assert.deepEqual(snapshot(sb.home), pristine, 'everything from 0.1.5 and 0.2.0 removed');
  } finally {
    sb.cleanup();
  }
});

test('a 0.1.5 state is upgraded by a plain update and a newer schema is still refused', async () => {
  const sb = makeSandbox({ codex: true });
  try {
    assert.equal((await sb.run([])).code, 0);
    downgradeToV015(sb);
    const up = await sb.run(['update']);
    assert.equal(up.code, 0, up.err);
    const st = sb.state();
    assert.equal(st.schema, 2);
    assert.deepEqual(st.installs.user.shared[0].consumers, ['codex']);
    assert.equal((await sb.run(['uninstall'])).code, 0);
    assert.ok(!fs.existsSync(sb.p('.agents')));

    assert.equal((await sb.run([])).code, 0);
    const f = P.statePath(sb.ctx());
    fs.writeFileSync(f, JSON.stringify({ ...sb.state(), schema: 3 }));
    const before = snapshot(sb.root);
    const r = await sb.run(['update']);
    assert.equal(r.code, 3);
    assert.match(r.err, /newer talk-like-akane \(schema 3\)/);
    assert.deepEqual(snapshot(sb.root), before);
  } finally {
    sb.cleanup();
  }
});

// ---------------- transactions ----------------

test('three-client install: --dry-run writes nothing and a failure at any step rolls back all three', async () => {
  const seed = (sb) => {
    sb.write('.claude/settings.json', '{"model":"opus"}\n');
    sb.write('.codex/AGENTS.md', '# global\n');
    sb.write('.gemini/settings.json', '{"ui":{"theme":"GitHub"}}\n');
    sb.write('.gemini/GEMINI.md', '# gemini global\n');
  };
  const probe = makeSandbox({ claude: true, codex: true, gemini: true });
  seed(probe);
  const before0 = snapshot(probe.root);
  const total = (await planFor(probe, ['install'])).length;
  assert.deepEqual(snapshot(probe.root), before0, 'dry run: no files, lock or directories');
  probe.cleanup();
  assert.ok(total >= 14, `expected many operations, got ${total}`);
  for (let k = 0; k < total; k++) {
    const sb = makeSandbox({ claude: true, codex: true, gemini: true });
    try {
      seed(sb);
      const before = snapshot(sb.root);
      const r = await sb.run([], { faultAfterOps: k });
      assert.equal(r.code, 4, `fault after ${k}: ${r.err}`);
      assert.deepEqual(snapshot(sb.root), before, `fault after ${k} op(s) left changes behind`);
    } finally {
      sb.cleanup();
    }
  }
  const sb = makeSandbox({ claude: true, codex: true, gemini: true });
  try {
    seed(sb);
    assert.equal((await sb.run([])).code, 0);
    const before = snapshot(sb.home);
    const r = await sb.run(['uninstall'], { faultAfterOps: 5 });
    assert.equal(r.code, 4);
    assert.deepEqual(snapshot(sb.home), before);
  } finally {
    sb.cleanup();
  }
});

test('a GEMINI.md edited between planning and applying aborts the whole run', async () => {
  const sb = makeSandbox({ claude: true, gemini: true });
  try {
    sb.write('.gemini/GEMINI.md', '# v1\n');
    const ctx = P.makeContext({ ...sb.ctx(), now: undefined, out: () => {}, err: () => {} });
    const { reconcile } = await import('../src/install.mjs');
    const { Plan } = await import('../src/tx.mjs');
    const realApply = Plan.prototype.describe;
    let edited = false;
    Plan.prototype.describe = function describe() {
      if (!edited) {
        edited = true;
        fs.writeFileSync(sb.p(...GEMINI_MD), '# v2 (someone else)\n');
      }
      return realApply.call(this);
    };
    try {
      assert.throws(() => reconcile(ctx, { mode: 'install' }), /changed while talk-like-akane was running/);
    } finally {
      Plan.prototype.describe = realApply;
    }
    assert.equal(sb.read(...GEMINI_MD), '# v2 (someone else)\n');
    assert.ok(!fs.existsSync(sb.p('.claude', 'settings.json')), 'Claude Code side not applied either');
  } finally {
    sb.cleanup();
  }
});

// ---------------- rendering ----------------

test('Gemini CLI render: same persona as the other clients, no GEMINI.md import triggers, compact reminder', () => {
  const base = { level: 5, language: 'sr-Latn-BA', version: '9.9.9' };
  const block = renderAgentsBlock({ ...base, client: 'gemini' });
  assert.ok(!/(^|\s)@/m.test(block), 'an @ after whitespace would be read as a GEMINI.md import');
  const norm = (s) => s.replace(/other (AGENTS|GEMINI)\.md (guidance|context) \(inside or outside this file\)/g, '<instr>');
  assert.equal(norm(block), norm(renderAgentsBlock({ ...base, client: 'codex' })));
  const reminder = `${renderHookContext({ ...base, client: 'gemini' })} Environment locale hint (lowest priority, only when the conversation gives no language signal): sr-Latn-BA.`;
  assert.ok(reminder.split(/\s+/).length < 230, 'worst-case reminder stays under the word budget');
});

// ---------------- environment drift, precedence and compatibility ----------------

test('a later GEMINI_CLI_HOME change never makes commands that do not target Gemini CLI write Gemini files', async () => {
  const sb = makeSandbox({ claude: true, codex: true, gemini: true });
  try {
    assert.equal((await sb.run([])).code, 0);
    const moved = path.join(sb.root, 'new gemini home');
    const r = await sb.run(['set-level', '3', '--target', 'both'], { env: { GEMINI_CLI_HOME: moved } });
    assert.equal(r.code, 0, r.err);
    assert.ok(!fs.existsSync(moved), 'nothing written under the new GEMINI_CLI_HOME');
    assert.deepEqual(sb.state().installs.user.shared.map((s) => s.consumers), [['codex', 'gemini']]);
    const rel = await sb.run(['set-level', '4', '--target', 'claude'], { env: { GEMINI_CLI_HOME: 'relative/dir' } });
    assert.equal(rel.code, 0, `a relative GEMINI_CLI_HOME must not block a Claude-only command: ${rel.err}`);
    const st = await statusJson(sb, { env: { GEMINI_CLI_HOME: 'relative/dir' } });
    assert.equal(st.installs[0].targets.gemini.memory.state, 'UNKNOWN');
    assert.equal(st.installs[0].targets.codex.files.skill.state, 'OK');
  } finally {
    sb.cleanup();
  }
});

test('status diagnoses skill precedence: a workspace skill shadows ours, ~/.gemini/skills loses to .agents, skills can be disabled', async () => {
  const sb = makeSandbox({ codex: true, gemini: true });
  try {
    assert.equal((await sb.run([])).code, 0);
    let st = (await statusJson(sb)).installs[0].targets;
    assert.deepEqual(st.gemini.warnings, []);
    fs.mkdirSync(path.join(sb.project, '.gemini', 'skills', 'talk-like-akane'), { recursive: true });
    fs.writeFileSync(path.join(sb.project, '.gemini', 'skills', 'talk-like-akane', 'SKILL.md'), '---\nname: talk-like-akane\ndescription: x\n---\n');
    sb.write('.gemini/skills/talk-like-akane/SKILL.md', '---\nname: talk-like-akane\ndescription: old copy\n---\n');
    sb.write('.gemini/settings.json', JSON.stringify({ ...sb.readJson(...GEMINI_SETTINGS), skills: { enabled: false } }, null, 2));
    fs.mkdirSync(path.join(sb.project, '.agents', 'skills', 'talk-like-akane'), { recursive: true });
    fs.writeFileSync(path.join(sb.project, '.agents', 'skills', 'talk-like-akane', 'SKILL.md'), 'repo copy\n');
    const r = await sb.run(['status', '--json']);
    assert.equal(r.code, 0, 'precedence findings are warnings, not a degraded state');
    st = JSON.parse(r.out).installs[0].targets;
    assert.ok(st.gemini.warnings.some((w) => /workspace skill named talk-like-akane .*takes precedence/.test(w)));
    assert.ok(st.gemini.info.some((i) => /\.gemini[\\/]skills[\\/]talk-like-akane[\\/]SKILL\.md also exists; the \.agents\/skills copy installed here wins within the user tier/.test(i)));
    assert.ok(st.gemini.warnings.some((w) => /skills\.enabled is false/.test(w)));
    assert.ok(st.codex.warnings.some((w) => /repository skill named talk-like-akane .*NEEDS_VERIFICATION/.test(w)));
    assert.equal(st.gemini.memory.state, 'ACTIVE', 'Akane does not depend on the skill');
  } finally {
    sb.cleanup();
  }
});

test('0.1.5 state: uninstall straight from schema 1, and a Claude-only command upgrades the state without touching Codex files', async () => {
  const a = makeSandbox({ codex: true });
  try {
    const pristine = snapshot(a.home);
    assert.equal((await a.run([])).code, 0);
    downgradeToV015(a);
    const un = await a.run(['uninstall']);
    assert.equal(un.code, 0, un.err);
    assert.deepEqual(snapshot(a.home), pristine);
  } finally {
    a.cleanup();
  }
  const b = makeSandbox({ claude: true, codex: true });
  try {
    assert.equal((await b.run([])).code, 0);
    const v015 = downgradeToV015(b);
    const oldSkill = b.read(...SKILL);
    const codexBefore = snapshot(b.p('.codex'));
    const r = await b.run(['set-level', '2', '--target', 'claude']);
    assert.equal(r.code, 0, r.err);
    assert.equal(b.read(...SKILL), oldSkill, 'skill untouched by a Claude-only command');
    assert.deepEqual(snapshot(b.p('.codex')), codexBefore);
    const st = b.state();
    assert.equal(st.schema, 2, 'state saved in the new schema');
    assert.deepEqual(st.installs.user.shared[0].consumers, ['codex']);
    assert.equal(st.installs.user.shared[0].sha256, v015.installs.user.targets.codex.files.skill.sha256, 'ownership record carried over');
    assert.match(b.read('.claude', 'output-styles', 'akane.md'), /current level 2\/5/);
    assert.equal((await b.run(['update'])).code, 0);
    assert.match(b.read(...SKILL), /GEMINI\.md/, 'update then refreshes the shared skill');
    assert.equal((await b.run(['uninstall'])).code, 0);
    assert.ok(!fs.existsSync(b.p('.agents')));
  } finally {
    b.cleanup();
  }
});

test('a Gemini CLI conflict during set-level/update explains how to run it for the other clients', async () => {
  const sb = makeSandbox({ claude: true, codex: true, gemini: true });
  try {
    assert.equal((await sb.run([])).code, 0);
    const s = sb.read(...GEMINI_SETTINGS);
    sb.write('.gemini/settings.json', `// note\n${s}`);
    const r = await sb.run(['set-level', '3']);
    assert.equal(r.code, 3);
    assert.match(r.err, /set-level 3 --target both/);
    const u = await sb.run(['uninstall', '--target', 'gemini']);
    assert.equal(u.code, 3);
    assert.match(u.err, /delete the talk-like-akane SessionStart entry there by hand/);
    assert.equal((await sb.run(['set-level', '3', '--target', 'both'])).code, 0);
  } finally {
    sb.cleanup();
  }
});

test('install --json keeps the 0.1.x install.targets.codex.files.skill key (mirrored from the shared record)', async () => {
  const sb = makeSandbox({ codex: true, gemini: true });
  try {
    const r = await sb.run(['install', '--json']);
    assert.equal(r.code, 0, r.err);
    const out = JSON.parse(r.out);
    for (const c of ['codex', 'gemini']) {
      assert.equal(out.install.targets[c].files.skill.path, sb.p(...SKILL));
      assert.equal(out.install.targets[c].files.skill.shared, true);
    }
    assert.deepEqual(out.install.shared[0].consumers, ['codex', 'gemini']);
    assert.equal(sb.state().installs.user.targets.codex.files.skill, undefined, 'the state itself keeps one owner record');
  } finally {
    sb.cleanup();
  }
});

test('on Windows the Gemini CLI hook runs the way Gemini CLI spawns it (PowerShell -NoProfile -NonInteractive -Command)', { skip: !IS_WIN }, async () => {
  const sb = makeSandbox({ gemini: true, dataDirName: 'data dir with space' });
  try {
    assert.equal((await sb.run([])).code, 0);
    const cmd = geminiCmd(sb);
    const input = JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', cwd: sb.project });
    const { spawnSync } = await import('node:child_process');
    const ps = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `${cmd}; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`], { input, encoding: 'utf8', env: process.env });
    if (ps.error) return;
    assert.equal(ps.status, 0, ps.stderr);
    assert.match(JSON.parse(ps.stdout).hookSpecificOutput.additionalContext, /GEMINI\.md/);
  } finally {
    sb.cleanup();
  }
});
