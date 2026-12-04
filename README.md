<p align="center">
  <img src="docs/assets/banner.png" alt="Uneven Agent - Assisted Coding Agent, Security Scanner and Desktop IDE" width="100%" />
</p>

# Uneven Agent: Assisted Coding Agent, Security Scanner & Desktop IDE

![version](https://img.shields.io/badge/CLI-v2.6.0-10b981)
![ide](https://img.shields.io/badge/Desktop%20IDE-v0.2.6-06b6d4)
![license](https://img.shields.io/badge/license-BSL%201.1-blue)
![platforms](https://img.shields.io/badge/platforms-Linux%20%7C%20macOS%20%7C%20Windows-neutral)

> Uneven is an assisted coding agent (not autonomous) for the terminal and its native Desktop IDE. Designed for predictable token usage and human-in-the-loop control, it lets you review diffs before applying changes, watch long-running terminal commands for instant error fixes, run security audits, and analyze databases safely using local models and your own API keys simultaneously.

---

## Core Capabilities

- **Human-Controlled Assisted Workflow**: Reviews plans and transparent file diffs with you before applying edits, keeping cost predictable and changes reversible.
- **Real-Time Terminal Autofix**: Monitors continuous commands (such as `npm run dev`) natively and triggers a fix agent the moment an error appears, without waiting for the process to exit.
- **Isolated Pods & Subagents**: Runs specialist agent clusters and parallel subagents in isolated contexts without polluting the main session.
- **Group-Based Local Indexing (No Embeddings)**: Builds a compact, group-organized repository tree locally to cut token consumption on large codebases without embedding pipelines.
- **Simultaneous Hybrid Execution (Local + BYOK)**: Loads local model weights on demand and unloads them immediately after use (with iGPU acceleration support), while allowing local models and remote API keys (BYOK) to run together for specialized tasks.
- **Integrated Desktop IDE (`uneven-ui`)**: Provides a multi-tab code editor with LSP hover documentation, integrated multi-tab terminal, Git commit tree and patch inspection, and live token telemetry.
- **Security, Malware & DevSecOps Auditing**: Scans for malware, OWASP Top 10 vulnerabilities, exposed credentials, and dependency risks with severity reports and dashboards, plus controlled penetration testing and zero-day analysis.
- **Terminal Data Analysis & Web Scraping**: Executes safe, non-destructive database queries with sensitive-column masking and Analyzer BI reporting from the terminal, alongside built-in web scraping tools.

---

## Installation

```bash
curl -fsSL https://uneven.dev/install.sh | bash
```

Native installers (`.deb`, `.dmg`, `.exe`) are available on the [Releases](https://github.com/kreivetech/uneven-agent/releases) page.

---

## Quick Start

```bash
uneven init                          # Configure provider (Local, Ollama, or API key)
uneven                               # Run in the target project folder
uneven think "refactor auth layer"   # Plan, review diffs, and apply code changes
uneven scan                          # Scan codebase for malware and supply-chain risks
uneven pentest                       # Security audit, OWASP Top 10 & SBOM [Pro]
uneven analyze                       # Safe database analysis & dashboards [Pro]
```

---

## Commands & Plans

| Capability | Command | Free | Pro |
|---|---|:---:|:---:|
| Conversational shell & codebase Q&A | `uneven`, `ask` | ✓ | ✓ |
| Reasoning, planning & diff review | `think`, `askf` | ✓ | ✓ |
| Isolated Pods & parallel subagents | `pods`, `multi-agent` | ✓ | ✓ |
| Native Desktop IDE (`uneven-ui`) | `uneven ide` | ✓ | ✓ |
| Group-based local indexing & explanations | `index`, `explain`, `docs` | ✓ | ✓ |
| Malware & supply-chain scanner | `scan` | ✓ | ✓ |
| Real-time terminal error watcher | `watch` | ✓ | ✓ |
| Snapshots & per-edit rollback | `log`, `undo`, `restore` | ✓ | ✓ |
| Live terminal autofix | `start` | - | ✓ |
| Code review & CI/CD analysis | `review`, `ci` | - | ✓ |
| DevSecOps auditing, pentest & SBOM | `pentest` | - | ✓ |
| Database BI analysis & dashboards | `analyze` | - | ✓ |

Free tier includes unlimited BYOK and local model usage across the CLI, Desktop IDE, and Pods.

---

## Workspace Architecture

```text
uneven/
├── crates/uneven-core/   # Core domain, LSP client, indexing, security scanners, providers, and safety guards
├── crates/uneven-cli/    # `uneven` CLI binary, interactive shell, and terminal autofix runner
└── crates/uneven-ui/     # Native Desktop IDE built with Rust and Dioxus 0.7
```

---

## Providers, Languages & Requirements

**Brain Providers:** Local Offline (GGUF, CPU/CUDA/Metal/iGPU), Ollama, OpenAI, Anthropic Claude, Google Gemini, DeepSeek.

**Supported Languages:** Rust, TypeScript, JavaScript, Python, Go, Java, PHP, Ruby, C/C++, Solidity, HTML/CSS, JSON, and SQL schemas.

**Minimum Requirements:**

| Mode | RAM | Disk | OS |
|---|---|---|---|
| API Providers (BYOK) | 256 MB | 200 MB | Linux, macOS, Windows 11 |
| Ollama | 512 MB (+ Ollama) | 200 MB + model | Linux, macOS, Windows 11 |
| Local Offline Brain | 4 GB (8 GB+ rec.) | 2 GB+ | Linux, macOS, Windows 11 |

---

## Security & Safety Guards

- **Automatic Per-Edit Backups**: Every file modification saves a backup snapshot for immediate rollback (`uneven undo` / `uneven restore`).
- **Path Traversal & Destructive Command Blocks**: Internal guards prevent filesystem access outside allowed project boundaries and block destructive operations.
- **Resource Autokiller**: Automatically terminates agent processes that exceed safe system resource limits.
- **Protected Data Analysis**: Database analysis enforces non-destructive queries with sensitive-column masking and explicit approval before execution.

---

## Documentation, License & Support

- **Architecture & Guides**: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | [uneven.dev/docs/learn](https://uneven.dev/docs/learn)
- **License**: Business Source License 1.1 ([LICENSE](./LICENSE)), free for personal, learning, and non-commercial use; converts to Apache 2.0 on 2056-04-19. Commercial production use requires a license.
- **Disclaimer**: Generated code, database queries, and security findings must be reviewed before production use. Only run security audits and penetration tests against systems you are authorized to test.
- **Support**: [uneven.dev](https://uneven.dev) | [contact@kreive.com.br](mailto:contact@kreive.com.br) | [github.com/kreivetech](https://github.com/kreivetech)

© 2026 Kreive Tech. All rights reserved.
