// Antigravity adapter (the `agy` CLI and the apps that share ~/.gemini/config): one plugin folder that
// talk-like-akane owns completely. It carries an always-on rule (the persona), a SessionStart hook and a
// management skill. Antigravity's own settings (config.json, including whether a plugin is enabled) are
// never edited; the user turns the plugin on or off with `agy plugin enable|disable talk-like-akane`.
import path from 'node:path';
import { antigravityConfigDir } from './paths.mjs';
import { renderAntigravityRule, renderAntigravityManifest, renderSkill } from './render.mjs';
import { planOwnedFile, planOwnedRemoval, missingAncestors, unionDirs } from './managed.mjs';

export const ANTIGRAVITY_PLUGIN = 'talk-like-akane';
// Antigravity hook timeouts are in seconds (default 30).
export const ANTIGRAVITY_HOOK_TIMEOUT_SECONDS = 10;

export function antigravityLocations(ctx, scope, root) {
  const base = scope === 'user' ? antigravityConfigDir(ctx) : path.join(root, '.agents');
  const dir = path.join(base, 'plugins', ANTIGRAVITY_PLUGIN);
  return {
    base,
    dir,
    manifest: path.join(dir, 'plugin.json'),
    rule: path.join(dir, 'rules', 'AGENTS.md'),
    hooks: path.join(dir, 'hooks.json'),
    skill: path.join(dir, 'skills', 'talk-like-akane', 'SKILL.md'),
  };
}

/** hooks.json: top-level keys are hook names; SessionStart takes a flat list of handlers (no matcher). */
export function renderAntigravityHooks(command) {
  return JSON.stringify({ [ANTIGRAVITY_PLUGIN]: { SessionStart: [{ type: 'command', command, timeout: ANTIGRAVITY_HOOK_TIMEOUT_SECONDS }] } }, null, 2) + '\n';
}

export function planAntigravityInstall(ctx, plan, { scope, root, render, prev, hookCommand, now }) {
  const loc = antigravityLocations(ctx, scope, root);
  const createdDirs = unionDirs(prev?.createdDirs, missingAncestors(loc.manifest), missingAncestors(loc.rule), missingAncestors(loc.hooks), missingAncestors(loc.skill));
  const pf = prev?.files ?? {};
  const files = {
    manifest: planOwnedFile(plan, loc.manifest, renderAntigravityManifest(), pf.manifest, 'Antigravity plugin manifest'),
    rule: planOwnedFile(plan, loc.rule, renderAntigravityRule(render), pf.rule, 'Antigravity plugin rule (Akane persona)'),
    hooks: planOwnedFile(plan, loc.hooks, renderAntigravityHooks(hookCommand), pf.hooks, 'Antigravity plugin hooks.json (SessionStart hook)'),
    skill: planOwnedFile(plan, loc.skill, renderSkill(render), pf.skill, 'Antigravity plugin management skill'),
  };
  const hookRegisteredAt = !prev?.hookRegisteredAt || pf.hooks?.sha256 !== files.hooks.sha256 ? now : prev.hookRegisteredAt;
  return { client: 'antigravity', files, pluginDir: loc.dir, hookRegisteredAt, createdDirs, notes: [] };
}

export function planAntigravityRemove(ctx, plan, { rec }) {
  const notes = [];
  const labels = { manifest: 'Antigravity plugin manifest', rule: 'Antigravity plugin rule', hooks: 'Antigravity plugin hooks.json', skill: 'Antigravity plugin management skill' };
  for (const [k, label] of Object.entries(labels)) if (rec.files?.[k]) planOwnedRemoval(plan, rec.files[k], label, notes);
  for (const d of rec.createdDirs ?? []) plan.rmdirIfEmpty(d);
  return notes;
}
