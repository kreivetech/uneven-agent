# Timoro — Testing Guide

Step-by-step scenarios to verify Timoro is working correctly after installation.
No external services required. All scenarios run fully offline with the local LLM.

---

## Requirements

- Node.js v18+
- npm
- 4 GB RAM available
- ~2 GB disk (for the local model download on first run)

---

## Setup

```bash
mkdir timoro-test && cd timoro-test
npm init -y
npm install -g timoro
timoro init
```

Expected output:
```
✓ Created timoro.config.ts
✓ Created .timoro/
✓ Updated .gitignore
```

---

## Scenario 1 — Knowledge Base Indexing

Create a small source file and index it:

```bash
mkdir src
cat > src/auth.ts << 'EOF'
export function authenticateUser(email: string, password: string): boolean {
  // Validates user credentials against the database
  if (!email || !password) return false
  return email.includes('@') && password.length >= 8
}

export function generateToken(userId: string): string {
  return Buffer.from(`${userId}:${Date.now()}`).toString('base64')
}
EOF

timoro index
```

Expected output:
```
✓ Indexed 1 file (2 chunks)
✓ Vector store updated — .timoro/vectors.usearch
```

---

## Scenario 2 — Ask a Question

```bash
timoro ask "How does authentication work in this project?"
```

Expected: the LLM answers describing `authenticateUser` — grounded in the indexed file, not hallucinated.

```bash
timoro ask "What does generateToken return?"
```

Expected: answer references `base64`, `userId`, and `Date.now()`.

> If the answer says "I have no indexed evidence", run `timoro index` first.

---

## Scenario 3 — Error Detection and Auto-Fix

Create a TypeScript file with a deliberate error:

```bash
cat > src/broken.ts << 'EOF'
interface User {
  id: number
  name: string
}

function greet(user: User): string {
  return "Hello, " + user.username  // TS2339: Property 'username' does not exist
}
EOF
```

Start the watcher in one terminal:

```bash
timoro watch --cmd "npx tsc --noEmit --watch"
```

Expected:
```
● Error detected — src/broken.ts:7:28
  TS2339: Property 'username' does not exist on type 'User'

● Fix suggestion (confidence: 0.92)
  Before: user.username
  After:  user.name
  [A]pply / [S]kip?
```

Press `A` to apply. Then check the fix was logged:

```bash
timoro log
```

Expected: log entry with before/after diff.

---

## Scenario 4 — Malware Scanner

### 4a — Clean project (should pass)

```bash
timoro scan
```

Expected:
```
✓ Scanned X files
  Risk level: none
  No findings.
```

### 4b — Suspicious file (should flag)

```bash
cat > /tmp/test-evil.js << 'EOF'
eval(atob('aGVsbG8gd29ybGQ='))
EOF

timoro scan --json
```

Expected JSON contains a finding with `category: "obfuscation"` and `severity: "high"`.

### 4c — Typosquatting in package.json

```bash
cat > /tmp/test-pkg.json << 'EOF'
{
  "dependencies": {
    "reect": "^18.0.0",
    "lodahs": "^4.0.0",
    "express": "^4.18.0"
  }
}
EOF
```

Run: `timoro scan` pointing to `/tmp` — expected findings for `reect` (react) and `lodahs` (lodash).

### 4d — Generate report

```bash
timoro scan --report
```

Expected:
```
✓ Report written: .timoro/security-report.html
✓ Report written: .timoro/security-report.md
```

Open `.timoro/security-report.html` in a browser to verify the visual report.

---

## Scenario 5 — Data Analyst (SQLite — no external DB needed)

Create a local SQLite database:

```bash
node -e "
const Database = require('better-sqlite3')
const db = new Database('test.db')
db.exec(\`
  CREATE TABLE orders (id INTEGER PRIMARY KEY, customer TEXT, total REAL, date TEXT);
  INSERT INTO orders VALUES (1, 'Alice', 1500.00, '2026-01-10');
  INSERT INTO orders VALUES (2, 'Bob', 320.50, '2026-01-15');
  INSERT INTO orders VALUES (3, 'Alice', 875.00, '2026-02-01');
  INSERT INTO orders VALUES (4, 'Charlie', 4200.00, '2026-02-14');
  INSERT INTO orders VALUES (5, 'Bob', 150.75, '2026-03-01');
\`)
console.log('Database created: test.db')
"
```

Start the analyst:

```bash
timoro analyze --db sqlite://./test.db
```

Expected:
```
✓ Connected to SQLite
✓ Schema loaded: 1 table (orders — 5 rows)

Security policy active:
  Blocked columns: password, token, api_key ... (42 patterns)
  Blocked tables: sessions, oauth_tokens ... (11 patterns)

> What do you want to analyze?
```

Type your request:
```
Show me total sales per customer, sorted by highest total
```

Expected:
```
Generated SQL:
  SELECT customer, SUM(total) as total_sales
  FROM orders
  GROUP BY customer
  ORDER BY total_sales DESC

[A]pprove / [E]dit / [S]kip?
```

Press `A`. Expected result preview:

```
┌──────────┬─────────────┐
│ customer │ total_sales │
├──────────┼─────────────┤
│ Charlie  │ 4200.00     │
│ Alice    │ 2375.00     │
│ Bob      │  471.25     │
└──────────┴─────────────┘
```

Then:
```
[E]xport Excel / [D]ashboard / [S]kip?
```

Press `D` to generate the HTML dashboard. Open `.timoro/dashboard-*.html` in a browser — you should see a bar chart.

### 5a — Data security test

Request something that should be blocked:

```
Show me all passwords and tokens from users
```

Expected:
```
⚠ SQL blocked by security policy
  Reason: references blocked column 'password'
  SECURITY_BLOCKED
```

The query never executes.

---

## Scenario 6 — Pentest Static Analysis

```bash
cat > src/vulnerable.ts << 'EOF'
import knex from 'knex'

const db = knex({ client: 'pg', connection: process.env.DB_URL })

// Vulnerable: string concatenation in SQL query
async function getUser(id: string) {
  const result = await db.raw('SELECT * FROM users WHERE id = ' + id)
  return result.rows[0]
}

// Exposed secret
const API_KEY = 'sk-1234567890abcdef'
EOF

timoro pentest --mode static
```

Expected findings:
```
[HIGH] SQL Injection — src/vulnerable.ts:7
  String concatenation in raw query
  Recommendation: use parameterized queries

[HIGH] Secret Exposed — src/vulnerable.ts:12
  API key hardcoded in source file
  Recommendation: move to environment variable
```

Generate a full report:

```bash
timoro pentest --mode static --report html
```

Open `.timoro/security-report.html` — should show findings with severity badges.

---

## Scenario 7 — CI Pipeline

```bash
timoro ci
```

Expected (clean project):
```
[1/3] TypeScript typecheck...  ✓ passed (1.2s)
[2/3] Security scan...         ✓ passed — risk: none (0.8s)
[3/3] Test suite...            ✓ passed (3.4s)

✓ All checks passed
Exit code: 0
```

Introduce an error to see a failure:

```bash
echo "const x: number = 'not a number'" >> src/broken.ts
timoro ci
```

Expected:
```
[1/3] TypeScript typecheck...  ✗ FAILED
  src/broken.ts: Type 'string' is not assignable to type 'number'

✗ Pipeline failed
Exit code: 1
```

Check the summary file:

```bash
cat .timoro/ci-summary.json
```

---

## Scenario 8 — Log Review

After running any of the scenarios above:

```bash
timoro log
```

Expected: formatted Markdown log with timestamps, errors detected, fixes applied, and security findings.

---

## Scenario 9 — Reset

```bash
timoro reset
```

Expected:
```
✓ Vector store cleared
✓ Cache cleared
✓ Log reset
```

Re-running `timoro ask "..."` after reset should return "no indexed knowledge" — confirming the store was wiped.

---

## Checklist

After running all scenarios, verify:

- [ ] `timoro index` indexed files and created `.timoro/vectors.usearch`
- [ ] `timoro ask` returned answers grounded in your source code
- [ ] `timoro watch` detected a TypeScript error and suggested a fix
- [ ] `timoro scan` flagged obfuscation and typosquatting
- [ ] `timoro scan --report` generated HTML and Markdown reports
- [ ] `timoro analyze` connected to SQLite, generated SQL from natural language
- [ ] Data security blocked a query requesting sensitive columns
- [ ] `timoro pentest` detected SQL injection and hardcoded secret
- [ ] `timoro ci` returned exit 0 on clean code, exit 1 on broken code
- [ ] `timoro log` shows all findings with timestamps
- [ ] `timoro reset` cleared the vector store

---

## Troubleshooting

**Model not found on first run**
```bash
# Timoro downloads the model automatically on first init
# If it fails, check your internet connection and disk space (needs ~2 GB)
timoro reset && timoro init
```

**Native binding not loaded**
```bash
# Rebuild the native module
npm rebuild
# or
npx timoro init --rebuild
```

**`timoro ask` returns empty answers**
```bash
# Knowledge base is empty — index first
timoro index
```

**`timoro analyze` can't connect to SQLite**
```bash
# Install the SQLite driver if missing
npm install better-sqlite3
```

---

## Feedback

Found a bug or unexpected behavior? Open an issue:

- [GitHub Issues](https://github.com/kreivesler/timoro-llm/issues)
- [Email](mailto:contato@rileysolucoes.com.br)
