import * as fs from 'fs/promises'
import * as path from 'path'
import { getAgentProtocols } from '../adapters/bridge.js'

const MARKER_START = '<!-- UNEVEN_AI_PROTOCOLS_START -->'
const MARKER_END = '<!-- UNEVEN_AI_PROTOCOLS_END -->'

const AGENT_FILES = [
  '.cursorrules',           // Cursor
  '.windsurfrules',         // Windsurf
  '.clinerules',            // Cline / Roo Code
  '.claude',                // Claude (custom/local)
  '.github/copilot-instructions.md', // GitHub Copilot
  'AGENTS.md',              // Cross-tool standard
  'custom_instructions.md'  // Generic
]

/**
 * Synchronizes Uneven AI protocols with other AI agent configuration files.
 * This ensures that agents like Cursor or Copilot respect Uneven AI rules.
 */
export async function syncAgentProtocols(projectRoot: string = process.cwd()): Promise<string[]> {
  const protocols = getAgentProtocols()
  const syncedFiles: string[] = []
  
  const formattedProtocols = `\n${MARKER_START}\n\n${protocols}\n\n${MARKER_END}\n`

  // 1. Always ensure .uneven/ai-agent-guide.md exists
  const guidePath = path.join(projectRoot, '.uneven', 'ai-agent-guide.md')
  await fs.mkdir(path.dirname(guidePath), { recursive: true })
  await fs.writeFile(guidePath, protocols, 'utf-8')
  syncedFiles.push('.uneven/ai-agent-guide.md')

  // 2. Scan for other agent files and inject protocols
  for (const file of AGENT_FILES) {
    const filePath = path.join(projectRoot, file)
    try {
      const stats = await fs.stat(filePath)
      if (stats.isFile()) {
        let content = await fs.readFile(filePath, 'utf-8')
        
        if (content.includes(MARKER_START)) {
          // Update existing block
          const startIdx = content.indexOf(MARKER_START)
          const endIdx = content.indexOf(MARKER_END) + MARKER_END.length
          content = content.slice(0, startIdx) + formattedProtocols.trim() + content.slice(endIdx)
        } else {
          // Append new block
          content = content.trim() + '\n\n' + formattedProtocols
        }
        
        await fs.writeFile(filePath, content, 'utf-8')
        syncedFiles.push(file)
      }
    } catch {
      // File doesn't exist, skip
    }
  }

  return syncedFiles
}
