# Known Bugs & Issues

## BUG-001: JWT token not invalidated on logout

**Severity:** High
**Status:** Open

### Description
When a user calls `POST /auth/logout`, the server returns 200 OK but the JWT token
remains valid until its natural expiry (24h). If the token is stolen, there is no
way to revoke access.

### Root Cause
The current implementation does not maintain a token blacklist or use short-lived tokens.
`AuthService.validateToken()` only checks signature and expiry — no revocation check.

### Fix
Implement a token blacklist in Redis:
1. On logout, store `token_hash` in Redis with TTL = token expiry
2. In `validateToken()`, check Redis blacklist before returning payload
3. Alternatively, switch to short-lived access tokens (15min) + refresh tokens

---

## BUG-002: SQL injection risk in task search

**Severity:** Critical
**Status:** Open

### Description
The `GET /tasks?search=` query parameter is passed directly into a raw SQL LIKE clause
without sanitization:

```typescript
// DANGEROUS — never do this
db.raw(`SELECT * FROM tasks WHERE title LIKE '%${search}%'`)
```

### Fix
Use parameterized queries:
```typescript
db('tasks').where('title', 'like', `%${search}%`)
```

---

## BUG-003: Race condition in task completion

**Severity:** Medium
**Status:** In Progress

### Description
When two requests call `PATCH /tasks/:id/complete` simultaneously, both can succeed
and the `completed_at` timestamp may be set twice with different values.

### Fix
Use a database transaction with SELECT FOR UPDATE to lock the row before updating.

---

## BUG-004: Missing rate limiting on /auth/login

**Severity:** High
**Status:** Open

### Description
The login endpoint has no rate limiting, making it vulnerable to brute-force attacks.
An attacker can try unlimited password combinations.

### Fix
Add rate limiting middleware (e.g., express-rate-limit):
- Max 5 attempts per IP per 15 minutes
- Return 429 Too Many Requests when exceeded
- Log failed attempts for monitoring
