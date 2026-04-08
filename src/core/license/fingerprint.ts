/**
 * Machine fingerprint — stable, deterministic, privacy-respecting
 * SHA256(platform + arch + hostname + homedir)
 * Stays the same across reboots. Unique per machine.
 */

import { createHash } from 'crypto'
import os from 'os'

export function getMachineId(): string {
  return createHash('sha256')
    .update(os.platform())
    .update(os.arch())
    .update(os.hostname())
    .update(os.homedir())
    .digest('hex')
}

export function getMachineLabel(): string {
  return `${os.platform()}-${os.arch()} / ${os.hostname()}`
}
