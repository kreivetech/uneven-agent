export function renderPremiumFooter(): string {
  return `
  <footer class="mt-24 py-16 px-12 border-t border-slate-800">
    <div class="max-w-[1600px] mx-auto flex flex-col md:flex-row justify-between items-center opacity-40">
      <div class="flex items-center space-x-3 mb-8 md:mb-0">
        <div class="w-8 h-8 bg-blue-600 rounded-lg flex items-center justify-center text-white font-black">U</div>
        <span class="text-sm font-black uppercase tracking-[0.3em] text-white leading-none">Uneven BI</span>
      </div>
      <p class="text-[10px] font-bold uppercase tracking-widest text-slate-500">Autonomous Analysis Engine &middot; 2026</p>
    </div>
  </footer>`
}
