/**
 * DashboardGenerator — generates a self-contained HTML dashboard from query results.
 *
 * Detects the best chart type from the data shape:
 *   - Date/time column + numeric → line chart (time series)
 *   - ≤ 20 rows + 1 numeric + 1 categorical → bar chart
 *   - 2 columns (label + value) → doughnut chart
 *   - 2+ numeric columns → scatter / multi-line
 *   - Fallback → sortable data table
 *
 * Output is a single self-contained HTML file (Chart.js via CDN).
 * No server needed — open in any browser or embed in PowerBI as web content.
 */

import * as fs from 'fs/promises'
import * as path from 'path'
import type { QueryResult } from './data-analyst/index.js'

export type ChartType = 'line' | 'bar' | 'doughnut' | 'scatter' | 'table'

export interface DashboardOptions {
  outputDir: string
  fileName?: string
  title?: string
  /** Force a specific chart type instead of auto-detecting */
  forceChartType?: ChartType
}

export interface DashboardResult {
  filePath: string
  chartType: ChartType
}

export class DashboardGenerator {
  async generate(result: QueryResult, options: DashboardOptions): Promise<DashboardResult> {
    await fs.mkdir(options.outputDir, { recursive: true })

    const chartType = options.forceChartType ?? detectChartType(result)
    const title = options.title ?? 'Data Analysis Dashboard'
    const fileName = options.fileName ?? `dashboard-${timestamp()}.html`
    const filePath = path.join(options.outputDir, fileName)

    const html = buildHtml(result, chartType, title)
    await fs.writeFile(filePath, html, 'utf-8')

    return { filePath, chartType }
  }
}

// ─── Chart type detection ─────────────────────────────────────────────────────

function detectChartType(result: QueryResult): ChartType {
  const { columns, rows } = result
  if (rows.length === 0 || columns.length === 0) return 'table'

  // Sample up to 5 rows so that a null in rows[0] doesn't misclassify a numeric column
  const sample = rows.slice(0, 5)
  const firstNonNull = (col: string) => sample.find(r => r[col] !== null && r[col] !== undefined)?.[col]
  const numericCols = columns.filter(c => isNumeric(firstNonNull(c)))
  const dateCols    = columns.filter(c => isDateLike(c, firstNonNull(c)))
  const textCols    = columns.filter(c => !numericCols.includes(c) && !dateCols.includes(c))

  // Time series: date + at least one numeric
  if (dateCols.length >= 1 && numericCols.length >= 1) return 'line'

  // Two columns: label + value → doughnut (best for proportion)
  if (columns.length === 2 && textCols.length === 1 && numericCols.length === 1 && rows.length <= 15) {
    return 'doughnut'
  }

  // Categorical x + one numeric + not too many rows → bar
  if (textCols.length >= 1 && numericCols.length === 1 && rows.length <= 50) return 'bar'

  // Two numeric columns → scatter
  if (numericCols.length >= 2) return 'scatter'

  return 'table'
}

function isNumeric(v: unknown): boolean {
  return typeof v === 'number' || (typeof v === 'string' && v !== '' && !isNaN(Number(v)))
}

function isDateLike(colName: string, value: unknown): boolean {
  const nameHint = /date|time|month|year|week|day|created|updated|at$/i.test(colName)
  const valueHint = value instanceof Date ||
    (typeof value === 'string' && /^\d{4}-\d{2}/.test(value))
  return nameHint || valueHint
}

// ─── HTML generation ──────────────────────────────────────────────────────────

function buildHtml(result: QueryResult, chartType: ChartType, title: string): string {
  const { columns, rows } = result
  const date = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC'

  const chartSection = chartType === 'table'
    ? buildTableSection(columns, rows)
    : buildChartSection(result, chartType)

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(title)}</title>
  <script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js"></script>
  <style>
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
    canvas { max-height: 400px; }
    /* Table */
    .tbl-wrap { overflow-x: auto; border-radius: 8px; border: 1px solid #e2e8f0; }
    table { width: 100%; border-collapse: collapse; font-size: 14px; background: #ffffff; }
    thead th { background: #f8fafc; color: #475569; font-weight: 600; padding: 12px 16px; text-align: left; border-bottom: 1px solid #e2e8f0; cursor: pointer; user-select: none; }
    thead th:hover { background: #f1f5f9; }
    tbody td { padding: 12px 16px; border-bottom: 1px solid #f1f5f9; color: #334155; }
    tbody tr:hover { background: #f8fafc; }
    /* Search */
    .search-bar { display: flex; gap: 12px; margin-bottom: 20px; }
    .search-bar input { flex: 1; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 16px; color: #1e293b; font-size: 14px; outline: none; transition: border-color 0.2s; }
    .search-bar input:focus { border-color: #3b82f6; box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.1); }
    /* Stats */
    .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 20px; }
    .stat { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 24px; transition: transform 0.2s; }
    .stat:hover { transform: translateY(-2px); }
    .stat .value { font-size: 32px; font-weight: 800; color: #0f172a; letter-spacing: -0.03em; }
    .stat .label { font-size: 13px; font-weight: 500; color: #64748b; margin-top: 4px; }
    footer { text-align: center; color: #94a3b8; font-size: 13px; padding: 48px 24px; border-top: 1px solid #e2e8f0; background: #ffffff; }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>${esc(title)}</h1>
      <div class="meta">
        <span class="badge">Uneven Data Intelligence</span>
        <span class="badge">${date}</span>
        <span class="badge">${rows.length} records</span>
        <span class="badge">${columns.length} features</span>
      </div>
    </div>
    <div style="text-align: right">
      <p style="font-weight: 600; color: #3b82f6;">Clean Dashboard v2</p>
      <p>Autonomous Analysis</p>
    </div>
  </header>

  <div class="container">
    <!-- Stats row -->
    <div class="card">
      <h2>Summary</h2>
      <div class="stats">
        ${buildStatCards(result)}
      </div>
    </div>

    <!-- Chart or table -->
    <div class="card">
      <h2>${chartType === 'table' ? 'Data Table' : 'Chart'}</h2>
      ${chartSection}
    </div>

    <!-- Full data table (always shown below chart) -->
    ${chartType !== 'table' ? `<div class="card"><h2>Raw Data</h2>${buildTableSection(columns, rows)}</div>` : ''}
  </div>

  <footer>Uneven Data Analyst — open in any browser or import as Power BI web content</footer>

  <script>
    // Table sort + filter
    (function() {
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

      // Search filter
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
  </script>
</body>
</html>`
}

function buildChartSection(result: QueryResult, chartType: ChartType): string {
  const { columns, rows } = result
  const sample = rows[0] ?? {}

  const numericCols = columns.filter(c => isNumeric(sample[c]))
  const dateCols    = columns.filter(c => isDateLike(c, sample[c]))
  const textCols    = columns.filter(c => !numericCols.includes(c) && !dateCols.includes(c))

  const labelCol = dateCols[0] ?? textCols[0] ?? columns[0]
  const labels = rows.map(r => String(r[labelCol] ?? ''))

  const COLORS = [
    '#38bdf8','#818cf8','#34d399','#fbbf24','#f87171',
    '#c084fc','#2dd4bf','#fb923c','#a3e635','#e879f9',
  ]

  let datasets: object[]

  if (chartType === 'scatter') {
    const xCol = numericCols[0]
    const yCols = numericCols.slice(1, 4)
    datasets = yCols.map((yCol, i) => ({
      label: yCol,
      data: rows.map(r => ({ x: Number(r[xCol]), y: Number(r[yCol]) })),
      backgroundColor: COLORS[i % COLORS.length] + 'CC',
      pointRadius: 4,
    }))
  } else {
    const valueCols = numericCols.slice(0, 4)
    datasets = valueCols.map((col, i) => ({
      label: col,
      data: rows.map(r => Number(r[col])),
      backgroundColor: chartType === 'doughnut'
        ? rows.map((_, ri) => COLORS[ri % COLORS.length] + 'CC')
        : COLORS[i % COLORS.length] + 'CC',
      borderColor: COLORS[i % COLORS.length],
      borderWidth: chartType === 'line' ? 2 : 1,
      fill: false,
      tension: 0.3,
    }))
  }

  // Escape </script> inside JSON to prevent premature termination of the
  // surrounding <script> block when database values contain that sequence.
  const escapeScript = (json: string) => json.replace(/<\/script>/gi, '<\\/script>')

  const chartData = escapeScript(JSON.stringify({
    labels: chartType === 'scatter' ? undefined : labels,
    datasets,
  }))

  const chartOptions = escapeScript(JSON.stringify({
    responsive: true,
    plugins: {
      legend: { labels: { color: '#94a3b8' } },
      tooltip: { mode: 'index' },
    },
    scales: chartType === 'doughnut' ? undefined : {
      x: { ticks: { color: '#64748b' }, grid: { color: '#e2e8f0' } },
      y: { ticks: { color: '#64748b' }, grid: { color: '#e2e8f0' } },
    },
  }))

  return `<canvas id="mainChart"></canvas>
<script>
  new Chart(document.getElementById('mainChart'), {
    type: ${JSON.stringify(chartType)},
    data: ${chartData},
    options: ${chartOptions}
  })
</script>`
}

function buildTableSection(columns: string[], rows: Record<string, unknown>[]): string {
  const tableId = `tbl-${Math.random().toString(36).slice(2, 8)}`
  const headers = columns.map(c => `<th>${esc(c)}</th>`).join('')
  const bodyRows = rows.map(row =>
    `<tr>${columns.map(c => `<td>${esc(String(row[c] ?? ''))}</td>`).join('')}</tr>`
  ).join('\n')

  return `<div class="search-bar">
  <input type="text" data-table="${tableId}" placeholder="Filter rows…">
</div>
<div class="tbl-wrap">
  <table id="${tableId}" data-sortable>
    <thead><tr>${headers}</tr></thead>
    <tbody>${bodyRows}</tbody>
  </table>
</div>`
}

function buildStatCards(result: QueryResult): string {
  const { columns, rows } = result
  if (rows.length === 0) return ''

  const sample = rows[0]
  const numericCols = columns.filter(c => isNumeric(sample[c])).slice(0, 4)
  const cards: string[] = []

  // Row count
  cards.push(`<div class="stat"><div class="value">${rows.length.toLocaleString()}</div><div class="label">Total Rows</div></div>`)

  for (const col of numericCols) {
    const values = rows.map(r => Number(r[col])).filter(n => !isNaN(n))
    if (values.length === 0) continue
    const sum = values.reduce((a, b) => a + b, 0)
    const avg = sum / values.length
    const display = Number.isInteger(avg) ? avg.toLocaleString() : avg.toFixed(2)
    cards.push(`<div class="stat"><div class="value">${display}</div><div class="label">Avg ${esc(col)}</div></div>`)
    const sumDisplay = Number.isInteger(sum) ? sum.toLocaleString() : sum.toFixed(2)
    cards.push(`<div class="stat"><div class="value">${sumDisplay}</div><div class="label">Total ${esc(col)}</div></div>`)
  }

  return cards.slice(0, 5).join('\n')
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function timestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
}
