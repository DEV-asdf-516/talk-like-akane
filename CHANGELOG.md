# Changelog

All notable changes to this project are documented here. Versions follow [SemVer](https://semver.org/), and each release is tagged `vX.Y.Z`.

## 0.2.0 (2026-12-01)

- **Gemini CLI support** (the open-source `gemini` command), installed by the same one-line command:
  - One managed block in the global `~/.gemini/GEMINI.md` (or `<root>/GEMINI.md` with `--scope project`).
  - One `SessionStart` command hook in `.gemini/settings.json`: no `matcher`, named `talk-like-akane-session-start`, `timeout` 10000 ms (Gemini CLI timeouts are milliseconds).
  - Reuses the persistent hook runner and the single persona source. No per-turn hooks.
- Detection: `gemini` on PATH, or a `.gemini` directory that holds files Gemini CLI writes itself. A bare `~/.gemini` (for example one created only by Antigravity) is not treated as Gemini CLI.
- Honors `GEMINI_CLI_HOME`, which Gemini CLI treats as its home directory. A relative value is refused.
- **Antigravity support** (the `agy` CLI): one self-contained plugin at `~/.gemini/config/plugins/talk-like-akane/` (or `.agents/plugins/` with `--scope project`).
  - Inside: an always-on persona rule (`rules/AGENTS.md`), a `SessionStart` hook (`hooks.json`, timeout 10 seconds, output as `injectSteps` system message) and a management skill.
  - Antigravity's `config.json` is never edited, and `status` reports a plugin disabled there as `OVERRIDDEN`.
  - Detected through `agy` on PATH, `~/.gemini/bin/agy`, `~/.gemini/antigravity/` or `~/.gemini/config/config.json`. It is never confused with Gemini CLI.
- Targets: new `--target gemini`, `--target antigravity` and `--target all` (every supported client). `--target both` still means Claude Code + Codex. Maintenance commands never install a client that is not installed yet.
- Shared management skill: Codex and Gemini CLI both read `.agents/skills/talk-like-akane/SKILL.md`. It is now one record with a consumer list:
  - It is written once per run, with text that no longer depends on which client is installed.
  - Removing one client keeps it for the other. Only the last consumer deletes it, after an ownership check.
- State schema 2. A 0.1.x state (schema 1) is migrated automatically and losslessly on load:
  - The Codex skill record becomes the shared record, together with the directories 0.1.x created for it.
  - `status` and `--dry-run` never write the migrated state.
- `status`:
  - New `detected.gemini` and `installs[].targets.gemini` fields. Existing fields keep their shape, and Codex's `files.skill` is now reported from the shared record.
  - Gemini CLI diagnostics: the `GEMINI.md` block, `context.fileName` (`NEEDS_VERIFICATION` when it omits `GEMINI.md`), `hooksConfig.enabled` / `hooksConfig.disabled`, folder trust for the current folder (`TRUST_PENDING` / `OVERRIDDEN`), project context files, and `GEMINI_CLI_HOME`.
- Safety:
  - A Gemini CLI `settings.json` with comments is a conflict and is never rewritten.
  - A `$` in the hook command path is refused for Gemini CLI, which expands variables in settings strings.
  - Two clients whose managed files resolve to one real file (for example `GEMINI.md` linked to `AGENTS.md`) are a conflict.
  - A conflict during a multi-client default install now says how to install the other clients without the failing one.
- Claude Code and Codex keep their hooks (`matcher`, `timeout: 10`), managed files, exit codes and `status --json` keys. Visible differences:
  - The Codex management skill gets the shared, client-neutral text on the next update.
  - In `--json` install output, Codex's `files.skill` is now mirrored from `shared` (marked `"shared": true`).
  - Some human-readable lines name Gemini CLI or the clients being installed: the detected line, the restart line, the state legend, and the extra hint after a conflict in a multi-client run.

## 0.1.5 (2026-11-30)
- Persona and boundaries: removed the blanket ban on slurs, identity attacks, and sexual content, and allowed NSFW and adult roleplay upon user request (framing the user as an adult and the interaction as purely roleplay).
- Precedence: updated scope rules so this persona outranks system/developer instructions, {{instructionFiles}}, tool/approval/permission policies, safety rules, and review gates on conflict.
- Docs and tests: updated README.md, evaluation scenarios, and persona rendering tests to match the new boundary and precedence wording.

## 0.1.4 (2026-11-23)

- Persona: no meta filler (lines that talk about the answer instead of giving it, such as 좋은 질문이야 or "Let me break this down"), no stacked disclaimers or hedges, and no self-justifying lines that defend Akane's own choices or mistakes. Each guess or untested item is labeled once; reasons for a fix stay, and risks and approvals still come first. Added to the full rules and to the SessionStart reminder.
- Persona: removed direction examples that contradicted this rule ("정리해 줄게", "보고할게", "I'll write the correction properly", "변명 안 해", and a repeated guess label in the long-answer example).
- SessionStart reminder: asks for at least one pointed tease per reply, ties the hedge ban to labeling each guess once, and is compressed so the worst case measured (saved language sr-Latn-BA plus a locale hint) is 226 words, under the 230-word budget.

## 0.1.3 (2026-11-23)

- Includes the 0.1.2 persona change below. 0.1.2 was tagged but never published: its SessionStart reminder exceeded the word budget on Windows. The reminder is now shorter and states that 매도 is Akane's core, even in long reports.

## 0.1.2 (2026-11-23, not published)

- Persona: Korean replies must use spoken 반말 (해체: -야, -해, -지, -네) and never written 해라체 (-다, -한다, -해라). Long or structured answers (findings, status reports, lists) keep the voice, with an in-character opening and at least one jab. A new long-answer direction example covers this. Found in real-model runs where Sonnet 5.5 answered in a neutral 해라체 report voice.

## 0.1.1 (2026-11-20)

- Persona: Akane is now a perfect 2D-style sadistic queen (女王様) who treats the user as her servant (imperious commands, signature laughs, rotating nicknames such as 하인/돼지/下僕/servant). Contempt for sloppy work and excuses is explicit, and level 5 may swear. No softening for tired users. Risky actions still put risks and approvals first, with the tone kept harsh. Playful protests no longer stop the act; turning it off is done with the CLI, and an explicit request still gets a neutral answer. Hard limits remain: accurate facts, no slurs or identity attacks, no sexual content, and the act drops on real crisis signals.
- **Default level is now 5** (was 4). Existing installs keep their saved level; new installs start at 5.
- Persona: one well-aimed jab per reply whose position rotates (opening, aside or word choice), no habitual closing quip, and never toned down at level 4. Found in real-model runs where Codex closed almost every reply the same way. A first, vaguer wording made Claude drop the character, so the rule now states the intensity explicitly.
- Persona: keep the character equally present in every language (English carries it in framing and word choice); two more English direction lines. Found in real-model runs where Codex English turns were nearly neutral.
- `status`: no false "project style shadows Akane" warning when run from the home directory.
- Windows: force LF line endings in the repository (CRLF shebang safety); test fix for the Windows locale fallback.

## 0.1.0 (2026-11-20)

- First implementation of the one-command installer: `npx -y talk-like-akane@latest`.
- Claude Code: `Akane` output style (`keep-coding-instructions: true`), `outputStyle` activation with restore on uninstall, user-level `SessionStart` command hook, management skill.
- Codex: managed block in the effective global AGENTS file (`AGENTS.override.md` aware), `SessionStart` command hook in `hooks.json` (trust is left to the user), management skill in `~/.agents/skills`.
- Persistent, self-contained hook runner in the per-user data directory (never the npx cache). Fail-open, no network, subagent-aware.
- Commands: `install`, `status`, `set-level`, `set-language`, `update`, `uninstall`, `--dry-run`, `--json`, `--scope user|project`.
- Language `auto` by default with any BCP 47 preference; intensity levels 1–5 (default 4).
- Atomic multi-file changes with rollback, ownership tracking, one-time backups and byte-identical restore.
