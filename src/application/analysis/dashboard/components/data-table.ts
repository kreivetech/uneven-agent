import { QueryResult } from '../../data-analyst/index.js'
import { DashboardComponent } from '../types.js'
import { esc, humanize, formatValue } from '../../../../utils/dashboard-helpers.js'

export function renderTableComponent(result: QueryResult, config: DashboardComponent['config'] = {}): string {
  const title = config?.title ?? 'Data Explorer'
  const subtitle = config?.subtitle ?? 'Detailed record-level inspection'
  const span = config?.colSpan ?? 12

  return `
  <section class="bg-[var(--card-bg)] border border-[var(--border)] rounded-[1.5rem] p-6 backdrop-blur-xl col-span-12 lg:col-span-${span}">
    <div class="flex items-center justify-between mb-6">
      <div class="flex items-center space-x-3">
        <div class="p-2 bg-[var(--bg-main)] rounded-xl border border-[var(--border)] text-[var(--text-muted)]">
          <i data-lucide="table" class="w-5 h-5"></i>
        </div>
        <div>
          <h2 class="text-lg font-bold text-[var(--text-main)] tracking-tight">${esc(config?.title ?? 'Data Explorer')}</h2>
          <p class="text-[var(--text-muted)] text-xs font-medium">${esc(config?.subtitle ?? 'Granular records')}</p>
        </div>
      </div>
    </div>
    ${buildTableSection(result.columns, result.rows)}
  </section>`
}

function buildTableSection(columns: string[], rows: Record<string, unknown>[]): string {
  const tableId = `tbl-${Math.random().toString(36).slice(2, 8)}`
  const headers = columns.map(c => `<th class="px-4 py-3 text-left text-[10px] font-black text-[var(--text-muted)] uppercase tracking-[0.1em] border-b border-[var(--border)] cursor-pointer hover:text-blue-400 transition-colors">${esc(humanize(c))}</th>`).join('')
  const bodyRows = rows.map(row =>
    `<tr class="group hover:bg-blue-500/5 transition-all duration-300">
      ${columns.map(c => `<td class="px-4 py-3 whitespace-nowrap text-xs text-[var(--text-main)] font-medium border-b border-[var(--border)]/50 group-last:border-none" data-value="${esc(String(row[c] ?? ''))}">${esc(formatValue(row[c], c))}</td>`).join('')}
    </tr>`
  ).join('\n')

  return `
  <div class="mb-6">
    <div class="relative group">
      <div class="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
        <i data-lucide="search" class="w-4 h-4 text-[var(--text-muted)] group-focus-within:text-blue-500 transition-colors"></i>
      </div>
      <input type="text" data-table="${tableId}" class="block w-full pl-11 pr-4 py-3 border border-[var(--border)] rounded-xl leading-5 bg-[var(--bg-main)] text-[var(--text-main)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-4 focus:ring-blue-500/10 focus:border-blue-500 text-xs transition-all" placeholder="Search data points...">
    </div>
  </div>
  <div class="overflow-hidden border border-[var(--border)] rounded-xl bg-[var(--bg-main)]/50">
    <div class="overflow-x-auto">
      <table id="${tableId}" data-sortable class="min-w-full divide-y divide-[var(--border)]">
        <thead class="bg-[var(--bg-main)]"><tr>${headers}</tr></thead>
        <tbody class="divide-y divide-[var(--border)]/50">${bodyRows}</tbody>
      </table>
    </div>
  </div>`
}
