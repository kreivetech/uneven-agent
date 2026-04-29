import type { FixStrategy, FixSuggestion, ParsedError } from '../../../../interfaces/index.js'

export const MarkupStrategy: FixStrategy = {
  name: 'markup',

  canHandle(error: ParsedError): boolean {
    const ext = error.file.split('.').pop()?.toLowerCase()
    return ['svelte', 'vue', 'astro', 'jsx', 'tsx'].includes(ext || '') || 
           error.code === 'SVELTE_ERR' || error.code === 'VUE_ERR' || error.code === 'ASTRO_ERR' || 
           error.code === 'TSX_ERR' || error.code === 'JSX_ERR'
  },

  suggest(error: ParsedError): FixSuggestion | null {
    const ext = error.file.split('.').pop()?.toLowerCase()

    if (ext === 'svelte' || error.code === 'SVELTE_ERR') {
      return {
        error,
        explanation: `Svelte: Error during compilation — ${error.message}`,
        suggestedFix: `Check Svelte specific syntax: unclosed {#if} blocks, invalid $: reactive statements, or unclosed HTML tags`,
        beforeCode: error.context.join('\n'),
        afterCode: `<!-- Fix Svelte template syntax -->`,
        confidence: 0.6,
      }
    }

    if (ext === 'vue' || error.code === 'VUE_ERR') {
      return {
        error,
        explanation: `Vue: Error during compilation — ${error.message}`,
        suggestedFix: `Check Vue specific syntax: unclosed <template> tags, invalid v-bind/v-on directives, or Setup script errors`,
        beforeCode: error.context.join('\n'),
        afterCode: `<!-- Fix Vue template syntax -->`,
        confidence: 0.6,
      }
    }

    if (ext === 'astro' || error.code === 'ASTRO_ERR') {
      return {
        error,
        explanation: `Astro: Error during compilation — ${error.message}`,
        suggestedFix: `Check Astro specific syntax: unclosed frontmatter (---), invalid JSX within HTML, or missing component imports`,
        beforeCode: error.context.join('\n'),
        afterCode: `// Fix Astro component syntax`,
        confidence: 0.6,
      }
    }

    if (ext === 'jsx' || ext === 'tsx' || error.code === 'JSX_ERR' || error.code === 'TSX_ERR') {
      return {
        error,
        explanation: `React/JSX: Error during compilation — ${error.message}`,
        suggestedFix: `Check JSX specific syntax: unclosed tags, 'className' instead of 'class', or invalid inline styles`,
        beforeCode: error.context.join('\n'),
        afterCode: `{/* Fix JSX syntax */}`,
        confidence: 0.6,
      }
    }

    return null
  }
}
