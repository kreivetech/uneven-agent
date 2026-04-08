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
import type { QueryResult } from './data-analyst.js'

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

  const sample = rows[0]
  const numericCols = columns.filter(c => isNumeric(sample[c]))
  const dateCols    = columns.filter(c => isDateLike(c, sample[c]))
  const textCols    = columns.filter(c => !isNumeric(sample[c]) && !dateCols.includes(c))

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
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #0f172a; color: #e2e8f0; min-height: 100vh; }
    header { background: linear-gradient(135deg, #1e3a5f 0%, #1a56db 100%); padding: 24px 32px; }
    header h1 { font-size: 22px; font-weight: 700; letter-spacing: -0.3px; }
    header p  { color: #93c5fd; font-size: 13px; margin-top: 4px; }
    .meta { display: flex; gap: 16px; margin-top: 10px; }
    .badge { background: rgba(255,255,255,0.15); border-radius: 12px; padding: 2px 10px; font-size: 12px; }
    .container { max-width: 1200px; margin: 0 auto; padding: 28px 20px; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 24px; margin-bottom: 24px; }
    .card h2 { font-size: 15px; font-weight: 600; color: #94a3b8; margin-bottom: 16px; text-transform: uppercase; letter-spacing: 0.5px; }
    canvas { max-height: 420px; }
    /* Table */
    .tbl-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    thead th { background: #1e3a5f; color: #93c5fd; font-weight: 600; padding: 10px 12px; text-align: left; position: sticky; top: 0; cursor: pointer; user-select: none; }
    thead th:hover { background: #1a4070; }
    tbody td { padding: 8px 12px; border-bottom: 1px solid #1e293b; }
    tbody tr:nth-child(even) { background: #1a2540; }
    tbody tr:hover { background: #243355; }
    /* Search */
    .search-bar { display: flex; gap: 10px; margin-bottom: 16px; }
    .search-bar input { flex: 1; background: #0f172a; border: 1px solid #334155; border-radius: 8px; padding: 8px 14px; color: #e2e8f0; font-size: 14px; outline: none; }
    .search-bar input:focus { border-color: #1a56db; }
    /* Stats */
    .stats { display: flex; gap: 16px; flex-wrap: wrap; }
    .stat { background: #0f172a; border: 1px solid #334155; border-radius: 8px; padding: 14px 20px; flex: 1; min-width: 120px; }
    .stat .value { font-size: 28px; font-weight: 700; color: #38bdf8; }
    .stat .label { font-size: 12px; color: #64748b; margin-top: 2px; }
    footer { text-align: center; color: #475569; font-size: 12px; padding: 24px; }
  </style>
</head>
<body>
  <header>
    <h1>${esc(title)}</h1>
    <div class="meta">
      <span class="badge">Generated by Timoro</span>
      <span class="badge">${date}</span>
      <span class="badge">${rows.length} rows · ${columns.length} columns</span>
      <span class="badge">Chart: ${chartType}</span>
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

  <footer>Timoro Data Analyst — open in any browser or import as Power BI web content</footer>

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

  const chartData = JSON.stringify({
    labels: chartType === 'scatter' ? undefined : labels,
    datasets,
  })

  const chartOptions = JSON.stringify({
    responsive: true,
    plugins: {
      legend: { labels: { color: '#94a3b8' } },
      tooltip: { mode: 'index' },
    },
    scales: chartType === 'doughnut' ? undefined : {
      x: { ticks: { color: '#64748b' }, grid: { color: '#1e293b' } },
      y: { ticks: { color: '#64748b' }, grid: { color: '#334155' } },
    },
  })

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
