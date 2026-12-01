// Orchestration: install / update / set-level / set-language (one "reconcile" path) and uninstall.
// Every command plans all changes for all targets first, then applies them atomically. On failure the whole run is rolled back.
import fs from 'node:fs';
import path from 'node:path';
import { Plan, applyPlan } from './tx.mjs';
import { loadState, serializeState, acquireLock, STATE_SCHEMA } from './state.mjs';
import { detectClients, evidence } from './detect.mjs';
import * as P from './paths.mjs';
import { packageVersion, renderProfile, renderSharedSkill, DEFAULT_LEVEL, LEVELS, pkgRoot } from './render.mjs';
import { buildHookCommand } from './hooks.mjs';
import { planClaudeInstall, planClaudeRemove } from './claude.mjs';
import { planCodexInstall, planCodexRemove, codexLocations } from './codex.mjs';
import { planGeminiInstall, planGeminiRemove, geminiLocations } from './gemini.mjs';
import { planAntigravityInstall, planAntigravityRemove } from './antigravity.mjs';
import { planOwnedFile, planOwnedRemoval, missingAncestors, unionDirs } from './managed.mjs';
import { TlaError, EXIT, usageError, conflictError, inspect, clone, deepEqual, isWithin, canonicalPath } from './util.mjs';

export const CLIENTS = ['claude', 'codex', 'gemini', 'antigravity'];
export const CLIENT_NAMES = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini CLI', antigravity: 'Antigravity' };
export const CLIENT_COMMANDS = { claude: 'claude', codex: 'codex', gemini: 'gemini', antigravity: 'agy' };
// `both` keeps its 0.1.x meaning (Claude Code + Codex) so existing scripts do not start touching Gemini CLI.
const TARGET_SETS = { both: ['claude', 'codex'], all: CLIENTS };
const TARGETS = ['auto', ...CLIENTS, ...Object.keys(TARGET_SETS)];
const ADAPTERS = {
  claude: { install: planClaudeInstall, remove: planClaudeRemove },
  codex: { install: planCodexInstall, remove: planCodexRemove },
  gemini: { install: planGeminiInstall, remove: planGeminiRemove },
  antigravity: { install: planAntigravityInstall, remove: planAntigravityRemove },
};
/** Clients that read the management skill from .agents/skills (one shared file per resolved path). */
const SKILL_CONSUMERS = ['codex', 'gemini'];

export function findProjectRoot(start) {
  let d = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    const up = path.dirname(d);
    if (up === d) return path.resolve(start);
    d = up;
  }
}

export function resolveScope(ctx, { scope = 'user', projectRoot } = {}) {
  if (scope !== 'user' && scope !== 'project') throw usageError(`--scope must be "user" or "project" (got "${scope}").`);
  if (scope === 'user') {
    if (projectRoot) throw usageError('--project-root only applies together with --scope project.');
    return { scope, root: null, key: 'user', profileId: 'user' };
  }
  const given = projectRoot ? path.resolve(ctx.cwd, projectRoot) : findProjectRoot(ctx.cwd);
  const info = inspect(given);
  if (!info.exists || !info.isDir) throw usageError(`Project root ${given} is not an existing directory.`);
  const root = fs.realpathSync(given);
  let realHome = ctx.home;
  try {
    realHome = fs.realpathSync(ctx.home);
  } catch {
    /* keep */
  }
  if (isWithin(realHome, root, ctx.platform) || isWithin(ctx.home, root, ctx.platform)) {
    throw usageError(`Project root ${root} is your home directory (or above it). Use the default user scope instead, or pass --project-root <repo>.`);
  }
  return { scope, root, key: P.scopeKey('project', root), profileId: P.profileIdFor('project', root, ctx.platform) };
}

const scopeFlags = (sc) => (sc.scope === 'user' ? '' : ` --scope project --project-root "${sc.root}"`);

function resolveTargets(target, det, prev, mode) {
  if (!TARGETS.includes(target)) throw usageError(`--target must be one of ${TARGETS.join(', ')} (got "${target}").`);
  const installed = prev ? Object.keys(prev.targets ?? {}) : [];
  if (mode === 'install') {
    if (TARGET_SETS[target]) return [...TARGET_SETS[target]];
    if (target !== 'auto') return [target];
    return CLIENTS.filter((c) => det[c].detected || installed.includes(c));
  }
  // Maintenance commands never install a client that is not installed yet, whatever the target says.
  const want = target === 'auto' ? installed : (TARGET_SETS[target] ?? [target]).filter((c) => installed.includes(c));
  return CLIENTS.filter((c) => want.includes(c));
}

function noClientError(ctx, det) {
  const lines = [
    'No supported client detected. Nothing was changed.',
    `  Claude Code: ${evidence(det.claude)} (looked for \`claude\` on PATH and ${det.claude.configDir})`,
    `  Codex:       ${evidence(det.codex)} (looked for \`codex\` on PATH and ${det.codex.configDir})`,
    `  Gemini CLI:  ${evidence(det.gemini)} (looked for \`gemini\` on PATH and Gemini CLI files in ${det.gemini.configDir ?? 'the GEMINI_CLI_HOME .gemini directory'})`,
    `  Antigravity: ${evidence(det.antigravity)} (looked for \`agy\` on PATH or in ~/.gemini/bin, ~/.gemini/antigravity and ${det.antigravity.configDir}/config.json)`,
  ];
  return new TlaError('NO_CLIENT', lines.join('\n'), {
    exitCode: EXIT.NOTHING,
    hint: 'Install Claude Code, Codex, Gemini CLI and/or Antigravity first, or pick a target explicitly:\n  npx -y talk-like-akane@latest install --target claude\n  npx -y talk-like-akane@latest install --target codex\n  npx -y talk-like-akane@latest install --target gemini\n  npx -y talk-like-akane@latest install --target antigravity\n  npx -y talk-like-akane@latest install --target both   (Claude Code + Codex)\n  npx -y talk-like-akane@latest install --target all    (every supported client)',
  });
}

function notInstalled(sc, target) {
  const what = CLIENT_NAMES[target] ? `${CLIENT_NAMES[target]} ` : target === 'both' ? 'Claude Code or Codex ' : '';
  return new TlaError('NOT_INSTALLED', `talk-like-akane is not installed for ${what}${sc.scope === 'user' ? 'the user scope' : `project ${sc.root}`}.`, {
    exitCode: EXIT.NOTHING,
    hint: `Install it first: npx -y talk-like-akane@latest install${scopeFlags(sc)}`,
  });
}

function runnerSource() {
  return fs.readFileSync(path.join(pkgRoot(), 'src', 'hook-runner.mjs'));
}

function planRuntimeFile(plan, file, content, label) {
  const info = inspect(file);
  if (info.exists && (info.symlink || !info.isFile)) {
    throw conflictError(`${file} is a symlink or directory, so the hook runtime will not be written there. Nothing was changed.`, 'Remove it, then run the command again.');
  }
  plan.put(file, info.exists ? fs.readFileSync(file) : null, content, { label });
}

function planRuntimeRemoval(plan, file, label) {
  const info = inspect(file);
  if (info.exists && info.isFile && !info.symlink) plan.put(file, fs.readFileSync(file), null, { label });
}

/** Where `client` reads the shared management skill for this scope. */
export function sharedSkillPath(ctx, client, sc) {
  return client === 'codex' ? codexLocations(ctx, sc.scope, sc.root).skill : geminiLocations(ctx, sc.scope, sc.root).skill;
}

/**
 * The .agents/skills management skill: one file per resolved path, shared by every installed client that reads
 * it (Codex, and Gemini CLI unless GEMINI_CLI_HOME moves its .agents directory elsewhere). It is planned once,
 * after all adapters, from the final consumer set, so two clients never write it twice in one run. Clients that
 * this run does not touch keep their files as they are.
 */
function planSharedSkills(ctx, plan, { sc, prevShared, installed, touched, version, results }) {
  const desired = new Map();
  for (const client of SKILL_CONSUMERS.filter((c) => installed.includes(c))) {
    // A client this run does not touch keeps the path it was installed with: the environment (GEMINI_CLI_HOME)
    // may have changed since, and acting on that would write files for a client nobody asked to update.
    const recorded = touched.includes(client) ? null : prevShared.find((r) => r.kind === 'skill' && r.consumers?.includes(client))?.path;
    const file = recorded ?? sharedSkillPath(ctx, client, sc);
    const key = canonicalPath(file, ctx.platform);
    if (!desired.has(key)) desired.set(key, { path: file, consumers: [] });
    desired.get(key).consumers.push(client);
  }
  const prevByKey = new Map(prevShared.filter((r) => r.kind === 'skill').map((r) => [canonicalPath(r.path, ctx.platform), r]));
  const note = (clients, text) => {
    const r = results.find((x) => clients.includes(x.client));
    if (r) r.notes.push(text);
  };
  const out = [];
  for (const [key, d] of desired) {
    const prevRec = prevByKey.get(key);
    prevByKey.delete(key);
    const label = `management skill (shared by ${d.consumers.map((c) => CLIENT_NAMES[c]).join(' + ')})`;
    if (prevRec && !d.consumers.some((c) => touched.includes(c))) {
      out.push({ ...prevRec, consumers: d.consumers });
      continue;
    }
    const createdDirs = unionDirs(prevRec?.createdDirs, missingAncestors(d.path));
    const owned = planOwnedFile(plan, prevRec?.path ?? d.path, renderSharedSkill({ version }), prevRec, label);
    out.push({ kind: 'skill', ...owned, consumers: d.consumers, createdDirs });
    if (d.consumers.length > 1 && !(prevRec?.consumers?.length > 1)) note(d.consumers, `${displayList(d.consumers)} share one management skill; removing one of them keeps it for the other`);
  }
  // A path no installed client reads any more (GEMINI_CLI_HOME changed): remove it when this run touches its owner.
  for (const rec of prevByKey.values()) {
    if (!rec.consumers?.some((c) => touched.includes(c))) {
      out.push(rec);
      continue;
    }
    const notes = [];
    planOwnedRemoval(plan, rec, 'management skill (no longer read here)', notes);
    for (const d of rec.createdDirs ?? []) plan.rmdirIfEmpty(d);
    note(rec.consumers, `removed the management skill at ${rec.path}, which no installed client reads any more`);
  }
  for (const rec of prevShared.filter((r) => r.kind !== 'skill')) out.push(rec);
  return out;
}

/** Uninstall: drop the removed clients from each shared asset; only the last consumer deletes the file. */
function planSharedRemoval(plan, { prevShared, remaining, results }) {
  const out = [];
  for (const rec of prevShared) {
    const left = (rec.consumers ?? []).filter((c) => remaining.includes(c));
    const gone = (rec.consumers ?? []).filter((c) => !remaining.includes(c));
    if (gone.length === 0) {
      out.push(rec);
      continue;
    }
    const r = results.find((x) => gone.includes(x.client));
    if (left.length) {
      out.push({ ...rec, consumers: left });
      r?.notes.push(`kept the shared management skill ${rec.path}: ${displayList(left)} still use${left.length === 1 ? 's' : ''} it`);
      continue;
    }
    planOwnedRemoval(plan, rec, `management skill (last user: ${displayList(gone)})`, r?.notes ?? []);
    for (const d of rec.createdDirs ?? []) plan.rmdirIfEmpty(d);
  }
  return out;
}

const displayList = (clients) => clients.map((c) => CLIENT_NAMES[c]).join(' and ');

/** A conflict in one client should not strand the others: say how to run the command without it. */
function withSkipHint(e, client, targets, { mode, target, sc, level, language }) {
  if (!(e instanceof TlaError) || target !== 'auto' || targets.length < 2) return e;
  const others = targets.filter((c) => c !== client);
  const flags = deepEqual(others, TARGET_SETS.both) ? ['both'] : others;
  const cmd = { install: 'install', update: 'update', 'set-level': `set-level ${level}`, 'set-language': `set-language ${language}` }[mode] ?? mode;
  const cmds = flags.map((t) => `  npx -y talk-like-akane@latest ${cmd} --target ${t}${scopeFlags(sc)}`);
  e.hint = `${e.hint ? `${e.hint}\n` : ''}To run it for the other client(s) now and leave ${CLIENT_NAMES[client]} for later:\n${cmds.join('\n')}`;
  return e;
}

/**
 * JSON output compatibility: 0.1.x printed the Codex skill as install.targets.codex.files.skill. The state now
 * keeps it once under `shared`; the report mirrors it back (marked shared) so existing consumers keep working.
 */
function installView(rec) {
  const view = clone(rec);
  for (const s of view.shared ?? []) {
    if (s.kind !== 'skill') continue;
    for (const c of s.consumers ?? []) {
      if (view.targets?.[c]) view.targets[c].files = { ...(view.targets[c].files ?? {}), skill: { path: s.path, sha256: s.sha256, createdFile: s.createdFile, shared: true } };
    }
  }
  return view;
}

export function parseLevel(v) {
  const n = Number(v);
  if (!Number.isInteger(n) || !LEVELS.includes(n) || String(v).trim() === '') throw usageError(`Level must be an integer from 1 to 5 (got "${v}").`);
  return n;
}

/** install | update | set-level | set-language */
export function reconcile(ctx, { mode = 'install', target = 'auto', scope, projectRoot, level, language, dryRun = false } = {}) {
  const sc = resolveScope(ctx, { scope, projectRoot });
  const det = detectClients(ctx);
  const st0 = loadState(ctx);
  const prev0 = st0.data.installs[sc.key];
  if (mode !== 'install' && !prev0) throw notInstalled(sc);
  const targets0 = resolveTargets(target, det, prev0, mode);
  if (targets0.length === 0) throw mode === 'install' ? noClientError(ctx, det) : notInstalled(sc, target);

  const lock = dryRun ? null : acquireLock(ctx);
  try {
    const st = dryRun ? st0 : loadState(ctx);
    const prev = st.data.installs[sc.key];
    const targets = resolveTargets(target, det, prev, mode);
    const version = packageVersion();
    const lvl = level ?? prev?.level ?? DEFAULT_LEVEL;
    const lang = language ?? prev?.language ?? 'auto';
    const nowIso = ctx.now().toISOString();
    const plan = new Plan();
    const runner = P.runnerPath(ctx);
    planRuntimeFile(plan, runner, runnerSource(), 'SessionStart hook runner (persistent copy)');

    const next = {
      scope: sc.scope,
      projectRoot: sc.root,
      profileId: sc.profileId,
      version,
      level: lvl,
      language: lang,
      installedAt: prev?.installedAt ?? nowIso,
      updatedAt: prev?.updatedAt ?? nowIso,
      targets: clone(prev?.targets ?? {}),
    };
    const results = [];
    for (const client of targets) {
      const render = { client, level: lvl, language: lang, version };
      let rec;
      plan.owner = CLIENT_NAMES[client];
      try {
        const args = {
          scope: sc.scope,
          root: sc.root,
          profileId: sc.profileId,
          render,
          prev: prev?.targets?.[client],
          hookCommand: buildHookCommand(ctx, runner, client, sc.profileId),
          backupKey: sc.profileId,
          now: nowIso,
        };
        rec = ADAPTERS[client].install(ctx, plan, args);
      } catch (e) {
        throw withSkipHint(e, client, targets, { mode, target, sc, level: lvl, language: lang });
      } finally {
        plan.owner = null;
      }
      const notes = rec.notes ?? [];
      delete rec.notes;
      planRuntimeFile(plan, P.profilePath(ctx, sc.profileId, client), renderProfile(render, { scope: sc.scope, profileId: sc.profileId, projectRoot: sc.root }), `${CLIENT_NAMES[client]} hook profile`);
      next.targets[client] = rec;
      results.push({ client, notes, detected: det[client], wasInstalled: !!prev?.targets?.[client] });
    }
    next.shared = planSharedSkills(ctx, plan, { sc, prevShared: prev?.shared ?? [], installed: Object.keys(next.targets), touched: targets, version, results });
    if (next.shared.length === 0) delete next.shared;
    const metaChanged = !prev || prev.level !== lvl || prev.language !== lang || prev.version !== version || !deepEqual(prev.targets, next.targets) || !deepEqual(prev.shared, next.shared);
    if (plan.changed || metaChanged) next.updatedAt = nowIso;
    const nextState = { ...clone(st.data), schema: STATE_SCHEMA, tool: 'talk-like-akane' };
    nextState.installs[sc.key] = next;
    const parents = [...new Set([...(st.data.dataDirParents ?? []), ...(lock?.createdParents ?? [])])];
    if (parents.length) nextState.dataDirParents = parents;
    if (!deepEqual(nextState, st.data)) plan.put(st.file, st.before, serializeState(nextState), { label: 'talk-like-akane install state', mode: 0o600 });

    const summary = { mode, scope: sc, targets, results, level: lvl, language: lang, version, plan: plan.describe(), changed: plan.changed, install: installView(next) };
    if (dryRun) return { ...summary, dryRun: true };
    applyPlan(plan, { faultAfterOps: ctx.faultAfterOps });
    return { ...summary, dryRun: false };
  } finally {
    lock?.release();
  }
}

export function uninstall(ctx, { target = 'auto', scope, projectRoot, dryRun = false } = {}) {
  const sc = resolveScope(ctx, { scope, projectRoot });
  const st0 = loadState(ctx);
  const prev0 = st0.data.installs[sc.key];
  if (!prev0) throw notInstalled(sc);
  if (resolveTargets(target, null, prev0, 'maintenance').length === 0) throw notInstalled(sc, target);

  const lock = dryRun ? null : acquireLock(ctx);
  let removedAll = false;
  let parents = [];
  try {
    const st = dryRun ? st0 : loadState(ctx);
    const prev = st.data.installs[sc.key];
    if (!prev) throw notInstalled(sc);
    parents = st.data.dataDirParents ?? [];
    const targets = resolveTargets(target, null, prev, 'maintenance');
    const plan = new Plan();
    const results = [];
    for (const client of targets) {
      const rec = prev.targets[client];
      plan.owner = CLIENT_NAMES[client];
      let notes;
      try {
        notes = ADAPTERS[client].remove(ctx, plan, { rec, profileId: sc.profileId });
      } finally {
        plan.owner = null;
      }
      planRuntimeRemoval(plan, P.profilePath(ctx, sc.profileId, client), `${CLIENT_NAMES[client]} hook profile`);
      for (const rel of [rec.settings?.backup, rec.agents?.backup, rec.hooks?.backup, rec.memory?.backup].filter(Boolean)) {
        planRuntimeRemoval(plan, path.join(P.backupsDir(ctx), rel), 'backup');
      }
      results.push({ client, notes });
    }
    const nextState = clone(st.data);
    const remaining = Object.keys(prev.targets).filter((c) => !targets.includes(c));
    const shared = planSharedRemoval(plan, { prevShared: prev.shared ?? [], remaining, results });
    if (remaining.length === 0) delete nextState.installs[sc.key];
    else {
      for (const c of targets) delete nextState.installs[sc.key].targets[c];
      if (shared.length) nextState.installs[sc.key].shared = shared;
      else delete nextState.installs[sc.key].shared;
      nextState.installs[sc.key].updatedAt = ctx.now().toISOString();
    }
    plan.rmdirIfEmpty(path.join(P.backupsDir(ctx), sc.profileId));
    const fullyRemoved = Object.keys(nextState.installs).length === 0;
    if (fullyRemoved) {
      planRuntimeRemoval(plan, P.runnerPath(ctx), 'SessionStart hook runner');
      plan.put(st.file, st.before, null, { label: 'talk-like-akane install state' });
      for (const d of [P.profilesDir(ctx), P.markersDir(ctx), P.runtimeDir(ctx), P.backupsDir(ctx)]) plan.rmdirIfEmpty(d);
    } else {
      plan.put(st.file, st.before, serializeState(nextState), { label: 'talk-like-akane install state', mode: 0o600 });
    }
    const summary = { mode: 'uninstall', scope: sc, targets, results, plan: plan.describe(), fullyRemoved };
    if (dryRun) return { ...summary, dryRun: true };
    // Run markers are diagnostics written by the hook itself. Remove them best-effort, outside the transaction.
    for (const c of targets) {
      try {
        fs.unlinkSync(P.markerPath(ctx, sc.profileId, c));
      } catch {
        /* absent */
      }
    }
    applyPlan(plan, { faultAfterOps: ctx.faultAfterOps });
    removedAll = fullyRemoved;
    return { ...summary, dryRun: false };
  } finally {
    lock?.release({ removeDirIfEmpty: removedAll, extraDirs: removedAll ? parents : [] });
  }
}
