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
> **Rust-powered core** with **TypeScript public API**. Zero network dependencies.

## Features

- **🧠 Embedded Local LLM** — LLaMA 3.2 1B running locally via Candle — no API keys required
- **🔍 Knowledge Base** — Indexes your codebase, databases, and docs into a local vector store
- **👀 Terminal Watcher** — Runs your dev server and watches stdout/stderr for errors in real-time
- **🤖 Autonomous Fix** — Detects errors, diagnoses with semantic KB search (RAF), and applies surgical fixes
- **🦠 Malware Scanner** — Detects reverse shells, obfuscation, crypto miners, supply chain attacks, typosquatting
- **📊 Data Analyst** — Natural language → SQL, Excel export, HTML dashboards, shareable `.exe` reports
- **🔐 Pentester Mode** — OWASP static analysis + scoped active testing with authorization enforcement
- **🚦 CI/CD Command** — Headless pipeline: typecheck → scan → tests with GitHub Actions integration
- **🌍 Multi-Language** — Parses TypeScript, JavaScript, Python, Rust, Go, Java, PHP, Ruby errors
- **📝 Structured Logging** — Everything logged to `.uneven-ai/log.md` with timestamps and diffs
- **🧠 Brain Providers** — Swap the LLM anytime: OpenAI GPT-4, Claude, Gemini, or Ollama
- **⚙️ Zero Configuration** — Works out-of-the-box with sensible defaults

## Requirements

Requirements vary significantly depending on the **brain provider** you choose.

### API providers (OpenAI, Claude, Gemini)

| Item | Minimum | Notes |
|---|---|---|
| Node.js | v18 (ESM required) | v20+ recommended |
| RAM | 256 MB | Only embeddings model loaded (~300 MB peak) |
| Disk | 200 MB | Embeddings model only |
| OS | Linux, macOS, Windows (WSL2) | |

> API providers send requests to the cloud. Uneven AI only loads a small local embeddings model (`all-MiniLM-L6-v2`, ~90 MB) for semantic search — the LLM itself runs remotely. This is the most memory-efficient way to run Uneven AI.

### Ollama (local via Ollama daemon)

| Item | Minimum | Notes |
|---|---|---|
| Node.js | v18 (ESM required) | v20+ recommended |
| RAM | 512 MB (Uneven AI) | Ollama manages model memory separately |
| Disk | 200 MB + model size | Ollama stores models in its own directory |
| OS | Linux, macOS, Windows (WSL2) | |

> Uneven AI itself uses ~512 MB. The Ollama daemon handles model memory independently — RAM required depends on the model you pull (e.g. `llama3.2` ~2 GB).

### Local brain (LLaMA via Candle — no API, no cloud)

| Item | Minimum | Recommended |
|---|---|---|
| Node.js | v18 (ESM required) | v20+ |
| RAM | 4 GB | 8 GB+ |
| Disk | 200 MB (embeddings) | 2 GB+ (local LLM) |
| OS | Linux, macOS, Windows (WSL2) | Linux / macOS |

> The local brain loads a full LLM into process memory via Candle (Rust). This is the only mode that requires 4-8 GB RAM — and the only mode that runs completely offline with no API keys.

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

- **Local** — downloads `all-MiniLM-L6-v2` embeddings (~90 MB) + `Llama-3.2-1B-Instruct-Q8` (~1.4 GB)
- **Ollama** — downloads embeddings only; run `ollama pull llama3.2` separately
- **Cloud providers** — downloads embeddings only; set the corresponding env var:
  ```bash
  export ANTHROPIC_API_KEY=sk-ant-...   # Claude
  export OPENAI_API_KEY=sk-...          # OpenAI
  export GOOGLE_API_KEY=AI...           # Gemini
  ```

### Running Uneven AI via API with minimal memory

If you are on a machine with limited RAM (VPS, CI, container, low-end laptop), use an API provider. Uneven AI in API mode loads only the embeddings model and stays well under 512 MB:

```typescript
// uneven-ai.config.ts — optimized for API + low memory
const config: Uneven AIConfig = {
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

Create `uneven-ai.config.ts` in your project root:

```typescript
import { Uneven AIConfig } from 'uneven-ai'

const config: Uneven AIConfig = {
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
    path: './.uneven-ai/log.md',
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

Exit code 0 = pass, exit code 1 = fail. Writes `.uneven-ai/ci-summary.json`.

## Programmatic API

```typescript
import { Uneven AI } from 'uneven-ai'

const ai = new Uneven AI({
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

## Knowledge Sources

| Source | Details |
|---|---|
| **Local files** | `.ts .js .py .rs .go .java .php .rb .md .txt .json .yaml .toml` |
| **PDFs** | Parsed via pdf-parse |
| **DOCX** | Parsed via mammoth |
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

## Architecture

```
Your machine
│
├── TypeScript layer (public API + CLI)
│   └── src/ — Uneven AI class, all CLI commands
│
├── napi-rs bridge (Rust ↔ Node.js, no subprocess)
│   └── crates/uneven-ai-core/src/lib.rs
│
└── Rust core (high-performance engine)
    ├── LLM inference    (Candle — LLaMA 3.2)
    ├── Embeddings       (Candle + tokenizers, 384-dim, all-MiniLM-L6-v2)
    ├── Vector store     (usearch HNSW, persists to .uneven-ai/vectors.usearch)
    ├── Terminal watcher (tokio::process)
    ├── File watcher     (notify crate)
    ├── Error parser     (regex — 7 languages)
    ├── Auto-fix engine  (similar crate — surgical diffs)
    └── Pentester engine (tokio + analysis)
```

## Technology Stack

### Rust Core

- **LLM Inference**: Candle (PyTorch-like Rust framework)
- **Embeddings**: Candle + tokenizers crate
- **Vector Store**: usearch (HNSW index)
- **Async Runtime**: tokio
- **Terminal Spawning**: tokio::process
- **File Watching**: notify crate
- **Diff Engine**: similar crate
- **HTTP**: reqwest
- **napi-rs**: Rust ↔ Node.js bridge

### TypeScript Layer

- **CLI**: Commander.js
- **Database**: knex (PostgreSQL, MySQL, SQLite), mongodb driver
- **Document Parsing**: pdf-parse, mammoth
- **HTTP**: native `fetch` (Node.js 18+)
- **Web Scraping**: cheerio
- **Spreadsheets**: exceljs
- **Executable packaging**: pkg
- **Configuration**: cosmiconfig
- **UI**: chalk, ora

## Security & Privacy

✅ **Zero cloud calls** — everything runs locally  
✅ **No data sent anywhere** — your code never leaves your machine  
✅ **No telemetry** — no usage tracking  
✅ **Scope-enforced pentester** — active mode blocked without explicit authorization  
✅ **3-layer data protection** — sensitive schema/data never reaches LLM or output  
✅ **Production-safe** — `autoFix: false` disables all writes  

## Production Mode

```typescript
const config: Uneven AIConfig = {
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

All findings are logged to `.uneven-ai/log.md`:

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

## License

**Business Source License 1.1 (BSL)**

✅ Free for: personal projects, learning, non-commercial use  
❌ Requires license for: commercial production use  
✅ Converts to Apache 2.0 on 2029-01-01  

Read the full [LICENSE](./LICENSE) file.

## Testing Guide

New to Uneven AI? Follow the step-by-step guide to verify each feature works correctly on your machine — no external services required:

**[TESTING_GUIDE.md](./TESTING_GUIDE.md)** — covers 9 scenarios: indexing, ask, error detection + auto-fix, malware scanner, data analyst, pentest, CI pipeline, log review, and reset.

---

## Contributing

```bash
git clone https://github.com/kreivesler/uneven-ai-ai
cd uneven-ai-ai
npm install
npm run build
npm test
```

See [CONTRIBUTING.md](./CONTRIBUTING.md) for the full guide.

## Support & Issues

- 🐛 [Report issues](https://github.com/kreivesler/uneven-ai-ai/issues)
- 📧 [Email support](mailto:contato@rileysolucoes.com.br)
- 💬 [Discussions](https://github.com/kreivesler/uneven-ai-ai/discussions)

---

Built by **KR Riley Soluções** — a software engineering consultancy in Brazil.

- 🌐 [uneven-ai.dev](https://uneven-ai.dev)
- 📧 [contact@rileysolucoes.com.br](mailto:contato@rileysolucoes.com.br)
- 🐙 [GitHub](https://github.com/kreivesler)

---

**Made with ❤️ for developers who want AI that respects their privacy and stays local.**
