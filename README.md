# timoro

![npm version](https://img.shields.io/npm/v/timoro)
![license](https://img.shields.io/badge/license-BSL%201.1-blue)
![node](https://img.shields.io/node/v/timoro)
![typescript](https://img.shields.io/badge/TypeScript-ready-blue)

> **Autonomous local development agent for Node.js.**
>
> Runs 100% on the user's machine. No cloud. No API keys required.
>
> Embeds a **local LLM**, indexes knowledge sources (**files, databases, external URLs**), watches running terminals in real time, **autonomously fixes errors** with surgical precision, logs everything to structured Markdown, performs **active security testing** (pentester mode) and monitors production APIs.
>
> **Rust-powered core** with **TypeScript public API**. Zero network dependencies.

## Features

- **🧠 Embedded Local LLM** — LLaMA 3.2 / Mistral running locally via Candle — no API keys required
- **🔍 Knowledge Base** — Automatically indexes your entire codebase, databases, and documentation into a semantic vector store
- **👀 Terminal Watcher** — Runs your dev server and watches stdout/stderr for errors in real-time
- **🤖 Autonomous Fix** — Detects errors, diagnoses root causes, and applies surgical fixes directly to source files
- **📝 Structured Logging** — All findings logged to `.timoro/log.md` with timestamps, diffs, and explanations
- **🔐 Pentester Mode** — Analyzes your code for OWASP Top 10, exposed secrets, vulnerable dependencies, AND runs active security tests (brute force, port scan, SQL injection, XSS, IDOR)
- **🧠 Brain Providers** — Swap the LLM anytime: OpenAI GPT-4, Anthropic Claude, Google Gemini, or Ollama
- **⚙️ Zero Configuration** — Works out-of-the-box with sensible defaults
- **🚀 Production Ready** — Monitor mode disables auto-fix and alerts on issues

## Requirements

| Item | Minimum | Recommended |
|---|---|---|
| Node.js | v18 | v20+ |
| RAM | 4GB | 8GB+ |
| Disk | 2GB (model) | 4GB+ |
| OS | Linux, macOS, Windows (WSL2) | Linux / macOS |

## Installation

```bash
npm install -g timoro
```

Or use via `npx`:

```bash
npx timoro init
```

## Quick Start

### 1. Initialize

```bash
timoro init
```

This creates `timoro.config.ts` and `.timoro/` directory.

### 2. Index your knowledge base

```bash
timoro index
```

Scans your `src/` directory, databases, and external URLs. Generates embeddings and stores in local vector store.

### 3. Start the agent

```bash
timoro start
```

Watches your running dev server, detects errors, and applies fixes automatically.

### 4. Try it out

```bash
# Ask questions about your project
timoro ask "What does the authenticateUser function do?"

# Run security analysis
timoro pentest

# View the log
timoro log
```

## Configuration

Create `timoro.config.ts` in your project root:

```typescript
import { TimoroConfig } from 'timoro'

const config: TimoroConfig = {
  // Brain: which LLM to use
  brain: {
    provider: 'local',        // 'local' | 'openai' | 'claude' | 'gemini' | 'ollama'
    model: 'llama3.2',        // model name
    apiKey: process.env.AI_KEY, // if using external provider
    temperature: 0.3,
    maxTokens: 2048,
  },

  // Knowledge base: what to index
  knowledge: {
    dirs: ['./src', './docs'],              // directories to scan
    files: ['./README.md', './CHANGELOG.md'], // specific files
    db: {
      url: process.env.DATABASE_URL,        // PostgreSQL, MySQL, SQLite, MongoDB
      tables: ['products', 'faq'],          // optional: which tables to index
    },
    urls: ['https://docs.example.com'],     // external documentation
    externalProject: '../backend',          // another project for context
  },

  // Watcher: terminal monitoring + auto fix
  watch: {
    terminal: 'npm run dev',    // command to watch
    autoFix: true,              // auto-apply fixes
    confirmBeforeFix: false,    // ask before fixing
    dirs: ['./src'],            // dirs to watch for changes
  },

  // Security: pentester mode
  pentester: {
    enabled: false,
    mode: 'static',             // 'static' (code analysis) | 'active' (real attacks)
    target: 'http://localhost:3000', // for active mode
    realtime: true,             // continuous analysis during watch
    static: {
      owasp: true,              // OWASP Top 10
      secrets: true,            // hardcoded API keys
      dependencies: true,       // CVEs in npm packages
      injections: true,         // SQL injection, XSS, path traversal
      headers: true,            // insecure HTTP headers
    },
    bruteforce: {
      enabled: false,
      endpoints: ['/auth/login'],
      detectRateLimit: true,
    },
    severity: 'medium',
  },

  // Logging
  log: {
    path: './.timoro/log.md',
    append: true,
    includeTimestamp: true,
    includeDiff: true,
  },
}

export default config
```

## API Reference

### Programmatic Usage

```typescript
import { Timoro } from 'timoro'
import config from './timoro.config'

const ai = new Timoro(config)

// Initialize and load knowledge base
await ai.init()

// Index knowledge sources
await ai.index()

// Ask questions
const answer = await ai.ask('How does authentication work?')
console.log(answer)

// Start watching for errors
await ai.watch()

// Run security analysis
await ai.pentest()

// Handle events
ai.on('error-detected', (event) => {
  console.log('Error found:', event.data)
})

ai.on('fix-applied', (event) => {
  console.log('Fix applied:', event.data)
})

ai.on('pentest-finding', (event) => {
  console.log('Security issue:', event.data)
})

// Stop everything
await ai.stop()
```

## CLI Commands

```bash
# Initialize project
timoro init

# Start full agent (watch + pentester)
timoro start

# Watch terminal only
timoro watch --cmd "npm run dev"

# Index knowledge base
timoro index

# Ask a question
timoro ask "What is this function?"

# Run security analysis
timoro pentest --mode static  # or 'active'

# View log
timoro log

# Reset (clear cache and re-index)
timoro reset
```

## Knowledge Sources

Timoro can index:

| Source | Details |
|---|---|
| **Local files** | `.` Rust, TypeScript, JavaScript, Python, Go, Java, C/C++, Markdown, JSON, YAML, TOML |
| **Databases** | PostgreSQL, MySQL, SQLite, MongoDB — reads tables and stores records as text |
| **URLs** | Any web page or documentation site — scrapes and indexes content |
| **External projects** | Link another project folder for additional context |

## Brain Providers

Timoro's LLM can be swapped anytime:

| Provider | Config | Requires |
|---|---|---|
| **Local (default)** | `provider: 'local'` | Nothing — model downloads automatically |
| **OpenAI** | `provider: 'openai'` | `apiKey` + `openai` npm package |
| **Anthropic Claude** | `provider: 'claude'` | `apiKey` + `@anthropic-ai/sdk` npm package |
| **Google Gemini** | `provider: 'gemini'` | `apiKey` + `@google/generative-ai` npm package |
| **Ollama** | `provider: 'ollama'` | Ollama running locally on `http://localhost:11434` |

## Production Mode

In production, set `autoFix: false`:

```typescript
const config: TimoroConfig = {
  watch: {
    terminal: 'node dist/server.js',
    autoFix: false,        // NEVER auto-fix in production
    alertOnly: true,       // observe and alert only
  },
  pentester: {
    enabled: true,         // keep security monitoring active
    severity: 'low',       // capture everything
  },
}
```

Timoro becomes a **monitoring agent** — detects issues but doesn't modify code. Fixes are applied by the developer.

## Pentester Mode

### Static Analysis

Scans your code (no network calls) for:

- **OWASP Top 10** — most critical web vulnerabilities
- **Exposed secrets** — API keys, tokens, passwords hardcoded
- **Vulnerable dependencies** — CVEs in npm packages
- **Injection vulnerabilities** — SQL injection, XSS, path traversal patterns
- **Insecure headers** — missing security HTTP headers

### Active Testing

Real attack simulation against your app (use only on **your own machines**):

- **Brute force** — tests login endpoints with common passwords
- **Rate limit bypass** — detects missing request throttling
- **Port scanning** — finds unnecessarily open ports
- **SQL injection** — injects payloads into forms
- **XSS attacks** — tests for reflected cross-site scripting
- **IDOR** — attempts to access other users' data
- **SSL/TLS analysis** — checks for weak cipher suites
- **CORS misconfiguration** — overly permissive cross-origin policies

⚠️ **Legal Notice**: Use active mode only on systems you own or have **explicit written authorization** to test. Unauthorized security testing may violate local laws.

## Log Format

All findings are logged to `.timoro/log.md`:

```markdown
# timoro Log — 2025-01-15

---

## [10:32:14] 🔍 Error Detected

**File:** src/services/auth.service.ts
**Line:** 42 | **Column:** 18
**Message:** TypeError: Cannot read properties of undefined

---

## [10:32:15] ✅ Fix Applied

**File:** src/services/auth.service.ts

**Before:**
```typescript
return user.id
```

**After:**
```typescript
return user?.id ?? null
```

---

## [10:45:00] 🔐 Security Finding

**Severity:** HIGH
**Type:** Secret Exposed
**File:** src/config/database.ts
**Line:** 8

**Description:** API key hardcoded in string

**Recommendation:** Move to environment variable

---
```

## Architecture

```
User's machine
│
├── TypeScript layer (public API + CLI)
│   └── index.ts / cli/index.ts
│
├── napi-rs bridge (native .node module)
│   └── Rust ↔ Node.js in-memory binding
│
└── Rust core (high-performance engine)
    ├── LLM inference        (Candle)
    ├── Embeddings           (Candle + tokenizers)
    ├── Vector store         (usearch)
    ├── Terminal watcher     (tokio)
    ├── File watcher         (notify)
    ├── Error parser         (regex)
    ├── Auto fix engine      (similar crate)
    └── Pentester engine     (tokio + analysis)
```

## Technology Stack

### Rust Core

- **LLM Inference**: Candle (PyTorch-like Rust)
- **Embeddings**: Candle + tokenizers crate
- **Vector Store**: usearch (HNSW index)
- **Async Runtime**: tokio
- **Terminal Spawning**: tokio::process
- **File Watching**: notify crate
- **Diff Engine**: similar crate
- **HTTP**: reqwest (pentest active testing)
- **Error Handling**: thiserror, anyhow

### TypeScript Layer

- **CLI**: Commander.js
- **Database**: knex (multi-DB query builder), mongodb driver
- **Document Parsing**: pdf-parse, mammoth
- **URL Fetching**: undici
- **Web Scraping**: cheerio
- **Configuration**: cosmiconfig
- **UI**: chalk, ora

## Security & Privacy

✅ **Zero cloud calls** — everything runs locally
✅ **No data sent anywhere** — your code never leaves your machine
✅ **No telemetry** — no usage tracking
✅ **Configurable pentester** — active mode only on your dev environment
✅ **Production-safe** — `autoFix: false` in production

## License

**Business Source License 1.1 (BSL)**

✅ Free for: personal projects, learning, non-commercial use
❌ Requires license for: commercial production use

Read the full [LICENSE](./LICENSE) file.

## Contributing

Contributions welcome! This is a BSL-licensed project so you retain rights to your contributions.

```bash
git clone https://github.com/kreivesler/timoro-llm
cd timoro-llm
npm install
npm run build
```

## Support & Issues

- 🐛 [Report issues](https://github.com/kreivesler/timoro-llm/issues)
- 📧 [Email support](mailto:contato@rileysolucoes.com.br)
- 💬 [Discussions](https://github.com/kreivesler/timoro-llm/discussions)

## Roadmap

| Phase | Deliverables |
|---|---|
| **v0.1** (now) | Rust scaffold + napi-rs bridge + TypeScript API + CLI |
| **v0.2** | Local LLM inference (Candle) + embeddings + vector store |
| **v0.3** | File/dir indexing + database connectors |
| **v0.4** | Terminal watcher + error parser + auto fix |
| **v0.5** | URL loader + external doc scraping |
| **v0.6** | Pentester static analysis (OWASP, secrets, deps) |
| **v0.7** | Pentester active testing (brute force, port scan, injections) |
| **v0.8** | Production monitoring mode |
| **v0.9** | External brain providers (OpenAI, Claude, Gemini, Ollama) |
| **v1.0** | Stable release on npm |

## About

Built by **KR Riley Soluções** — a software engineering consultancy in Brazil.

- 🌐 [timoro.dev](https://timoro.dev)
- 📧 [contact@rileysolucoes.com.br](mailto:contato@rileysolucoes.com.br)
- 🐙 [GitHub](https://github.com/kreivesler)

---

**Made with ❤️ for developers who want AI that respects their privacy and stays local.**
