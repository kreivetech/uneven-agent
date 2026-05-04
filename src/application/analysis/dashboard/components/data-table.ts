import { QueryResult } from '../../data-analyst/index.js'
import { DashboardComponent } from '../types.js'
import { esc, humanize, formatValue } from '../../../../utils/dashboard-helpers.js'

export function renderTableComponent(result: QueryResult, config: DashboardComponent['config']): string {
  return `
  <section class="bg-slate-900/50 border border-slate-800 rounded-[2rem] p-10 backdrop-blur-xl">
    <div class="flex items-center justify-between mb-8">
      <div class="flex items-center space-x-4">
        <div class="p-3 bg-slate-800 rounded-2xl border border-slate-700 text-slate-400">
          <i data-lucide="table" class="w-6 h-6"></i>
        </div>
        <div>
          <h2 class="text-xl font-bold text-white tracking-tight">${esc(config.title ?? 'Data Explorer')}</h2>
          <p class="text-slate-500 text-sm font-medium">${esc(config.subtitle ?? 'Granular records')}</p>
        </div>
      </div>
    </div>
    ${buildTableSection(result.columns, result.rows)}
  </section>`
}

function buildTableSection(columns: string[], rows: Record<string, unknown>[]): string {
  const tableId = `tbl-${Math.random().toString(36).slice(2, 8)}`
  const headers = columns.map(c => `<th class="px-6 py-5 text-left text-[11px] font-black text-slate-500 uppercase tracking-[0.15em] border-b border-slate-800">${esc(humanize(c))}</th>`).join('')
  const bodyRows = rows.map(row =>
    `<tr class="group hover:bg-white/5 transition-all duration-300">
      ${columns.map(c => `<td class="px-6 py-5 whitespace-nowrap text-sm text-slate-400 font-semibold border-b border-slate-800/50 group-last:border-none" data-value="${esc(String(row[c] ?? ''))}">${esc(formatValue(row[c], c))}</td>`).join('')}
    </tr>`
  ).join('\n')

  return `
  <div class="mb-8">
    <div class="relative group">
      <div class="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
        <i data-lucide="search" class="w-4 h-4 text-slate-500 group-focus-within:text-blue-500 transition-colors"></i>
      </div>
      <input type="text" data-table="${tableId}" class="block w-full pl-12 pr-4 py-4 border border-slate-800 rounded-2xl leading-5 bg-slate-900/50 text-white placeholder-slate-500 focus:outline-none focus:ring-4 focus:ring-blue-500/10 focus:border-blue-500 sm:text-sm transition-all" placeholder="Search data points...">
    </div>
  </div>
  <div class="overflow-hidden border border-slate-800 rounded-2xl bg-slate-900/20">
    <div class="overflow-x-auto">
      <table id="${tableId}" data-sortable class="min-w-full divide-y divide-slate-800">
        <thead class="bg-slate-900/50"><tr>${headers}</tr></thead>
        <tbody class="divide-y divide-slate-800/50">${bodyRows}</tbody>
      </table>
    </div>
  </div>`
}
