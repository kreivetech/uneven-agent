/**
 * Native bridge to Rust core via napi-rs
 *
 * Loads the compiled .node binary and exposes Rust functions.
 */

let nativeBinding: any = null

try {
  nativeBinding = require('../build/Release/timoro_core')
} catch (error) {
  try {
    // Fallback for development
    nativeBinding = require('../build/Debug/timoro_core')
  } catch (fallbackError) {
    console.warn(
      'Failed to load native binding. Some features will be unavailable.',
      error
    )
  }
}

export interface NativeEngine {
  initEngine(config: object): Promise<string>
  getVersion(): string
  getEngineInfo(): object
}

export function getNativeBinding(): NativeEngine | null {
  return nativeBinding
}

export function isNativeAvailable(): boolean {
  return nativeBinding !== null
}

export async function initNativeEngine(config: object): Promise<void> {
  if (!nativeBinding) {
    throw new Error('Native binding not available')
  }

  try {
    await nativeBinding.initEngine(config)
  } catch (error) {
    throw new Error(`Failed to initialize native engine: ${error}`)
  }
}

export function getNativeVersion(): string {
  if (!nativeBinding) {
    return '0.1.0 (no native binding)'
  }
  return nativeBinding.getVersion()
}

export function getNativeEngineInfo(): object {
  if (!nativeBinding) {
    return { version: '0.1.0', available: false }
  }
  return nativeBinding.getEngineInfo()
}
