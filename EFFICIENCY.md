# Uneven AI: Token Economics & Performance

Uneven AI was built from the ground up with a core philosophy: **Protect your wallet and maximize your API quotas**. 

By utilizing a Hybrid Intelligence architecture, Uneven AI performs the heavy lifting, code scanning, and data processing completely locally on your machine. External AI providers are only invoked for the final semantic reasoning. This prevents massive codebases from being blindly sent to the cloud, resulting in unprecedented speed and cost-efficiency.

Here is what you can expect when using Uneven AI's core features:

---

## 1. Interactive Commands (`ask`, `askf`, `explain`)
When you ask a question about your project or request a massive architectural plan, traditional AI tools send your entire codebase to the cloud, burning hundreds of thousands of tokens per prompt.

**How Uneven delivers:**
* Uneven uses local semantic search to instantly find only the 3 to 5 files that actually matter to your question.
* It strictly limits the context window, truncating irrelevant lines before making the request.
* **The Result:** You save up to **98% of input tokens**. A query that would normally consume 500,000 tokens is reduced to less than 12,000, returning answers in 2 to 5 seconds.

## 2. Security Audits (`pentest`)
Scanning a project for vulnerabilities (OWASP, SQL Injections, Secrets) is historically the most expensive task for an AI, both in time and token cost.

**How Uneven delivers:**
* 100% of the raw vulnerability scanning and dependency auditing is executed instantly on your local CPU. 
* The external AI is only invoked at the very end to filter out false positives and write the final Executive Summary.
* **The Result:** **99.9% token savings and 50x speed acceleration**. An audit that would cost millions of tokens to read every file is completed using less than 1,000 tokens total.

## 3. Data Analyst & BI (`analyze`)
When generating SQL queries and interactive dashboards from your database, privacy and cost are the primary concerns.

**How Uneven delivers:**
* Uneven inspects your database structure locally and automatically masks sensitive information (PII).
* **Zero database records (rows) are ever sent to the AI**. The AI only receives the structural schema to understand how to build the query.
* All mathematical processing and chart rendering happens locally.
* **The Result:** Maximum data privacy and zero token bloat. You only pay for a few hundred tokens to generate the query, rather than paying for massive data payloads.

## 4. Development & Auto-Fix (`fix`, `watch`)
When a bug occurs, developers need an immediate fix without rewriting the entire file.

**How Uneven delivers:**
* The automated agent surgically isolates the exact 40 lines of code surrounding the error.
* It forces the AI to only output the exact code block that needs to be replaced, rather than regenerating the entire file.
* **The Result:** **90% savings on output tokens**. Fixes are generated and applied in under 3 seconds, keeping your workflow completely uninterrupted.

---

### Summary
Uneven AI delivers a **90% to 98% reduction in overall token consumption** compared to traditional AI coding assistants. By acting as the intelligent bridge between your local machine and the cloud, it ensures that your API quotas last significantly longer, while delivering instant, production-ready results.
