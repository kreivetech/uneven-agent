import { esc, humanize } from '../../../../utils/dashboard-helpers.js'

export function renderPremiumHeader(title: string, date: string): string {
  return `
  <header class="px-6 lg:px-12 py-6">
    <div class="max-w-[1600px] mx-auto flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
      <div>
        <div class="flex items-center space-x-2 mb-1">
          <span class="px-2 py-0.5 bg-blue-500/10 text-blue-400 text-[9px] font-black uppercase tracking-[0.2em] rounded-md border border-blue-500/20">Autonomous BI</span>
        </div>
        <h1 class="text-2xl font-black text-[var(--text-main)] tracking-tighter leading-none mb-1">${esc(humanize(title))}</h1>
        <p class="text-[var(--text-muted)] text-[10px] font-semibold flex items-center">
          <i data-lucide="calendar" class="w-3 h-3 mr-1.5"></i> ${date}
        </p>
      </div>
      <div class="flex items-center space-x-3 no-print">
        <button onclick="downloadExecutiveReport()" class="px-5 py-2 bg-blue-600 text-white rounded-xl font-black text-xs hover:bg-blue-500 transition-all shadow-xl shadow-blue-500/20 flex items-center">
          <i data-lucide="download" class="w-3.5 h-3.5 mr-2"></i> Download Report
        </button>
      </div>
    </div>
  </header>`
}
