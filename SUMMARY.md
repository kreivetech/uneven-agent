# Repository Summary (`SUMMARY.md`)

Folder-level guide to the **Uneven** Rust workspace and repository root.

## Root Folders

- `crates/` - Workspace crates (`uneven-core`, `uneven-cli`, `uneven-ui`).
- `docs/` - Architecture notes, custom skills guide, visual assets, and `docs/benchmark-reports/` (moved from root `benchmark-reports/`).
- `tests/` - Markdown benchmark evaluation reports.
- `examples/` - Sample scripts and knowledge fixtures.
- `types/` - Embedded TypeScript declaration templates included by `uneven-cli` at compile time.
- `.github/` - GitHub Actions CI/release workflows and repository assistant instructions.
- `snap/` / `scripts/` - Snapcraft classic packaging definitions and build/release helper scripts.

## `crates/uneven-core`

Shared engine library powering both the CLI and Desktop IDE.

- `crates/uneven-core/src/domain/` - Core domain entities, configuration models, error definitions, directives, pods, and `consts/` constants.
- `crates/uneven-core/src/application/` - Orchestration services for Q&A, deep reasoning, intent classification, multi-agent execution, voice sessions, licensing, updates, and token quota tracking.
- `crates/uneven-core/src/infrastructure/` - External adapters and runtime subsystems:
  - `agent/` - Agent lifecycle and execution helpers.
  - `config/` - Global and project configuration loading and persistence.
  - `git/` - Git status, diff, commit, branch, push, and revert operations.
  - `knowledge/` - Codebase indexing, semantic retrieval, web loading, and read-only SQL/data analytics.
  - `llm/` - Hybrid cloud (`llmcraft`) and local GGUF (`infercraft`) inference, history management, and pricing stats.
  - `lsp/` - Stdio Language Server Protocol client and lifecycle management.
  - `notifications/` - System notification dispatchers.
  - `patch/` - Atomic file patch application and `.uneven/obsolete` backups.
  - `pentester/` - Static/active security scanning, taint analysis, and SBOM generation.
  - `reporting/` - HTML dashboard and security report generation.
  - `security/` - Context laws, `shieldcraft` command/SQL guards, data masking, and resource guardian.
  - `session/` - Conversation session storage and state persistence.
  - `snapshots/` - Compressed SHA256 file snapshots in `.uneven/snapshots/` for reversible restores.
  - `translation/` - Prompt translation utilities.
  - `utils/` - Shared path resolution, error sanitization, and system utilities.
  - `voice/` - Silero VAD + Whisper STT, Edge TTS streaming, model downloader, and multi-platform audio I/O.
  - `watcher/` - File system watcher for workspace changes.
- `crates/uneven-core/assets/` - Embedded agent skills (`skills/`) packaged into the binary.
- `crates/uneven-core/examples/` - Live integration tests and local/iGPU inference benchmarks.

## `crates/uneven-cli`

Terminal binary (`uneven`) and interactive REPL.

- `crates/uneven-cli/src/bin/` - Auxiliary CLI binaries.
- `crates/uneven-cli/src/commands/` - Subcommand handlers and the `interactive/` REPL loop with `/voice` mode.
- `crates/uneven-cli/src/errors/` - CLI-facing error formatting and sanitization (`handle_error`).
- `crates/uneven-cli/src/ui/` - Terminal rendering, spinners, prompts, and visual helpers.

## `crates/uneven-ui`

Native Dioxus 0.7 desktop IDE (`uneven-ui`).

- `crates/uneven-ui/src/pages/` - Top-level views (Cockpit, Settings, Help, History).
- `crates/uneven-ui/src/components/` - Workspace UI panels (prompt input, file explorer tree, code editor, sidebar, navbar, Git drawer, terminal, SQL inspector, status bar).
- `crates/uneven-ui/src/routes/` - Dioxus router definitions.
- `crates/uneven-ui/src/utils/` - Buffered input helpers, diff/env utilities, project picker, and window sizing.
- `crates/uneven-ui/assets/` - Compiled Tailwind/Iconify CSS styles and desktop metadata.
- `crates/uneven-ui/icons/` - Application bundle icons across platforms.
