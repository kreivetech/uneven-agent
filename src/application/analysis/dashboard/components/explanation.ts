import { QueryResult } from '../../data-analyst/index.js'
import { DashboardComponent } from '../types.js'
import { esc } from '../../../../utils/dashboard-helpers.js'

export function renderExplanation(result: QueryResult, config?: DashboardComponent['config']): string {
  const text = result.metadata?.explanation
  if (!text) return ''
  const span = config?.colSpan ?? 12

  return `
  <div class="bg-blue-600/5 border border-blue-500/10 rounded-xl p-4 flex items-center space-x-4 mb-4 col-span-12 lg:col-span-${span}">
    <div class="bg-blue-600/20 p-2 rounded-lg text-blue-400">
      <i data-lucide="sparkles" class="w-4 h-4"></i>
    </div>
    <div class="flex-1">
      <p class="text-white text-xs font-semibold leading-snug opacity-90 italic">"${esc(text)}"</p>
    </div>
  </div>`
}
