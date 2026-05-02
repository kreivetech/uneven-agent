export function sanitizeLlmError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)

  if (/model.*not found|cannot open.*models|no such file/i.test(raw))
    return 'Local model not found. Run `uneven init` to download it.'

  if (/tokenizer not found/i.test(raw))
    return 'Model tokenizer missing. Run `uneven init` to reinstall.'

  if (/model not loaded/i.test(raw))
    return 'Local model is not loaded. Run `uneven init` to set up.'

  if (/out of memory|insufficient memory|oom/i.test(raw))
    return 'Not enough memory for local inference. Try a smaller model.'

  if (/timed out|timeout/i.test(raw))
    return 'Inference timed out. The model may be too slow for your hardware.'

  if (/interrupted/i.test(raw))
    return 'Inference was interrupted.'

  if (/context window.*too small|unavailable/i.test(raw))
    return raw

  if (process.env.UNEVEN_DEBUG) return raw

  return 'Local inference failed. Set UNEVEN_DEBUG=1 for technical details.'
}
