# Uneven — Repository Context (`AGENTS.md`)

## Mandatory Execution Rules

1. **Read the discipline skill first:** Before taking any action, if `agent-execution-discipline` is not already loaded in full in your current context, you MUST read its `SKILL.md` first and follow it strictly.
2. **Read and use applicable skills:** Whenever an applicable skill below is not loaded in full in your current context (including after context compaction), you MUST read its `SKILL.md` before planning, writing code, drafting copy, or running commands: `agent-execution-discipline`, `dioxus-app-patterns`, `clean-ui-copy-design`, `clean-code-engineering`, `data-security-and-privacy`, `git-github-workflow`, `snapcraft-classic-packaging`, `readme-and-changelog`.
3. **Do not add unrequested content:** Never add extra content, sections, files, dependencies, or features that were not explicitly requested by the user without asking for authorization first.
4. **Consult and maintain `SUMMARY.md`:** If `SUMMARY.md` exists at the project root, read it before searching directories; if missing, propose creating `SUMMARY.md` summarizing key paths and keep it updated when reorganizing folders.

## 1. Dual-Remote Push Workflow

This workspace pushes directly to both repositories from `origin` (configured with dual `pushurl`s):

| Remote | Repository | Visibility | Purpose |
| :--- | :--- | :--- | :--- |
| `origin` (fetch/push) | `git@github.com:kreivesler/uneven.git` | Private | Private source mirror |
| `origin` (push) / `org` | `git@github.com:kreivetech/uneven-agent.git` | Public | Open-source distribution & free GitHub Actions CI/Release runners |

A single `git push` on `origin` (for branches or release tags `v*`) pushes the same commit to both repositories. `.github/workflows/release.yml` runs on `org` using `RELEASES_REPO_TOKEN` to publish artifacts to `kreivesler/uneven-releases`.

## 2. Canonical Error Codes & Sanitization

- **Consult `ERROR_CODES.md`**: Always check `ERROR_CODES.md` for the canonical `[UE-XXXXXXXX]` error code (`01` Core, `02` Config/Security, `03` Infrastructure, `04` Knowledge Base, `05` AI & LLM, `06` Automation, `07` Pentester), and register new codes there.
- **Internal sanitizer**: Route user-facing error/system log messages through `sanitize_error_msg` (and `handle_error`) in `crates/uneven-cli/src/errors/mod.rs`.
