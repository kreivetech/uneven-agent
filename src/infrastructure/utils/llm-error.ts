/**
 * sanitizeEngineError — Sanitizes internal errors to hide sensitive details 
 * while preserving UE-XXXXXXXX error codes for professional reporting.
 */
export function sanitizeEngineError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)

  // 1. Extract UE-Code if present (e.g. [UE-05000001])
  const codeMatch = raw.match(/\[UE-[0-9]{8}\]/)
  const code = codeMatch ? codeMatch[0] : '[UE-01999999]'

  // 2. Hide absolute paths in the raw message even in debug mode if possible
  // (but here we focus on the user-facing message)

  // 3. Specialized user-friendly messages for common failures
  if (/(local\s+model|llama|mistral).*not (found|loaded)|cannot open.*models|no such file/i.test(raw))
    return `${code} Local model not found. Run \`uneven init\` to download it.`

  if (/tokenizer not found/i.test(raw))
    return `${code} Model tokenizer missing. Run \`uneven init\` to reinstall.`

  if (/out of memory|insufficient memory|oom/i.test(raw))
    return `${code} Not enough memory for local inference. Try a smaller model.`

  if (/timed out|timeout/i.test(raw))
    return `${code} Operation timed out. The hardware may be under too much load.`

  if (/interrupted/i.test(raw))
    return `${code} Operation was interrupted.`
  
  if (/permission denied|eacces/i.test(raw))
    return `${code} Permission denied. Check your file system permissions.`

  // Friendly explicit guidance messages take precedence over database masking
  if (raw.includes('[UE-03000011]') || /insight/i.test(raw))
    return raw.startsWith('[UE-') ? raw : `${code} ${raw}`

  // 4. Pass-through for safe networking/API messages, but MASK database internals
  if (/gemini|openai|claude|api|fetch|network|connection|write lock/i.test(raw))
    return raw.startsWith('[UE-') ? raw : `${code} ${raw}`
  
  if (/sql|sqlite|database|table|column|relationship/i.test(raw))
    return `${code} Database operation failed. Check your config and whitelisted tables.`
  
  // Default fallback that masks technical details
  return `${code} Internal engine error.`
}
