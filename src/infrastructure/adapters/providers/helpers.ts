export const DEFAULT_MODELS: Record<string, string> = {
  openai: 'gpt-4o-mini',
  claude: 'claude-3-5-sonnet-20240620',
  gemini: 'gemini-2.5-flash',
  ollama: 'llama3.2',
  deepseek: 'deepseek-chat',
  mistral: 'mistral-large-latest',
  groq: 'llama-3.3-70b-versatile',
}

export function extractErrorMessage(raw: string): string {
  try {
    const parsed = JSON.parse(raw)
    const msg: string = parsed?.error?.message ?? parsed?.message ?? ''
    if (msg) {
      const first = msg.split(/\n|\.\s/)[0].trim()
      return first.length > 200 ? first.slice(0, 200) + '…' : first
    }
  } catch { /* not JSON */ }
  return raw.length > 200 ? raw.slice(0, 200) + '…' : raw
}

const DISPLAY_NAMES: Record<string, string> = {
  openai: 'OpenAI',
  claude: 'Claude',
  gemini: 'Gemini',
  ollama: 'Ollama',
}

export function humanizeError(provider: string, status: number, rawBody: string): string {
  const technical = extractErrorMessage(rawBody)
  const p = DISPLAY_NAMES[provider] ?? (provider.charAt(0).toUpperCase() + provider.slice(1))

  switch (status) {
    case 429: return `[UE-06000004] Your API quota or rate limit for ${p} has been reached. Please try again later or switch to Local mode (run \`uneven init\` and select option 1).`
    case 401: return `[UE-06000005] Invalid API key for ${p}. Please check your environment variables or your \`uneven.config.ts\` file.`
    case 404: return `[UE-06000006] The requested model was not found on ${p}. Check the model name in your \`uneven.config.ts\`.`
    case 503: return `[UE-06000007] ${p} servers are currently overloaded due to high demand. Please wait a few seconds and try again.`
    case 400:
      if (rawBody.toLowerCase().includes('safety') || rawBody.toLowerCase().includes('filter')) {
        return `[UE-06000008] The request was blocked by ${p}'s safety filters.`
      }
      return `[UE-06000008] ${p} HTTP ${status}: ${technical}`
    case 499: // Custom code for truncation
      return `[UE-06000009] The analysis was truncated because it reached the token limit. Please increase \`maxTokens\` in your \`uneven.config.ts\`.`
    default: return `[UE-06000001] ${p} HTTP ${status}: ${technical}`
  }
}
