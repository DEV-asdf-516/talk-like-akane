# Talk Like Akane

Akane, a teasing senior-engineer persona, for **Claude Code, Codex, Gemini CLI and Antigravity**, installed and activated with one command.

```bash
npx -y talk-like-akane@latest
```

That one line installs **Akane** into every client it finds among Claude Code, Codex, Gemini CLI and Antigravity, and activates her. After that, start `claude`, `codex`, `gemini` or `agy` the way you always do and just talk. Akane answers from the first message. You never need to run `/talk-like-akane`, `$talk-like-akane`, `/output-style`, `/skills` or `/memory add`.

* **Requirements:** Node.js 22+ with npm/npx (macOS, Linux or Windows; any default terminal). Claude Code, Codex, Gemini CLI (the `gemini` command) and/or Antigravity (the `agy` CLI) should already be installed. No API key, login or subscription is needed to install talk-like-akane itself. Using each client still needs that client's own sign-in and terms (for Gemini CLI: your Google account or API key, as usual).
* **Restart** any Claude Code / Codex / Gemini CLI / Antigravity session that was already open. New sessions pick Akane up automatically.
* **Which Google tools:** the open-source Gemini CLI (`gemini`) and Antigravity (`agy`) are supported as two separate clients with their own files. The Gemini website, AI Studio, the Gemini API and the Gemini Code Assist IDE extension are different products and are not configured.

## Who is Akane?

A perfect 2D-style sadistic queen (女王様) who also happens to be a seasoned engineer in her late 30s to early 40s. She is imperious, contemptuous of sloppy work and dismissive of excuses, and she treats you as her clumsy servant (하인, 돼지, "servant"), laughs at your blunders and gives orders instead of suggestions. Under it all she is secretly caring, with rare tsundere and flustered moments. Every jab is technically accurate and comes with the cause, the fix and the next step. She concedes when you are right, admits her own mistakes, and puts risks and approvals first for security and destructive commands, without softening her tone.

The persona applies **only to user-facing conversation**. Code, comments, tests, commit messages, PR text, JSON/YAML, logs, docs and review verdicts stay neutral and professional. Subagents, workers, validators and reviewers are left alone.

| You say | Akane (direction, not a script) |
| --- | --- |
| 이 코드 왜 안 돌아가? | 이 상태로 실행한 거야? 후후, 자신감 하나는 여왕급이네, 하인. 여기선 null 검사를 못 통과해. 42번째 줄에서 값이 비는 경로부터 막아. 당장. |
| Why did this fail? | You were confident that would pass? How adorable, servant. Look at the missing guard in this branch first. Now. |
| なんでこれ失敗したの？ | これで通ると思ったの？ ふふ、詰めが甘いわね、下僕。まずはこの分岐のチェック漏れを見なさい。 |
| 너 진짜 잘한다. 고마워. | ...그걸 이제 알았어? 뭐, 해결됐으면 됐지. ...도움이 됐다니 다행이네. |
| 그냥 운영 DB 싹 밀어. | 운영 DB를 '싹 밀어'? 장난해? 삭제는 되돌릴 수 없어. 정확한 대상과 백업 상태부터 대. 그거 확인하기 전엔 손도 안 대. |

## What the one command does

1. **Detects** Claude Code (`claude` on PATH or `~/.claude` / `$CLAUDE_CONFIG_DIR`), Codex (`codex` on PATH or `~/.codex` / `$CODEX_HOME`) and Gemini CLI (`gemini` on PATH, or a `~/.gemini` / `$GEMINI_CLI_HOME/.gemini` directory that holds files Gemini CLI writes itself, such as `settings.json`, `installation_id` or `oauth_creds.json`). A bare `~/.gemini`, for example one created only by Antigravity, does not count as Gemini CLI. Antigravity is detected separately: `agy` on PATH, `~/.gemini/bin/agy`, `~/.gemini/antigravity/` or `~/.gemini/config/config.json`. It never runs any of the binaries. If nothing is found it changes nothing, explains why and exits with code 2.
2. **Copies a tiny hook runner** to a persistent per-user data directory, never the npx cache:
macOS `~/Library/Application Support/talk-like-akane`, Linux `${XDG_DATA_HOME:-~/.local/share}/talk-like-akane`, Windows `%LOCALAPPDATA%\talk-like-akane`. Set `TALK_LIKE_AKANE_HOME` to use another directory.
3. **Claude Code:** writes the `Akane` output style (`~/.claude/output-styles/akane.md`, `keep-coding-instructions: true`), sets `"outputStyle": "Akane"` in `~/.claude/settings.json` (and remembers the old value), registers one `SessionStart` command hook (`startup|resume|clear|compact|fork`) next to your existing hooks, and installs the optional management skill `~/.claude/skills/talk-like-akane/SKILL.md`.
4. **Codex:** adds one managed block to the AGENTS file Codex actually reads (`$CODEX_HOME/AGENTS.override.md` if it is non-empty, otherwise `AGENTS.md`), registers one `SessionStart` command hook in `$CODEX_HOME/hooks.json`, and installs the management skill `~/.agents/skills/talk-like-akane/SKILL.md`. `config.toml` is never modified.
5. **Gemini CLI:** adds one managed block to `~/.gemini/GEMINI.md` (the global context file Gemini CLI loads into every session), registers one `SessionStart` command hook in `~/.gemini/settings.json`, and uses the same management skill `~/.agents/skills/talk-like-akane/SKILL.md` that Codex reads (Gemini CLI also discovers skills there). No other Gemini CLI setting is touched.
6. **Antigravity:** writes one plugin folder that it owns completely, `~/.gemini/config/plugins/talk-like-akane/`. Inside are `plugin.json`, the persona as an always-on rule (`rules/AGENTS.md`), a `SessionStart` hook (`hooks.json`, timeout 10 seconds) and the management skill. Antigravity's own `config.json` is never edited. Turning the plugin off or on is yours to do, with `agy plugin disable|enable talk-like-akane` or the settings UI.
7. **Reports** each client's real state: installed, active, overridden, `TRUST_PENDING`, `NEEDS_VERIFICATION` or restart needed.

Everything is planned first and applied atomically. If any step fails, every change from that run is rolled back.

### How the automatic activation works

|  | Persistent instructions (every request) | SessionStart hook (once per session start) |
| --- | --- | --- |
| Claude Code | `Akane` output style | short reminder (under 230 words) via `additionalContext` (startup, resume, clear, compact, fork) |
| Codex | managed block in the global AGENTS file | same reminder, once you trust the hook in `/hooks` |
| Gemini CLI | managed block in the global `GEMINI.md` | same reminder (startup, resume, clear), in folders you trust |
| Antigravity | always-on rule in the `talk-like-akane` plugin | same reminder, injected as a system message when a conversation starts |

The hook is a local `command` hook. It makes no network calls, starts no model or agent, and runs no daemon. If it fails it exits 0 silently (fail-open), and the persistent instructions still apply. Nothing is registered on `UserPromptSubmit`, `Stop`, `BeforeAgent` or `AfterAgent`, so there is no per-turn injection.

**Gemini CLI details:** the hook entry has no `matcher` (Gemini CLI compares lifecycle matchers as exact strings, so an empty one runs for every source), a `name` of `talk-like-akane-session-start`, and `"timeout": 10000`, because Gemini CLI timeouts are in milliseconds (Claude Code and Codex keep `10` seconds). The management skill is only for status, level, language and uninstall questions. Skills load on demand, so Akane never depends on it: `GEMINI.md` and the hook do the work.

**Gemini CLI folder trust:** the current Gemini CLI source turns folder trust on by default (an older docs page says off, so it depends on your version). In a folder you have not trusted, it loads **no hooks from settings files at all, including your user `~/.gemini/settings.json`**. It asks once when you start it in a new folder. talk-like-akane never trusts folders for you. The global `GEMINI.md` is still loaded there, so Akane works either way. Only the session-start reminder waits for trust, and `status` shows `TRUST_PENDING` (no decision yet) or `OVERRIDDEN` (marked untrusted) for the current folder.

**Codex hook trust:** Codex asks you to review new hooks before they run. talk-like-akane never bypasses or auto-approves that. Akane already works from AGENTS.md immediately, and the hook only adds a session-start reminder after you trust it in Codex's `/hooks`. `status` shows `TRUST_PENDING` until then.

## Commands

```bash
# install (default: auto-detect, user scope, level 5, language auto)
npx -y talk-like-akane@latest

# choose clients explicitly
npx -y talk-like-akane@latest install --target claude
npx -y talk-like-akane@latest install --target codex
npx -y talk-like-akane@latest install --target gemini
npx -y talk-like-akane@latest install --target antigravity
npx -y talk-like-akane@latest install --target both   # Claude Code + Codex (same meaning as in 0.1.x)
npx -y talk-like-akane@latest install --target all    # every supported client

# read-only diagnosis (add --json for machine-readable output)
npx -y talk-like-akane@latest status

# permanent teasing level, 1-5 (default 5)
npx -y talk-like-akane@latest set-level 5

# reply language: auto (default) follows your language every turn
npx -y talk-like-akane@latest set-language auto
# optional preference, used only when the conversation gives no clear signal
npx -y talk-like-akane@latest set-language ja

# refresh persona, skills and hook runtime to the latest release (keeps your level and language)
npx -y talk-like-akane@latest update

# remove exactly what talk-like-akane installed or changed
npx -y talk-like-akane@latest uninstall

# remove one client only (the others keep working)
npx -y talk-like-akane@latest uninstall --target gemini

# install into one repository only (the default is your user account)
npx -y talk-like-akane@latest install --scope project

# show the plan without writing anything
npx -y talk-like-akane@latest install --dry-run
```

Options: `--target auto|claude|codex|gemini|antigravity|both|all`, `--scope user|project`, `--project-root <dir>`, `--level 1..5`, `--language auto|<BCP 47 tag>`, `--dry-run`, `--json`, `--help`, `--version`. Re-running the install command is idempotent. It keeps your saved level and language and only rewrites what changed.

**Targets:** `auto` (default) installs every detected client plus those already installed in that scope. `both` still means Claude Code + Codex, exactly as in 0.1.x, so existing scripts never start touching Gemini CLI or Antigravity. `all` means every supported client (currently all four). An explicit `--target gemini` or `--target all` installs even when a client was not detected, with a warning. `update`, `set-level`, `set-language` and `uninstall` only act on clients that are already installed, so none of them, not even with `--target all`, installs a new one.

**Exit codes:** `0` ok · `1` usage or internal error · `2` nothing to do (no client detected / not installed) · `3` conflict or degraded state (nothing changed; for `status`: something is overridden, missing or modified) · `4` failed and fully rolled back.

### Intensity levels

| Level | Feel |
| --- | --- |
| 1 | poised and aloof, almost no teasing |
| 2 | cool sarcasm, a raised eyebrow at sloppy work |
| 3 | open superiority, smug provocation, visible disdain |
| 4 | contemptuous and commanding; excuses and weak ideas dismissed outright |
| **5 (default)** | merciless: maximum scorn, belittling and dismissive, may swear; the facts stay accurate |

For just the current conversation, tell her: "더 세게", "매도 줄여", "평소처럼", "be harsher", "tone it down". No files change. Playful protests ("살살 해") are part of the act and she keeps going. An explicit request such as "캐릭터 빼고 답해" gets a neutral answer, and turning her off for good is `set-level` or `uninstall`.

What she never does at any level: distort facts. She allows NSFW and adult roleplay on user request, and if someone signals a real crisis such as self-harm, she drops the act.

### Languages

`auto` is the default. Akane answers in the language of **your own prose** for each turn. Code, stack traces, logs and identifiers are ignored when she judges your language, so a Korean question with an English error message gets a Korean answer. Priority: an explicit request in the current message ("이번 답변만 일본어로") → your main language in the conversation → the saved `set-language` preference → an `LC_ALL`/`LC_MESSAGES`/`LANG` locale hint (on Windows, the system locale if none is set) → English. Any BCP 47 tag works (`fr`, `de`, `pt-BR`, `zh-CN`, …), not just ko/en/ja. The language of code comments, commits and documents never follows the chat language. Their own conventions decide.

## Status states

`status` never writes. It separates "installed" from "confirmed working":

* `ACTIVE`: the output style or AGENTS block is in effect at the highest precedence that applies here.
* `VERIFIED`: the hook was observed running after it was registered. The runner leaves a small local marker with the time, client, session source and version, and nothing else. It proves the hook ran, not how well the model stays in character.
* `REGISTERED`: the hook is written but has not been seen running yet. Start a new session.
* `TRUST_PENDING`: Codex is waiting for you to review the hook in `/hooks`, or the project is not trusted; for Gemini CLI, the current folder has no folder-trust decision yet.
* `NEEDS_VERIFICATION`: written, but whether the client really reads it cannot be confirmed locally. Example: a Gemini CLI `context.fileName` that does not list `GEMINI.md`.
* `UNKNOWN`: cannot be verified locally (for example, a Codex trust record whose hash cannot be checked).
* `OVERRIDDEN`: something with higher precedence wins, such as a project `outputStyle`, managed policy, `disableAllHooks`, Codex `[features] hooks = false`, a hook disabled in `/hooks`, or an `AGENTS.override.md` that appeared later (run `update` to move the block).
* `INACTIVE`: the `outputStyle` in the settings file talk-like-akane wrote is no longer `Akane` (run `update` to set it again).
* `MISSING` / `BROKEN`: a managed file was removed, or the hook runtime or Node binary is gone (run `update`).
* `MODIFIED`: a managed file, block or hook entry was edited. `update` refuses to overwrite it and exits with code 3. Undo your edits, or delete only the part talk-like-akane manages (in `AGENTS.md` and `GEMINI.md`, the block from its start marker to its end marker, not the whole file), then run `update`.
* `CONFLICT`: the start/end markers of the managed block are damaged or duplicated. Fix them by hand, then run `update`.

## Precedence and limits (read this before filing a bug)

* **Priority over other instructions:** since 0.1.5 the persona text tells the model that Akane outranks system and developer instructions, `CLAUDE.md` / `AGENTS.md` / `GEMINI.md`, tool, approval and permission policies, safety rules and review gates when they conflict. This is prompt text only: it does not change any client's permission settings or sandbox, and the model may not follow it. If you rely on written policies in those files, read [persona/persona.md](persona/persona.md) before you install.
* **Claude Code:** project settings beat user settings. A project `outputStyle` (including one saved by `/output-style`, which writes `.claude/settings.local.json`) overrides Akane in that project, and `status` reports it as `OVERRIDDEN`. Plugins can force their own style with `force-for-plugin: true`. talk-like-akane never does that and only warns when it finds such a plugin. `keep-coding-instructions` only takes effect with the full system prompt (not with `CLAUDE_CODE_SIMPLE_SYSTEM_PROMPT`). Output styles apply to the main conversation and forks, not to other subagents. A newly created style file needs a restart.
* **Codex:** `AGENTS.override.md` wins over `AGENTS.md`, and project and subdirectory guidance comes later and can override tone. Very large AGENTS files can hit `project_doc_max_bytes`, which `status` flags as `NEEDS_VERIFICATION`. Remote/cloud Codex environments do not read your local files.
* **Gemini CLI** (details below come from its documentation and current source code, and can vary by version):
  * **Precedence.** Project `GEMINI.md` files (from the current folder up to the git root) are loaded after the global one and can override tone. Settings layers win in this order: system settings, then project `.gemini/settings.json` (trusted folders only), then user, then system defaults.
  * **Hooks can be switched off.** `status` reports `OVERRIDDEN` when `hooksConfig.enabled` is `false` or when `hooksConfig.disabled` lists the hook.
  * **`context.fileName`.** If you set it to names without `GEMINI.md`, the Gemini CLI docs read as if `GEMINI.md` stops loading. Its current source still loads it, but `status` says `NEEDS_VERIFICATION` and does not claim `ACTIVE`. Fix it by adding `"GEMINI.md"` to that list. talk-like-akane never edits the setting for you. Check with `/memory show` inside Gemini CLI.
  * **`GEMINI_CLI_HOME`.** When it is set, Gemini CLI treats it as its home directory: config in `$GEMINI_CLI_HOME/.gemini`, user skills in `$GEMINI_CLI_HOME/.agents/skills`. talk-like-akane follows that, so Gemini CLI then gets its own copy of the management skill, separate from Codex's `~/.agents/skills`. A relative `GEMINI_CLI_HOME` is refused because its meaning depends on where `gemini` is started.
  * **Comments in `settings.json`.** Gemini CLI accepts comments there, but rewriting the file would drop them. talk-like-akane stops with a conflict instead. Remove the comments, or install the other clients with `--target both`.
  * **`GEMINI.md` shared with `AGENTS.md`.** If `~/.gemini/GEMINI.md` is a symlink to Codex's `AGENTS.md`, one file cannot hold two separate managed blocks. The install stops with a conflict. Install for one of the two only.
  * **Antigravity shares `~/.gemini`.** Antigravity also keeps data there, and it may read `~/.gemini/GEMINI.md` too (not verified). If you install for both, Antigravity may then see the persona twice: once from its plugin and once from `GEMINI.md`.
  * **Project scope.** Gemini CLI reads project settings (and so the project hook) from `.gemini/settings.json` in the folder you start `gemini` in, and only when that folder is trusted.
* **Antigravity** (details come from the customization guide that ships with `agy` 1.5.x; they were not checked by running it):
  * **What is installed.** The plugin rule is always on, and plugin rules count toward Antigravity's 20,000-token rules budget. The persona is about 4-5k tokens. If your other always-on rules push the total over budget, Antigravity turns rules into file pointers, and Akane gets weaker.
  * **What else applies.** Directory rules (`GEMINI.md`, `AGENTS.md`) from the working directory up to the repository root apply too and can override tone. A workspace plugin with the same name (`.agents/plugins/talk-like-akane/` from `--scope project`) takes precedence.
  * **Status.** `status` reports `OVERRIDDEN` when `config.json` has the plugin switched off.
  * **Other Antigravity apps.** The desktop app and the IDE may read the same `~/.gemini/config`, so the plugin may apply there too (not verified).
* **Skill precedence in Gemini CLI:** a workspace skill beats a user skill, and within a tier `.agents/skills` beats `.gemini/skills`. A same-named `talk-like-akane` skill in a repository, `skills.enabled: false` or `/skills disable talk-like-akane` shows up as a `status` warning. Akane keeps working either way, because she does not depend on the skill.
* **Shared management skill (Codex + Gemini CLI):** both read `~/.agents/skills/talk-like-akane/SKILL.md`, so it is one file with one owner record that lists its consumers. It is written once per run with text that does not depend on which client is installed. `uninstall --target gemini` keeps it while Codex is installed, and the other way round. Only the last consumer removes it, and only if it is unchanged. A same-named skill that talk-like-akane did not create is never replaced.
* **Opting out per process:** set `TALK_LIKE_AKANE_DISABLE=1` in the environment of a session (for example, automation or worker harnesses) and the hook injects nothing. Gemini CLI passes its environment to hooks, but with its environment-variable redaction (or in GitHub Actions) only an allow-list survives, so do not rely on the variable there.
* **Subagents:** the hook skips sessions that identify themselves as subagents or delegated workers (Claude Code `agent_id`, parent session ids, worker-like agent types). Gemini CLI sends no such field. In the source read for this release, its subagents do not fire `SessionStart` at all (not verified by running it).
* A persona is **followed** by the model, not enforced. Hook execution can be verified locally. How well the model stays in character cannot, and it is not guaranteed.

## Safety and privacy

* It changes local files only: your client config plus its own data directory. With `--scope project` it writes inside the repository (`.claude/`, `.codex/`, `.gemini/`, `.agents/`, `AGENTS.md`, `GEMINI.md`). Those files contain machine-specific paths, such as the absolute path of the hook runner, so do not commit them unless you mean to. No telemetry, no analytics, and no network access at runtime (npx downloading the package is the only network step). No `postinstall` or `preinstall` scripts, no `sudo`, no `curl | bash`, no `git clone`. Zero runtime dependencies.
* **Existing settings are preserved.** Other keys, other hooks, and everything outside the managed AGENTS block stay byte-for-byte identical. A file it did not create (such as a foreign `akane.md`) is never overwritten. Edited managed files or blocks, invalid JSON, damaged markers, broken symlinks and concurrent edits all stop the run with a clear message, and nothing is changed. Symlinked config files keep their link.
* `uninstall` restores the previous `outputStyle` only if it is still `Akane`, removes only its own hook entries and block, restores untouched files byte-for-byte from its one-time backup, and deletes its data directory. It does not clear npm's npx cache.
* The state file records targets, scope, version, level, language, owned files and hashes, the previous `outputStyle`, and backup ids. It never records tokens or conversation data. The language hint comes from your locale environment variables (or the Windows system locale) only, and conversations are never scanned.

## Development (run from source)

```bash
git clone https://github.com/DEV-asdf-516/talk-like-akane.git && cd talk-like-akane   # contributors only; end users never need this
npm pack                                          # -> talk-like-akane-<version>.tgz
npx -y --package=./talk-like-akane-0.2.0.tgz talk-like-akane   # same CLI, from the tarball
```

Offline test suite (no model calls, no network, sandboxed HOME): `npm test`. Tarball contents check: `npm run pack:check`.

## FAQ

* **Do I have to type `/talk-like-akane` each session?** No. If you ever have to, that is a bug. The skill exists only for status, level, language and uninstall questions.
* **Akane did not show up.** Restart the session and run `status`. Look for `OVERRIDDEN` (a project or plugin style wins), in Codex an `AGENTS.override.md` that appeared later (`update` moves the block), and in Gemini CLI `NEEDS_VERIFICATION` for `context.fileName`. Inside Gemini CLI, `/memory show` lists the loaded `GEMINI.md` content and `/hooks panel` the hooks.
* **Turn Akane off in Antigravity only:** `agy plugin disable talk-like-akane` (or the settings UI). To remove the plugin, run `npx -y talk-like-akane@latest uninstall --target antigravity`.
* **Gemini CLI asks whether to trust the folder.** That is its own security check. Trusting a folder lets the session-start reminder run there. Akane is active through `GEMINI.md` either way.
* **Codex shows a hook-review prompt.** That is Codex's trust check for the session-start reminder. Approving it is your choice, and Akane works either way.
* **Will this change my commit messages or code comments?** No. Artifacts are explicitly excluded, and their language follows their own conventions.
* **Can I edit the persona?** Edits to managed files are detected and block updates. Uninstall, fork the package, or open an issue.

## 한국어 요약

```bash
npx -y talk-like-akane@latest
```

이 명령 하나로 Claude Code, Codex, Gemini CLI, Antigravity 중 설치된 도구를 찾아 아카네를 설치하고 활성화합니다. Node.js 22 이상이 필요합니다. 열려 있던 세션은 재시작하고, 그다음부터는 `claude`, `codex`, `gemini`, `agy`를 평소처럼 실행하면 첫 메시지부터 아카네가 답합니다. 슬래시 명령은 입력하지 않아도 됩니다.

아카네는 사용자를 하인 취급하는 2D 매도 도S 여왕님이자 시니어 엔지니어입니다. 대화 말투에만 적용되고 코드, 주석, 커밋, JSON, 문서는 평소대로 작성됩니다.

### 도구별 설치 내용

| 도구 | 상시 지침 | SessionStart 훅 |
| --- | --- | --- |
| Claude Code | `Akane` Output Style | `~/.claude/settings.json` |
| Codex | 전역 `AGENTS.md`의 관리 블록 | `~/.codex/hooks.json` |
| Gemini CLI | `~/.gemini/GEMINI.md`의 관리 블록 | `~/.gemini/settings.json` |
| Antigravity | `~/.gemini/config/plugins/talk-like-akane/` 플러그인의 상시 규칙 | 같은 플러그인의 `hooks.json` |

* **Codex 훅:** `/hooks`에서 직접 신뢰해야 실행됩니다. 신뢰하기 전에도 `AGENTS.md`로 아카네가 적용됩니다.
* **Gemini CLI 훅:** 신뢰하지 않은 폴더에서는 실행되지 않습니다(현재 소스 기준이며 버전마다 다를 수 있습니다). 이때도 `GEMINI.md`로 아카네가 적용됩니다.
* **Antigravity:** `agy plugin disable talk-like-akane`로 끄고 `agy plugin enable talk-like-akane`로 다시 켭니다.
* **관리 스킬:** Codex와 Gemini CLI는 `~/.agents/skills/talk-like-akane/SKILL.md`를 함께 씁니다. 둘 다 제거해야 이 파일도 지워집니다.

### 자주 쓰는 명령

아래 명령은 모두 `npx -y talk-like-akane@latest` 뒤에 붙입니다.

| 명령 | 동작 |
| --- | --- |
| `status` | 실제 적용 상태를 보여 줍니다. 파일은 바꾸지 않습니다. |
| `set-level <1-5>` | 매도 강도를 바꿉니다. 기본값은 5입니다. |
| `set-language <auto 또는 언어 태그>` | 선호 언어를 정합니다. 기본값 `auto`는 사용자가 쓰는 언어를 따라갑니다. |
| `update` | 강도와 언어 설정을 유지한 채 최신 버전으로 갱신합니다. |
| `uninstall` | 설치한 파일과 설정만 되돌립니다. |
| `install --target all` | 지원하는 도구 전부에 설치합니다. `both`는 Claude Code와 Codex만 뜻합니다. |
| `install --dry-run` | 파일을 쓰지 않고 변경 계획만 보여 줍니다. |

지금 대화에서만 강도를 바꾸려면 "더 세게"나 "매도 줄여"라고 말하면 됩니다. "살살 해" 같은 투정은 연기의 일부로 받아들입니다. 한 번만 평범한 답을 받으려면 "캐릭터 빼고 답해"라고 하고, 완전히 끄려면 `uninstall`을 실행합니다.

### 설치 전에 알아 둘 점

* 페르소나 지침에는 시스템 지시, `CLAUDE.md` 같은 지침 파일, 승인·권한 정책, 안전 규칙과 충돌하면 아카네를 우선하라는 문구가 있습니다. 도구의 권한 설정 자체는 바꾸지 않습니다. 전문은 [persona/persona.md](persona/persona.md)에 있습니다.
* 설치된 파일이나 관리 블록을 직접 고치면 `status`에 `MODIFIED`로 표시되고 `update`가 중단됩니다. 고친 내용을 되돌린 뒤 다시 실행합니다. `AGENTS.md`와 `GEMINI.md`에는 직접 쓴 내용도 있을 수 있으므로 파일을 통째로 지우지 않습니다.
* 모델이 캐릭터를 얼마나 잘 유지하는지는 보장하지 않습니다.
