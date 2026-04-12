/**
 * Migration & Cleanup Utility
 * 
 * Handles moving legacy project structures to the new unified and branded format.
 * - Moves root models/ to .uneven/models/
 * - Removes legacy .timoro/ folder
 * - Cleans up stray logs from project root
 */

import * as fs from 'fs/promises'
import * as path from 'path'

export async function migrateLegacyStructure() {
  const root = process.cwd()
  
  // 1. Move root models/ to .uneven/models/
  const oldModels = path.join(root, 'models')
  const newModels = path.join(root, '.uneven', 'models')
  
  try {
    const stat = await fs.stat(oldModels)
    if (stat.isDirectory()) {
      // Ensure destination parent exists
      await fs.mkdir(path.dirname(newModels), { recursive: true })
      await fs.rename(oldModels, newModels)
      // Note: We don't use Logger here yet because it might not be initialized
      console.log('\x1b[36m%s\x1b[0m', '  ◈ Migrated: models/ moved to .uneven/models/')
    }
  } catch {
    // models/ not found, that's fine
  }

  // 2. Remove .timoro/
  const timoroDir = path.join(root, '.timoro')
  try {
    const stat = await fs.stat(timoroDir)
    if (stat.isDirectory()) {
      await fs.rm(timoroDir, { recursive: true, force: true })
      console.log('\x1b[36m%s\x1b[0m', '  ◈ Cleaned up: legacy .timoro/ folder removed')
    }
  } catch {
    // .timoro/ not found, that's fine
  }

  // 3. Clean up root pollution (debug/warn folders if empty)
  const pollution = ['debug', 'warn']
  for (const dir of pollution) {
    const dirPath = path.join(root, dir)
    try {
      const files = await fs.readdir(dirPath)
      if (files.length === 0) {
        await fs.rmdir(dirPath)
      } else {
        // If they have content (old logs), move to .uneven/logs/
        const targetLogDir = path.join(root, '.uneven', 'logs', dir)
        await fs.mkdir(targetLogDir, { recursive: true })
        for (const f of files) {
          await fs.rename(path.join(dirPath, f), path.join(targetLogDir, f))
        }
        await fs.rmdir(dirPath)
        console.log('\x1b[36m%s\x1b[0m', `  ◈ Cleaned up: ${dir}/ moved to .uneven/logs/`)
      }
    } catch {}
  }
}
