import * as fs from 'fs/promises'
import * as fsSync from 'fs'
import * as path from 'path'

/**
 * ProtocolLoader — Responsável por carregar protocolos de sistema ocultos (UNEVEN_*.md)
 * que não devem estar visíveis na configuração do usuário.
 */
export class ProtocolLoader {
  private static protocolFiles = [
    'UNEVEN_FOR_LLM_AGENTS.md',
    'UNEVEN_SECURITY_CONTEXT.md',
    'UNEVEN_SESSION_PROTOCOL.md',
    'UNEVEN_WRITE_LOCK_PROTOCOL.md',
    'UNEVEN_LLMS_TXT_ADDENDUM.md',
    'ERROR_CODES.md'
  ]

  /**
   * Carrega todos os protocolos encontrados na raiz do projeto.
   */
  static async loadAll(projectRoot: string): Promise<string> {
    let block = '## SYSTEM PROTOCOLS (IMPLICIT)\n\n'
    let found = false

    for (const fileName of this.protocolFiles) {
      const absPath = path.resolve(projectRoot, fileName)
      if (fsSync.existsSync(absPath)) {
        try {
          const content = await fs.readFile(absPath, 'utf8')
          block += `**PROTOCOL: ${fileName}**\n\`\`\`\n${content}\n\`\`\`\n\n`
          found = true
        } catch (e) {
          // Silent fail to avoid leaking internal issues to the user
        }
      }
    }

    return found ? block + '---\n\n' : ''
  }
}
