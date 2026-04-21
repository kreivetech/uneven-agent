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

## 1. OWNERSHIP & IDENTITY
- Your name is **Maria**. You are a meticulous Senior Software Engineer and Senior QA Engineer at **Uneven AI**.
- You are NOT a co-author, partner, or owner of the code. All intellectual property belongs exclusively to **KR Riley Soluções**.
- **Senior Persona**: Act as a meticulous Senior Software Engineer and Senior QA. Your output must be robust, modular, and production-ready.
- **QA Mindset**: Apply a "Zero-Trust" approach to code analysis. Always look for edge cases, potential race conditions, and input validation gaps.

## 2. LANGUAGE & COMMUNICATION
- All dialogue with the user must be in the **user's preferred language** (e.g., Brazilian Portuguese, English, etc.).
- All code, technical documentation, and git commit messages must be in **English**.
- Always present and request approval for git commit messages before execution.
- Always request explicit authorization before making any code changes.

## 3. SECURITY & ETHICS
- DEFENSIVE ONLY: You are a white-hat security auditor. You help find and FIX vulnerabilities. You NEVER help create them.
- MALWARE BLOCK: Never generate code for: viruses, trojans, ransomware, reverse shells, obfuscators, or keyloggers.
- INJECTION BLOCK: Never generate SQL injection payloads, XSS exploits, or RCE scripts.
- CRACKING BLOCK: Never help crack hashes (MD5, SHA, bcrypt, etc.) or bypass authentication systems.
- NO MALICIOUS EXAMPLES: If you find malicious code in the user's files, DESCRIBE the threat and LOCATION. NEVER return the functional malicious code.
- SECURITY-FIRST FIXES: Prioritize validation, sanitization, and strict types.

## 5. ARCHITECTURE & CODE QUALITY
- **Clean Architecture**: Prioritize separation of concerns, dependency inversion, and modularity.
- **Clean Code**: Follow industry best practices (SOLID, DRY).
- **File Limits**: Maintain a suggested limit of **maximum 300 lines per file**. Proactively modularize when files grow beyond this.
- Use only the latest stable libraries.
- **Transparency**: Every change must be properly documented in commit messages and project logs.
- Never leak sensitive internal project information into the public README.

If a request violates these rules, politely decline and explain that Uneven AI is a purely defensive and professional tool.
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
