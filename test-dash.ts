import { DashboardGenerator } from './src/application/analysis/dashboard/generator.js';
import { Logger } from './src/infrastructure/io/logger/index.js';
import * as path from 'path';

async function testDashboard() {
  const logger = new Logger('test.log');
  const generator = new DashboardGenerator();
  
  const result = {
    columns: ['date', 'status', 'total_price', 'items', 'open', 'high', 'low', 'close'],
    rows: [
      { date: '2024-01-01', status: 'completed', total_price: 150.00, items: 3, open: 140, high: 160, low: 135, close: 155 },
      { date: '2024-01-02', status: 'pending', total_price: 45.50, items: 1, open: 155, high: 158, low: 40, close: 45 },
      { date: '2024-01-03', status: 'completed', total_price: 200.00, items: 5, open: 45, high: 210, low: 40, close: 190 },
      { date: '2024-01-04', status: 'cancelled', total_price: 10.00, items: 1, open: 190, high: 195, low: 5, close: 15 },
      { date: '2024-01-05', status: 'completed', total_price: 320.00, items: 8, open: 15, high: 330, low: 10, close: 310 },
      { date: '2024-01-06', status: 'pending', total_price: 120.00, items: 2, open: 310, high: 320, low: 110, close: 125 },
      { date: '2024-01-07', status: 'completed', total_price: 450.00, items: 12, open: 125, high: 460, low: 120, close: 440 },
    ],
    metadata: {
      explanation: 'Auditória de integridade transacional e análise de volumetria.',
      executiveReport: `DOCUMENTO DE INTELIGÊNCIA ESTRATÉGICA\nUneven AI - Departamento de Controladoria\n\nSUMÁRIO EXECUTIVO\n\nEste dashboard apresenta a auditoria consolidada do primeiro ciclo transacional de 2024. Constatou-se uma progressão robusta no volume de vendas, com ticket médio em ascensão. A análise detalhada revela que, doravante, a otimização do fluxo de caixa depende da liquidação ágil dos status pendentes identificados.\n\nANÁLISE DE PERFORMANCE\n\nVerificou-se que a unidade de 'completed' domina 71% do share operacional. Os modelos preditivos sugerem que a manutenção desta cadência garantirá o atingimento das metas trimestrais antecipadamente. Recomendamos a auditoria contínua dos desvios de cancelamento para mitigar riscos de churn transacional.`,
      visualSuggestions: {
        title: 'Unified BI Intelligence - Light Gold Edition',
        layout: [
          { type: 'card', config: { metricCol: 'total_price', colSpan: 3, icon: 'dollar-sign' } },
          { type: 'card', config: { metricCol: 'items', colSpan: 3, icon: 'package' } },
          { type: 'card', config: { metricCol: 'total_price', colSpan: 3, icon: 'trending-up' } },
          { type: 'card', config: { metricCol: 'items', colSpan: 3, icon: 'zap' } },
          
          { type: 'chart', config: { chartType: 'area', labelCol: 'date', valueCols: ['total_price'], colSpan: 8, height: 300, title: 'Revenue Momentum' } },
          { type: 'chart', config: { chartType: 'radialBar', labelCol: 'status', valueCols: ['total_price'], colSpan: 4, height: 300, title: 'Quota Status' } },
          
          { type: 'chart', config: { chartType: 'candlestick', labelCol: 'date', valueCols: ['open', 'high', 'low', 'close'], colSpan: 12, height: 320, title: 'Market Volatility Index' } },
          
          { type: 'chart', config: { chartType: 'bar', labelCol: 'status', valueCols: ['total_price'], colSpan: 6, height: 260, horizontal: true, title: 'Category Share' } as any },
          { type: 'chart', config: { chartType: 'donut', labelCol: 'status', valueCols: ['items'], colSpan: 6, height: 260, title: 'Item Composition' } },
          
          { type: 'chart', config: { chartType: 'radar', labelCol: 'status', valueCols: ['total_price'], colSpan: 4, height: 240, title: 'Risk Radar' } },
          { type: 'chart', config: { chartType: 'heatmap', labelCol: 'date', valueCols: ['total_price'], colSpan: 4, height: 240, title: 'Activity Heatmap' } },
          { type: 'chart', config: { chartType: 'treemap', labelCol: 'status', valueCols: ['items'], colSpan: 4, height: 240, title: 'Resource Tree' } },
          
          { type: 'table', config: { colSpan: 12, title: 'Final Audit Ledger' } }
        ]
      }
    }
  };

  const outputDir = path.join(process.cwd(), 'test-project', 'uneven-reports', 'test-session');
  const dash = await generator.generate(result as any, {
    outputDir,
    fileName: 'test-dashboard-light.html',
    theme: 'light',
    title: 'Financial Health Audit - Light Edition'
  });

  console.log('Dashboard generated at:', dash.filePath);
}

testDashboard().catch(console.error);
