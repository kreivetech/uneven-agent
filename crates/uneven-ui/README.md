# Uneven IDE (`uneven-ui`)

[![Version](https://img.shields.io/badge/version-0.4.0-cyan)]()
[![Platform](<https://img.shields.io/badge/platform-Linux%20%7C%20macOS%20%7C%20Windows-blue>)]()
[![Framework](https://img.shields.io/badge/framework-Dioxus%200.7-orange)]()

Native Rust desktop cockpit for **Uneven Agent**, built on the OS WebView without Electron/Chromium overhead. Combines local GGUF inference on CPU/iGPU/GPU, scoped agent Pods, and built-in DevSecOps and data analytics pipelines in a single binary.

## What Sets It Apart

- **Lightweight Native Binary**: Built with Rust and Dioxus 0.7 on top of the system WebView (`webkit2gtk` / WebView2 / WKWebView).
- **Offline Local Inference (`infercraft`)**: Runs quantized GGUF models (`Q4_0`, `Q8_0`, `Q4_K`) directly on integrated GPUs via `wgpu` (Vulkan/DX12/Metal), CUDA, or CPU layer streaming with zero cloud dependency.
- **Hybrid Cloud + BYOK Routing (`llmcraft`)**: Switch per session between local GGUF weights and cloud providers (Gemini, Claude, OpenAI, DeepSeek, xAI Grok) with dedicated image model routing.
- **Built-in DevSecOps**: Run static and active `/scan`, `/pentest`, and `/zeroday` audits directly from the workspace.
- **Safe Data Analytics (`/analyze`)**: Query PostgreSQL, MySQL, SQLite, MongoDB, Redis, or CSV/XLSX/Parquet files and render interactive HTML reports.
- **Scoped Agent Pods & Multi-Agent Orchestration**: Isolate specialized subagents with per-pod instructions and tool permissions.
- **Polyglot LSP, Git & Terminal**: Configurable stdio LSP (`lsp.json`), commit/branch drawer, and multi-tab shell inside the same workspace.
- **Voice Mode**: Toggleable hands-free voice loop with local STT (Silero VAD + Whisper Base INT8) and Edge TTS audio playback.

## Installation

Download installers (`.deb`, `.dmg`, `.msi`) or standalone binaries from [uneven.dev/ide](https://uneven.dev/ide) or GitHub Releases.

## Development

```bash
# Prerequisites: Rust 1.85+ and webkit2gtk-4.1 (Linux)
cargo run -p uneven-ui
# or with hot-reload
dx serve --platform desktop
```

## Architecture

```text
crates/uneven-ui/src/
├── main.rs        # Window setup, env bootstrap, and model lifecycle cleanup
├── routes.rs      # Dioxus 0.7 router definitions
├── state/         # Reactive workspace, chat, pod, and telemetry state
├── pages/         # Main IDE workspace view
├── components/    # Editor, chat/prompt input, Git/LSP drawers, terminal, config
└── utils/         # Window sizing, env loader, and UI helpers
```
