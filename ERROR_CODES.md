# Uneven Engine Error Codes Master Dictionary

This document maps unique error codes (`UE-XXXXXXXX`) to their technical causes and user-facing messages.

### Rationale & Design Goal
Error codes and sanitization are used to avoid exposing internal system/engine error traces to the user. Instead of seeing detailed paths, stack traces, database schemas, or LLM connection diagnostics, the user receives a sanitized, friendly error message along with a unique error code (e.g., `[UE-06000013]`). Developers use these codes internally to locate the failing method or module in the codebase and apply corrections without exposing internal architecture or security-sensitive details to the end-user.

## Category Overview

| Range | Category | Description |
|-------|----------|-------------|
| `01` | Core & Lifecycle | Engine initialization, shutdowns, and unknown internal failures. |
| `02` | Config & Security | Configuration errors and security policy violations. |
| `03` | Infrastructure | IO, Serialization, Git, and Database operations. |
| `04` | Knowledge Base | Document loading, chunking, and semantic retrieval. |
| `05` | AI & LLM | Inference failures, timeouts, OOM, and model management. |
| `06` | Automation | Agent loops, auto-fix, and file system watchers. |
| `07` | Pentester | Security scanning, SBOM, and vulnerability analysis. |

---

## Active Error Codes

### [01] Core & Lifecycle

| Code | File / Module | User Message | Technical Detail |
|------|---------------|--------------|------------------|
| `UE-01000001` | `crates/uneven-core/src/infrastructure/llm/` | Engine already initialized. | Attempted to initialize the native engine while it was already running. |
| `UE-01000002` | `crates/uneven-core/src/infrastructure/llm/` | Engine not initialized. | Attempted to use engine features before calling `init_llm`. |
| `UE-01000003` | `crates/uneven-core/src/infrastructure/llm/` | Engine initialization failed. | Generic failure during the native engine startup sequence. |
| `UE-01000004` | Legacy (`bridge.ts` removed) | Native bridge loading failed. | Historical code from the former Node/N-API bridge. |
| `UE-01000005` | `crates/uneven-core/src/application/license_service.rs` | Pro license required. | Attempted to use a Pro feature on a free-tier license. |
| `UE-01000006` | `crates/uneven-core/src/application/license_service.rs` | Team license required. | Attempted to use a Team feature without the required license tier. |
| `UE-01000007` | Legacy (`process-lock.ts` removed) | Uneven is already running. | Historical code from the former Node process lock. |
| `UE-01999999` | `crates/uneven-core/src/domain/error.rs` | An unknown internal error occurred. | Catch-all for `UnevenError::Unknown` and internal runtime failures. |

### [02] Config & Security

| Code | File / Module | User Message | Technical Detail |
|------|---------------|--------------|------------------|
| `UE-02000001` | `crates/uneven-core/src/domain/error.rs` | Configuration error. | Invalid or missing configuration parameters (also used in `settings.rs` and `license_service.rs`). |
| `UE-02000002` | `crates/uneven-core/src/domain/error.rs` | Security policy violation. | Action blocked by security rules (e.g., blocked columns or unsafe paths). |
| `UE-02000003` | `crates/uneven-core/src/application/license_service.rs` | Rate limit exceeded. | Request blocked due to exceeding Free-tier scan/query limits. |
| `UE-02000004` | Legacy (`guard.ts` removed) | Brute-force lockout. | Historical code from the former Remote Shell guard. |
| `UE-02000005` | Legacy (`guard.ts` removed) | Webhook SSRF protection. | Historical code from the former Remote Shell guard. |
| `UE-02000006` | Legacy (`server.ts` removed) | CORS policy violation. | Historical code from the former Remote Shell server. |

### [03] Infrastructure

| Code | File / Module | User Message | Technical Detail |
|------|---------------|--------------|------------------|
| `UE-03000001` | `crates/uneven-core/src/domain/error.rs` | IO error. | File system or network IO failure (also used in `file_editor.rs`, `settings.rs`, and `update_service.rs`). |
| `UE-03000002` | `crates/uneven-core/src/domain/error.rs` | Serialization error. | JSON parsing or serialization failure. |
| `UE-03000003` | `crates/uneven-core/src/domain/error.rs` | Git error. | Failure during Git operations (diff, log, status, undo). |
| `UE-03000004` | `crates/uneven-core/src/infrastructure/knowledge/` | Database not initialized. | Attempted to use database features before connecting. |
| `UE-03000005` | `crates/uneven-core/src/infrastructure/knowledge/` | Database connect failed. | Failed to establish connection with the database URL. |
| `UE-03000006` | `crates/uneven-core/src/infrastructure/knowledge/` | Failed to list tables. | Error retrieving table metadata from the connected database. |
| `UE-03000007` | `crates/uneven-core/src/infrastructure/knowledge/` | Introspection failed. | Error analyzing table schema and column types. |
| `UE-03000008` | `crates/uneven-core/src/infrastructure/knowledge/` | Query failed. | SQL execution error or result processing failure. |
| `UE-03000009` | `crates/uneven-core/src/infrastructure/knowledge/` | Serialization failed. | Error converting database results to JSON for export. |
| `UE-03000010` | `crates/uneven-core/src/infrastructure/reporting/` | Export failed. | File system error during report generation or packaging. |
| `UE-03000011` | `crates/uneven-core/src/infrastructure/knowledge/` | No relationships found. | Analysis requires at least one relationship between selected tables. |
| `UE-03000012` | `crates/uneven-cli/src/commands/analyze.rs` | Database access restricted. | No whitelisted tables found in project configuration. |

### [04] Knowledge Base

| Code | File / Module | User Message | Technical Detail |
|------|---------------|--------------|------------------|
| `UE-04000001` | `crates/uneven-core/src/domain/error.rs` | Knowledge base error. | Failure loading or processing knowledge documents. |
| `UE-04000002` | `crates/uneven-core/src/domain/error.rs` | Retrieval error. | Semantic search or context retrieval failure. |

### [05] AI & LLM

| Code | File / Module | User Message | Technical Detail |
|------|---------------|--------------|------------------|
| `UE-05000001` | `crates/uneven-core/src/domain/error.rs` | LLM error. | General failure during LLM inference. |
| `UE-05000006` | `crates/uneven-core/src/infrastructure/llm/` | Embedding failed. | Error generating semantic embedding for text. |
| `UE-05000007` | `crates/uneven-core/src/infrastructure/llm/` | Batch embedding failed. | Error generating embeddings for multiple texts. |
| `UE-05000008` | `crates/uneven-core/src/infrastructure/llm/` | Inference failed. | Native engine failure during text generation. |
| `UE-05000009` | `crates/uneven-core/src/infrastructure/llm/` | Streaming failed. | Error during token generation or callback execution. |
| `UE-05000002` | `crates/uneven-core/src/domain/error.rs` | Model not found. | Requested LLM model is missing or not downloaded. |
| `UE-05000003` | `crates/uneven-core/src/domain/error.rs` | Out of memory (OOM). | Insufficient memory to load the model or perform inference. |
| `UE-05000004` | `crates/uneven-core/src/domain/error.rs` | Inference interrupted by user. | The inference process was manually stopped. |
| `UE-05000005` | `crates/uneven-core/src/domain/error.rs` | Inference timed out. | The inference took longer than the configured timeout. |

### [06] Automation

| Code | File / Module | User Message | Technical Detail |
|------|---------------|--------------|------------------|
| `UE-06000001` | `crates/uneven-core/src/domain/error.rs` | Watcher error. | Failure in the file system watcher (inotify/fsevents). |
| `UE-06000002` | `crates/uneven-core/src/domain/error.rs` | Agent error. | Failure in the agent logic or fix loop. |
| `UE-06000004` | `crates/uneven-core/src/infrastructure/utils/error_sanitizer.rs` | API Quota exceeded. | LLM provider rate limit or quota reached. |
| `UE-06000005` | `crates/uneven-core/src/infrastructure/utils/error_sanitizer.rs` | Invalid API key. | Provided LLM credentials were rejected. |
| `UE-06000006` | `crates/uneven-core/src/infrastructure/utils/error_sanitizer.rs` | Model not found. | Requested model ID is invalid or unavailable for this provider. |
| `UE-06000007` | `crates/uneven-core/src/infrastructure/utils/error_sanitizer.rs` | Provider overloaded. | LLM provider servers are currently too busy to handle the request. |
| `UE-06000008` | `crates/uneven-core/src/infrastructure/utils/error_sanitizer.rs` | Safety filter blocked. | Response blocked by provider's safety or content filtering policies. |
| `UE-06000009` | `crates/uneven-core/src/infrastructure/utils/error_sanitizer.rs` | Analysis truncated. | Response cut off because it reached the maximum token limit. |
| `UE-06000010` | `crates/uneven-core/src/infrastructure/patch/` | Could not apply the suggested fix. | The patch operation failed. |
| `UE-06000011` | `crates/uneven-core/src/infrastructure/patch/` | File state has changed. | The file has been modified externally; aborting patch application. |
| `UE-06000012` | `crates/uneven-core/src/application/` | Subagent LLM initialization failed. | LLM initialization failed for a subagent execution. |
| `UE-06000013` | `crates/uneven-core/src/application/` | Subagent inference failed. | Inference engine or API call failed for a subagent. |
| `UE-06000014` | `crates/uneven-core/src/application/` | Subagent file write failed. | Failed to write subagent modifications to the file system. |
| `UE-06000015` | `crates/uneven-core/src/application/` | Subagent file modification limit exceeded. | Subagent attempted to modify more than the limit of 3 files. |
| `UE-06000016` | `crates/uneven-core/src/application/voice_service.rs` | Voice processing failed. | Speech-to-text, VAD, audio capture, or text-to-speech synthesis failure. |

### [07] Pentester

| Code | File / Module | User Message | Technical Detail |
|------|---------------|--------------|------------------|
| `UE-07000001` | `crates/uneven-core/src/infrastructure/pentester/` | Supply chain audit failed. | Generic failure in the supply chain audit module. |
| `UE-07000002` | `crates/uneven-core/src/infrastructure/pentester/` | SBOM generation failed. | Error during CycloneDX JSON serialization or file write. |
| `UE-07000003` | `crates/uneven-core/src/domain/error.rs` | Pentester error. | General failure in security scanning or analysis. |
| `UE-07000004` | `crates/uneven-core/src/infrastructure/pentester/` | Active testing failed. | Failure during active security probing or network scanning. |
| `UE-07000005` | `crates/uneven-core/src/infrastructure/reporting/` | Report packaging failed. | Failure when converting reports to standalone format. |
| `UE-07000006` | `crates/uneven-cli/src/commands/` | Scope authorization required. | Active pentesting attempted without a valid authorized scope. |
| `UE-07000007` | `crates/uneven-cli/src/commands/` | Scope declaration failed. | Failure during the interactive scope declaration process. |
| `UE-07000008` | `crates/uneven-cli/src/commands/` | Team license required. | Attempted to use active mode without a valid Team/Pro license. |
