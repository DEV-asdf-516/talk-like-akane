// Platform-specific locations. Everything takes an explicit ctx so tests never touch the real home.
import path from 'node:path';
import os from 'node:os';
import { TOOL, sha256, usageError } from './util.mjs';

export function getEnv(ctx, name) {
  if (ctx.platform !== 'win32') return ctx.env[name];
  const key = Object.keys(ctx.env).find((k) => k.toUpperCase() === name.toUpperCase());
  return key ? ctx.env[key] : undefined;
}

export function makeContext(overrides = {}) {
  const env = overrides.env ?? process.env;
  const platform = overrides.platform ?? process.platform;
  return {
    env,
    platform,
    home: overrides.home ?? os.homedir(),
    cwd: overrides.cwd ?? process.cwd(),
    execPath: overrides.execPath ?? process.execPath,
    now: overrides.now ?? (() => new Date()),
    out: overrides.out ?? ((s) => process.stdout.write(s)),
    err: overrides.err ?? ((s) => process.stderr.write(s)),
    faultAfterOps: overrides.faultAfterOps,
    managedSettingsPaths: overrides.managedSettingsPaths,
    codexRequirementsPaths: overrides.codexRequirementsPaths,
    geminiSystemPaths: overrides.geminiSystemPaths,
  };
}

/** Persistent per-user data directory for the hook runtime, state and backups. Never the npx cache. */
export function dataDir(ctx) {
  const override = getEnv(ctx, 'TALK_LIKE_AKANE_HOME');
  if (override) return path.resolve(override);
  if (ctx.platform === 'win32') {
    const local = getEnv(ctx, 'LOCALAPPDATA');
    return path.join(local && path.isAbsolute(local) ? local : path.join(ctx.home, 'AppData', 'Local'), TOOL);
  }
  if (ctx.platform === 'darwin') return path.join(ctx.home, 'Library', 'Application Support', TOOL);
  const xdg = getEnv(ctx, 'XDG_DATA_HOME');
  return path.join(xdg && path.isAbsolute(xdg) ? xdg : path.join(ctx.home, '.local', 'share'), TOOL);
}

export const runtimeDir = (ctx) => path.join(dataDir(ctx), 'runtime');
export const runnerPath = (ctx) => path.join(runtimeDir(ctx), 'hook-runner.mjs');
export const profilesDir = (ctx) => path.join(runtimeDir(ctx), 'profiles');
export const markersDir = (ctx) => path.join(runtimeDir(ctx), 'markers');
export const profilePath = (ctx, profileId, client) => path.join(profilesDir(ctx), `${profileId}.${client}.json`);
export const markerPath = (ctx, profileId, client) => path.join(markersDir(ctx), `${profileId}.${client}.json`);
export const statePath = (ctx) => path.join(dataDir(ctx), 'state.json');
export const backupsDir = (ctx) => path.join(dataDir(ctx), 'backups');

export function claudeHome(ctx) {
  const v = getEnv(ctx, 'CLAUDE_CONFIG_DIR');
  return v ? path.resolve(v) : path.join(ctx.home, '.claude');
}

export function codexHome(ctx) {
  const v = getEnv(ctx, 'CODEX_HOME');
  return v ? path.resolve(v) : path.join(ctx.home, '.codex');
}

/** Codex user skills live under $HOME/.agents/skills regardless of CODEX_HOME (per Codex docs). */
export const agentsSkillsHome = (ctx) => path.join(ctx.home, '.agents', 'skills');

/**
 * Gemini CLI treats GEMINI_CLI_HOME as a replacement for the home directory: its config lives in
 * $GEMINI_CLI_HOME/.gemini and its user skill alias in $GEMINI_CLI_HOME/.agents/skills.
 * Returns { base, fromEnv, error }. A relative value is unusable because Gemini resolves it against
 * whatever directory it is started from.
 */
export function geminiCliHomeInfo(ctx) {
  const v = getEnv(ctx, 'GEMINI_CLI_HOME');
  if (!v) return { base: ctx.home, fromEnv: false, error: null };
  if (!path.isAbsolute(v)) return { base: null, fromEnv: true, error: `GEMINI_CLI_HOME="${v}" is not an absolute path, so the Gemini CLI config location depends on where gemini is started` };
  return { base: path.resolve(v), fromEnv: true, error: null };
}

export function geminiCliHome(ctx) {
  const info = geminiCliHomeInfo(ctx);
  if (!info.base) throw usageError(`${info.error}. Nothing was changed.`, 'Set GEMINI_CLI_HOME to an absolute path (or unset it), then run the command again.');
  return info.base;
}

export const geminiHome = (ctx) => path.join(geminiCliHome(ctx), '.gemini');

/** System-wide Gemini CLI settings (override everything) and system defaults (lowest precedence). */
export function geminiSystemPaths(ctx) {
  if (ctx.geminiSystemPaths) return ctx.geminiSystemPaths;
  let dir;
  if (ctx.platform === 'darwin') dir = '/Library/Application Support/GeminiCli';
  else if (ctx.platform === 'win32') dir = 'C:\\ProgramData\\gemini-cli';
  else dir = '/etc/gemini-cli';
  return {
    settings: getEnv(ctx, 'GEMINI_CLI_SYSTEM_SETTINGS_PATH') || path.join(dir, 'settings.json'),
    defaults: getEnv(ctx, 'GEMINI_CLI_SYSTEM_DEFAULTS_PATH') || path.join(dir, 'system-defaults.json'),
  };
}

/**
 * Antigravity (the `agy` CLI and its sibling apps) keeps global customizations in ~/.gemini/config
 * (plugins/, skills/, hooks.json, config.json). It is a separate product from Gemini CLI.
 */
export const antigravityConfigDir = (ctx) => path.join(ctx.home, '.gemini', 'config');
export const antigravityBinary = (ctx) => path.join(ctx.home, '.gemini', 'bin', ctx.platform === 'win32' ? 'agy.exe' : 'agy');

export function geminiTrustedFoldersPath(ctx) {
  return getEnv(ctx, 'GEMINI_CLI_TRUSTED_FOLDERS_PATH') || path.join(geminiHome(ctx), 'trustedFolders.json');
}

export function claudeManagedSettingsPaths(ctx) {
  if (ctx.managedSettingsPaths) return ctx.managedSettingsPaths;
  if (ctx.platform === 'darwin') return ['/Library/Application Support/ClaudeCode/managed-settings.json'];
  if (ctx.platform === 'win32') {
    const pf = getEnv(ctx, 'ProgramFiles') || 'C:\\Program Files';
    const pd = getEnv(ctx, 'ProgramData') || 'C:\\ProgramData';
    return [path.join(pf, 'ClaudeCode', 'managed-settings.json'), path.join(pd, 'ClaudeCode', 'managed-settings.json')];
  }
  return ['/etc/claude-code/managed-settings.json'];
}

export function codexRequirementsPaths(ctx) {
  if (ctx.codexRequirementsPaths) return ctx.codexRequirementsPaths;
  if (ctx.platform === 'win32') {
    const pd = getEnv(ctx, 'ProgramData') || 'C:\\ProgramData';
    return [path.join(pd, 'OpenAI', 'Codex', 'requirements.toml')];
  }
  return ['/etc/codex/requirements.toml'];
}

export function scopeKey(scope, root) {
  return scope === 'user' ? 'user' : `project:${root}`;
}

export function profileIdFor(scope, root, platform) {
  if (scope === 'user') return 'user';
  const norm = platform === 'win32' ? root.toLowerCase() : root;
  return `p-${sha256(norm).slice(0, 12)}`;
}
