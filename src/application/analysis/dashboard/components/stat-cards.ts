import { QueryResult } from '../../data-analyst/index.js'
import { esc, humanize, formatValue, isNumeric } from '../../../../utils/dashboard-helpers.js'

export function renderStatCards(result: QueryResult): string {
  const { columns, rows, metadata } = result
  if (rows.length === 0) return ''

  const sample = rows[0]
  const aiFocus = metadata?.visualSuggestions?.summaryFields ?? []
  
  const focusCols = aiFocus.length > 0
    ? aiFocus.filter((c: string) => columns.includes(c))
    : columns.filter((c: string) => isNumeric(sample[c]) && !/id$|^id$/i.test(c)).slice(0, 3)

  const cards: string[] = []

  // Base card for total records
  cards.push(`
    <div class="bg-slate-900/50 border border-slate-800 p-8 rounded-[2rem] relative group overflow-hidden">
      <div class="absolute -right-4 -bottom-4 opacity-5 group-hover:scale-110 transition-transform duration-500">
        <i data-lucide="database" class="w-24 h-24 text-blue-400"></i>
      </div>
      <div class="flex items-center justify-between mb-6">
        <div class="p-3 bg-blue-500/10 rounded-2xl text-blue-400 border border-blue-500/20"><i data-lucide="activity" class="w-5 h-5"></i></div>
        <span class="text-[10px] font-black text-slate-500 uppercase tracking-[0.2em]">Volume</span>
      </div>
      <div class="text-4xl font-black text-white tracking-tighter">${rows.length.toLocaleString()}</div>
      <div class="text-xs font-bold text-slate-500 mt-2 uppercase tracking-widest">Total records</div>
    </div>
  `)

  const COLORS = ['indigo', 'emerald', 'amber']
  const ICONS = ['trending-up', 'zap', 'bar-chart']

  focusCols.forEach((col: string, idx: number) => {
    const values = rows.map(r => Number(r[col])).filter(n => !isNaN(n))
    if (values.length === 0) return
    const sum = values.reduce((a, b) => a + b, 0)
    const color = COLORS[idx % COLORS.length]
    const icon = ICONS[idx % ICONS.length]
    
    cards.push(`
      <div class="bg-slate-900/50 border border-slate-800 p-8 rounded-[2rem] relative group overflow-hidden">
        <div class="absolute -right-4 -bottom-4 opacity-5 group-hover:scale-110 transition-transform duration-500">
          <i data-lucide="${icon}" class="w-24 h-24 text-${color}-400"></i>
        </div>
        <div class="flex items-center justify-between mb-6">
          <div class="p-3 bg-${color}-500/10 rounded-2xl text-${color}-400 border border-${color}-500/20"><i data-lucide="${icon}" class="w-5 h-5"></i></div>
          <span class="text-[10px] font-black text-slate-500 uppercase tracking-[0.2em]">Indicator</span>
        </div>
        <div class="text-3xl font-black text-white tracking-tighter">${formatValue(sum, col)}</div>
        <div class="text-xs font-bold text-slate-500 mt-2 uppercase tracking-widest">Sum of ${esc(humanize(col))}</div>
      </div>
    `)
  })

  return cards.join('\n')
}
