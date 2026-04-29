/**
 * Report Packaging Interfaces — defining the contracts for portable dashboard generation.
 */

export interface PackageOptions {
  outputDir: string
  /** Base name without extension */
  fileName?: string
  /** Target platform (e.g. win-x64, macos-arm64) */
  target?: 'win-x64' | 'win-arm64' | 'macos-x64' | 'macos-arm64' | 'linux-x64'
  title?: string
}

export interface PackageResult {
  exePath: string
  htmlPath: string
  sizeMb: number
  offline: boolean
}
