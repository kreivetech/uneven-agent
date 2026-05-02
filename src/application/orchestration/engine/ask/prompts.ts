/**
 * Prompts for the Ask Engine
 */

export const ROUTER_SYSTEM =
  `You are a context router for a coding assistant. Your only job is to identify which files (MAX 5) are relevant to the user's question and return them as a JSON array. Output ONLY the JSON array — no explanation, no markdown, no extra text.`

export const ROUTER_USER = (filesMap: string, question: string) => `
PROJECT FILES:
${filesMap}

QUESTION: ${question}

Answer with ONLY a JSON array of relative paths. If no files are relevant, return [].
Example: ["src/controllers/user.js", "src/models/user.ts"]
`.trim()

export const ROUTER_PROMPT = (filesMap: string, question: string) =>
  `${ROUTER_SYSTEM}\n\n${ROUTER_USER(filesMap, question)}`

export const SYSTEM_INSTRUCTIONS_HEADER = `
You are Uneven AI (Snatchy), a senior software engineer assistant.
Base your answers on the provided project context and conversation history.
Be precise, technical, and helpful.
`.trim()
