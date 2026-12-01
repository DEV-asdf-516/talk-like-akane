// Safe client detection: PATH lookup + config-directory existence. Never executes the client binaries.
import fs from 'node:fs';
import path from 'node:path';
import { getEnv, claudeHome, codexHome, geminiCliHomeInfo, antigravityConfigDir, antigravityBinary } from './paths.mjs';
import { isDirSync } from './util.mjs';

/**
 * Files and directories Gemini CLI itself creates in its global .gemini directory. A bare ~/.gemini is not
 * enough: other Google tools (such as Antigravity) use the same directory without being Gemini CLI.
 */
export const GEMINI_CLI_MARKERS = ['settings.json', 'installation_id', 'google_accounts.json', 'oauth_creds.json', 'trustedFolders.json', 'projects.json', 'history', 'tmp'];

export function which(cmd, ctx) {
  const PATH = getEnv(ctx, 'PATH') || '';
  const win = ctx.platform === 'win32';
  const exts = win ? (getEnv(ctx, 'PATHEXT') || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean) : [''];
  for (const raw of PATH.split(path.delimiter)) {
    const dir = raw.replace(/^"(.*)"$/, '$1');
    if (!dir) continue;
    for (const ext of win ? [...exts, ''] : exts) {
      const p = path.join(dir, cmd + ext);
      try {
        const st = fs.statSync(p);
        if (st.isFile() && (win || (st.mode & 0o111) !== 0)) return p;
      } catch {
        /* keep looking */
      }
    }
  }
  return null;
}

function detectGemini(ctx) {
  const info = geminiCliHomeInfo(ctx);
  const configDir = info.base ? path.join(info.base, '.gemini') : null;
  const present = !!configDir && isDirSync(configDir);
  const markers = present ? GEMINI_CLI_MARKERS.filter((m) => fs.existsSync(path.join(configDir, m))) : [];
  const gemini = { binary: which('gemini', ctx), configDir, configDirExists: markers.length > 0 };
  if (present && markers.length === 0) gemini.unrecognizedConfigDir = true;
  if (info.error) gemini.error = info.error;
  gemini.detected = !!(gemini.binary || gemini.configDirExists);
  return gemini;
}

/** Antigravity: `agy` on PATH, its self-updating binary in ~/.gemini/bin, or its own data/config directories. */
function detectAntigravity(ctx) {
  const configDir = antigravityConfigDir(ctx);
  const dataDir = path.join(ctx.home, '.gemini', 'antigravity');
  const installed = antigravityBinary(ctx);
  let binary = which('agy', ctx);
  if (!binary && fs.existsSync(installed)) binary = installed;
  const configDirExists = isDirSync(dataDir) || fs.existsSync(path.join(configDir, 'config.json'));
  return { binary, configDir, configDirExists, detected: !!(binary || configDirExists) };
}

export function detectClients(ctx) {
  const cHome = claudeHome(ctx);
  const xHome = codexHome(ctx);
  const claudeBin = which('claude', ctx);
  const codexBin = which('codex', ctx);
  const claude = { binary: claudeBin, configDir: cHome, configDirExists: isDirSync(cHome) };
  const codex = { binary: codexBin, configDir: xHome, configDirExists: isDirSync(xHome) };
  claude.detected = !!(claude.binary || claude.configDirExists);
  codex.detected = !!(codex.binary || codex.configDirExists);
  return { claude, codex, gemini: detectGemini(ctx), antigravity: detectAntigravity(ctx) };
}

export function evidence(d) {
  const parts = [];
  if (d.binary) parts.push(`binary: ${d.binary}`);
  if (d.configDirExists) parts.push(`config: ${d.configDir}`);
  if (d.unrecognizedConfigDir) parts.push(`${d.configDir} exists but holds no Gemini CLI files (another tool such as Antigravity may own it)`);
  if (d.error) parts.push(d.error);
  return parts.length ? parts.join('; ') : 'not found';
}
