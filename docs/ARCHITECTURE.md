# How Uneven AI Works

This document describes the high-level design of Uneven AI — what it does, how its subsystems relate, and the privacy guarantees it provides. Internal implementation details are not disclosed.

---

## Overview

Uneven AI is a local-first development agent. Every component that handles your code, your data, or your credentials operates on your machine. Nothing leaves your environment unless you explicitly configure a cloud brain.

---

## Subsystems

### Knowledge Base
Uneven indexes your codebase, documentation, and connected databases into a local vector store. Semantic search over this index powers every feature — from answering questions about your project to generating context-aware fixes.

The index is stored on disk and updated incrementally. Only changed files are re-processed on subsequent runs.

### Inference Engine
Uneven supports two inference modes:

- **Local model** — runs fully offline; no API key required. The engine uses your CPU (or GPU when available) to run a bundled quantized model.
- **Cloud brain** — delegates reasoning to an external provider (OpenAI, Claude, Gemini, or Ollama). Your API key stays local; only the prompt and response travel over the network.

Both modes use the same interface. You can switch at any time via `uneven-ai configure`.

### GPU Acceleration
During `uneven-ai init`, Uneven detects your GPU and automatically installs the optimized native binary for your hardware. No manual steps or recompilation required.

Supported acceleration: **CUDA** (NVIDIA), **Metal** (Apple Silicon). Falls back to CPU on unsupported hardware.

### Terminal Watcher
A background process monitors your terminal for runtime errors. When an error is detected, Uneven retrieves relevant context from the knowledge base and applies a targeted fix — or surfaces the analysis for your review, depending on your configuration.

### Security Shield
Static analysis across your dependency tree and source files detects malicious patterns, supply chain indicators, and compromised packages. Results are scoped strictly to your project.

### Conversational Shell
Running `uneven-ai` with no arguments opens an interactive shell. You can issue any command through natural language in any language. The shell routes your input to the correct subsystem and responds conversationally.

The shell is available on the **free tier**. Commands that modify files on disk (`askf`, `review`, `ci`, `pentest`) require a Pro license.

---

## Privacy Model

| Data | Where it goes |
|---|---|
| Source code | Stays local (vector index on disk) |
| Terminal output | Stays local |
| Prompts (local mode) | Stays local |
| Prompts (cloud brain) | Sent to your configured provider only |
| API keys | Stored in local config; never transmitted |
| Activity logs | Stored on disk; never transmitted |

No telemetry. No analytics. No callbacks to Uneven AI servers.

---

## License

Uneven AI is proprietary software. The source code is not open. See [LICENSE](../LICENSE) for terms.

© 2025 KR Riley Soluções. All rights reserved.
