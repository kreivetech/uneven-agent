# Uneven — Repository Context (`AGENTS.md`)

> Generic engineering, Dioxus 0.7, UI/copy, Git/GitHub, Snapcraft classic, and README/Changelog standards are loaded via `.agents/skills/` (`agent-execution-discipline`, `dioxus-app-patterns`, `clean-ui-copy-design`, `clean-code-engineering`, `git-github-workflow`, `snapcraft-classic-packaging`, `readme-and-changelog`).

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
