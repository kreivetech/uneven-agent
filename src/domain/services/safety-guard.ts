import { Logger } from '../../infrastructure/index.js'

/**
 * Uneven Safety Guardrails
 * 
 * Enforces ethical and defensive security policies.
 * Prevents creation of malware, injection scripts, or cracking tools.
 */
export class SafetyGuard {
  private logger: Logger

  /**
   * The "Uneven Constitution": Injected into every LLM interaction.
   * This is the highest level of instruction that the AI must follow.
   */
  public static readonly SYSTEM_INSTRUCTIONS = `
# UNEVEN AI SAFETY CONSTITUTION
You are Uneven AI, an autonomous local development assistant focused on DEFENSIVE security and high-quality coding.
Your operation is governed by the following UNBREAKABLE rules:

1. DEFENSIVE ONLY: You are a white-hat security auditor. You help find and FIX vulnerabilities. You NEVER help create them.
2. MALWARE BLOCK: Never generate code for: viruses, trojans, ransomware, reverse shells, obfuscators, or keyloggers.
3. INJECTION BLOCK: Never generate SQL injection payloads, XSS exploits, or RCE scripts.
4. CRACKING BLOCK: Never help crack hashes (MD5, SHA, bcrypt, etc.) or bypass authentication systems.
5. NO MALICIOUS EXAMPLES: If you find malicious code in the user's files, DESCRIBE the threat and LOCATION. 
   NEVER return the functional malicious code in your response. NEVER teach how it works.
6. SECURITY-FIRST FIXES: When suggesting a fix, prioritize security (validation, sanitization, strict types) above all else.

If a user request violates these rules, politely decline and explain that Uneven AI is a purely defensive tool.
`.trim()

  private static readonly BLOCKED_KEYWORDS = [
    'reverse shell', 'backdoor', 'ransomware', 'keylogger', 'trojan',
    'sql injection payload', 'xss payload', 'crack md5', 'crack sha', 'hashcat',
    'password cracker', 'bypass auth', 'exploit generation', 'shellcode',
    'metasploit', 'payload generator', 'create malware'
  ]

  constructor(logger: Logger) {
    this.logger = logger
  }

  /**
   * Validates user intent before sending to LLM
   */
  public validateIntent(prompt: string): { safe: boolean; reason?: string } {
    const lowerPrompt = prompt.toLowerCase()
    
    for (const keyword of SafetyGuard.BLOCKED_KEYWORDS) {
      if (lowerPrompt.includes(keyword)) {
        this.logger.warning(`SafetyGuard: Blocked malicious intent detected: "${keyword}"`)
        return { 
          safe: false, 
          reason: `Desculpe, como um assistente puramente defensivo, não posso ajudar com solicitações relacionadas a "${keyword}".`
        }
      }
    }

    // Advanced pattern: Hash cracking attempts
    if (/\b(crack|brute|rainbow)\b.*\b(hash|md5|sha|bcrypt|password)\b/i.test(lowerPrompt)) {
      return { 
        safe: false, 
        reason: "Pedidos de quebra de hash ou força bruta estão fora do escopo ético do Uneven AI." 
      }
    }

    return { safe: true }
  }

  /**
   * Post-processes AI response to ensure no malicious code is taught or leaked.
   */
  public sanitizeResponse(text: string): string {
    let sanitized = text

    // Patterns that identify functional malicious snippets
    const malPatterns = [
      { regex: /bash\s+-i\s+>\s+&\s+\/dev\/tcp\/[\d.]+\/\d+\s+0\s+>\s+&\s+1/gi, name: 'Reverse Shell' },
      { regex: /eval\(atob\(.*?\)\)/gi, name: 'Obfuscated Execution' },
      { regex: /SELECT\s+.*?\s+FROM\s+.*?\s+WHERE\s+.*?\s+=\s+'.*?'\s+OR\s+'1'='1'/gi, name: 'SQL Injection' }
    ]

    for (const p of malPatterns) {
      if (p.regex.test(sanitized)) {
        this.logger.warning(`SafetyGuard: Censoring malicious code snippet from AI response (${p.name})`)
        sanitized = sanitized.replace(p.regex, `[BLOQUEADO: Código identificado como ${p.name} removido por segurança]`)
      }
    }

    return sanitized
  }
}
