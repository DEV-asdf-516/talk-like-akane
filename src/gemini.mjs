// Gemini CLI adapter: one managed block in GEMINI.md (persistent context, loaded at every session start)
// and one SessionStart command hook in .gemini/settings.json. The management skill in .agents/skills is
// shared with Codex and planned once by install.mjs.
import path from 'node:path';
import { geminiHome, geminiCliHome } from './paths.mjs';
import { renderAgentsBlock } from './render.mjs';
import { buildGeminiHookGroup, upsertSessionStart, removeSessionStart } from './hooks.mjs';
import { parseJsonConfig, stringifyJson, deepEqual, clone, conflictError, isJsoncOnly, TlaError } from './util.mjs';
import { readEditableConfig, planBackup, readBackup, missingAncestors, unionDirs, upsertBlock, removeBlock } from './managed.mjs';

export const GEMINI_CONTEXT_FILE = 'GEMINI.md';

export function geminiLocations(ctx, scope, root) {
  if (scope === 'user') {
    const dir = geminiHome(ctx);
    return {
      dir,
      settings: path.join(dir, 'settings.json'),
      memory: path.join(dir, GEMINI_CONTEXT_FILE),
      skill: path.join(geminiCliHome(ctx), '.agents', 'skills', 'talk-like-akane', 'SKILL.md'),
    };
  }
  return {
    dir: path.join(root, '.gemini'),
    settings: path.join(root, '.gemini', 'settings.json'),
    memory: path.join(root, GEMINI_CONTEXT_FILE),
    skill: path.join(root, '.agents', 'skills', 'talk-like-akane', 'SKILL.md'),
  };
}

/** Gemini CLI accepts comments in settings.json. Rewriting such a file would drop them, so refuse instead. */
export function parseGeminiSettings(bytes, file, { removing = false } = {}) {
  try {
    return parseJsonConfig(bytes, file);
  } catch (e) {
    if (e instanceof TlaError && isJsoncOnly(bytes)) {
      throw conflictError(
        `${file} contains comments. Gemini CLI accepts them, but talk-like-akane would lose them when it rewrites the file. Nothing was changed.`,
        removing
          ? `Remove the comments from ${file} (or delete the talk-like-akane SessionStart entry there by hand), then run the command again.`
          : `Remove the comments from ${file}, then run the command again.`,
      );
    }
    throw e;
  }
}

const isBlank = (text) => text.replace(/^﻿/, '').trim() === '';

/** Remove our block from a GEMINI.md we wrote earlier. Returns the planned `after` bytes or null when unchanged. */
function planBlockRemoval(ctx, plan, rec, label, notes, { strict }) {
  const cfg = readEditableConfig(rec.path);
  if (!cfg.exists) {
    notes.push(`${rec.path} no longer exists`);
    return;
  }
  const r = removeBlock(cfg.before.toString('utf8'), rec);
  if (r.status === 'edited') {
    if (strict) throw conflictError(`The talk-like-akane block in ${rec.path} was edited by hand, so it will not be removed silently. Nothing was changed.`, 'Delete the block yourself (start marker through end marker), then run the command again.');
    return;
  }
  if (r.status === 'corrupt') throw conflictError(`${rec.path} has damaged or duplicate talk-like-akane markers. Nothing was changed.`, 'Fix the markers by hand, then run the command again.');
  if (r.status === 'missing') {
    notes.push(`Akane block already gone from ${rec.path}`);
    return;
  }
  const backup = readBackup(ctx, rec.backup);
  let after = r.text;
  if (backup && backup.toString('utf8') === r.text) after = backup;
  else if (rec.createdFile && isBlank(r.text)) after = null;
  plan.put(cfg.target, cfg.before, after, { label });
}

function planHookRemoval(ctx, plan, rec, profileId, label, notes) {
  const cfg = readEditableConfig(rec.path);
  if (!cfg.exists) {
    notes.push(`${rec.path} no longer exists`);
    return;
  }
  const { data, fmt } = parseGeminiSettings(cfg.before, rec.path, { removing: true });
  const r = removeSessionStart(data, { client: 'gemini', profileId, recordedGroup: rec.hookGroup, createdHooksKey: rec.createdHooksKey, createdEventKey: rec.createdEventKey });
  if (r.edited) throw conflictError(`The talk-like-akane SessionStart entry in ${rec.path} was edited after installation. Nothing was changed.`, 'Delete that entry by hand, then run the command again.');
  if (!r.removed) notes.push('SessionStart hook entry was already gone');
  let after;
  if (deepEqual(r.data, data)) after = cfg.before;
  else {
    const backup = readBackup(ctx, rec.backup);
    let original;
    try {
      original = backup ? parseJsonConfig(backup, rec.path).data : undefined;
    } catch {
      original = undefined;
    }
    if (backup && deepEqual(original, r.data)) after = backup; // byte-identical restore
    else if (rec.createdFile && Object.keys(r.data).length === 0) after = null;
    else after = stringifyJson(r.data, fmt);
  }
  plan.put(cfg.target, cfg.before, after, { label });
}

export function planGeminiInstall(ctx, plan, { scope, root, profileId, render, prev, hookCommand, backupKey, now }) {
  const loc = geminiLocations(ctx, scope, root);
  const createdDirs = unionDirs(prev?.createdDirs, missingAncestors(loc.memory), missingAncestors(loc.settings));
  const notes = [];

  // GEMINI.md block. If the location changed since the last run (GEMINI_CLI_HOME was set or changed), move it.
  const pm = prev?.memory;
  if (pm && pm.path !== loc.memory) {
    planBlockRemoval(ctx, plan, pm, `Gemini CLI ${path.basename(pm.path)} (block moved)`, notes, { strict: true });
    notes.push(`moved the Akane block from ${pm.path} to ${loc.memory}, which Gemini CLI reads now`);
  }
  const keepPrev = pm && pm.path === loc.memory ? pm : null;
  const cfg = readEditableConfig(loc.memory);
  const text = cfg.before ? cfg.before.toString('utf8') : '';
  const up = upsertBlock(text, (eol) => renderAgentsBlock(render, eol), keepPrev, loc.memory);
  const memory = {
    path: loc.memory,
    blockSha256: up.blockSha256,
    sep: up.sep,
    trailing: up.trailing,
    createdFile: keepPrev ? keepPrev.createdFile : !cfg.exists,
    backup: keepPrev?.backup ?? null,
  };
  if (up.changed) {
    memory.backup = planBackup(ctx, plan, backupKey, cfg, memory.backup, memory.createdFile);
    plan.put(cfg.target, cfg.before, up.text, { label: `Gemini CLI ${GEMINI_CONTEXT_FILE} (Akane block)` });
  }
  if (cfg.symlink) notes.push(`${loc.memory} is a symlink; edited its target ${cfg.target}`);

  // settings.json SessionStart hook
  const ps = prev?.settings;
  if (ps && ps.path !== loc.settings) {
    planHookRemoval(ctx, plan, ps, profileId, `Gemini CLI ${path.basename(ps.path)} (hook moved)`, notes);
    notes.push(`moved the SessionStart hook from ${ps.path} to ${loc.settings}`);
  }
  const keepSettings = ps && ps.path === loc.settings ? ps : null;
  const scfg = readEditableConfig(loc.settings);
  const { data, fmt } = parseGeminiSettings(scfg.before, loc.settings);
  const group = buildGeminiHookGroup(hookCommand);
  const r = upsertSessionStart(data, group, { client: 'gemini', profileId, recordedGroup: keepSettings?.hookGroup, file: loc.settings });
  const settings = {
    path: loc.settings,
    hookGroup: group,
    hookIndex: r.index,
    createdFile: keepSettings ? keepSettings.createdFile : !scfg.exists,
    createdHooksKey: keepSettings ? keepSettings.createdHooksKey : r.createdHooksKey,
    createdEventKey: keepSettings ? keepSettings.createdEventKey : r.createdEventKey,
    hookRegisteredAt: r.changed || !keepSettings?.hookRegisteredAt ? now : keepSettings.hookRegisteredAt,
    backup: keepSettings?.backup ?? null,
  };
  if (!deepEqual(r.data, data) || !scfg.exists) {
    settings.backup = planBackup(ctx, plan, backupKey, scfg, settings.backup, settings.createdFile);
    plan.put(scfg.target, scfg.before, stringifyJson(r.data, fmt), { label: 'Gemini CLI settings.json (SessionStart hook)' });
  }
  if (scfg.symlink) notes.push(`${loc.settings} is a symlink; edited its target ${scfg.target}`);
  return { client: 'gemini', files: {}, memory, settings, createdDirs, notes };
}

export function planGeminiRemove(ctx, plan, { rec, profileId }) {
  const notes = [];
  if (rec.memory) planBlockRemoval(ctx, plan, rec.memory, `Gemini CLI ${path.basename(rec.memory.path)}`, notes, { strict: true });
  if (rec.settings) planHookRemoval(ctx, plan, rec.settings, profileId, `Gemini CLI ${path.basename(rec.settings.path)}`, notes);
  for (const d of rec.createdDirs ?? []) plan.rmdirIfEmpty(d);
  return notes;
}
