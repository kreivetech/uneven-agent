# Uneven — Repository Context (`AGENTS.md`)

> Generic engineering, Dioxus 0.7, UI/copy, Git/GitHub, Snapcraft classic, and README/Changelog standards are loaded via `.agents/skills/` (`agent-execution-discipline`, `dioxus-app-patterns`, `clean-ui-copy-design`, `clean-code-engineering`, `git-github-workflow`, `snapcraft-classic-packaging`, `readme-and-changelog`).

## 1. Dual-Remote & Commit Workflow

This workspace maintains two Git remotes:

| Remote | Repository | Visibility | Purpose |
| :--- | :--- | :--- | :--- |
| `origin` | `git@github.com:kreivesler/uneven.git` | Private | Full source of truth (includes `.snapcraftignore`, `AGENTS.md`, `.agents/`, `scripts/sync-org.sh`) |
| `org` | `git@github.com:kreivetech/uneven-agent.git` | Public | Open-source distribution & free GitHub Actions CI/Release runners |

### Excluded Paths on `org` (Public Mirror)

When syncing commits to `org` via `./scripts/sync-org.sh` (or `./scripts/sync-org.sh --tag vX.Y.Z`), private packaging and agent-config files are stripped:
- `.snapcraftignore`
- `AGENTS.md` and `crates/uneven-ui/AGENTS.md`
- `.agents/`
- `scripts/sync-org.sh`
- `snap/local`

`.github/workflows/release.yml` **is included** on `org` so release tags (`v*`) run on public GitHub Actions runners (using `RELEASES_REPO_TOKEN` secret to publish artifacts to `kreivesler/uneven-releases`).

## 2. Canonical Error Codes & Sanitization

- **Consult `ERROR_CODES.md`**: Always check `ERROR_CODES.md` for the canonical `[UE-XXXXXXXX]` error code (`01` Core, `02` Config/Security, `03` Infrastructure, `04` Knowledge Base, `05` AI & LLM, `06` Automation, `07` Pentester), and register new codes there.
- **Internal sanitizer**: Route user-facing error/system log messages through `sanitize_error_msg` (and `handle_error`) in `crates/uneven-cli/src/errors/mod.rs`.
