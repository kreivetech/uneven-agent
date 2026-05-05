import type { QueryResult } from '../data-analyst/index.js'
import { ChartType } from '../../../utils/dashboard-helpers.js'

export interface DashboardComponent {
  type: 'chart' | 'card' | 'table' | 'explanation' | 'kpi-grid'
  data?: QueryResult
  config: {
    chartType?: 'area' | 'bar' | 'donut' | 'line' | 'radar' | 'pie' | 'radialBar' | 'heatmap' | 'treemap' | 'candlestick'
    title?: string
    subtitle?: string
    metricCol?: string
    labelCol?: string
    valueCols?: string[]
    colors?: string[]
    icon?: string
    colSpan?: number // 1 to 12
    rowSpan?: number
    height?: number
  }
}

export interface DashboardOptions {
  outputDir: string
  fileName?: string
  title?: string
  layout?: DashboardComponent[]
  forceChartType?: ChartType
  theme?: 'dark' | 'light'
}

export interface DashboardResult {
  filePath: string
  chartType: ChartType
}
