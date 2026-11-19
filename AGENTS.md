# Repository Guide & Engineering Standards (`AGENTS.md`)

---

## 1. Dual-Remote & Commit Workflow

This workspace maintains two Git remotes:

| Remote | Repository | Visibility | Purpose |
| :--- | :--- | :--- | :--- |
| `origin` | `git@github.com:kreivesler/uneven.git` | Private | Full source of truth (includes `.snapcraftignore`, `AGENTS.md`, `scripts/sync-org.sh`) |
| `org` | `git@github.com:kreivetech/uneven-agent.git` | Public | Open-source distribution & free GitHub Actions CI/Release runners |

### Excluded Paths on `org` (Public Mirror)

When syncing commits to `org`, private packaging and repo-sync files are excluded:
- `.snapcraftignore`
- `AGENTS.md`
- `scripts/sync-org.sh`

`.github/workflows/release.yml` **is included** on `org` so release tags (`v*`) run on free public GitHub Actions runners (using `RELEASES_REPO_TOKEN` secret to publish artifacts to `kreivesler/uneven-releases`).

### Standard Commit & Dual-Push Steps

1. **Commit normally on `origin` (`main`):**
   ```bash
   git add <files>
   git commit -m "feat(...): ..."
   git push origin main
   ```

2. **Sync `main` (and optional release tag) to `org`:**
   ```bash
   ./scripts/sync-org.sh
   # Or with a release tag:
   ./scripts/sync-org.sh --tag v2.4.0
   ```

   `scripts/sync-org.sh` creates a temporary worktree from `HEAD`, removes the excluded files (`.snapcraftignore`, `AGENTS.md`, `scripts/sync-org.sh`), creates a clean tree commit on top of `org/main` (preserving `org`'s public history without leaking excluded files), and pushes to `org main` (plus the tag if `--tag` is passed).

---

## 2. Engineering & Code Quality Standards

Adapted from the Think Engine laws (`crates/uneven-core/src/infrastructure/security/laws.rs`):

- **Language Sovereignty**: All source code, identifiers, comments, docstrings, file paths, and commit messages MUST be written strictly in **English**. User-facing chat/explanations match the user's language.
- **Zero-Guessing & Anti-Drift**: Never assume or fabricate signatures, imports, or file contents—read the target files first. Implement strictly what was requested with minimal surgical edits, preserving unrelated code intact.
- **Modular & Well-Documented**:
  - Keep functions small, single-purpose, and shallowly nested (cyclomatic complexity `<= 10`).
  - Follow DRY: extract shared helpers instead of duplicating logic.
  - Document public functions, structs, and non-obvious invariants concisely.
  - **No unnecessary `if`s**: Avoid redundant conditionals, speculative defensive checks, or over-engineered abstractions unless required by invariants or business rules.
- **Reliability & Security**:
  - Avoid unchecked `unwrap()`, `expect()`, or `panic!()` in production paths.
  - Validate external inputs, never hardcode credentials/tokens, enforce explicit timeouts on network/DB calls, and avoid blocking I/O inside async runtimes.
- **Host Safety**: Avoid triggering redundant parallel compiler/test runs (`cargo check`, `cargo build`, etc.) when another build is active.

---

## 3. Error Handling, Logging & Sanitization

System and error details surfaced to users via logs or UI MUST be sanitized:

1. **Consult `ERROR_CODES.md`**: Always check `ERROR_CODES.md` for the canonical `[UE-XXXXXXXX]` error code (`01` Core, `02` Config/Security, `03` Infrastructure, `04` Knowledge Base, `05` AI & LLM, `06` Automation, `07` Pentester). Add new entries there if introducing a new error code.
2. **Use the internal sanitizer**: Route user-facing error/system log messages through `sanitize_error_msg` (and `handle_error`) in `crates/uneven-cli/src/errors/mod.rs`.
3. **Zero internal leakage**: Never expose raw stack traces, internal filesystem paths, database schemas, or provider diagnostics to end-users—present only the sanitized message paired with its `[UE-XXXXXXXX]` code.

---

## 4. UI & Output Discipline

- **No generic emojis**: Do NOT use generic or decorative emojis in UI components, CLI output, logs, or code.
- **No redundant or self-explanatory UI**: Keep UI labels, pills, status indicators, and layouts concise and purposeful. Do not add filler descriptions, duplicate text, or obvious explanations for self-explanatory elements.

---

## 5. Snapcraft Classic Confinement Standards

To pass Canonical Store review for `confinement: classic` snaps (`uneven-ide`, `uneven`):

1. **Public `snap/snapcraft.yaml` visibility**: Keep `snap/snapcraft.yaml` synced to `org` (`kreivetech/uneven-agent`) without hardcoded local paths so `@reviewers` can inspect it (`snap/local/` remains excluded).
2. **Self-contained runtime dependencies (`stage-packages`)**: Every `-dev` library in `build-packages` used by a dynamically linked binary must have its non-`-dev` runtime equivalent declared in `stage-packages`.
3. **ELF `patchelf` isolation**: Patch every ELF binary in `override-build` with `patchelf` (`--set-interpreter` and `--set-rpath`) pointing strictly to the base snap (`/snap/<base>/current/...`) and `$SNAP` (`$ORIGIN/../...`) so host libraries/libc are never loaded.
4. **Snapcraft linter verification**: Run the Snapcraft linter during snap builds and resolve any missing-library, `RPATH`, or interpreter warnings before uploading to the Snap Store.
5. **Store approval workflow**: Classic confinement must be approved per snap via `forum.snapcraft.io` (`store-requests` -> `classic-confinement`) using the official request template after an initial `classic` revision is uploaded.
