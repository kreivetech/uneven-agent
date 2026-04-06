# Changelog

All notable changes to Timoro will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Planned

- [ ] Local LLM inference via Candle
- [ ] Embedding generation with tokenizers
- [ ] Vector store via usearch
- [ ] Terminal watcher with tokio
- [ ] Error parser with regex extraction
- [ ] Auto-fix engine with surgical diffs
- [ ] Database indexing (knex, mongodb)
- [ ] URL fetching and scraping
- [ ] Static security analysis
- [ ] Active security testing
- [ ] External brain providers (OpenAI, Claude, Gemini, Ollama)
- [ ] Full test coverage

## [0.1.0] - 2025-01-15

### Added

- Initial project scaffold
- Rust core structure with napi-rs bridge
- TypeScript public API
- CLI framework with all commands
- Configuration system (timoro.config.ts)
- Logger with Markdown output
- Type definitions for all interfaces
- Documentation (README, CONTRIBUTING, LICENSE, llms.txt, llms-full.txt)
- Examples and postinstall script
- Pentester module structure
- Knowledge base module structure
- Agent module structure
- Watcher module structure
- File loader for various formats

### Not Yet Implemented

- Native LLM inference (placeholder)
- Vector store operations (placeholder)
- Real terminal watching (placeholder)
- Error fixing (placeholder)
- Security analysis (placeholder)
- Database connectors (placeholder)
- URL scraping (placeholder)

---

## Version 0.2 (Planned)

### Planned

- [ ] LLM Inference — Full Candle integration
- [ ] Embeddings — Generate real embeddings
- [ ] Vector Store — usearch CRUD operations
- [ ] Model Downloads — Automatic model downloading
- [ ] Testing — Jest and Rust test suite

## Version 0.3 (Planned)

### Planned

- [ ] File Indexing — Recursively index directories
- [ ] Database Indexing — Support all major databases
- [ ] Chunking — Intelligent text chunking

## Version 0.4 (Planned)

### Planned

- [ ] Terminal Watcher — Real process spawning
- [ ] Error Parser — Extract errors from stderr
- [ ] Auto-Fix Engine — Apply patches to files

## Version 0.5 (Planned)

### Planned

- [ ] URL Loader — Fetch and parse URLs
- [ ] Web Scraping — Extract text with cheerio

## Version 0.6 (Planned)

### Planned

- [ ] Static Security Analysis — OWASP, secrets, deps

## Version 0.7 (Planned)

### Planned

- [ ] Active Security Testing — Real attacks

## Version 0.8 (Planned)

### Planned

- [ ] Production Mode — Monitoring only

## Version 0.9 (Planned)

### Planned

- [ ] OpenAI Integration
- [ ] Claude Integration
- [ ] Gemini Integration
- [ ] Ollama Integration

## Version 1.0 (Planned)

### Planned

- [ ] Stable Release
- [ ] Full Documentation
- [ ] Public npm Release

---

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md)

## License

Business Source License 1.1 — See [LICENSE](./LICENSE)
