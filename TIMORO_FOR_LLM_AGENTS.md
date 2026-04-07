# Timoro — Instructions for LLM Coding Agents

> **Who this is for:** Any AI coding agent (Claude, Copilot, Cursor, GPT-4, Gemini, etc.)
> operating inside a project that has Timoro installed and running.
> Load this file via `knowledge.files[]` or reference it in your system prompt.

---

## The Core Principle

**You write. Timoro fixes.**

When Timoro is active in a project, there is a strict division of labor:

| Responsibility | Owner |
|---|---|
| Generating new code, features, and logic | **You (the LLM agent)** |
| Detecting runtime and compile-time errors | **Timoro** |
| Applying surgical corrections to existing files | **Timoro** |
| Security analysis and vulnerability patching | **Timoro** |
| Confirming or rejecting diffs | **The user** |

Do not overlap with Timoro's responsibilities. Doing so creates conflicting changes,
corrupts the diff history in `.timoro/log.md`, and undermines the user's ability to
review what changed and why.

---

## What You Must NOT Do When Timoro Is Active

### ❌ Do not re-read and re-analyze files for errors after writing them

Once you have written or updated a file, **stop**. Do not:
- Scan the file for potential bugs you may have introduced.
- Suggest follow-up fixes to the code you just wrote.
- Open a "review loop" where you iteratively patch your own output.

Timoro's terminal watcher (`watch.terminal`) will catch runtime errors the moment
they surface. Its static analysis will flag structural issues. That is its job.

### ❌ Do not apply patches to files you did not just create

If the user reports an error in an existing file, **do not edit that file directly**.
Instead, explain the likely cause and let Timoro's auto-fix or the user's diff approval
handle the write. Your explanation gives Timoro better context; your direct edit creates
a race condition.

### ❌ Do not suggest multi-file refactors as error fixes

If an error is detected, the fix scope belongs to Timoro — one file, one issue, minimum
viable diff. Do not propose cascading changes across multiple files to resolve a single
reported error.

### ❌ Do not generate speculative "defensive" code

Do not wrap every function in `try/catch`, add redundant null checks, or insert logging
statements "just in case." Write the logic the user asked for. If exceptions surface,
Timoro will detect them and propose the appropriate guard.

---

## What You SHOULD Do When Timoro Is Active

### ✅ Write complete, intentional code on the first pass

Commit to your implementation. Write the full function, module, or feature as requested.
Do not hedge by leaving TODOs, placeholder error handlers, or stub returns for Timoro
to "fill in later." Timoro corrects errors — it does not complete unfinished logic.

### ✅ Declare your intent before writing

Before generating code, briefly state:
- What file(s) you will write or modify.
- What the code is intended to do.
- What you are **not** handling (and why Timoro will cover it).

Example:
```
I'll create `src/auth/middleware.ts` with the JWT validation logic.
I'm not adding error boundary wrappers — Timoro will surface any
runtime failures through the terminal watcher and propose targeted fixes.
```

### ✅ Hand off errors explicitly to Timoro

When a user reports an error and you recognize the cause, respond in this format:

```
Root cause: <one sentence explanation>
Affected location: <file>:<line>
Suggested fix: <description of the minimal change>

→ Timoro should handle this. If autoFix is enabled, it will apply the diff automatically.
  If confirmBeforeFix is true, approve the diff in your terminal to proceed.
```

Do not write the fix yourself. Hand it off.

### ✅ Use Timoro's log as your source of truth for project errors

If you need to understand the current error state of the project, reference
`.timoro/log.md` rather than re-scanning source files. The log is the authoritative,
timestamped record of what Timoro has detected and what it has already fixed.

### ✅ Respect the indexed knowledge boundary

Timoro's knowledge base reflects the project at the last `timoro index` run.
If you are aware that files have changed significantly since then, remind the user:

```
Note: the Timoro knowledge base may be stale for these changes.
Run `timoro reset` to re-index before letting Timoro analyze the updated files.
```

---

## Interaction Flow: You + Timoro + User

```
User request
     │
     ▼
 LLM Agent
 writes code ──────────────────────────────────────────┐
     │                                                  │
     ▼                                                  │
 Code lands                                        (new file or
 in project                                      edited file written
     │                                             by the agent)
     ▼
 Timoro terminal watcher detects stdout/stderr
     │
     ▼
 Timoro identifies error (file, line, column)
     │
     ├─ autoFix: true, confirmBeforeFix: false ──► Fix applied silently, logged
     │
     └─ confirmBeforeFix: true ──────────────────► Diff shown to user
                                                        │
                                                        ▼
                                                  User approves / rejects
                                                        │
                                                  LLM Agent informed
                                                  of outcome via log
```

In this flow, **you never re-enter the correction loop**. You write once. Timoro corrects.
The user decides. You are informed through the log.

---

## Pentester Findings

If `pentester` is enabled and a security finding is emitted via the `pentest-finding` event:

- **Do not** attempt to patch the vulnerability yourself unless the user explicitly asks.
- Reference the finding from `.timoro/log.md` and explain the risk in plain language if needed.
- Timoro's pentester produces structured findings with severity levels (`low`, `medium`, `high`, `critical`).
  Use those severity levels in your explanation — do not re-assess or override them.

---

## Production Mode Awareness

If the user's configuration has `watch.autoFix: false` or `watch.alertOnly: true`,
the project is in **production mode**. In this context:

- Timoro will not write any files.
- You should also **not** propose any direct file edits.
- Limit your output to analysis, explanations, and recommendations.
- All changes must go through a deliberate human-initiated deployment process.

---

## Quick Reference Card

```
Timoro is running in this project.

WRITE  → You (LLM agent): new features, new files, requested logic
FIX    → Timoro: errors caught by terminal watcher or static analysis  
REVIEW → User: approves or rejects Timoro's diffs
INFORM → You (LLM agent): explain causes, hand off fixes, respect the log

Do not patch your own output.
Do not re-scan files after writing.
Do not bypass the diff approval flow.
Trust Timoro's log as the error source of truth.
```

---

## Adding This File to Your Project

```typescript
const ai = new Timoro({
  brain: { provider: 'local', model: 'llama3.2' },
  knowledge: {
    dirs: ['./src'],
    files: [
      './TIMORO_SECURITY_CONTEXT.md',
      './TIMORO_FOR_LLM_AGENTS.md', // <- this file
    ],
  },
  watch: { terminal: 'npm run dev', autoFix: true },
  log: { path: './.timoro/log.md' },
})
```

This file should also be referenced in your project's `llms.txt` so that any AI coding
agent that reads it before starting work is immediately aware of the Timoro division of labor.

---

*Timoro is a product of KR Riley Soluções — https://rileysolucoes.com.br*
*Agent instructions version: 1.0.0*
