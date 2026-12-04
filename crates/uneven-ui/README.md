# Uneven IDE (`uneven-ui`)

![Version](https://img.shields.io/badge/version-0.2.6-cyan)
![Platform](https://img.shields.io/badge/platform-desktop%20(Linux%20%7C%20macOS%20%7C%20Windows)-blue)
![Framework](https://img.shields.io/badge/framework-Dioxus%200.7-orange)
![License](https://img.shields.io/badge/license-BSL%201.1-green)

The native desktop interface for **Uneven Agent**, an assisted coding and DevSecOps tool built with Rust and [Dioxus 0.7](https://dioxuslabs.com). It keeps the developer in control with transparent diff inspection, integrated terminals, LSP hover documentation, and Git commit history views.

---

## Overview

Uneven IDE brings the Uneven Agent workflow into a desktop workspace featuring a multi-tab code editor, language-agnostic LSP hover documentation, Git commit tree and patch inspection, multi-tab integrated terminals, and provider/telemetry settings.

```text
crates/uneven-ui/
├── assets/         # Stylesheets (tailwind.css, main.css) and desktop entry metadata
├── icons/          # Multi-resolution desktop icons
├── src/
│   ├── components/ # File tree, multi-tab editor, LSP hover popover, MarkdownView, GitPanel, terminal tabs, status bar
│   ├── pages/      # Main Cockpit workspace and Settings/Telemetry page
│   ├── routes/     # Type-safe Dioxus router
│   ├── state/      # Reactive AppState and EditorState
│   ├── utils/      # Native window sizing, file dialogs (rfd), and settings helpers
│   └── main.rs     # Desktop entry point with CLI project path resolution
├── Cargo.toml      # Package manifest (v0.2.6)
└── Dioxus.toml     # Desktop bundle configuration
```

---

## Key Features

### 1. Desktop Workspace & Project Explorer
- **Project Management**: Open any repository via `+ Open Project` or switch between recent projects in the sidebar, with an interactive file tree to open or attach files.
- **Responsive Display Sizing**: Adapts initial window dimensions to the primary monitor and supports desktop launcher packaging on Linux, macOS, and Windows.

### 2. Multi-Tab Code Editor & Language Server (LSP) Hover
- **Multi-Tab Editing**: Open multiple workspace files simultaneously with dirty-state tracking, quick save (`Ctrl+S`), and focus mode.
- **Generic LSP Hover Documentation**: Supports any language server configured in `lsp.json` (editable directly from **Config**), including Rust, TypeScript/JavaScript, Python, Go, C/C++, HTML, CSS, and JSON.
- **Bounded Background Indexing**: Pre-warms the project's primary LSP in a serialized queue capped at 2 CPU threads with lowered scheduling priority, displaying active indexing progress in the footer status bar.
- **Scrollable Hover Popover**: Displays rendered Markdown documentation on word hover or text selection, with a 5-second grace window to move the cursor into the scrollable card.

### 3. Integrated Git Panel & Diff Inspection
- **Commit Tree & Patch Viewer**: Browse repository history in the Git side drawer and inspect full commit details and unified diffs in dedicated editor tabs.

### 4. Multi-Tab Integrated Terminal
- **Concurrent Shell Sessions**: Open, switch, and close independent terminal tabs, expand the terminal to full height, interrupt running processes (`Ctrl+C`), and copy/paste (`Ctrl+Shift+C` / `Ctrl+Shift+V`).

### 5. Integrated AI Chat & Security Workflows
- **Human-in-the-Loop Control**: Inspect proposed changes and diffs before applying edits, attach files from the explorer or native picker, and monitor active Pods and subagents in the status bar.
- **Non-Blocking Security Commands**: Run `/scan`, `/pentest`, and `/zeroday` off the UI thread while keeping the editor and terminal responsive.

### 6. Settings & Telemetry
- **Hybrid Provider & LSP Configuration**: Manage local and BYOK provider credentials, database connection settings for `analyze`, and edit `lsp.json` directly inside the IDE.
- **Usage Telemetry**: Track active session quotas and token efficiency metrics.

---

## Opening Projects

Launch **Uneven IDE** from your desktop application menu or build/run it from source, then select any repository using **+ Open Project** in the sidebar. You can also pass a project path directly to the binary:

```bash
uneven-ui /path/to/project
```

---

## Building and Running

### Prerequisites
- Rust 2024 edition (1.85+ recommended)
- System WebView libraries (`webkit2gtk-4.1` on Debian/Ubuntu, `webkit2gtk` on Arch/Fedora)

### Running in Development
```bash
cargo run -p uneven-ui
# or
dx serve --platform desktop
```

### Running Unit Tests
```bash
cargo test -p uneven-ui --jobs 1
```

---

## License

Licensed under the **Business Source License 1.1 (BSL-1.1)**. See the repository root `LICENSE` for details.
