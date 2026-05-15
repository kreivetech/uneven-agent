import { syncAgentProtocols as nativeSync } from '../adapters/bridge.js'

/**
 * Synchronizes Uneven AI protocols with other AI agent configuration files.
 * This ensures that agents like Cursor or Copilot respect Uneven AI rules.
 * 
 * Logic has been migrated to Rust for security and better directory detection.
 */
export async function syncAgentProtocols(projectRoot: string = process.cwd()): Promise<string[]> {
  try {
    return nativeSync(projectRoot)
  } catch (error) {
    console.error(`[agent-sync] Native synchronization failed: ${error}`)
    return []
  }
}
