import { esc, humanize } from '../../../../utils/dashboard-helpers.js'

export function renderPremiumHeader(title: string, date: string): string {
  return `
  <header class="px-6 lg:px-12 py-10 mb-6">
    <div class="max-w-[1600px] mx-auto flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
      <div>
        <div class="flex items-center space-x-3 mb-2">
          <span class="px-2.5 py-0.5 bg-blue-500/10 text-blue-400 text-[10px] font-black uppercase tracking-[0.2em] rounded-md border border-blue-500/20">Autonomous BI</span>
        </div>
        <h1 class="text-4xl font-black text-white tracking-tighter leading-none mb-3">${esc(humanize(title))}</h1>
        <p class="text-slate-500 text-sm font-semibold flex items-center">
          <i data-lucide="calendar" class="w-4 h-4 mr-2"></i> ${date}
        </p>
      </div>
      <div class="flex items-center space-x-4">
        <button class="px-6 py-3 bg-white text-slate-900 rounded-2xl font-black text-sm hover:bg-slate-200 transition-all shadow-xl shadow-white/5">Download Report</button>
      </div>
    </div>
  </header>`
}
