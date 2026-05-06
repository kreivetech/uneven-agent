import * as fs from 'fs/promises'
import * as path from 'path'
import type { QueryResult } from '../data-analyst/index.js'
import { 
    esc, 
    timestamp, 
    humanize,
    formatValue
} from '../../../utils/dashboard-helpers.js'
import { 
    DASHBOARD_CSS, 
    DASHBOARD_SCRIPTS
} from '../../../utils/dashboard-templates.js'

import { DashboardComponent, DashboardOptions, DashboardResult } from './types.js'
import { renderPremiumHeader } from './components/header.js'
import { renderPremiumFooter } from './components/footer.js'
import { renderExplanation } from './components/explanation.js'
import { renderStatCards, renderSingleStatCard } from './components/stat-cards.js'
import { renderApexChartComponent, renderInsightCharts } from './components/apex-chart.js'
import { renderTableComponent } from './components/data-table.js'

export class DashboardGenerator {
  async generate(result: QueryResult, options: DashboardOptions): Promise<DashboardResult> {
    await fs.mkdir(options.outputDir, { recursive: true })

    const title = options.title ?? result.metadata?.visualSuggestions?.title ?? 'Strategic Data Analysis'
    const fileName = options.fileName ?? `bi-report-${timestamp()}.html`
    const filePath = path.join(options.outputDir, fileName)

    const layout = options.layout ?? this.suggestLayout(result)

    const html = this.assembleModularDashboard(result, title, layout, options.theme ?? 'dark')
    await fs.writeFile(filePath, html, 'utf-8')

    return { filePath, chartType: options.forceChartType ?? 'bar' }
  }

  private suggestLayout(result: QueryResult): DashboardComponent[] {
    const { metadata } = result
    
    // Prefer AI-suggested layout if available
    if (metadata?.visualSuggestions?.layout) {
      return metadata.visualSuggestions.layout
    }

    const layout: DashboardComponent[] = []

    if (metadata?.explanation) {
      layout.push({ type: 'explanation', config: { title: 'AI Insights', colSpan: 12 } })
    }

    layout.push({ type: 'kpi-grid', config: { title: 'Strategic Metrics' } })

    const charts = renderInsightCharts(result)
    layout.push(...charts)

    layout.push({ type: 'table', config: { title: 'Data Explorer', subtitle: 'Detailed record-level inspection' } })

    return layout
  }
  private assembleModularDashboard(result: QueryResult, title: string, layout: DashboardComponent[], theme: 'dark' | 'light' = 'dark'): string {
    const d = new Date()
    const offset = d.getTimezoneOffset() * 60000
    const localDate = new Date(d.getTime() - offset)
    const date = localDate.toISOString().replace('T', ' ').slice(0, 16) + ' LOCAL'

    const MAX_TAB_HEIGHT = 550
    const dynamicTabs: { id: string, name: string, components: DashboardComponent[], isSummary?: boolean }[] = []
    
    // Always start with Summary tab (Landing Page)
    dynamicTabs.push({ id: 'summary-view', name: 'Executive Summary', components: [], isSummary: true })

    let currentTabId = 1
    let currentTabComponents: DashboardComponent[] = []
    let currentTabHeight = 0
    let currentX = 0
    let currentRowMaxHeight = 0
    const components = layout.filter(c => c.type !== 'table')
    const tables = layout.filter(c => c.type === 'table')

    components.forEach(comp => {
      const span = comp.config.colSpan ?? 6
      const h = comp.config.height ?? 220
      const isSmall = comp.type === 'card' || comp.type === 'kpi-grid'
      const actualH = isSmall ? 130 : h

      if (currentX + span > 12) {
        currentTabHeight += currentRowMaxHeight + 16
        currentX = 0
        currentRowMaxHeight = 0
      }

      if (currentTabHeight + actualH > MAX_TAB_HEIGHT && currentTabComponents.length > 0) {
        dynamicTabs.push({
          id: `view-${currentTabId}`,
          name: currentTabId === 1 ? 'Executive View' : `Analytics ${currentTabId - 1}`,
          components: currentTabComponents
        })
        currentTabId++
        currentTabComponents = []
        currentTabHeight = 0
        currentX = 0
        currentRowMaxHeight = 0
      }

      currentTabComponents.push(comp)
      currentX += span
      currentRowMaxHeight = Math.max(currentRowMaxHeight, actualH)
    })

    if (currentTabComponents.length > 0) {
      dynamicTabs.push({
        id: `view-${currentTabId}`,
        name: currentTabId === 1 ? 'Executive View' : `Analytics ${currentTabId - 1}`,
        components: currentTabComponents
      })
    }

    if (tables.length > 0) {
      dynamicTabs.push({
        id: 'data-explorer',
        name: 'Data Explorer',
        components: tables.map(t => ({ ...t, config: { ...t.config, colSpan: 12 } }))
      })
    }

    // Theme is already passed as a parameter
    return `<!DOCTYPE html>
<html lang="en" class="h-full">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(title)}</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <script src="https://cdn.jsdelivr.net/npm/apexcharts"></script>
  <script src="https://unpkg.com/lucide@latest"></script>
  <script src="https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js"></script>
  <style>${DASHBOARD_CSS}</style>
  ${result.metadata?.visualSuggestions?.colors?.length ? `
  <style>
    :root {
      --primary: ${result.metadata.visualSuggestions.colors[0]};
      --primary-glow: ${result.metadata.visualSuggestions.colors[0]}80;
      ${result.metadata.visualSuggestions.colors[1] ? `--accent: ${result.metadata.visualSuggestions.colors[1]};` : ''}
      ${result.metadata.visualSuggestions.colors[2] ? `--bg-main: ${result.metadata.visualSuggestions.colors[2]};` : ''}
      ${result.metadata.visualSuggestions.colors[3] ? `--text-main: ${result.metadata.visualSuggestions.colors[3]};` : ''}
    }
  </style>` : ''}
</head>
<body class="${theme !== 'dark' ? theme + '-mode' : ''} bg-[var(--bg-main)] text-[var(--text-main)] min-h-screen h-screen font-['Inter'] selection:bg-blue-500/30 overflow-hidden flex flex-col">
  
  <div class="fixed left-0 top-0 h-full w-16 bg-slate-900 border-r border-slate-800 flex flex-col items-center py-6 z-50 hidden lg:flex no-print">
    <div onclick="switchTab('summary-view')" class="w-10 h-10 bg-blue-600 rounded-xl flex items-center justify-center text-white font-black text-xl shadow-lg shadow-blue-500/20 mb-8 cursor-pointer hover:scale-105 transition-transform">U</div>
    <nav class="flex flex-col space-y-4">
      ${dynamicTabs.map((tab, idx) => `
        <a href="javascript:void(0)" onclick="switchTab('${tab.id}')" data-target="${tab.id}" title="${tab.name}" class="p-2.5 rounded-xl transition-all ${idx === 0 ? 'text-blue-500 bg-blue-500/10' : 'text-slate-500'}">
          <i data-lucide="${tab.isSummary ? 'file-text' : (tab.id === 'data-explorer' ? 'database' : (tab.id.includes('view-1') ? 'layout-grid' : 'activity'))}" class="w-5 h-5"></i>
        </a>
      `).join('')}
    </nav>
  </div>

  <div class="lg:pl-16 flex-1 flex flex-col overflow-hidden">
    ${renderPremiumHeader(title, date)}
    
    <main class="max-w-[1600px] w-full mx-auto px-6 lg:px-12 flex-1 overflow-y-auto custom-scrollbar pb-6">
      
      <!-- Summary Tab -->
      <section id="summary-view" data-tab class="max-w-4xl mx-auto space-y-8 py-8">
        <div class="space-y-2">
          <span class="px-3 py-1 bg-blue-500/10 text-blue-400 text-[10px] font-bold uppercase tracking-widest rounded-full border border-blue-500/20">Executive Insights</span>
          <h1 class="text-4xl font-black text-[var(--text-main)] tracking-tight">${title}</h1>
          <p class="text-[var(--text-muted)] font-medium">Documento de Auditoria e Inteligência de Negócio</p>
        </div>
        
        <div class="bg-[var(--card-bg)] border border-[var(--border)] p-8 rounded-3xl backdrop-blur-xl shadow-2xl">
          <div class="whitespace-pre-wrap leading-relaxed text-[var(--text-main)] text-lg font-['Inter']">
            ${result.metadata?.executiveReport || 'No executive analysis found.'}
          </div>
        </div>
        
        <div class="grid grid-cols-3 gap-6">
          <div class="p-6 bg-blue-600/5 border border-blue-500/10 rounded-2xl">
            <p class="text-blue-400 text-[10px] font-bold uppercase mb-1">Confidencialidade</p>
            <p class="text-[var(--text-main)] font-bold text-sm">Uso Interno Apenas</p>
          </div>
          <div class="p-6 bg-[var(--card-bg)] border border-[var(--border)] rounded-2xl">
            <p class="text-[var(--text-muted)] text-[10px] font-bold uppercase mb-1">Status</p>
            <p class="text-[var(--text-main)] font-bold text-sm">Auditado por Uneven AI</p>
          </div>
          <div class="p-6 bg-[var(--card-bg)] border border-[var(--border)] rounded-2xl">
            <p class="text-[var(--text-muted)] text-[10px] font-bold uppercase mb-1">Referência</p>
            <p class="text-[var(--text-main)] font-bold text-sm">${date.split(' ')[0]}</p>
          </div>
        </div>
      </section>

      ${dynamicTabs.filter(t => !t.isSummary).map(tab => `
        <section id="${tab.id}" data-tab class="hidden grid grid-cols-12 gap-4">
          ${tab.components.map(c => this.renderComponent(result, c, theme)).join('')}
        </section>
      `).join('')}

    </main>
    
    <footer class="px-6 lg:px-12 py-3 border-t border-[var(--border)] flex justify-between items-center opacity-40 no-print">
      <div class="text-[8px] font-bold tracking-widest uppercase text-[var(--text-muted)]">Uneven Engine v1.8.0 Gold</div>
      <div class="text-[8px] font-bold text-[var(--text-muted)]">Confidential BI Report</div>
    </footer>
  </div>

  <script>
    window.EXECUTIVE_REPORT = ${JSON.stringify(result.metadata?.executiveReport || 'No report available.')};
    ${DASHBOARD_SCRIPTS}
  </script>
</body>
</html>`
  }

  private renderComponent(result: QueryResult, comp: DashboardComponent, theme: 'dark' | 'light' = 'dark'): string {
    const data = comp.data ?? result
    const config = comp.config
    switch (comp.type) {
      case 'kpi-grid': return renderStatCards(data, config)
      case 'card': {
        const col = config.metricCol || ''
        const values = data.rows.map(r => Number(r[col])).filter(n => !isNaN(n))
        const sum = values.reduce((a, b) => a + b, 0)
        return renderSingleStatCard('Indicator', formatValue(sum, col), humanize(col), config.icon || 'activity', 'indigo', config.colSpan ?? 3)
      }
      case 'chart': return renderApexChartComponent(data, config, theme)
      case 'table': return renderTableComponent(data, config)
      case 'explanation': return renderExplanation(data, config)
      default: return ''
    }
  }
}
