# Uneven AI Write Lock Protocol

> **Purpose:** Prevent race conditions between LLM agent writes and Uneven AI's auto-fix engine.
> While an agent is writing to a file, Uneven AI must not analyze, patch, or emit diffs for
> that file. This document defines the lock lifecycle, timeout rules, and conflict recovery.

---

## The Problem

Without a write lock, the following race condition occurs on every agent write:

```
t=0ms   Agent begins writing src/auth/middleware.ts
t=120ms Agent has written 60% of the file (syntax is temporarily broken)
t=120ms Uneven AI terminal watcher catches a syntax error in the partial file
t=121ms Uneven AI proposes a "fix" for code the agent hasn't finished writing
t=350ms Agent finishes writing the complete, valid file
t=351ms Uneven AI's fix is applied on top — corrupting the agent's final output
```

The write lock eliminates this entirely by making Uneven AI wait for a clean handoff.

---

## Lock Lifecycle

```
Agent requests lock
       │
       ▼
Uneven AI grants lock ──── session.json: writeLock.active = true
       │
       ▼
Agent writes file(s)
       │
       ├── File write completes
       │         │
       │         ▼
       │   Agent releases lock ──── session.json: writeLock.active = false
       │         │
       │         ▼
       │   Uneven AI resumes analysis (debounce delay applies)
       │
       └── Timeout reached (timeoutMs)
                 │
                 ▼
           Lock auto-released ──── logged as [lock-timeout] in .uneven-ai/log.md
                 │
                 ▼
           Uneven AI resumes analysis
```

---

## Lock Token Contract

When requesting a lock, the agent generates a UUID v4 lock token and writes it to
`session.json`. The lock is only released by:

1. The same agent presenting the matching `lockId`.
2. A timeout expiry (`writeLock.timeoutMs`, default: `30000ms`).
3. The user running `uneven-ai reset` (emergency release).

No other process may release a lock that it did not acquire.

---

## Uneven AI Configuration

```typescript
interface WatchConfig {
  terminal: string
  autoFix: boolean
  confirmBeforeFix?: boolean

  writeLock?: {
    enabled: boolean          // default: true
    timeoutMs?: number        // default: 30000 (30 seconds)
    debounceMs?: number       // default: 1500 — wait after lock release before analyzing
  }
}
```

### Recommended Configuration

```typescript
watch: {
  terminal: 'npm run dev',
  autoFix: true,
  confirmBeforeFix: false,
  writeLock: {
    enabled: true,
    timeoutMs: 30000,   // 30s max lock — prevents a crashed agent from blocking Uneven AI forever
    debounceMs: 1500,   // 1.5s after lock release before Uneven AI starts analyzing
  }
}
```

The `debounceMs` is critical: even after the lock is released, the file system watcher
may fire multiple events as the OS flushes write buffers. The debounce ensures Uneven AI
analyzes the final stable state of the file, not an intermediate flush.

---

## LLM Agent Implementation

Agents that support tool use or file system access should implement the following flow:

### Acquiring the Lock

Before writing any file:

```
1. Read .uneven-ai/session.json
2. If writeLock.active is true:
   - Wait up to 5 seconds for it to release (poll every 500ms)
   - If still locked after 5s, inform the user and abort the write
3. Generate a UUID v4 lockId
4. Write to session.json:
   writeLock.active = true
   writeLock.lockedBy = "<agent-name>"   // e.g. "claude", "copilot", "cursor"
   writeLock.lockedAt = <ISO 8601 now>
   writeLock.lockId = <generated UUID>
```

### Releasing the Lock

After all file writes for the current task are complete:

```
1. Verify session.json writeLock.lockId matches your lockId
2. Write to session.json:
   writeLock.active = false
   writeLock.lockedBy = null
   writeLock.lockedAt = null
   writeLock.lockId = null
3. Uneven AI will begin analysis after debounceMs
```

### Agent Pseudocode Reference

```typescript
async function writeWithLock(files: FileWrite[], agentName: string) {
  const session = await readSession()
  
  // Wait for existing lock
  if (session.writeLock.active) {
    await waitForLockRelease(session, maxWaitMs = 5000)
  }

  // Acquire lock
  const lockId = crypto.randomUUID()
  await acquireLock(lockId, agentName)

  try {
    // Write all files
    for (const file of files) {
      await fs.writeFile(file.path, file.content)
    }
  } finally {
    // Always release — even if a write fails
    await releaseLock(lockId)
  }

  // Uneven AI takes over from here
}
```

The `finally` block is mandatory. A crashed agent that holds a lock will cause Uneven AI
to stall until `timeoutMs` expires. Always release in `finally`.

---

## What Uneven AI Does During a Lock

While `writeLock.active` is `true`:

- **Terminal watcher** continues running and capturing stdout/stderr.
- **Error detection** is paused — errors are buffered, not acted upon.
- **Auto-fix** is fully suspended — no diffs are generated or applied.
- **Pentester** (if active) continues passive observation only.

When the lock is released:

- Buffered errors are evaluated against the **final** file state.
- If errors exist in the written files, Uneven AI generates diffs as normal.
- If errors were in the buffer but no longer exist in the final files (agent self-resolved),
  the buffer is discarded — Uneven AI does not apply fixes for errors that no longer exist.

---

## Conflict Recovery

### Scenario: Agent crashed mid-write, lock not released

```
Uneven AI detects: writeLock.active = true AND now - lockedAt > timeoutMs
Action: Auto-release lock, log [lock-timeout] with lockedBy and lockedAt
Result: Uneven AI resumes analysis of whatever state the file is in
```

### Scenario: Two agents attempted concurrent writes

```
Agent B reads: writeLock.active = true (held by Agent A)
Agent B waits: up to maxWaitMs
If A releases in time: B acquires lock and proceeds
If A does not release: B aborts and reports to user:
  "⚠ Could not acquire Uneven AI write lock within 5s.
     Locked by: <agent-A-name> since <lockedAt>.
     Please resolve manually or run `uneven-ai reset` to clear the lock."
```

### Emergency Lock Release (User)

```bash
uneven-ai reset
```

This clears `writeLock`, discards the error buffer, re-indexes, and returns Uneven AI
to a clean state. Use when a lock is stuck and automatic timeout has not yet expired.

---

## Log Entries for Lock Events

All lock events are written to `.uneven-ai/log.md`:

```
[14:32:01] [lock-acquired]  lockedBy=claude  lockId=f47ac10b  files=["src/auth/middleware.ts"]
[14:32:04] [lock-released]  lockId=f47ac10b  duration=3012ms
[14:32:05] [analysis-start] debounce complete, analyzing 1 file(s)
```

```
[14:35:10] [lock-timeout]   lockedBy=cursor  lockId=a1b2c3d4  timeout=30000ms — lock force-released
```

---

## Why 1500ms Debounce?

On most operating systems, a file write triggers multiple `inotify`/`FSEvents` notifications:
one when the write begins, one or more as buffers flush, and one when the file descriptor closes.
A 1500ms debounce after lock release ensures Uneven AI waits for all OS-level flush events to
settle before reading the file for analysis. Reducing this below 500ms risks Uneven AI reading
a partially flushed file even after the agent has released the lock.

Adjust `debounceMs` upward on slower disks or network-mounted filesystems.

---

*Uneven AI is a product of KR Riley Soluções — https://rileysolucoes.com.br*
*Write lock protocol version: 1.0.0*
