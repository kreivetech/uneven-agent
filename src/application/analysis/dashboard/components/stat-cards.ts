import { QueryResult } from '../../data-analyst/index.js'
import { DashboardComponent } from '../types.js'
import { esc, humanize, formatValue, isNumeric } from '../../../../utils/dashboard-helpers.js'

export function renderStatCards(result: QueryResult, config?: DashboardComponent['config']): string {
  const { columns, rows, metadata } = result
  if (rows.length === 0) return ''

  const span = config?.colSpan ?? 3
  const sample = rows[0]
  const aiFocus = metadata?.visualSuggestions?.summaryFields ?? []
  
  const focusCols = aiFocus.length > 0
    ? aiFocus.filter((c: string) => columns.includes(c))
    : columns.filter((c: string) => isNumeric(sample[c]) && !/id$|^id$/i.test(c)).slice(0, 3)

  const cards: string[] = []

  // Suggested colors from config or global visual suggestions
  const suggestedColors = config?.colors ?? metadata?.visualSuggestions?.colors ?? ['#3b82f6', '#6366f1', '#10b981', '#f59e0b', '#ef4444']

  // Total records card
  cards.push(renderSingleStatCard('Volume', rows.length, 'Total records', 'database', suggestedColors[0], span))

  const ICONS = ['trending-up', 'zap', 'bar-chart']

  focusCols.forEach((col: string, idx: number) => {
    const values = rows.map(r => Number(r[col])).filter(n => !isNaN(n))
    if (values.length === 0) return
    const sum = values.reduce((a, b) => a + b, 0)
    const color = suggestedColors[(idx + 1) % suggestedColors.length]
    const icon = ICONS[idx % ICONS.length]
    
    cards.push(renderSingleStatCard('Indicator', formatValue(sum, col), humanize(col), icon, color, span))
  })

  return cards.join('\n')
}

export function renderSingleStatCard(
  label: string, 
  value: string | number, 
  subtitle: string, 
  icon: string, 
  color: string, 
  span: number = 3
): string {
  // Check if color is hex or tailwind class
  const isHex = color.startsWith('#')
  const iconColorStyle = isHex ? `style="color: ${color}"` : `class="text-${color}-400"`
  const bgColorStyle = isHex ? `style="background-color: ${color}1a; border-color: ${color}33; color: ${color}"` : `class="p-1.5 bg-${color}-500/10 rounded-lg text-${color}-400 border border-${color}-500/20"`
  const bgSimpleStyle = isHex ? `style="background-color: ${color}1a; color: ${color}"` : `class="p-1.5 bg-${color}-500/10 rounded-lg text-${color}-400 border border-${color}-500/20"`

  return `
    <div class="bg-[var(--card-bg)] border border-[var(--border)] p-4 rounded-xl relative group overflow-hidden col-span-6 sm:col-span-4 lg:col-span-${span} backdrop-blur-xl">
      <div class="absolute -right-2 -bottom-2 opacity-5 group-hover:scale-110 transition-transform duration-500">
        <i data-lucide="${icon}" class="w-12 h-12" ${iconColorStyle}></i>
      </div>
      <div class="flex items-center justify-between mb-3">
        <div class="p-1.5 rounded-lg border" ${bgSimpleStyle}><i data-lucide="${icon}" class="w-3.5 h-3.5"></i></div>
        <span class="text-[8px] font-black text-[var(--text-muted)] uppercase tracking-[0.2em]">${esc(label)}</span>
      </div>
      <div class="text-xl font-black text-[var(--text-main)] tracking-tighter">${value}</div>
      <div class="text-[9px] font-bold text-[var(--text-muted)] mt-0.5 uppercase tracking-widest">${esc(subtitle)}</div>
    </div>
  `
}
