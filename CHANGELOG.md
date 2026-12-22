# Changelog

All notable changes to Uneven Agent are documented in this file.

## [v2.9.0] - 2026-12-22 (`uneven-ui` `v0.5.0`)

### Added
- **Multi-Language Syntax Highlighting (`uneven-ui`)**: Integrated `syntect` and `two-face` grammars with `CatppuccinMocha` default, community theme selection (including Dracula, Nord, Gruvbox, OneHalf, Monokai, and light palettes), dynamic editor background/gutter/caret sync, and custom `~/.uneven/config/theme.tmTheme` editing.
- **Modular Config & Appearance Settings (`uneven-ui`)**: Split `SettingsPage` into `pages/settings/` with left sidebar tabs (`Appearance`, `Providers`, `Database`, `Quota & Plan`, `LSP`), `Black` / `White` UI theme switching, and editor font family, size (`14px`-`18px`), and weight (`400`-`800`) selectors persisted in `~/.uneven/config/appearance.json`.
- **Safe Inference Cancellation (`uneven-ui`)**: Replaced the disabled `Processing` button with an active red `Stop` button backed by `InferenceCancelHandle` (`tokio::sync::watch`) and `AbortHandle` to cleanly abort active `Ask`, `Shell`, `Think`, and `Multi-Agent` tasks.
- **Code Block Copy (`uneven-ui`)**: Added a `Copy` button on chat code and CLI command blocks in `MarkdownView`.
- **Repository Map (`SUMMARY.md`)**: Added `SUMMARY.md`, updated `ERROR_CODES.md` paths, and moved `benchmark-reports` under `docs/`.

### Changed
- **Dedicated Terminal & Command Threads (`uneven-core`, `uneven-ui`)**: Isolated IDE terminal tabs and agent `RunCmd` execution on dedicated OS threads with login shell loading and user approval prompts.
- **LSP Resource Caps & Ask Neutrality (`uneven-core`, `uneven-ui`)**: Capped LSP to 1 thread and 512MB, disabled `checkOnSave`, shut down LSP cleanly on project switch, and neutralized `Ask` language instructions.

### Fixed
- **Active Telemetry Ping (`uneven-core`)**: Added `User-Agent` header and 10s timeout on active telemetry pings for macOS and Windows.
- **Workspace Clippy Hygiene (`uneven-core`, `uneven-ui`)**: Resolved remaining Clippy lints across voice I/O, STT engine, file editor, and file tree components.

## [v2.8.2] - 2026-12-18 (`uneven-ui` `v0.4.2`)

### Fixed
- **Shell Classifier & Context Routing (`uneven-core`, `uneven-ui`)**: Removed `files_map` from `classify_with_brain` and capped classifier history to the last 4 turns to prevent token bloat and multi-minute stalls.
- **General Chat Routing (`laws.rs`, `uneven-ui`)**: Updated `CONTEXT_SHELL` and IDE `PromptInput` fallback so general chat and `Unknown` / `None` intents route to `Ask` instead of triggering the full `Think` pipeline.
- **Ask Directive Loop Cap (`uneven-core`)**: Added `MAX_ASK_DIRECTIVE_TURNS = 4` in `execute_ask_with_options` to prevent unbounded directive loops.
- **IDE Styles (`uneven-ui`)**: Included updated compiled `tailwind.css` utility styles for the new Explorer and Help views.

## [v2.8.1] - 2026-12-17 (`uneven-ui` `v0.4.1`)

### Added
- **Help Guide Page (`uneven-ui`)**: Added `HelpPage` (`/help`) linked from the top navbar with architecture principles, workspace workflows, keyboard shortcuts reference, and Kreive Tech support links (`kreive.com.br` and `github.com/kreivetech/uneven-agent`).
- **Explorer File/Folder Management (`uneven-ui`)**: Added Iconify file/folder creation buttons in the Explorer header, per-folder new file actions, safe delete with `.uneven/obsolete/` backup + `.uneven/snapshots/` capture, and `Ctrl+Z` / Undo restore.
- **Editor Undo/Redo & Pre-Save Snapshots (`uneven-ui`)**: Added `Ctrl+Z` undo, `Ctrl+Shift+Z` / `Ctrl+Y` redo, and automatic `SnapshotManager` capture on `Ctrl+S` save.

### Fixed
- **Buffered IDE Inputs (`uneven-ui`)**: Replaced controlled `value` bindings with `initial_value` + `BufferedInput` capture buffers across prompt, Git, terminal, SQL inspector, Explorer, and Settings inputs to prevent keystroke loss during fast typing.

## [v2.8.0] - 2026-12-17 (`uneven-ui` `v0.4.0`)

### Added
- **VoiceEngine (`uneven-core`)**: Added modular `VoiceEngine` with Silero VAD + Whisper Base INT8 local STT, Edge TTS streaming synthesis, and automatic voice model provisioning.
- **Interactive CLI `/voice` Mode**: Added `/voice` toggle command, continuous hands-free voice loop, `Ask` progress spinner, `User`/`Snatchy` chat labels, and prioritized `/` slash command input.
- **IDE Voice Mode (`uneven-ui`)**: Added toggleable Voice Mode button next to `Send` with `sound-wave` / `sound-wave-off` icons and continuous `Ask` voice loop.
- **Multi-platform Audio I/O**: Added USB and headset microphone auto-detection (`pactl` on Linux, `ffmpeg` on macOS/Windows) and OS audio playback fallbacks (`afplay` on macOS, PowerShell `MediaPlayer` on Windows).
- **Embedded Skills**: Updated embedded agent skills and added `data-security-and-privacy` skill.

### Changed
- **AI-Driven Approval Routing**: Removed keyword-based `is_approval_intent` parsing across core, CLI, and IDE so the AI decides approval and intent routing directly.
- **Edge TTS Configuration**: Set default Edge TTS speech rate to `1.15x` and increased single-request character limit up to 3000 characters.

### Fixed
- **IDE Editor (`uneven-ui`)**: Preserved caret position and scroll offset during edits, fixed virtualization for files over 1400 lines, added `Tab` indentation support, and debounced LSP updates.
- **Settings & Credentials (`uneven-ui`)**: Loaded global `.env` credentials in `SettingsPage`, scoped key validation to provider and database keys, and sanitized error messages with canonical `[UE-02000001]` / `[UE-03000001]` codes.
- **CLI Voice Runtime**: Fixed voice mode input deadlock, initialized `rustls` `CryptoProvider`, and simplified `Ask` routing.

## [v2.7.6] — December 2026 (`uneven-ui` `v0.3.6`)

### Changed
- **Cloud Request Timeout (`providers.rs`)**: Increased the `llmcraft` HTTP timeout from 60s to 300s (5 minutes) per turn across `shell`, `ask`, `think` stages, subagents, pods, and image generation.
- **IDE Runtime Thread Cap (`uneven-ui`)**: Set `TOKIO_WORKER_THREADS=2` on startup in `crates/uneven-ui/src/main.rs` so background IDE/LSP async tasks stay responsive alongside the editor.
- **Background-Preserving `[EXEC_CMD]` Output (`.uneven/cmd_output.txt`)**: Redirected `run_approved_command` output to `.uneven/cmd_output.txt` (overwritten per command) and preserved running child processes past the 60s wait window, reporting the active `PID` and log path.

### Fixed
- **Spurious Project Sessions (`history_manager.rs`)**: Filtered internal cache/config JSON files (`config`, `files-map-groups`, `file-list-cache`, `index-state`, `multi_agent_tasks_interactive`, `.pods`, `.patch`) out of `list_project_sessions` and validated session files with `load_session::<BrainTurn>`, preventing phantom chats when opening a project.

## [v2.7.5] — December 2026 (`uneven-ui` `v0.3.5`)

### Security
- **API Key & Raw URL Redaction (`error_sanitizer`)**: Added `redact_secrets` at the entry of `sanitize_error_msg` to mask query-string credentials (`?key=`, `api_key=`, `token=`, `access_token=`, `secret=`, `auth=`), `Bearer` tokens, and provider key prefixes (`AIza`, `sk-`, `xai-`, `AQ.`), and blocked raw `reqwest` URL errors (`error sending request for url` / `http(s)://`) from leaking through network passthrough messages.
- **UI Download Error Sanitization (`uneven-ui`)**: Routed local GGUF download errors in `prompt_input.rs` through `sanitize_error_msg`.

## [v2.7.4] — December 2026 (`uneven-ui` `v0.3.4`)

### Changed
- **Offloaded Local Inference & UI Responsiveness (`uneven-core` & `uneven-ui`)**: Moved `init`, `embed`, `batch_embed`, `infer`, `infer_with_params`, `infer_with_params_streaming`, and UI prompt/agent pipelines onto `tokio::spawn` worker threads, preventing `block_in_place` from stalling the Dioxus/GTK UI event loop; initialized `init_llm` before context/classifier work so dynamic thread caps apply from the first turn.
- **Unified Shell Routing & Removed Legacy `ContextAssembler`**: Removed the redundant `ContextAssembler` from `uneven-core` and `uneven-cli`, enabled `shell_classifier` with `files_map` for both local and cloud providers, and updated `ask`, `think`, `patch_engine`, and `multi_agents` to use `get_project_files_map`.
- **Local Engine Upgrade (`infercraft` `0.3.2`)**: Upgraded to `infercraft` `0.3.2` with direct quantized `wgpu` matmul (`Q4_0`/`Q8_0`/`Q4_K`), per-inference layer caching with inactive-layer eviction under low RAM, reusable `ScratchBuffers`, batched shared-input projections, and adaptive prefill chunking.
- **Release Pipeline & Packaging**: Increased GitHub Actions artifact `retention-days` to `3` in `.github/workflows/release.yml`, enforced `Uneven IDE` naming across Linux `.deb` (`.desktop` + `StartupWMClass`) and macOS `.app`/`.dmg` bundles, and streamlined `crates/uneven-ui/README.md`.

## [v2.7.3] — December 2026

### Added
- **GLM-4 9B Local Model & Benchmark Log**: Added `glm-4-9b-q4` (`GLM-4-9B-0414-Q4_K_M`) to the local catalog, CLI `/models`, and IDE selector, and added [local_inference_benchmark.md](crates/uneven-core/examples/local_inference_benchmark.md) alongside `run_smollm_prompt.rs`.
- **Hardware-Accelerated iGPU Support (`infercraft` `0.3.1` `igpu`/`wgpu`)**: Enabled the `igpu` (`wgpu`) feature on `infercraft`, allowing integrated GPUs (Vulkan / DX12 / Metal) to accelerate prefill alongside CPU decode.

### Changed
- **Local Inference Engine Upgrade (`infercraft` `0.3.1`)**: Migrated `uneven-core` (`inference/mod.rs`, `llm/mod.rs`, `providers.rs`) and examples to `InferCraft` sessions with native `ChatTurn` history, automatic chat template detection, `strip_thinking`, and `max_tokens: None` / `max_context: None` (auto-sizing to each model's GGUF `context_length`), removing manual `apply_template` and `format_local_prompt_with_history` wrappers.
- **Streamlined Visual Model Lists & Catalog Cleanup**: Removed `smollm2-135m-q4` and `smollm2-1.7b-q8` from the catalog; aligned CLI `/models` and IDE selectors to show 5 local models ordered from strongest to lightest (`glm-4-9b-q4` down to `qwen-2.5-0.5b-q4`) and cloud models ordered from highest capability to lightest per family while keeping the full internal catalog downloadable by name.
- **Scoped Local Model Unload & Interrupt Lifecycle**: Wired `interrupt_inference()` and `unload_local_model()` to CLI `Ctrl+C` handlers (`interactive`, `start`, `watch`, `autofix`) and IDE conversation deletion (`Sidebar`) and shutdown (`main`, `Navbar`), keeping local models loaded when switching conversations or projects.

### Fixed
- **Unified Local Models Directory & Broken HuggingFace URLs**: Configured `infercraft::set_models_dir(global_models_dir())` so downloads and model loading share `~/.local/share/.uneven/models/`, and fixed `401` download URLs for `gemma-3-1b-q8`, `phi-4-mini-q4`, and `deepseek-r1-8b-q4` (plus Gemma 3 `RmsNorm` and `wgpu` buffer limit fixes in `infercraft` `0.3.1`).
- **CLI & Shell Prompt/History Routing**: Forwarded session history turns to `think` in CLI and preserved full user prompts in shell `think`/`ask` routing.

## [v2.7.2] — December 2026

### Added
- **xAI Grok & Dedicated Image Model Routing (`llmcraft` `0.4.0`)**: Upgraded `llmcraft` to `0.4.0`, added `Provider::Xai` and `IMAGE_MODEL_CATALOG`, added the CLI `/image` command and IDE **Config** image model selector, and introduced direct `ShellAction::Img` routing across `uneven-core`, `uneven-cli`, and `uneven-ui` so image generation invokes `MediaService` directly without entering `think`.
- **Clickable Markdown & `file://` Links in Chat (`uneven-ui`)**: Added `InlineSpan::Link` parsing in `uneven-core` and clickable link rendering in `MarkdownView` so external `http(s)://` URLs open in the browser and `file://` media/file links open directly in `FileEditor` tabs.
- **Modular Media Subagent & IDE Media Viewer (`uneven-ui` `v0.3.2`)**: Added `MediaService` in `uneven-core`, `[ANALYZE_MEDIA]` / `[GENERATE_IMAGE]` directives in `DIRECTIVES_PROTOCOL`, `ContextAssembler` attachment bridging, `llmcraft` `0.3.0` capability checks, and native image/audio preview tabs inside `FileEditor`.
- **AI Message Copy Button (`MessageBubble`)**: Added a `Copy` action below every assistant response in the IDE chat to copy the Markdown reply to the clipboard.

### Changed
- **Shell `Ask` / `Think` Separation & Subprocess Filtering**: Separated `ShellAction::Ask` from `think` execution, hid intermediate subprocesses from the main chat stream, and looped `think` synthesis directives cleanly.
- **Per-Session Global Pods & Auto-Cleanup**: Moved Pod storage from `<project>/.uneven/pods.json` into the global session cache (`~/.uneven/cache/<project_hash>/<session_id>.pods.json`), removed automatic default pod creation, and deleted completed pod state and temporary turn histories automatically once the handoff is delivered.
- **Default Model & Copy Polish**: Set `gemini-4-carbon` as the default model across `uneven-core`, `uneven-cli`, and `uneven-ui`; removed the deprecated `/skills` slash command and `config.skills`; hid `uneven init` from `README.md` Quick Start; refined the IDE update button with a subtle emerald border and pulsing indicator; and standardized CLI/docs copy around `Coding agent`.

### Fixed
- **UTF-8 Safe Truncation in `context_compactor`**: Replaced unsafe byte-slice indexing with `floor_char_boundary` in `context_compactor.rs` to prevent panics when truncating multi-byte UTF-8 strings.
- **Static Security Scan Precision & Grouping**: Tightened `SecretsStrategy` high-entropy detection to contiguous quoted literals (excluding code expressions, Tailwind/CSS strings, and public URLs), refined `RE_SQLI` in `VulnerabilityStrategy` to target interpolated/concatenated queries rather than parameterized calls, added `line_number_at` tracking to `NetworkStrategy`, `ObfuscationStrategy`, and `VulnerabilityStrategy`, excluded RFC 5737 documentation and public DNS IPs, raised `LLMSecurityReviewer` batch capacity to 200 findings, excluded `false_positive` items from risk/severity counts, capped chat summaries per category, and grouped `vulnerability:*` findings under `Vulnerabilities`.
- **Unified Error Sanitization (`uneven-core` & `uneven-ui`)**: Moved `sanitize_error_msg` into `uneven-core`, wired it into IDE chat/update error flows, fixed JSON offset detection when `[UE-XXXXXXXX]` follows a prefix, and condensed `429` / `RESOURCE_EXHAUSTED` quota payloads into concise messages with `retryDelay`.

## [v2.7.1] — December 2026

### Changed
- **Cloud Model Catalog & Routing (`uneven-ui` `v0.3.1`)**: Updated the cloud model catalog, default fallbacks, output token limits, and CLI `/models` + `init` selections to Gemini 4 (`gemini-4-carbon`, `gemini-4-neon`, `gemini-4-hydrogen`) and `gemini-3.8-flash` / `gemini-3.6-flash` (replacing the deprecated `gemini-2.5-flash` default), Claude 5.5 / Fable 5.2 (`claude-fable-5-2`, `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`), OpenAI GPT-6 (`gpt-6.2-astra`, `gpt-6.2-sol`, `gpt-6.1-terra`, `gpt-6-luna`), and DeepSeek V4.1 Flash (`deepseek-flash`).

### Fixed
- **IDE Self-Update Execution & Restart (`Navbar` / `UpdateService`)**: Executed IDE update downloads on a dedicated background thread (`uneven-ide-updater`), added visible download spinner and error/status feedback directly in the `Navbar`, added OS installer fallback extensions (`.deb`, `.dmg`, `.msi`), and exited the running instance (`std::process::exit(0)`) after launching the replacement binary or installer.

## [v2.7.0] — December 2026

### Added
- **Integrated Git & GitHub Panel (`uneven-ui` `v0.3.0`)**: Added `GitService` in `uneven-core` (repository snapshots, branch management, staging, commits, and remote operations) and the `GitPanel` side drawer in `uneven-ui` with commit tree browsing, commit detail views, and unified diff/patch tabs.
- **Language-Agnostic LSP Hover Documentation**: Added a generic stdio JSON-RPC LSP client in `uneven-core` backed by `~/.uneven/config/lsp.json` (with defaults for Rust, TypeScript/JavaScript, Python, Go, C/C++, HTML, CSS, and JSON), editable directly from IDE **Config**. Includes instant per-word hover and selection triggers, a scrollable Markdown popover with a 5-second cursor grace window, project-selection warmup, and a footer indexing spinner (`<lang> indexing`).
- **Dotfiles & Protected `.env` Handling in Explorer**: Exposed dotfiles and build directories in `FileTree` while disabling `Attach` for `.env*` files.

### Changed
- **Virtualized Multi-Tab Code Editor**: Decoupled `EditorState` and mounted per-tab `EditorTabPane` instances with windowed line rendering for smoother editing on large files.
- **LSP Resource & Queue Discipline**: Capped LSP child processes to 2 CPU threads/cores with lowered scheduling priority (`configure_lsp_resource_limits`) and serialized initialization/indexing via a FIFO queue (`LSP_INIT_QUEUE`).
- **Documentation & Repository Sync**: Updated root and IDE `README.md` files to reflect the assisted (non-autonomous) positioning, added CLI (`~/.local/share/.uneven/`) and IDE (`uneven.dev/ide` `.deb`/`.dmg`/`.msi`) installation guides, and configured dual `pushurl` on `origin` to push commits and tags to both private and public repositories.

### Fixed
- **Malware Scan & Static Pentest Deduplication and AI Reports**: Captured real line numbers and matched snippets in `malware_scanner` so `MalwareStrategy` findings reach `LLMSecurityReviewer`; deduplicated overlapping cross-strategy findings on `(file, line)` before LLM review; added AI-proposed fixes (`FIX:`) to batch review parsing; and updated `scan` and `pentest` chat summaries and Markdown/HTML reports to filter false positives and display AI verdicts, notes, and fixes.
- **UI Error Codes & Telemetry**: Surfaced canonical `[UE-02000001]` / `[UE-03000001]` error codes in `Edit lsp.json` and file save flows, sanitized LSP initialization logs, scoped CLI active telemetry pings to interactive UI, and polished navbar, sidebar, status bar, and terminal tab titles.

## [v2.6.0] — November 2026

- **Global System Skills & On-Demand `[USE_SKILL]` Bundles** — Embedded the 12 default system skills into `uneven-core` and synced them idempotently on CLI and IDE (`uneven-ui` `v0.2.6`) startup to `~/.uneven/config/skills/`; removed hardcoded `explain`/`docs` skills and workspace `.agents/skills`/`.uneven/skills` prompt dumping in `laws.rs` (retaining `zeroday` as built-in); and exposed the compact skill index through `with_directives_protocol` so `[USE_SKILL: skill_name]` loads `SKILL.md` plus auxiliary reference files on demand with `catfive` and canonical path validation.
- **Direct `ShellAction::Ask` Routing** — Removed the forced `Ask` to `Think` rewrite in `shell_classifier` and `uneven-cli`, and separated `ShellAction::Ask` from `run_think_pipeline` in `uneven-ui` so `ask` intents route directly to `ask_service`.
- **Fixed-Viewport BI Reporting & Multi-Currency Dashboards** — Added multi-chart layouts, multi-series support, adaptive chart sizing, 100vh fixed-viewport canvas with 5-KPI strip and 3-chart pagination, anchored chart mount boxes to prevent bottom clipping, multi-currency formatting, and aligned dashboard prompts.

## [v2.5.1] — November 2026

- **IDE Active Telemetry Ping (`uneven-ui` v0.2.5)** — Added startup `send_telemetry_ping()` alongside the update check in `uneven-ui` so active IDE installations report to edge telemetry.
- **UI Output Cleanup** — Replaced generic emojis in `prompt_input` command execution, patch reports, multi-agent updates, and toolbar pills with clean `[OK]` / `[FAIL]` / `[BLOCKED]` indicators.

## [v2.5.0] — November 2026

- **Structured Context Separation (`contextcraft` 0.2.0)** — Upgraded `contextcraft` to `0.2.0` and introduced `prepare_structured_prompt` in `history_manager`, delivering `laws` and `files_map` via the provider `system` channel across `think`, `ask`, `shell`, `chat`, and `analyze` while keeping conversation history free of delimiter tags.
- **Universal Directive Execution & Mid-Stage `[EXEC_CMD]` Approval (`think` & `ask`)** — Updated `DIRECTIVES_PROTOCOL` and expanded `absorb_stage_directives` to resolve `[NEED_FILE]`, `[NEED_DIR]`, `[USE_SKILL]`, `[WEB_SEARCH]`, `[WEB_URL]`, `[CREATE_POD]`, and `[EXEC_CMD]` across every `think` stage (including Rubber Duck stages) as well as an unbounded tool loop in `ask`; added interactive terminal approval in CLI `think` and a scrollable read-only command approval box (`OK` / `Cancel`) in `uneven-ui` (`v0.2.4`).
- **SQL-Only BI `analyze` & Think Discipline Laws** — Upgraded `CONTEXT_ANALYZE` for SQL-only multi-dataset queries (` ```sql:<dataset> `) and structured ` ```dashboard ` YAML without prose explanations, and aligned `CONTEXT_THINK_DRAFT` / `CONTEXT_THINK_SYNTHESIS` with clean control flow, error sanitization, and emoji-free UI/CLI discipline.
- **Snapcraft Classic Packaging** — Published a clean `snap/snapcraft.yaml` (`uneven-ide` `0.2.4`) with runtime `stage-packages` and `patchelf` RPATH/interpreter isolation.

## [v2.4.0] — November 2026

- **Non-Blocking Security Scans & Batch LLM Review (`scan` / `pentest` / `zeroday`)** — Offloaded static analysis, supply-chain audits, `npm audit`, file counting, and report/SBOM generation off the Dioxus UI thread (`tokio::spawn` + `tokio::task::spawn_blocking`), resolved target paths against `project_root`, and batched `LLMSecurityReviewer` into a single Markdown review request with a ±5 line context window and dynamic model token/context limits.
- **Minimalist Think & Subagent HUD (`uneven-ui` v0.2.3)** — Redesigned `ThinkStepper` and `StatusBar` into compact, left-aligned 1-word phase pills (`Context`, `Drafting`, `Reasoning`, `Auditing`, `Verifying`, `Simulating`, `Synthesizing`) with a separate inline subagent badge (`Prime`, `Worker X/Y`, `Review X`).
- **Unified `AgentDirective` & `contextcraft` Reasoning Pipeline** — Added `domain::directives` (`AgentDirective`, `DIRECTIVES_PROTOCOL`, `parse_directives`, `strip_directives`, `resolve_builtin_skill`) with `catfive` validation; converted `think` to an internal `Vec<BrainTurn>` loop using `ContextOptimizer` (`BlockStrategy::UpdateInPlace` for `LAW` and `MAP`); enabled `optimize_context` in `shell`; and added `laws::get_context_in_root` decoupling workspace skills from the shell intent classifier.
- **2-Level Grouped `FilesMapIndex` & `[NEED_DIR]` Expansion** — Replaced flat full-repo file lists with a cached 2-level directory group index (`[id] prefix (N files)`) preserving `.gitignore` and `.env*` visibility, paginated `[NEED_DIR: id | page]` expansion, and surgical per-group refresh after `patchcraft` mutations.
- **Core Cleanup** — Removed the unused `ragcraft` dependency and legacy `chunker` / `retrieval` modules.

## [v2.3.1] — November 2026

- **Desktop App Store & Launcher Branding** — Standardized native desktop packaging for Ubuntu App Center, GNOME Software, and desktop launchers: the app now displays cleanly as **Uneven IDE** (previously defaulted to `UnevenUi`).
- **Multi-Tab Integrated Terminal in Uneven IDE** — Added full multi-tab terminal management to `uneven-ui`:
  - Open new concurrent terminal sessions with `+`.
  - Active tab tracking and effortless tab switching.
  - Per-tab kill/close (`✕`) buttons to terminate background tasks independently.
- **Full-Screen Terminal Expansion (`⤢` / `⤡`)** — Integrated expand/collapse toggle allowing the terminal to occupy 100% of the cockpit height for in-depth trace inspection, build logs, and multi-process monitoring.
- **CLI IDE Launchers (`une .` & `uneven .`)** — Introduced instant terminal invocation to launch Uneven IDE directly into the current directory (`une .` / `uneven .`) or specified target directory (`une <path>`), with home directory (`~`) protection preventing accidental root workspace bindings.
- **Desktop IDE Version Bump (`v0.2.0`)** — Bumped `uneven-ui` to `0.2.0` across manifests, desktop status bars, terminal banners, and documentation.

## [v2.3.0] — November 2026

- **Integrated Multiplatform Terminal in Desktop IDE** — Native project terminal with active process execution, clean ANSI color handling, quick tab termination (`✕`), and keyboard shortcuts: `Ctrl+C` interrupt for long-running processes, `Ctrl+Shift+C`/`Ctrl+Shift+V` clipboard management, and click-to-focus output.
- **Rubber Duck Reasoning Stages** — Integrated dual intermediate reflection stages into the `think` pipeline:
  - *Draft Decomposition* (`think_duck_draft`): Unpacks hidden assumptions, mechanics, and fragility prior to the 18-point Critic Audit.
  - *Pre-Flight Execution Simulation* (`think_duck_simulation`): Performs an end-to-end dry-run mental execution trace verifying imports, types, and reconciliation before final synthesis.
- **Modernized Resource Guardian** — Comprehensive hardware monitoring in `uneven-core` with per-core CPU load calculation, dynamic memory thresholds, and integrated GPU (iGPU) UMA shared memory pressure tracking.
- **Hardware-Calibrated Local Inference** — Zero-copy memory mapping (`mmap`) and layer-by-layer weight streaming enabled by default for local GGUF models, optimizing execution across integrated GPUs and constrained RAM environments.
- **Autonomous Context Compaction & Sliding-Window Quota Telemetry** — Autonomous multi-turn conversation condensation and real-time rolling quota tracking (5-hour, 7-day, and 30-day limits) without local filesystem leakage.
- **Visual Desktop Cockpit (`uneven-ui`)** — Modernized Dioxus 0.7 desktop IDE with multi-tab file editor, lazy-loaded tree explorer, in-place syntax highlighting, crystal branding icons, and blind SQL dashboard analytics.

## [v2.2.0] — November 2026

- **Adaptive Cognitive Sizing (Cases A–D)** — Automatic output scaling: conceptual Q&A generates pure markdown (Case A); atomic fixes generate immediate patches (Case B); multi-file tasks present architectural blueprints first without token burning (Case C); approved plans dedicate 100% token budget to full diff generation (Case D).
- **Reactive Plan Execution in Interactive Shell** — Approving a proposal with natural language confirmations (*"sim"*, *"aplique"*, *"proceed"*) or `/go` automatically executes the plan, generating concrete patches and applying them to disk without errors.
- **Dynamic Operational Skills** — Reusable engineering standards (`explain`, `docs`, etc.) requested autonomously by the model via `[USE_SKILL: <name>]` without rigid personas or conflicting system prompts.
- **Interactive Monolith Decoupling** — Decoupled the 4,500-line `interactive.rs` into `uneven-core` domain services (`application::model_routing`, `infrastructure::knowledge::context_builder`) and specialized CLI components (`terminal_runner`, `slash_commands`, `tests`).
- **Centralized Resource Guardian** — Centralized hardware checks and memory pressure detection in `resource_guardian.rs` across all command delegators.

## [v2.1.1] — October 2026

- **Uneven Pods Architecture** — Persistent, dedicated clusters for application layers (`Database`, `Backend`, `Frontend`, `DevOps`) executing macro-missions with domain isolation.
- **Reflection & Self-Critique Engine (`think`)** — Deep 3-turn actor-critic audit checking proposals against 18 architectural criteria before modifying files.
- **Single-Run Heavy Command Guard** — Global asynchronous synchronization preventing concurrent heavy compilation/build steps.
- **Catfive Blind Masking & Security Hardening** — Advanced column and data masking for safe database introspection and analysis.

## [v2.0.1] — June 2026

- Keyless Web Search Integration — Added capabilities to query online documentation and encylopedic resources on-demand to answer queries with external context.
- Dynamic Site Structure Caching — Discovers and caches domain resources locally inside the global workspace directory to accelerate subsequent code lookups and references.
- Seamless TTY Stream Rendering — Buffered prompt streaming in the interactive interface to swallow control sequences and improve visual layout during code generation.
- Enhanced Intent Routing Heuristics — Optimized natural language intent routing to classify and forward web-search queries into the workspace assistant loop.

## [v2.0.0] — June 2026

- Configless Workspace Architecture — Redesigned boot flow to run out-of-the-box with zero setup files, automatically optimizing configurations lazily.
- Multi-Agent Task Orchestration — Support for delegating complex tasks to isolated subagents with safe session boundaries and recovery limits.
- Flexible Reasoning Effort — Active support for o1/o3-mini reasoning parameter configurations across OpenAI, Google Gemini, and Anthropic Claude.
- Custom Personas & Skills — Dynamic configurations to configure workspace-level custom rules and personas dynamically appended to AI context instructions.
- Fast Path Cache — Real-time path caching database utilizing file-list-cache to enable instantaneous lookup updates and avoid redundant indexing scans.
- Unified Command Prefix — Standardized all binary entrypoints and commands under the unified uneven executable instead of uneven-ai.
- Remote Shell & Configuration APIs — Interception of slash commands in chat channels and config GET/POST endpoints for external IDE extensions.
- Fast Startup Scanning — walkbuilder scan optimization ignoring compiler artifacts and caching directories to reduce boot LOOKUP times to milliseconds.

## [v1.12.2] — June 2026

- Prompt Optimization & Caching — Optimized context construction to leverage cloud-provider caching, significantly reducing token consumption and accelerating response times during interactive sessions.
- Smart Context Retrieval — Enabled the assistant to automatically locate and load additional files from the project as needed, ensuring it has all necessary context to solve complex tasks.
- Adaptive Session Memory — Automatically scales memory retention based on the capabilities of the selected model, preventing performance bottlenecks in local execution while maximizing depth on large cloud models.
- Streamlined Diagnostic Logs — Cleaned runtime logs and CLI diagnostic messages to ensure a clean, brand-neutral, and distraction-free workspace.
- Workspace Cleanliness — Automatically stores performance logs and reports in a dedicated directory, preventing clutter in the project root.
- Format & Parsing Fixes — Resolved stability issues where special characters in code files could cause parsing errors or layout breaks in the terminal.

## [v1.12.1] — June 2026

- Local Fallback Backups — Implemented a native fallback backup mechanism under .uneven/obsolete to copy files before any askf destructive action (overwrite or delete).
- Flexible Recovery Paths — Preserves the original file extension and relative directory structure with unique timestamp suffixes, enabling simple manual restoration.
- Offline/Gitless Fail-Safe — Direct instructions for users to recover overwritten files manually when Git is not configured or automatic reversion fails.

## [v1.12.0] — June 2026

- Engine Performance Optimization — Redesigned local workspace mapping and retrieval routines, slashing context preparation latency from ~200ms to less than 5ms (making CLI context preparation practically instantaneous).
- Workspace Mapping Speed — Optimized from ~120ms to ~4ms (30x faster).
- Vector Store Search (HNSW/Cosine) — Optimized from ~45ms to &lt; 1ms (45x faster).
- Physical File Reading (RAG) — Optimized from ~15ms to &lt; 0.2ms (75x faster).
- Lock-free Concurrent I/O — Thread-safe index access reducing concurrent I/O blocking from average/variable to zero.
- Stateful Data Analyst — Integrated sliding conversational memory into the Database Analyst, enabling continuous follow-up questions and query refinement in the same session.
- Token Optimization in Analysis — Applied smart context caching to data analysis schemas and rules, cutting token consumption by up to 90% on subsequent queries.
- Dedicated Remote Chat Route — Added a dedicated POST /chat endpoint to the Remote Shell, allowing IDE plugins to interact directly with the conversational assistant in-process.
- Self-Documenting API — Enabled a developer-friendly GET / route on the Remote Shell server that displays active routes, payload specifications, and authorization guidelines.

## [v1.11.0] — June 2026

- Zero-Day Vulnerability Scanning — Implemented advanced file-level scanning to detect custom security vulnerabilities and coding threats natively.
- Context-Aware Efficiency — Consolidated intent classification and file-path routing into a single reasoning step, reducing API queries by 33% and cutting response times in half.
- Immediate Conversational Responses — Enabled instant, single-turn answers for general software questions, bypassing secondary context calls to save time and token usage.
- Smart History Hardening — Implemented in-place system rules and files map injection in local session memory, maximizing cloud prompt caching to save up to 76% on API billing.
- Optimized Local BI Analyst — Fully integrated local database configurations with automatic schema introspection, custom table gating, and read-only query approval constraints.
- System Resource Optimization — Redesigned background worker processes to run with optimized CPU utilization and safety thresholds.
- Visual Interface Redesign — Redesigned CLI welcome headers and diagnostic logs into a clean, modern, and borderless left-aligned terminal layout.
- CLI Command Standardization — Standardized all command parameters, activation utilities, and offline logs under the unified uneven executable.

## [v1.10.6] — May 2026

- Background Process Daemonization — Resolved an initialization issue where the background proactive autofix service failed to start or detach properly under specific packaged distributions.
- Release Metadata Synchronization — Fully aligned internal version references, configuration fallbacks, and edge proxy distribution endpoints to ensure version compliance across all deployment targets.

## [v1.10.5] — May 2026

- Global Execution Pathing — Resolved pathing and subcommand resolution errors (such as background indexing and remote shell sessions) when running global command installations in specific system environments.
- Background Process Resilience — Corrected a silent initialization failure that prevented proactive auto-fixing and directory watchdogs from starting correctly under background execution contexts.
- System Version Standardization — Synchronized internal release tags and build metadata to ensure reliable updater verification and environment checks.

## [v1.10.4] — May 2026

- Context-Aware Dialogue — Restored deep conversational history in the interactive shell, enabling seamless follow-up questions and preventing memory drift.
- Dynamic Workspace Synchronization — Automatic cleanup of deleted files in the directory mapping to keep the agent's context strictly aligned with your local files.
- Clean File Generation Feedback — Replaced raw code stream printouts with elegant interactive loaders during file-writing tasks to preserve terminal readability.

## [v1.10.3] — May 2026

- Exact Streaming Token Metrics — Accurate real-time token tracking and local consumption billing metrics across all AI execution layers.
- Specialized Framework Diagnostics — High-fidelity error parsing and automated coding strategies tailored for modern web application architectures and secure routing constraints.
- Enhanced Smart Contract Heuristics — Specialized diagnostics targeting gas-efficiency optimizations and standard safety rules on decentralized code files.
- Improved Prompt Lifecycle Management — Graceful input loop protection inside the Conversational Shell, guaranteeing stable TTY confirmations during automated file-creation sessions.
- Decoupled Explainer Engine — Optimized performance path for file-level reviews and summaries, slashing query latency and token overhead.

## [v1.10.0] — May 2026

- Bring Your Own Key (BYOK) Pluggability: Seamlessly switch cloud providers (Google Gemini, OpenAI, Anthropic Claude) via standard configurations while retaining complete local ownership and control of API credentials
- Granular Resource Gating: Advanced schema access controls to restrict automated database actions to explicitly whitelisted tables only
- Native Telemetry Isolation: Absolute operational guarantee of zero source code tracking, zero telemetry transmission, and complete offline capability

## [v1.9.1] — May 2026

- Native Delivery Architecture — Optimized distribution pathways with flat resource usage for direct execution.
- Global Edge Intelligence — Real-time licensing and high-speed distribution powered by dedicated edge networks for instantaneous deployment.
- Enterprise Memory Protection: Active memory pruning and strict resource isolation guaranteeing flat RAM consumption under continuous operation
- Cloud Intelligence Stabilization: Optimized multi-modal alignment with Gemini and premium external providers
- Token Economy Engine: Vendor-adaptable orchestration reducing external cloud inference costs by up to 98%
- Business Intelligence & Dashboards: Natural-language data analysis with automated visual dashboard generation

## [v1.2.1] — May 2026

- Context Intelligence: Agent file selection now resolves with significantly higher accuracy
- Reliable response handling: AI suggestions are extracted correctly across all scenarios
- Large project efficiency: Knowledge base now handles codebases with many files more efficiently
- Accurate path resolution: File references in agent responses resolve correctly
- Expanded platform support: Pre-built binaries now cover additional operating systems

## [v1.1.9] — April 2026

- Attacker Attribution: Active pentest probes now silently transmit the origin IP for trace purposes
- Threat Detection: Terminal watcher identifies incoming Uneven probes and alerts the administrator
- License Hardening: Active Pentester mode now requires a Team tier license
- Shell Polish: Improved Portuguese intent classification and fixed false success log notifications

## [v1.1.8] — April 2026

- 3-Layer Privacy Protection: Enhanced data safety suite with Schema Filtering, Semantic SQL Auditing, and Live Result Redaction
- Forensic Audit Logs: Detailed local history of AI actions and system fixes stored in structured Markdown format
- Autonomous Security Pentester: Validated engine for detecting hardcoded secrets, injections, and infrastructure header flaws
- Universal Data Context: Seamlessly index and query .csv and .xlsx files for automated data processing tasks

## [v1.0.8] — April 2026

- Conversational Interface — launch an integrated natural language environment in any language directly on the free tier
- Hardware Optimization — automatic detection of accelerated hardware offloading capabilities with streamlined setup
- Expanded Capabilities — added commands for file explanation, automated documentation generation, and proactive task processing
- Uncapped Custom Inference — direct custom key compatibility providing complete usage flexibility
- Task Isolation — safe background job handling guaranteeing uninterrupted host system operation
- Stable Parallel Inference — robust parallel execution paths ensuring clean response delivery under load
- Configuration Resilience — absolute safeguard mechanisms preventing file modifications during system interruption
- State Preservation — continuous serial coordination protecting local knowledge base consistency

## [v1.0] — April 2026

- Stable public release — production-ready across all core features
- Streaming AI responses — output appears token by token instead of waiting for the full answer
- Human-centric fix approval — alertOnly mode suggests fixes for your review before applying anything
- Dynamic autofix toggle — switch between autonomous and assistant mode mid-session with --autofix
- Faster knowledge base — significantly smaller index files and faster search queries
- SBOM generation (uneven sbom) — export a software bill of materials for your project
- Improved provider support — updated model defaults and correct API endpoints for all external providers

## [v0.11.1] — April 2026

- Hardware Acceleration: Automatic GPU/CUDA offloading (32 layers max) for lightning-fast local inference
- Ethical Guardrails: Built-in defensive system that prevents malware, exploit, and cracking generation
- Advanced Document Intelligence: Native support for PDF, Word (.docx), Excel (.xlsx), and CSV Pro (industrial parsing)
- Strategic AI Recommendations: Preferred path for Local AI and Google Gemini Flash for privacy and cost-efficiency
- System Diagnostics: New `uneven info` command for real-time hardware, VRAM, and version auditing
- Memory Hardening: Silent model auto-unload (10min) and anti-loop safety (5-try ceiling)
- Local Data Analyst: Direct natural language queries over local CSV and Excel files without DB requirements

## [v0.7] — April 2026

- Process Execution Safety — absolute coordination protocols preventing instance interference
- State Resilience — safe snapshot processing safeguarding project indexing during power interruptions
- Ordered Audit Trails — linear event sequencing ensuring flawless history consistency
- Resource-Aware Scanning — optimized hardware utilization preventing system overload during security audits
- Network Deadlines — strict execution timers guarding against hanging requests
- Index Cost Preview — real-time intelligence estimating resource allocation before committing
- Custom Table Gating — granular user control over analyzed database segments
- Spreadsheet Analytics — automated reading of direct Excel document folders
- Humanized CLI Assistance — plain-language instruction strings for all commands

## [v0.4] — April 2026

- Pentester static mode (OWASP Top 10, secrets, CVEs, injections, headers)
- Pentester active mode with SHA-256 signed authorization scope
- Malware scanner: 8 categories, CI-compatible exit code (uneven scan)
- AI data analyst: natural language → SQL → Excel/dashboard (uneven analyze)
- CI/CD headless pipeline with GitHub Actions integration (uneven ci)
- Session state protocol (.uneven/session.json)
- Security report generator: HTML + Markdown output
- License system: free / Pro tiers with machine fingerprinting and offline grace period

## [v0.3] — Early 2026

- Proactive terminal watching & real-time monitoring
- Multi-language stack trace parser
- Retrieval-Augmented Fix (RAF) system
- Surgical code correction engine
- Autonomous file watcher with live re-indexing

## [v0.2] — Early 2026

- Advanced semantic retrieval engine
- Vector store integration with optimized HNSW search
- Deep indexing for projects and databases
- Native connectors for PostgreSQL, MySQL, SQLite, MongoDB
- Automated web documentation scraping

## [v0.1] — Early 2026

- Native core infrastructure stabilization
- High-performance bridge for local inference
- Initial CLI toolkit: uneven init, uneven ask
- Proprietary local brain support
- Multi-provider orchestration: OpenAI, Claude, Gemini, Ollama
