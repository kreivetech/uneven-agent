import { esc } from '../../../../utils/dashboard-helpers.js'

export function renderExplanation(text?: string): string {
  if (!text) return ''
  return `
  <div class="bg-blue-600/10 border border-blue-500/20 rounded-[2rem] p-8 flex items-start space-x-6">
    <div class="bg-blue-600 p-3 rounded-2xl text-white shadow-lg shadow-blue-500/20">
      <i data-lucide="sparkles" class="w-6 h-6"></i>
    </div>
    <div>
      <h3 class="text-blue-400 text-xs font-black uppercase tracking-widest mb-2">AI Summary</h3>
      <p class="text-white text-lg font-medium leading-relaxed italic opacity-90">"${esc(text)}"</p>
    </div>
  </div>`
}
