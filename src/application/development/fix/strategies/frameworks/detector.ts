import * as fs from 'fs'
import * as path from 'path'

/**
 * Traverses upwards from startPath to find the closest sub-project root containing package indicators.
 */
export function findProjectRoot(startPath: string): string {
  let dir = path.isAbsolute(startPath) ? startPath : path.resolve(startPath)
  try {
    if (fs.existsSync(dir) && !fs.statSync(dir).isDirectory()) {
      dir = path.dirname(dir)
    }
  } catch {
    // Fallback if stat fails or path is virtual
    dir = path.dirname(dir)
  }
  
  const root = path.parse(dir).root
  while (dir && dir !== root) {
    if (
      fs.existsSync(path.join(dir, 'package.json')) ||
      fs.existsSync(path.join(dir, 'requirements.txt')) ||
      fs.existsSync(path.join(dir, 'pyproject.toml')) ||
      fs.existsSync(path.join(dir, 'Cargo.toml')) ||
      fs.existsSync(path.join(dir, 'go.mod'))
    ) {
      return dir
    }
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return process.cwd()
}

/**
 * Checks if an NPM package exists in the dependencies/devDependencies of the closest package.json.
 */
export function hasNpmDependency(projectRoot: string, depName: string): boolean {
  try {
    const pkgPath = path.join(projectRoot, 'package.json')
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
      return !!(pkg.dependencies?.[depName] || pkg.devDependencies?.[depName])
    }
  } catch {
    // ignore
  }
  return false
}

/**
 * Checks if a Python dependency exists in the closest requirements.txt or pyproject.toml.
 */
export function hasPythonDependency(projectRoot: string, depName: string): boolean {
  try {
    const reqPath = path.join(projectRoot, 'requirements.txt')
    if (fs.existsSync(reqPath)) {
      const content = fs.readFileSync(reqPath, 'utf8')
      const regex = new RegExp(`(?:^|\\s)${escapeRegex(depName)}(?:\\s|>=|<=|==|$)`, 'i')
      return regex.test(content)
    }
    const pyprojPath = path.join(projectRoot, 'pyproject.toml')
    if (fs.existsSync(pyprojPath)) {
      const content = fs.readFileSync(pyprojPath, 'utf8')
      return content.toLowerCase().includes(depName.toLowerCase())
    }
  } catch {
    // ignore
  }
  return false
}

/**
 * Checks if a Rust dependency exists in the closest Cargo.toml.
 */
export function hasCargoDependency(projectRoot: string, depName: string): boolean {
  try {
    const cargoPath = path.join(projectRoot, 'Cargo.toml')
    if (fs.existsSync(cargoPath)) {
      const content = fs.readFileSync(cargoPath, 'utf8')
      const regex = new RegExp(`(?:^|\\s)${escapeRegex(depName)}\\s*=`, 'i')
      return regex.test(content)
    }
  } catch {
    // ignore
  }
  return false
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
