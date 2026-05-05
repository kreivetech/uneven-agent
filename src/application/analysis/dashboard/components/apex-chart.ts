import { QueryResult } from '../../data-analyst/index.js'
import { DashboardComponent } from '../types.js'
import { esc, humanize, isNumeric, isDateLike, formatValue } from '../../../../utils/dashboard-helpers.js'

export function renderApexChartComponent(result: QueryResult, config: DashboardComponent['config'], theme: 'dark' | 'light' = 'dark'): string {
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
    colors: config.colors ?? ['#3b82f6', '#6366f1', '#10b981', '#f59e0b', '#ef4444'],
    stroke: { curve: 'smooth', width: (type === 'area' || type === 'line') ? 3 : 0 },
    theme: { mode: (theme === 'light' ? 'light' : 'dark') },
    chart: {
      type: type,
      height: config.height ?? 220,
      toolbar: { show: false },
      background: 'transparent',
      foreColor: theme === 'light' ? '#475569' : '#94a3b8',
      fontFamily: 'Inter, sans-serif',
      sparkline: { enabled: false },
      dropShadow: { enabled: false }
    }
  }

  const isPie = type === 'donut' || type === 'pie'
  const isRadial = type === 'radialBar'
  
  apexConfig.fill = {
    type: 'solid',
    opacity: 1
  }

    if (isRadial) {
      const firstSeries = series[0]
      const rawVal = typeof firstSeries === 'number' ? firstSeries : (firstSeries as any).data[0]
      const displayVal = Math.min(100, Math.max(0, (rawVal % 100))) 
      apexConfig.series = [displayVal]
      apexConfig.plotOptions = {
        radialBar: {
          startAngle: -135,
          endAngle: 135,
          hollow: { size: '70%' },
          track: { background: theme === 'light' ? '#e2e8f0' : '#1e293b', strokeWidth: '100%' },
          dataLabels: {
            name: { show: true, color: theme === 'dark' ? '#94a3b8' : '#475569', fontSize: '11px', offsetY: -10 },
            value: { 
              show: true, 
              color: theme === 'dark' ? '#fff' : '#0f172a', 
              fontSize: '22px', 
              fontWeight: 700, 
              offsetY: 5,
              formatter: () => formatValue(rawVal, numericCols[0]) 
            }
          }
        }
      }
      apexConfig.labels = [humanize(numericCols[0])]
    } else if (type === 'treemap') {
      apexConfig.plotOptions = {
        treemap: {
          enableShades: true,
          shadeIntensity: 0.5,
          distributed: true,
          colorScale: { ranges: [{ from: 0, to: 1000000, color: '#3b82f6' }] }
        }
      }
    } else if (type === 'candlestick') {
      apexConfig.series = [{
        data: result.rows.map(r => ({
          x: r[config.labelCol || 'date'],
          y: config.valueCols?.map(v => Number(r[v])) || []
        }))
      }]
    } else {
      apexConfig.dataLabels = { enabled: isPie }
      apexConfig.labels = isPie ? labels.map(humanize) : labels
      apexConfig.xaxis = {
        categories: isPie ? undefined : labels,
        axisBorder: { show: false },
        axisTicks: { show: false },
        labels: { style: { fontSize: '10px' } }
      }
      
      if (type === 'bar' && (config as any).horizontal) {
        apexConfig.plotOptions = { bar: { horizontal: true, borderRadius: 4 } }
      }

      apexConfig.grid = { borderColor: theme === 'light' ? '#e2e8f0' : '#1e293b', strokeDashArray: 4, padding: { top: 0, right: 0, bottom: 0, left: 10 } }
      apexConfig.legend = { position: 'bottom', horizontalAlign: 'center', fontWeight: 600, fontSize: '11px', markers: { radius: 12 } }
    }

  const span = config.colSpan ?? 6
  return `
  <div class="bg-[var(--card-bg)] border border-[var(--border)] rounded-xl p-4 backdrop-blur-xl col-span-12 lg:col-span-${span}">
    <div class="flex items-center justify-between mb-3">
      <div>
        <h3 class="text-sm font-bold text-[var(--text-main)] tracking-tight">${esc(config.title ?? 'Insight')}</h3>
        <p class="text-[var(--text-muted)] text-[10px] font-medium mt-0">${esc(config.subtitle ?? 'Data visualization')}</p>
      </div>
      <div class="p-1.5 bg-[var(--bg-main)] rounded-lg border border-[var(--border)] text-[var(--text-muted)]">
        <i data-lucide="${type === 'area' ? 'trending-up' : type === 'radialBar' ? 'shield-alert' : 'bar-chart'}" class="w-3.5 h-3.5"></i>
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
