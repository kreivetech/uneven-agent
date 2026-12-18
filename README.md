<p align="center">
  <img src="docs/assets/banner.png" alt="Uneven Agent - Assisted Coding Agent, Security Scanner and Desktop IDE" width="100%" />
</p>

# Uneven Agent: Assisted Coding Agent, Security Scanner & Desktop IDE

![version](https://img.shields.io/badge/CLI-v2.8.2-10b981)
![ide](https://img.shields.io/badge/Desktop%20IDE-v0.4.2-06b6d4)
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
- **Multimodal Media Subagent**: Analyzes attached workspace images (`.png`, `.jpg`, `.webp`, `.gif`) and audio files (`.mp3`, `.wav`, `.ogg`, `.flac`, `.webm`) on demand, and generates images into `.uneven/cache/media/` via dedicated image models (`/image` in CLI or **Config** in IDE) with clickable `file://` preview links.
- **Hands-Free Voice Mode**: Continuous local STT (Silero VAD + Whisper Base INT8) and Edge TTS voice output in both CLI (`/voice`) and Desktop IDE, with USB/headset mic auto-detection across Linux, macOS, and Windows.

---

## Installation

### Uneven CLI (`uneven`)

**Linux & macOS:**

```bash
curl -fsSL https://uneven.dev/install.sh | bash
```

**Windows (PowerShell):**

```powershell
irm https://uneven.dev/install.ps1 | iex
```

On Linux and macOS, the installer places the CLI runtime under `~/.local/share/.uneven/` and updates your shell profile `PATH` (run `source ~/.bashrc` or `source ~/.zshrc` if needed in the current terminal). Then navigate to your project directory and run `uneven`.

### Uneven IDE (`uneven-ui`)

Download native installers and binaries for your platform at [uneven.dev/ide](https://uneven.dev/ide):

- **Ubuntu / Debian (`.deb`)**: Open the downloaded `.deb` package with **Ubuntu App Center** and click **Install**, or install via terminal (`sudo apt install ./uneven-ide_<version>_amd64.deb`). To extract and run manually without `apt`:
  ```bash
  dpkg-deb -x uneven-ide_<version>_amd64.deb ./uneven-ide-extracted
  ./uneven-ide-extracted/usr/bin/uneven-ui
  ```
- **macOS (Apple Silicon `.dmg` / `.app.zip`)**: Open the `.dmg` and drag **Uneven IDE** to **Applications**, or unzip `.app.zip` and move `Uneven IDE.app` to `/Applications`. If Gatekeeper blocks first launch, right-click the app and select **Open** (or run `xattr -dr com.apple.quarantine "/Applications/Uneven IDE.app"`).
- **Windows (`.msi` / `.exe`)**: Run the installer from [uneven.dev/ide](https://uneven.dev/ide) or launch the standalone `uneven-ui-windows-x64.exe` binary.

See [crates/uneven-ui/README.md](crates/uneven-ui/README.md) for full desktop IDE installation details.

---

## Quick Start

```bash
uneven                               # Run in the target project folder (interactive UI & setup)
uneven think "refactor auth layer"   # Plan, review diffs, and apply code changes
uneven scan                          # Scan codebase for malware and supply-chain risks
uneven pentest                       # Security audit, OWASP Top 10 & SBOM [Pro]
uneven analyze                       # Safe database analysis & dashboards [Pro]
```

---

## Commands & Plans

| Capability                                | Command                    | Free | Pro |
| ----------------------------------------- | -------------------------- | :--: | :-: |
| Conversational shell & codebase Q&A       | `uneven`, `ask`            |  ✓   |  ✓  |
| Reasoning, planning & diff review         | `think`, `askf`            |  ✓   |  ✓  |
| Isolated Pods & parallel subagents        | `pods`, `multi-agent`      |  ✓   |  ✓  |
| Native Desktop IDE (`uneven-ui`)          | `uneven ide`               |  ✓   |  ✓  |
| Group-based local indexing & explanations | `index`, `explain`, `docs` |  ✓   |  ✓  |
| Malware & supply-chain scanner            | `scan`                     |  ✓   |  ✓  |
| Real-time terminal error watcher          | `watch`                    |  ✓   |  ✓  |
| Snapshots & per-edit rollback             | `log`, `undo`, `restore`   |  ✓   |  ✓  |
| Live terminal autofix                     | `start`                    |  -   |  ✓  |
| Code review & CI/CD analysis              | `review`, `ci`             |  -   |  ✓  |
| DevSecOps auditing, pentest & SBOM        | `pentest`                  |  -   |  ✓  |
| Database BI analysis & dashboards         | `analyze`                  |  -   |  ✓  |

Free tier includes unlimited BYOK and local model usage across the CLI, Desktop IDE, and Pods.

---

## Providers, Languages & Requirements

**Brain Providers:** Local Offline (GGUF, CPU/CUDA/Metal/iGPU), Ollama, OpenAI, Anthropic Claude, Google Gemini, xAI Grok, DeepSeek.

**Supported Languages:** Rust, TypeScript, JavaScript, Python, Go, Java, PHP, Ruby, C/C++, Solidity, HTML/CSS, JSON, and SQL schemas.

**Minimum Requirements:**

| Mode                 | RAM               | Disk           | OS                       |
| -------------------- | ----------------- | -------------- | ------------------------ |
| API Providers (BYOK) | 256 MB            | 200 MB         | Linux, macOS, Windows 11 |
| Ollama               | 512 MB (+ Ollama) | 200 MB + model | Linux, macOS, Windows 11 |
| Local Offline Brain  | 4 GB (8 GB+ rec.) | 2 GB+          | Linux, macOS, Windows 11 |

---

## Security & Safety Guards

- **Automatic Per-Edit Backups**: Every file modification saves a backup snapshot for immediate rollback (`uneven undo` / `uneven restore`).
- **Path Traversal & Destructive Command Blocks**: Internal guards prevent filesystem access outside allowed project boundaries and block destructive operations.
- **Resource Autokiller**: Automatically terminates agent processes that exceed safe system resource limits.
- **Protected Data Analysis**: Database analysis enforces non-destructive queries with sensitive-column masking and explicit approval before execution.

---

## Telemetry

Uneven sends a minimal startup ping (`send_telemetry_ping`) containing only:

- Anonymous `deviceId`, app `version`, `os`, `arch`, `licenseTier`, and `licenseStatus`.

It **never** collects or transmits source code, file paths, prompts, LLM responses, API keys, database schemas or records, or security scan findings. Token usage and quota telemetry stay local on your machine.

---

## Documentation, License & Support

- **Architecture & Guides**: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | [uneven.dev/docs/learn](https://uneven.dev/docs/learn)
- **License**: Business Source License 1.1 ([LICENSE](./LICENSE)), free for personal, learning, and non-commercial use; converts to Apache 2.0 on 2056-04-19. Commercial production use requires a license.
- **Disclaimer**: Generated code, database queries, and security findings must be reviewed before production use. Only run security audits and penetration tests against systems you are authorized to test.
- **Support**: [uneven.dev](https://uneven.dev) | [contact@kreive.com.br](mailto:contact@kreive.com.br) | [github.com/kreivetech](https://github.com/kreivetech)

© 2026 Kreive Tech. All rights reserved.
