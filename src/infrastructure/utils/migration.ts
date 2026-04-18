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
      // Skip if destination already exists — rename() on Linux fails with
      // ENOTEMPTY for non-empty dirs, causing a silent retry every startup.
      const destExists = await fs.stat(newModels).then(() => true).catch(() => false)
      if (!destExists) {
        await fs.mkdir(path.dirname(newModels), { recursive: true })
        await fs.rename(oldModels, newModels)
        console.log('\x1b[36m%s\x1b[0m', '  ◈ Migrated: models/ moved to .uneven/models/')
      }
    }
  } catch {
    // oldModels not found — nothing to migrate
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
        // Move each file individually; track failures so we never claim success
        // on a partial migration that leaves files split between two dirs.
        const targetLogDir = path.join(root, '.uneven', 'logs', dir)
        await fs.mkdir(targetLogDir, { recursive: true })
        let allMoved = true
        for (const f of files) {
          try {
            await fs.rename(path.join(dirPath, f), path.join(targetLogDir, f))
          } catch {
            allMoved = false
          }
        }
        if (allMoved) {
          try { await fs.rmdir(dirPath) } catch { /* non-empty after partial move */ }
          console.log('\x1b[36m%s\x1b[0m', `  ◈ Cleaned up: ${dir}/ moved to .uneven/logs/`)
        }
      }
    } catch { /* dir not found — nothing to clean up */ }
  }
}
