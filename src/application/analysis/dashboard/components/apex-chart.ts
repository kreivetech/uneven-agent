import { QueryResult } from '../../data-analyst/index.js'
import { DashboardComponent } from '../types.js'
import { esc, humanize, isNumeric, isDateLike } from '../../../../utils/dashboard-helpers.js'

export function renderApexChartComponent(result: QueryResult, config: DashboardComponent['config']): string {
  const type = config.chartType ?? 'bar'
  const chartId = `apex-${Math.random().toString(36).slice(2, 8)}`
  const { columns, rows } = result
  const sample = rows[0] ?? {}

  const numericCols = config.valueCols ?? columns.filter(c => isNumeric(sample[c]) && !/id$|^id$/i.test(c)).slice(0, 3)
  const dateCols    = columns.filter(c => isDateLike(c, sample[c]))
  const textCols    = columns.filter(c => !isNumeric(sample[c]) && !/id$|^id$/i.test(c))
  
  const labelCol = config.labelCol ?? dateCols[0] ?? textCols[0] ?? columns[0]
  const labels = rows.map(r => String(r[labelCol] ?? ''))

  const series = type === 'donut' || type === 'pie' || type === 'radialBar'
    ? rows.map(r => Number(r[numericCols[0]]))
    : numericCols.map(col => ({
        name: humanize(col),
        data: rows.map(r => Number(r[col]))
      }))

  const apexConfig: any = {
    series: series,
    chart: {
      type: type,
      height: 400,
      toolbar: { show: false },
      background: 'transparent',
      foreColor: '#94a3b8',
      fontFamily: 'Inter, sans-serif'
    },
    colors: config.colors ?? ['#3b82f6', '#6366f1', '#10b981', '#f59e0b', '#ef4444'],
    stroke: { curve: 'smooth', width: type === 'area' ? 3 : 0 },
    theme: { mode: 'dark' }
  }

  if (type === 'radialBar') {
    apexConfig.plotOptions = {
      radialBar: {
        hollow: { size: '70%' },
        dataLabels: {
          name: { show: true, color: '#94a3b8', fontWeight: 600 },
          value: { show: true, color: '#fff', fontSize: '30px', fontWeight: 900 }
        }
      }
    }
    apexConfig.labels = [humanize(numericCols[0])]
  } else {
    apexConfig.fill = {
      type: 'gradient',
      gradient: { shadeIntensity: 1, opacityFrom: 0.45, opacityTo: 0.05, stops: [20, 100] }
    }
    apexConfig.dataLabels = { enabled: false }
    apexConfig.labels = type === 'donut' || type === 'pie' ? labels.map(humanize) : labels
    apexConfig.xaxis = {
      categories: type === 'donut' || type === 'pie' ? undefined : labels,
      axisBorder: { show: false },
      axisTicks: { show: false }
    }
    apexConfig.grid = { borderColor: '#334155', strokeDashArray: 4 }
    apexConfig.legend = { position: 'bottom', horizontalAlign: 'center', fontWeight: 600 }
  }

  return `
  <div class="bg-slate-900/50 border border-slate-800 rounded-[2rem] p-10 backdrop-blur-xl">
    <div class="flex items-center justify-between mb-8">
      <div>
        <h3 class="text-xl font-bold text-white tracking-tight">${esc(config.title ?? 'Insight')}</h3>
        <p class="text-slate-500 text-sm font-medium mt-1">${esc(config.subtitle ?? 'Data visualization')}</p>
      </div>
      <div class="p-3 bg-slate-800 rounded-2xl border border-slate-700 text-slate-400">
        <i data-lucide="${type === 'area' ? 'trending-up' : type === 'radialBar' ? 'shield-alert' : 'bar-chart'}" class="w-5 h-5"></i>
      </div>
    </div>
    <div id="${chartId}"></div>
    <script>
      new ApexCharts(document.querySelector("#${chartId}"), ${JSON.stringify(apexConfig)}).render();
    </script>
  </div>`
}

export function renderInsightCharts(result: QueryResult): DashboardComponent[] {
  const { columns, rows } = result
  const sample = rows[0] ?? {}
  const numericCols = columns.filter(c => isNumeric(sample[c]) && !/id$|^id$/i.test(c))
  const dateCols    = columns.filter(c => isDateLike(c, sample[c]))
  const textCols    = columns.filter(c => !isNumeric(sample[c]) && !isDateLike(c, sample[c]) && !/id$|^id$/i.test(c))

  if (numericCols.length === 0) return []

  const components: DashboardComponent[] = []
  
  if (dateCols.length > 0) {
    components.push({ type: 'chart', config: { chartType: 'area', title: 'Trend Analysis', subtitle: 'Performance over time' } })
  } else {
    components.push({ type: 'chart', config: { chartType: 'bar', title: 'Distribution', subtitle: 'Primary metric ranking' } })
  }

  if (textCols.length > 0) {
    components.push({ type: 'chart', config: { chartType: 'donut', title: 'Composition', subtitle: 'Proportional breakdown' } })
  }

  return components
}
