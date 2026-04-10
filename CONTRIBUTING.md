# Contributing to Uneven AI

Thank you for your interest in contributing! Uneven AI is an open-source project under BSL 1.1 and welcomes contributions.

## Getting Started

### Prerequisites

- Node.js 18+
- Rust 1.70+
- Cargo
- npm or yarn

### Development Setup

```bash
# Clone the repository
git clone https://github.com/kreivesler/uneven-ai-ai.git
cd uneven-ai-ai

# Install dependencies
npm install

# Build Rust core
cargo build --release -p uneven-ai-core

# Build TypeScript
npm run build
```

## Project Structure

```
uneven-ai-ai/
├── crates/uneven-ai-core/       # Rust core (napi-rs)
├── src/                       # TypeScript layer
│   ├── core/                  # Engine, bridge, logger
│   ├── cli/                   # Command-line interface
│   └── index.ts               # Public API
├── types/                     # TypeScript declarations
├── scripts/                   # Build and setup scripts
└── Cargo.toml                 # Rust workspace
```

## Development Workflow

### Making Changes

1. Create a feature branch: `git checkout -b feature/your-feature`
2. Make your changes
3. For Rust changes, ensure they compile: `cargo build -p uneven-ai-core`
4. For TypeScript changes, ensure type safety: `npm run build`
5. Commit with clear messages

### Testing

```bash
# TypeScript tests
npm run test

# Rust tests (when added)
cargo test -p uneven-ai-core
```

### Code Quality

```bash
# Lint TypeScript
npm run lint

# Format code
npm run format

# Check Rust
cargo clippy -p uneven-ai-core
cargo fmt -p uneven-ai-core --check
```

## What to Contribute

### Good First Issues

- Documentation improvements
- Bug fixes with clear reproduction steps
- Performance optimizations
- New file type support
- Additional brain provider integrations

### Areas That Need Work

- [ ] **LLM Inference** — Integrate full Candle-powered inference
- [ ] **Embeddings** — Generate real embeddings with tokenizers
- [ ] **Vector Store** — Full usearch integration
- [ ] **Terminal Watcher** — Real tokio-based process spawning
- [ ] **Database Loaders** — TypeScript knex/mongodb integration
- [ ] **URL Scraper** — Real undici + cheerio integration
- [ ] **Pentester — Static** — Code analysis engines
- [ ] **Pentester — Active** — Real attack simulations
- [ ] **Brain Providers** — OpenAI, Claude, Gemini, Ollama integrations
- [ ] **Tests** — Jest tests for TypeScript, tests for Rust

## Code Style

### TypeScript

- Use strict mode (enforced by tsconfig.json)
- Use meaningful variable names
- Add JSDoc comments for public APIs
- Prefer async/await over Promise chains
- Use const by default, avoid var

### Rust

- Run `cargo fmt` before committing
- Follow Rust naming conventions (snake_case for functions/variables)
- Add doc comments for public APIs
- Use clippy: `cargo clippy`
- Prefer explicit error handling

## Commit Message Convention

```
type: description

Longer explanation if needed.

[optional: connects to #123]
```

**Types:**
- `feat:` — new feature
- `fix:` — bug fix
- `docs:` — documentation
- `test:` — tests
- `refactor:` — code refactoring
- `perf:` — performance improvement
- `build:` — build system changes

**Examples:**
```
feat: add support for CSV file indexing
fix: correct error parsing for Python traceback
docs: update README with examples
refactor: simplify vector store retrieval
```

## Pull Request Process

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Push to your fork
5. Create a Pull Request with clear description
6. Wait for review and feedback
7. Address any requested changes
8. Merge when approved

### PR Guidelines

- Keep PRs focused on a single feature or fix
- Include tests for new functionality
- Update documentation if needed
- Add yourself to CONTRIBUTORS.md

## Reporting Bugs

Create an issue with:

1. Clear title
2. Reproduction steps
3. Expected vs actual behavior
4. Environment (OS, Node version, etc.)
5. Error messages/logs
6. Proposed solution (if you have one)

## Security

Found a security vulnerability? Please **do NOT** open a public issue.

Email: contato@rileysolucoes.com.br

Include:
- Description of vulnerability
- Affected versions
- Proof of concept (if possible)

## License

By contributing, you agree that your contributions will be licensed under the BSL 1.1 license.

## Questions?

- 💬 [Discussions](https://github.com/kreivesler/uneven-ai-ai/discussions)
- 📧 [Email](mailto:contato@rileysolucoes.com.br)
- 🐙 [GitHub Issues](https://github.com/kreivesler/uneven-ai-ai/issues)

---

Thank you for helping make Uneven AI better! 🚀
