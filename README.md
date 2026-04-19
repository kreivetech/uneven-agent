# uneven-ai

![npm version](https://img.shields.io/npm/v/uneven-ai)
![license](https://img.shields.io/badge/license-BSL%201.1-blue)
![node](https://img.shields.io/node/v/uneven-ai)
![typescript](https://img.shields.io/badge/TypeScript-ready-blue)

> **Autonomous local development agent for Node.js.**
>
> Runs 100% on your machine. No cloud. No API keys required.
>
> Embeds a **local LLM**, indexes your entire codebase, watches running terminals in real time, **autonomously fixes errors**, scans for **malicious code and compromised dependencies**, runs a built-in **AI data analyst**, performs **scoped security testing**, and generates **shareable reports** — all from a single CLI.
>
> **High-performance native engine** with **Modular Clean Architecture**. Zero network dependencies.

## 🏗️ Architecture

Starting with **v1.0.0**, Uneven AI is built on a robust modular architecture that ensures stability, privacy, and performance. The system is divided into clear layers of responsibility:

- **🌍 Domain**: Pure business logic and safety rules (the "Brain").
- **⚙️ Application**: Orchestrates analysis, terminal watching, and fix application.
- **🔌 Infrastructure**: High-performance adapters for local vector search, Rust core bridge, and I/O.
- **🖥️ CLI Layer**: Premium terminal user experience with rich visual feedback.

This design ensures that your code and credentials stay strictly local, only interacting with the necessary technical adapters in a controlled, auditable way.

## Features

- **🧠 Neural Memory** — Embedded neural inference engine running 100% locally.
- **🔍 Semantic Knowledge Base** — Indices your codebase, databases, and docs into an optimized vector index.
- **👀 Terminal Watcher** — Monitors your dev workflow and catches execution errors in real-time.
- **🤖 Autonomous Correction** — Diagnoses errors using proprietary context-retrieval and applies surgical fixes.
- **🦠 Security Shield** — Detects malicious patterns, supply chain attacks, and compromised dependencies.
- **📊 Intelligence Analyst** — Natural language data exploration with secure executive report exports.
- **🔐 Privacy Pentester** — Scoped security assessment with strict authorization enforcement.
- **🚦 CI/CD Automation** — Headless validation pipeline for production readiness.
- **📝 Forensic Logging** — Detailed activity review with secure timestamps and code diffs.
- **⚙️ Instant Setup** — Production-ready default configuration.

## Requirements

Requirements vary significantly depending on the **brain provider** you choose.

### API providers (OpenAI, Claude, Gemini)

| Item | Minimum | Notes |
|---|---|---|
| Node.js | v18 (ESM required) | v20+ recommended |
| RAM | 256 MB | Only embeddings model loaded (~300 MB peak) |
| Disk | 200 MB | Embeddings model only |
| OS | Linux, macOS, Windows 11 (Native) | |

> API providers delegate processing to verified cloud endpoints. Uneven AI maintains a local semantic index for lightning-fast search while the core intelligence runs remotely. This is the optimal mode for low-resource environments.

### Ollama (local via Ollama daemon)

| Item | Minimum | Notes |
|---|---|---|
| Node.js | v18 (ESM required) | v20+ recommended |
| RAM | 512 MB (Uneven AI) | Ollama manages model memory separately |
| Disk | 200 MB + model size | Ollama stores models in its own directory |
| OS | Linux, macOS, Windows 11 (Native) | |

> Uneven AI itself uses ~512 MB. The Ollama daemon handles model memory independently — RAM required depends on the model you pull (e.g. `llama3.2` ~2 GB).

### Local brain (LLaMA — no API, no cloud)

| Item | Minimum | Recommended |
|---|---|---|
| Node.js | v18 (ESM required) | v20+ |
| RAM | 4 GB | 8 GB+ |
| Disk | 200 MB (embeddings) | 2 GB+ (local LLM) |
| OS | Linux, macOS, Windows 11 (Native) | Linux / macOS |

> The independent local mode loads a neural model directly into system memory. This ensures 100% offline operation and absolute data sovereignty with zero external dependencies.

---

> **ESM package** — Uneven AI uses `"type": "module"`. Your project must use ESM (`import/export`) or use dynamic `import('uneven-ai')` in CommonJS.

## Installation

```bash
npm install -g uneven-ai
```

Or via `npx`:

```bash
npx uneven-ai init
```

## Quick Start

```bash
# 1. Initialize — choose AI provider, download models interactively
uneven-ai init

# 2. Index your knowledge base
uneven-ai index

# 3. Start the agent (watch + auto-fix)
uneven-ai start

# 4. Ask questions about your code
uneven-ai ask "What does the authenticateUser function do?"

# 5. Scan for malware
uneven-ai scan

# 6. Analyze data
uneven-ai analyze --db postgresql://localhost/mydb

# 7. Run security analysis
uneven-ai pentest

# 8. Run CI pipeline
uneven-ai ci
```

### Provider Setup

`uneven-ai init` walks you through selecting a provider and downloading required models:

- **Local** — Interactive setup for optimized offline neural models.
- **Ollama** — Connects to your existing Ollama infrastructure.
- **Cloud Providers** — Leverages enterprise-grade models via secure API integration (requires environment keys).
  ```bash
  export ANTHROPIC_API_KEY=sk-ant-...   # Claude
  export OPENAI_API_KEY=sk-...          # OpenAI
  export GOOGLE_API_KEY=AI...           # Gemini
  ```

### Running Uneven AI via API with minimal memory

If you are on a machine with limited RAM (VPS, CI, container, low-end laptop), use an API provider. Uneven AI in API mode loads only the embeddings model and stays well under 512 MB:

```typescript
// uneven.config.ts — optimized for API + low memory
const config: UnevenConfig = {
  brain: {
    provider: 'claude',                        // or 'openai' / 'gemini'
    model: 'claude-haiku-4-5-20251001',        // smaller/cheaper model = lower latency
    apiKey: process.env.ANTHROPIC_API_KEY,
    maxTokens: 1024,                           // keep responses focused
  },
  knowledge: {
    dirs: ['./src'],                           // index only what matters
    chunkSize: 512,                            // smaller chunks = smaller vector index
    maxChunks: 2000,                           // cap total vectors in memory
  },
  watch: {
    terminal: 'npm run dev',
    autoFix: true,
  },
}
```

**Tips for API mode:**
- Use `chunkSize: 512` + `maxChunks: 2000` to keep the vector store small
- Prefer smaller/faster models (e.g. `claude-haiku`, `gpt-4o-mini`, `gemini-flash`) — they handle dev-agent tasks just as well as large models
- Run `uneven-ai index --include src` to index only source dirs, skip `node_modules`, `dist`, etc.
- The embeddings model is always loaded locally (needed for semantic search) — this is unavoidable but costs only ~300 MB

## Configuration

Create `uneven.config.ts` in your project root:

```typescript
import { UnevenConfig } from 'uneven-ai'

const config: UnevenConfig = {
  brain: {
    provider: 'local',          // 'local' | 'openai' | 'claude' | 'gemini' | 'ollama'
    model: 'llama-3.2-1b-q8',  // local: 'llama-3.2-1b-q8' | ollama: 'llama3.2' | cloud: model id
    apiKey: process.env.AI_KEY, // only for cloud providers (openai, claude, gemini)
    temperature: 0.3,
    maxTokens: 2048,
  },
  knowledge: {
    dirs: ['./src', './docs'],
    files: ['./README.md'],
    db: {
      url: process.env.DATABASE_URL, // PostgreSQL, MySQL, SQLite, MongoDB
      tables: ['products', 'faq'],
    },
    urls: ['https://docs.example.com'],
  },
  watch: {
    terminal: 'npm run dev',
    autoFix: true,
    confirmBeforeFix: false,
  },
  pentester: {
    enabled: false,
    mode: 'static',             // 'static' | 'active'
    target: 'http://localhost:3000',
  },
  log: {
    path: './.uneven/log.md',
  },
}

export default config
```

## CLI Commands

### Core

```bash
uneven-ai init                    # Initialize project (interactive provider setup + model download)
uneven-ai start                   # Start full agent (watch + fixes)
uneven-ai watch "npm run dev"     # Watch terminal only
uneven-ai index                   # Index knowledge base
uneven-ai ask "query"             # Query knowledge base
uneven-ai log                     # View log
uneven-ai reset                   # Clear cache and re-index
uneven-ai info                    # Show system diagnostics (GPU/VRAM/Version)
uneven-ai undo                    # Undo last applied fix
uneven-ai restore                 # Restore file from backup
```

### Malware Scanner

```bash
uneven-ai scan                  # Scan project files and dependencies
uneven-ai scan --report         # Generate HTML + Markdown report
uneven-ai scan --json           # JSON output for CI integration
```

Detects:
- **Reverse shells** — `/dev/tcp`, `nc -e`, `bash -i >&`
- **Obfuscation** — `eval(atob())`, `Buffer.from(..., 'base64')`, `String.fromCharCode` arrays
- **Crypto mining** — stratum+tcp URLs, xmrig/cryptonight references
- **Supply chain attacks** — network downloads in `postinstall` scripts
- **Credential theft** — SSH keys, `/etc/passwd`, `~/.aws/credentials` access
- **Persistence** — crontab writes, systemd units, shell profile modification
- **Typosquatting** — package names within edit-distance 2 of popular packages (react, lodash, express, etc.)
- **Data exfiltration** — credential harvesting + external network upload patterns

### Data Analyst

```bash
uneven-ai analyze --db postgresql://localhost/mydb
uneven-ai analyze --db sqlite://./data.db
uneven-ai analyze --db mongodb://localhost/mydb
uneven-ai analyze --db mysql://user:pass@localhost/mydb --package-exe
```

Interactive workflow:
1. Connects and introspects real schema (read-only)
2. Shows security policy (blocked columns + tables)
3. You describe what you want in plain English
4. Uneven AI generates SQL — you `[A]pprove`, `[E]dit`, or `[S]kip`
5. Query executes — sensitive data auto-redacted in results
6. Export to Excel and/or HTML dashboard
7. `--package-exe`: dashboard packaged as a portable `.exe` (Windows, macOS, Linux)

**Data Security (3-layer defense):**
| Layer | What it does |
|---|---|
| Schema filter | Removes sensitive tables/columns before LLM generates SQL |
| SQL audit | Blocks DML/DDL, references to sensitive tables, wildcard token columns |
| Result masking | Redacts values matching sensitive patterns (bcrypt, JWT, AWS keys, CPF, etc.) |

Blocked by default: `password`, `token`, `api_key`, `cpf`, `cvv`, `secret`, `private_key`, `sessions` table, `oauth_tokens` table, and 40+ more patterns.

### Pentester

```bash
uneven-ai pentest                         # Static analysis
uneven-ai pentest --mode active           # Active testing (requires scope)
uneven-ai pentest --declare-scope         # Declare authorization scope
uneven-ai pentest --report html           # Generate HTML report
uneven-ai pentest --report both           # HTML + Markdown
```

**Scope enforcement (active mode):**

```
? Who authorized this test? John Doe
? Target(s): 192.168.1.0/24, dev.myapp.com
? Duration (hours): 8
? Type I AUTHORIZE to confirm: I AUTHORIZE
✓ Scope declared. Expires in 8h. Integrity-signed.
```

- CIDR matching — only in-scope IPs/hostnames can be tested
- Public internet IPs blocked unless explicitly in scope
- DoS tools blocked: `hping3 --flood`, `slowloris`, `loic`, `hoic`, `slowhttptest`
- Mass scans blocked: `/16`+ CIDR
- Destructive flags blocked: `sqlmap --dump-all`
- Scope stored with SHA-256 integrity — tamper-detected on reload

### CI/CD

```bash
uneven-ai ci                        # Full pipeline
uneven-ai ci --skip-security        # Skip malware scan step
uneven-ai ci --skip-tests           # Skip test suite step
uneven-ai ci --strict-security      # Fail on medium findings (default: high+)
uneven-ai ci --github               # Write GitHub Actions step summary
uneven-ai ci --output ./ci-out.json # Custom output path
```

Pipeline steps:
1. **TypeScript typecheck** — `tsc --noEmit`
2. **Malware scan** — `uneven-ai scan --json`
3. **Test suite** — `npm test`

Exit code 0 = pass, exit code 1 = fail. Writes `.uneven/ci-summary.json`.

## Programmatic API

```typescript
import { Uneven } from 'uneven-ai'

const ai = new Uneven({
  brain: { provider: 'local', model: 'llama-3.2-1b-q8' },
  knowledge: { dirs: ['./src'] },
  watch: { terminal: 'npm run dev', autoFix: true },
})

await ai.init()
await ai.index()
await ai.watch()

// Events
ai.on('error-detected', (event) => console.log('Error:', event.data))
ai.on('fix-applied', (event) => console.log('Fixed:', event.data))
ai.on('pentest-finding', (event) => console.log('Security:', event.data))
ai.on('indexed', (event) => console.log('Indexed:', event.data))

await ai.stop()
```

## Supported Languages

| Language | Error Parsing | Auto-Fix |
|---|---|---|
| TypeScript / JavaScript | ✅ | ✅ |
| Python | ✅ | ✅ |
| Rust | ✅ | ✅ |
| Go | ✅ | ✅ |
| Java | ✅ | ✅ |
| PHP | ✅ | ✅ |
| Ruby | ✅ | ✅ |
| COBOL | ✅ | ✅ |
| Assembly (x86/ARM) | ✅ | ✅ |

## Knowledge Sources

| Source | Details |
|---|---|
| **Local files** | `.ts .js .py .rs .go .java .php .rb .md .txt .json .yaml .toml` |
| **Spreadsheets** | **Excel (.xlsx, .xls)** and **CSV Pro** (with complex field support) |
| **Documents** | **PDF (.pdf)** and **Word (.docx)** |
| **Databases** | PostgreSQL, MySQL, SQLite, MongoDB |
| **URLs** | Any web page or documentation site |

## Brain Providers

| Provider | Config | Requires |
|---|---|---|
| **Local (default)** | `provider: 'local'` | Nothing — model downloads automatically |
| **OpenAI** | `provider: 'openai'` | `OPENAI_API_KEY` env var |
| **Anthropic Claude** | `provider: 'claude'` | `ANTHROPIC_API_KEY` env var |
| **Google Gemini** | `provider: 'gemini'` | `GOOGLE_API_KEY` env var |
| **Ollama** | `provider: 'ollama'` | Ollama running locally (`ollama pull llama3.2`) |

## Security & Privacy

Privacy is not a feature; it's our foundation.

✅ **Absolute Sovereignty** — 100% local execution option  
✅ **Zero-Trust Metadata** — No code ever leaves your infrastructure  
✅ **No Telemetry** — Zero usage tracking or analytics  
✅ **Scoped Enforcement** — Active security mode requires explicit digital authorization  
✅ **Multi-Layer Data Guard** — Sensitive data is auto-redacted before analysis  
✅ **Auditable Diffs** — Every automated change is fully logged and reversible  

✅ **Zero cloud calls** — everything runs locally  
✅ **No data sent anywhere** — your code never leaves your machine  
✅ **No telemetry** — no usage tracking  
✅ **Scope-enforced pentester** — active mode blocked without explicit authorization  
✅ **3-Layer Data Protection** — Sensitive schema/data never reaches LLM or output  
✅ **Ethical Safety Guard** — Built-in protection against generating malware or exploits  
✅ **Hardware Acceleration** — Automated GPU/VRAM offloading for faster local inference  
✅ **Production-Safe** — `autoFix: false` disables all writes  

## Production Mode

```typescript
const config: UnevenConfig = {
  watch: {
    terminal: 'node dist/server.js',
    autoFix: false,      // NEVER auto-fix in production
    alertOnly: true,
  },
  pentester: {
    enabled: true,
    severity: 'low',
  },
}
```

Uneven AI becomes a **monitoring agent** — detects issues but never modifies code.

## Log Format

All findings are logged to `.uneven/log.md`:

```markdown
## [10:32:14] Error Detected

**File:** src/services/auth.service.ts
**Line:** 42 | **Column:** 18
**Message:** TypeError: Cannot read properties of undefined

## [10:32:15] Fix Applied

**File:** src/services/auth.service.ts

**Before:**
return user.id

**After:**
return user?.id ?? null

## [10:45:00] Security Finding

**Severity:** HIGH
**Category:** obfuscation
**File:** scripts/deploy.js
**Line:** 12

eval(atob('aGVsbG8gd29ybGQ='))
```

## Disclaimer

Uneven AI uses artificial intelligence models that **may produce incorrect, incomplete, or misleading results**. AI-generated outputs — including code fixes, security findings, SQL queries, and diagnoses — must be reviewed by a qualified professional before being applied to any production system.

KR Riley Soluções is **not liable** for:

- Damages caused by incorrect or incomplete AI-generated suggestions
- Data loss, system failures, or security incidents resulting from automated fixes
- Misuse of security testing features (pentester, malware scanner) against systems without explicit authorization
- Any direct, indirect, incidental, or consequential damages arising from the use or inability to use this software

**You are solely responsible** for validating AI outputs and ensuring compliance with applicable laws and regulations before acting on any recommendation produced by Uneven AI.

## License & Ownership

Uneven AI is proprietary software. All intellectual property rights — including source code, design, architecture, and documentation — are owned exclusively by **KR Riley Soluções**.

**Business Source License 1.1 (BSL)**

✅ Free for: personal projects, learning, non-commercial use  
❌ Requires license for: commercial production use  
✅ Converts to Apache 2.0 on 2056-04-19  

Read the full [LICENSE](./LICENSE) file.

> This is not an open-source project. Contributions, forks, and redistributions are subject to the terms of the BSL license above.

## Testing Guide

New to Uneven AI? Follow the step-by-step guide to verify each feature works correctly on your machine — no external services required:

**[TESTING_GUIDE.md](./TESTING_GUIDE.md)** — covers 10 scenarios: info/hardware detection, indexing, ask, error detection + auto-fix, malware scanner, data analyst, pentest, CI pipeline, log review, and reset.

## Support & Issues

- 🐛 [Report issues](https://github.com/kreivesler/uneven/issues)
- 📧 [Email support](mailto:contato@rileysolucoes.com.br)
- 💬 [Discussions](https://github.com/kreivesler/uneven/discussions)

---

**© 2024 KR Riley Soluções. All rights reserved.**

Uneven AI is developed and owned by **KR Riley Soluções** — a software engineering consultancy in Brazil. Unauthorized commercial use, redistribution, or modification without a valid license is prohibited.

- 🌐 [uneven.dev](https://uneven.dev)
- 📧 [contato@rileysolucoes.com.br](mailto:contato@rileysolucoes.com.br)
- 🐙 [GitHub](https://github.com/kreivesler)

---

**Made with ❤️ for developers who want AI that respects their privacy and stays local.**
