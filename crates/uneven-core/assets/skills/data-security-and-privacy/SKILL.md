---
name: data-security-and-privacy
description: >-
  Use this skill when handling errors, designing error code catalogs, auditing
  code for hardcoded secrets or .env leaks, or reviewing UI/mocks/tests to
  prevent exposing real user personal data (PII).
---

# Data Security, Error Sanitization & Privacy

Standards for preventing sensitive data leaks across error handling, codebases, repositories, and user interfaces.

## 1. Error Sanitization & Error Code Catalog (`ERROR_CODES.md`)

- **Zero internal leakage:** Never expose raw stack traces, internal filesystem paths, database schemas, SQL queries, API keys, secrets, or provider diagnostics to end users or external logs.
- **Standardized sanitized messages:** Return safe, concise user-facing messages paired with a searchable code, for example:
  `[ERR-0100002] Internal server error`
- **Maintain an internal catalog (`ERROR_CODES.md`):** Keep a project-level catalog grouping codes by domain/module (e.g., `01` Core, `02` Auth/Security, `03` Database/Infra, `04` External Integrations) so any error code can be traced immediately in the codebase.
- **Centralized sanitizer:** Route all user-facing errors through a single sanitization helper rather than formatting raw error strings directly in UI or API handlers.

## 2. Credentials, Secrets & `.env` / `venv` Protection

- **Never read `.env` files directly:** Never open, inspect, or print `.env` or `.env.*` contents to discover variable names or values. If variable names are needed, ask the user to provide only the **names**.
- **Safe `.env` quoting guidance:** If the user reports `.env` parsing/reading errors, instruct them to quote values properly: `KEY_EXAMPLE="value"` for standard values, or single quotes `KEY_EXAMPLE='value_with_$'` when the value contains `$` to prevent unintended shell/parser expansion.
- **No hardcoded secrets:** Audit code before editing or committing to verify that API keys, passwords, tokens, and connection strings are never hardcoded—always load them from environment variables (`.env`, `venv`, or a secret manager).
- **Repository exclusion:** Always verify `.gitignore`, `git status`, and `git diff --staged` so `.env`, `.env.*`, `venv/`, `.venv/`, and key/credential files are never committed or pushed to any repository.

## 3. Zero Real Personal Data (PII) in UI, Mocks & Tests

- **Never use real user PII:** Using real personal data (real names, emails, physical addresses, phone numbers, IDs, or passwords) in UI components, placeholders, mocks, seed scripts, tests, or documentation is strictly unacceptable.
- **Always use standardized fictional placeholders:**
  - Name: `John Doe` (or `Jane Doe`)
  - Email: `example@yoursite.com`
  - Phone: `9999-9999` (or `+1 555-0100`)
  - Address: `123 Example Street`
  - Password: masked input or clearly fictional placeholder only (never a real password).
