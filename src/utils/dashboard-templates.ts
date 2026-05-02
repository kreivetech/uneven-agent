/**
 * Dashboard Templates — static CSS, JS, and HTML structure for the dashboard.
 */

export const DASHBOARD_CSS = `
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f8fafc; color: #1e293b; min-height: 100vh; line-height: 1.5; }
  header { background: #ffffff; padding: 32px 40px; border-bottom: 1px solid #e2e8f0; display: flex; justify-content: space-between; align-items: flex-start; }
  header h1 { font-size: 24px; font-weight: 700; color: #0f172a; letter-spacing: -0.02em; }
  header p { color: #64748b; font-size: 14px; margin-top: 4px; }
  .meta { display: flex; gap: 8px; margin-top: 12px; flex-wrap: wrap; }
  .badge { background: #f1f5f9; color: #475569; border: 1px solid #e2e8f0; border-radius: 6px; padding: 4px 12px; font-size: 12px; font-weight: 500; }
  .container { max-width: 1200px; margin: 0 auto; padding: 40px 20px; }
  .card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 32px; margin-bottom: 32px; box-shadow: 0 1px 3px rgba(0,0,0,0.05); }
  .card h2 { font-size: 14px; font-weight: 600; color: #64748b; margin-bottom: 24px; text-transform: uppercase; letter-spacing: 0.05em; }
  canvas { max-height: 400px; width: 100% !important; }
  .tbl-wrap { overflow-x: auto; border-radius: 8px; border: 1px solid #e2e8f0; }
  table { width: 100%; border-collapse: collapse; font-size: 14px; background: #ffffff; }
  thead th { background: #f8fafc; color: #475569; font-weight: 600; padding: 12px 16px; text-align: left; border-bottom: 1px solid #e2e8f0; cursor: pointer; user-select: none; }
  thead th:hover { background: #f1f5f9; }
  tbody td { padding: 12px 16px; border-bottom: 1px solid #f1f5f9; color: #334155; }
  tbody tr:hover { background: #f8fafc; }
  .search-bar { display: flex; gap: 12px; margin-bottom: 20px; }
  .search-bar input { flex: 1; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 16px; color: #1e293b; font-size: 14px; outline: none; transition: border-color 0.2s; }
  .search-bar input:focus { border-color: #3b82f6; box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.1); }
  .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 20px; }
  .stat { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 24px; transition: transform 0.2s; }
  .stat:hover { transform: translateY(-2px); }
  .stat .value { font-size: 32px; font-weight: 800; color: #0f172a; letter-spacing: -0.03em; }
  .stat .label { font-size: 13px; font-weight: 500; color: #64748b; margin-top: 4px; }
  footer { text-align: center; color: #94a3b8; font-size: 13px; padding: 48px 24px; border-top: 1px solid #e2e8f0; background: #ffffff; }
`;

export const DASHBOARD_SCRIPTS = `
  (function() {
    // Table sort logic
    const tables = document.querySelectorAll('table[data-sortable]')
    tables.forEach(table => {
      let sortCol = -1, sortDir = 1
      const tbody = table.querySelector('tbody')
      const headers = table.querySelectorAll('thead th')

      headers.forEach((th, i) => {
        th.addEventListener('click', () => {
          if (sortCol === i) sortDir *= -1
          else { sortCol = i; sortDir = 1 }
          const rows = [...tbody.querySelectorAll('tr')]
          rows.sort((a, b) => {
            const av = a.cells[i]?.textContent ?? ''
            const bv = b.cells[i]?.textContent ?? ''
            const an = parseFloat(av), bn = parseFloat(bv)
            const cmp = !isNaN(an) && !isNaN(bn) ? an - bn : av.localeCompare(bv)
            return cmp * sortDir
          })
          rows.forEach(r => tbody.appendChild(r))
          headers.forEach(h => h.textContent = h.textContent.replace(/ [▲▼]$/, ''))
          th.textContent += sortDir === 1 ? ' ▲' : ' ▼'
        })
      })
    })

    // Search filter logic
    const searchInputs = document.querySelectorAll('input[data-table]')
    searchInputs.forEach(input => {
      const tableId = input.getAttribute('data-table')
      const table = document.getElementById(tableId)
      if (!table) return
      input.addEventListener('input', () => {
        const q = input.value.toLowerCase()
        table.querySelectorAll('tbody tr').forEach(row => {
          row.style.display = row.textContent.toLowerCase().includes(q) ? '' : 'none'
        })
      })
    })
  })()
`;

export const CHART_JS_CDN = 'https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js';

/**
 * Generates a portable Node.js viewer script for the dashboard.
 * Used by ReportPackager to create standalone executables.
 */
export function buildReportViewerScript(html: string, title: string): string {
  // Escape backticks and backslashes for safe embedding in a template literal
  const escapedHtml = html
    .replace(/\\/g, '\\\\')
    .replace(/`/g, '\\`')
    .replace(/\$\{/g, '\\${');

  return `#!/usr/bin/env node
'use strict';
/**
 * Uneven Dashboard Viewer — generated portable report.
 * Listens only on 127.0.0.1 (not reachable from network).
 */
const http = require('http');
const { exec } = require('child_process');
const os = require('os');

const TITLE = ${JSON.stringify(title)};
const HTML = \`${escapedHtml}\`;
const TIMEOUT_MS = 30 * 60 * 1000; // 30 mins

let inactivityTimer;
function resetTimer(server) {
  clearTimeout(inactivityTimer);
  inactivityTimer = setTimeout(() => {
    server.close(() => process.exit(0));
  }, TIMEOUT_MS);
}

const server = http.createServer((req, res) => {
  resetTimer(server);
  if (req.url === '/close') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('Dashboard closed.');
    setTimeout(() => { server.close(() => process.exit(0)); }, 300);
    return;
  }
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
    return;
  }
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': "default-src 'self' 'unsafe-inline' 'unsafe-eval'; img-src 'self' data:; connect-src 'none'",
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  });
  res.end(HTML);
});

server.listen(0, '127.0.0.1', () => {
  const { port } = server.address();
  const url = \`http://127.0.0.1:\${port}\`;

  console.log('\\n  Uneven Dashboard Report\\n  ' + '─'.repeat(40));
  console.log('  Title    : ' + TITLE);
  console.log('  URL      : ' + url + '\\n');

  const platform = os.platform();
  const cmd = platform === 'win32' ? \`start "" "\${url}"\` : platform === 'darwin' ? \`open "\${url}"\` : \`xdg-open "\${url}"\`;
  exec(cmd);
  resetTimer(server);
});

process.on('SIGINT', () => server.close(() => process.exit(0)));
`;
}

/**
 * Generates a clean, standalone HTML report for security findings.
 */
export function buildSecurityHtmlReport(data: {
  projectName: string
  target: string
  date: string
  findings: any[]
  summary: any
  riskLevel: { label: string; color: string }
  severityBadges: Record<string, string>
}): string {
  const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const rows = data.findings.map((f, i) => `
    <tr>
      <td>${i + 1}</td>
      <td>${data.severityBadges[f.severity]}</td>
      <td>${esc(f.type)}</td>
      <td>${esc(f.message)}</td>
      <td>${f.file ? `<code>${esc(f.file)}${f.line ? `:${esc(String(f.line))}` : ''}</code>` : '—'}</td>
      <td>${f.cvss != null ? f.cvss.toFixed(1) : '—'}</td>
      <td>${esc(f.recommendation)}</td>
    </tr>`).join('\n');

  const remediation = data.findings
    .filter(f => f.severity === 'critical' || f.severity === 'high')
    .map(f => `<li>${data.severityBadges[f.severity]} <strong>${esc(f.type)}</strong> — ${esc(f.recommendation)}</li>`)
    .join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Security Report — ${esc(data.projectName)}</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; font-size: 14px; color: #24292e; background: #f6f8fa; }
    .container { max-width: 1100px; margin: 0 auto; padding: 32px 16px; }
    header { background: #24292e; color: #fff; padding: 24px 32px; border-radius: 8px; margin-bottom: 24px; }
    header h1 { font-size: 22px; font-weight: 700; }
    header p { color: #8b949e; margin-top: 4px; font-size: 13px; }
    .risk-banner { display: inline-block; margin-top: 12px; padding: 4px 14px; border-radius: 4px; font-weight: 700; font-size: 13px; color: #fff; background: ${data.riskLevel.color}; }
    .summary-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 12px; margin-bottom: 24px; }
    .summary-card { background: #fff; border: 1px solid #e1e4e8; border-radius: 8px; padding: 16px; text-align: center; }
    .summary-card .count { font-size: 32px; font-weight: 700; }
    .summary-card .label { font-size: 12px; color: #6a737d; margin-top: 4px; }
    .summary-card.critical .count { color: #d73a49; }
    .summary-card.high .count { color: #e36209; }
    .summary-card.medium .count { color: #b08800; }
    .summary-card.low .count { color: #0075ca; }
    .summary-card.info .count { color: #6f42c1; }
    section { background: #fff; border: 1px solid #e1e4e8; border-radius: 8px; padding: 24px; margin-bottom: 20px; }
    section h2 { font-size: 18px; font-weight: 600; margin-bottom: 16px; padding-bottom: 8px; border-bottom: 1px solid #e1e4e8; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th { text-align: left; padding: 8px 12px; background: #f6f8fa; border: 1px solid #e1e4e8; font-weight: 600; }
    td { padding: 8px 12px; border: 1px solid #e1e4e8; vertical-align: top; }
    tr:nth-child(even) td { background: #fafbfc; }
    code { font-family: SFMono-Regular, Consolas, monospace; font-size: 12px; background: #f6f8fa; padding: 2px 4px; border-radius: 3px; border: 1px solid #e1e4e8; }
    ol { padding-left: 20px; }
    ol li { margin: 8px 0; }
    .empty { text-align: center; color: #28a745; padding: 24px; font-size: 16px; }
    footer { text-align: center; color: #6a737d; font-size: 12px; margin-top: 24px; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <h1>Security Report — ${esc(data.projectName)}</h1>
      <p>Target: ${esc(data.target)} &nbsp;·&nbsp; Generated: ${data.date} &nbsp;·&nbsp; Tool: Uneven Security Analyzer</p>
      <div class="risk-banner">${data.riskLevel.label}</div>
    </header>

    <div class="summary-grid">
      <div class="summary-card critical"><div class="count">${data.summary.critical}</div><div class="label">Critical</div></div>
      <div class="summary-card high"><div class="count">${data.summary.high}</div><div class="label">High</div></div>
      <div class="summary-card medium"><div class="count">${data.summary.medium}</div><div class="label">Medium</div></div>
      <div class="summary-card low"><div class="count">${data.summary.low}</div><div class="label">Low</div></div>
      <div class="summary-card info"><div class="count">${data.summary.info}</div><div class="label">Info</div></div>
    </div>

    <section>
      <h2>Findings</h2>
      ${data.findings.length === 0 ? '<div class="empty">✅ No security issues found.</div>' : `
      <table>
        <thead><tr><th>#</th><th>Severity</th><th>Type</th><th>Description</th><th>Location</th><th>CVSS</th><th>Remediation</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>`}
    </section>

    ${remediation ? `<section><h2>Remediation Plan</h2><ol>${remediation}</ol></section>` : ''}
    <footer>Generated by <strong>Uneven</strong> — Autonomous Local Development Agent</footer>
  </div>
</body>
</html>`;
}
