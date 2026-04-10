# Uneven AI Session Handshake Protocol

> **Purpose:** Define the `TIMORO_SESSION.json` contract — a machine-readable snapshot of the
> current Uneven AI session state. LLM agents must read this file before taking any action in a
> project where Uneven AI is installed. It eliminates context inference and prevents the agent
> from hallucinating session state.

---

## Why This File Exists

Without a session snapshot, an LLM agent entering a Uneven AI project must guess:
- Is autoFix enabled or disabled right now?
- When was the knowledge base last indexed?
- Is Uneven AI in development or production mode?
- Is the pentester active and what is its target?
- Is another agent already writing files?

Guessing produces hallucination. This file removes the need to guess.

---

## File Location

```
<project-root>/.uneven-ai/session.json
```

This file is created by `uneven-ai start` and updated in real time by the Uneven AI runtime.
It must be excluded from version control:

```gitignore
# .gitignore
.uneven-ai/session.json
```

---

## TypeScript Schema

```typescript
interface Uneven AISession {
  // Session metadata
  sessionId: string            // UUID v4, regenerated on every `uneven-ai start`
  startedAt: string            // ISO 8601 timestamp
  uneven-aiVersion: string        // e.g. "1.0.0"
  projectRoot: string          // Absolute path to project root

  // Runtime mode
  mode: 'development' | 'production'
  autoFix: boolean
  confirmBeforeFix: boolean
  alertOnly: boolean

  // Knowledge base state
  knowledge: {
    lastIndexedAt: string | null   // ISO 8601 or null if never indexed
    indexedDirs: string[]
    indexedFiles: string[]
    indexedUrls: string[]
    dbConnected: boolean
    staleness: 'fresh' | 'stale' | 'unknown'
    // fresh  = indexed < 1h ago
    // stale  = indexed >= 1h ago or files changed since last index
    // unknown = never indexed
  }

  // Brain provider
  brain: {
    provider: 'local' | 'openai' | 'claude' | 'gemini' | 'ollama'
    model: string
    ready: boolean
  }

  // Terminal watcher
  watcher: {
    active: boolean
    terminal: string | null        // The command being watched, e.g. "npm run dev"
    pid: number | null
  }

  // Pentester
  pentester: {
    enabled: boolean
    mode: 'static' | 'active' | null
    target: string | null          // Only set in active mode
  }

  // Write lock state (see Write Lock Protocol)
  writeLock: {
    active: boolean
    lockedBy: string | null        // Agent identifier or "user"
    lockedAt: string | null        // ISO 8601
    lockId: string | null          // UUID v4 matching the lock token
    timeoutMs: number              // Max lock duration before auto-release
  }

  // Active mutations since session start
  pendingDiffs: Array<{
    file: string
    logEntry: string               // Reference to .uneven-ai/log.md entry ID
    status: 'pending' | 'approved' | 'rejected'
  }>
}
```

---

## Example `session.json`

```json
{
  "sessionId": "f47ac10b-58cc-4372-a567-0e02b2c3d479",
  "startedAt": "2025-04-07T14:00:00.000Z",
  "uneven-aiVersion": "1.0.0",
  "projectRoot": "/home/user/my-project",

  "mode": "development",
  "autoFix": true,
  "confirmBeforeFix": false,
  "alertOnly": false,

  "knowledge": {
    "lastIndexedAt": "2025-04-07T13:55:00.000Z",
    "indexedDirs": ["./src"],
    "indexedFiles": ["./TIMORO_SECURITY_CONTEXT.md", "./TIMORO_FOR_LLM_AGENTS.md"],
    "indexedUrls": [],
    "dbConnected": true,
    "staleness": "fresh"
  },

  "brain": {
    "provider": "local",
    "model": "llama3.2",
    "ready": true
  },

  "watcher": {
    "active": true,
    "terminal": "npm run dev",
    "pid": 12345
  },

  "pentester": {
    "enabled": false,
    "mode": null,
    "target": null
  },

  "writeLock": {
    "active": false,
    "lockedBy": null,
    "lockedAt": null,
    "lockId": null,
    "timeoutMs": 30000
  },

  "pendingDiffs": []
}
```

---

## LLM Agent Read Protocol

Before writing any file in a Uneven AI project, an LLM agent must:

1. Check for the existence of `.uneven-ai/session.json`.
2. If the file does not exist, treat Uneven AI as inactive and proceed normally.
3. If the file exists, read it and:
   - Respect `mode`, `autoFix`, and `confirmBeforeFix` settings.
   - Check `knowledge.staleness` — if `stale` or `unknown`, warn the user to run `uneven-ai reset`.
   - Check `writeLock.active` — if `true`, **do not write any files** until the lock is released.
   - Check `pendingDiffs` — if any diffs are `pending`, inform the user before introducing new changes.

### Staleness Response

If `knowledge.staleness` is `stale` or `unknown`:

```
⚠ Uneven AI knowledge base is stale (last indexed: <lastIndexedAt>).
  Uneven AI's error analysis may not reflect the current state of the project.
  Recommended: run `uneven-ai reset` before proceeding.
  Continuing with code generation — Uneven AI will re-analyze after indexing.
```

### Pending Diffs Response

If `pendingDiffs` contains entries with `status: "pending"`:

```
⚠ Uneven AI has <N> pending diff(s) awaiting your approval:
  - <file> (see .uneven-ai/log.md entry <logEntry>)
  Review and approve or reject these diffs before I introduce new changes
  to avoid conflicts.
```

---

## CLI Integration

`uneven-ai start` — creates `session.json`
`uneven-ai reset` — updates `knowledge.lastIndexedAt` and `staleness`
`uneven-ai watch` — updates `watcher.active` and `watcher.pid`
`uneven-ai pentest` — updates `pentester` fields
Ctrl+C / process exit — sets all active flags to `false`, preserves `pendingDiffs`

---

*Uneven AI is a product of KR Riley Soluções — https://rileysolucoes.com.br*
*Session protocol version: 1.0.0*
