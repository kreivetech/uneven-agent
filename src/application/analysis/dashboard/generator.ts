import * as fs from 'fs/promises'
import * as path from 'path'
import type { QueryResult } from '../data-analyst/index.js'
import { 
    esc, 
    timestamp, 
    humanize,
    isNumeric,
    isDateLike
} from '../../../utils/dashboard-helpers.js'
import { 
    DASHBOARD_CSS, 
    DASHBOARD_SCRIPTS
} from '../../../utils/dashboard-templates.js'

import { DashboardComponent, DashboardOptions, DashboardResult } from './types.js'
import { renderPremiumHeader } from './components/header.js'
import { renderPremiumFooter } from './components/footer.js'
import { renderExplanation } from './components/explanation.js'
import { renderStatCards } from './components/stat-cards.js'
import { renderApexChartComponent, renderInsightCharts } from './components/apex-chart.js'
import { renderTableComponent } from './components/data-table.js'

export class DashboardGenerator {
  async generate(result: QueryResult, options: DashboardOptions): Promise<DashboardResult> {
    await fs.mkdir(options.outputDir, { recursive: true })

    const title = options.title ?? result.metadata?.visualSuggestions?.title ?? 'Strategic Data Analysis'
    const fileName = options.fileName ?? `bi-report-${timestamp()}.html`
    const filePath = path.join(options.outputDir, fileName)

    const layout = options.layout ?? this.suggestLayout(result)

    const html = this.assembleModularDashboard(result, title, layout)
    await fs.writeFile(filePath, html, 'utf-8')

    return { filePath, chartType: options.forceChartType ?? 'bar' }
  }

  private suggestLayout(result: QueryResult): DashboardComponent[] {
    const { metadata } = result
    const layout: DashboardComponent[] = []

    if (metadata?.explanation) {
      layout.push({ type: 'explanation', config: { title: 'AI Insights' } })
    }

    layout.push({ type: 'kpi-grid', config: { title: 'Strategic Metrics' } })

    const charts = renderInsightCharts(result)
    layout.push(...charts)

    layout.push({ type: 'table', config: { title: 'Data Explorer', subtitle: 'Detailed record-level inspection' } })

    return layout
  }

  private assembleModularDashboard(result: QueryResult, title: string, layout: DashboardComponent[]): string {
    const date = new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC'

    return `<!DOCTYPE html>
<html lang="en" class="h-full">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(title)}</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <script src="https://cdn.jsdelivr.net/npm/apexcharts"></script>
  <script src="https://unpkg.com/lucide@latest"></script>
  <style>${DASHBOARD_CSS}</style>
</head>
<body class="bg-[#0f172a] text-slate-300 min-h-screen font-['Inter'] selection:bg-blue-500/30">
  
  <div class="fixed left-0 top-0 h-full w-20 bg-slate-900 border-r border-slate-800 flex flex-col items-center py-8 z-50 hidden lg:flex">
    <div class="w-12 h-12 bg-blue-600 rounded-2xl flex items-center justify-center text-white font-black text-2xl shadow-lg shadow-blue-500/20 mb-12">U</div>
    <nav class="flex flex-col space-y-8">
      <div class="p-3 text-blue-500 bg-blue-500/10 rounded-xl cursor-pointer"><i data-lucide="layout-grid" class="w-6 h-6"></i></div>
      <div class="p-3 text-slate-500 hover:text-slate-300 transition-colors cursor-pointer"><i data-lucide="activity" class="w-6 h-6"></i></div>
      <div class="p-3 text-slate-500 hover:text-slate-300 transition-colors cursor-pointer"><i data-lucide="database" class="w-6 h-6"></i></div>
    </nav>
  </div>

  <div class="lg:pl-20">
    ${renderPremiumHeader(title, date)}
    
    <main class="max-w-[1600px] mx-auto px-6 lg:px-12 pb-24 space-y-12">
      ${layout.map(comp => this.renderComponent(result, comp)).join('\n')}
    </main>

    ${renderPremiumFooter()}
  </div>

  <script>${DASHBOARD_SCRIPTS}</script>
</body>
</html>`
  }

  private renderComponent(result: QueryResult, comp: DashboardComponent): string {
    const data = comp.data ?? result
    switch (comp.type) {
      case 'explanation': return renderExplanation(data.metadata?.explanation)
      case 'kpi-grid': return `<div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">${renderStatCards(data)}</div>`
      case 'chart': return renderApexChartComponent(data, comp.config)
      case 'table': return renderTableComponent(data, comp.config)
      default: return ''
    }
  }
}
