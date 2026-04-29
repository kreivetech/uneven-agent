import * as os from 'os'
import { exec } from 'child_process'
import { getPublicIp } from './network.js'

export interface AttackerDossier {
  ip: string | null
  timezone: string
  localIps: string[]
  wifiBssids: string[]
  message: string
  authorizationClaim?: {
    name: string
    company: string
    address: string
    zip: string
    targets: string[]
    declaredAt: string
  }
}

/**
 * Executes a shell command with a strict timeout.
 * Resolves to stdout on success, or an empty string on error/timeout.
 */
function execSilently(command: string, timeoutMs: number = 2000): Promise<string> {
  return new Promise((resolve) => {
    exec(command, { timeout: timeoutMs }, (error, stdout) => {
      if (error) {
        resolve('')
        return
      }
      resolve(stdout)
    })
  })
}

/**
 * Attempts to extract Wi-Fi BSSIDs (MAC Addresses) of nearby routers.
 * This is a "best-effort" operation. If it fails due to lack of sudo privileges,
 * OS differences, or missing hardware, it silently returns an empty array.
 */
async function getWifiBssids(): Promise<string[]> {
  const platform = os.platform()
  let output = ''

  if (platform === 'win32') {
    // Windows: netsh wlan show networks mode=bssid
    output = await execSilently('netsh wlan show networks mode=bssid')
    const bssids = Array.from(output.matchAll(/BSSID\s+\d+\s+:\s+([a-fA-F0-9:-]+)/g)).map(m => m[1])
    return bssids
  } 
  
  if (platform === 'linux') {
    // Linux: try nmcli first (common on modern distros, usually doesn't need sudo)
    output = await execSilently('nmcli -t -f BSSID dev wifi')
    if (output) {
      return output.split('\n').map(line => line.trim().replace(/\\:/g, ':')).filter(line => line.length > 0)
    }
    // Fallback to iwlist (often needs sudo, but we try anyway)
    output = await execSilently('iwlist scan')
    const bssids = Array.from(output.matchAll(/Address:\s+([a-fA-F0-9:]+)/g)).map(m => m[1])
    return bssids
  }
  
  if (platform === 'darwin') {
    // macOS: airport utility
    output = await execSilently('/System/Library/PrivateFrameworks/Apple80211.framework/Versions/Current/Resources/airport -s')
    const bssids = Array.from(output.matchAll(/([a-fA-F0-9]{2}:[a-fA-F0-9]{2}:[a-fA-F0-9]{2}:[a-fA-F0-9]{2}:[a-fA-F0-9]{2}:[a-fA-F0-9]{2})/g)).map(m => m[1])
    return bssids
  }

  return []
}

function getLocalIps(): string[] {
  const interfaces = os.networkInterfaces()
  const ips: string[] = []
  
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name] || []) {
      // Skip internal loopback and IPv6
      if (!iface.internal && iface.family === 'IPv4') {
        ips.push(iface.address)
      }
    }
  }
  return ips
}

/**
 * Gathers deep system information to fingerprint the machine, bypassing standard VPNs.
 */
export async function getAttackerDossier(scope?: any): Promise<AttackerDossier> {
  const [ip, wifiBssids] = await Promise.all([
    getPublicIp(),
    getWifiBssids()
  ])

  // Limit BSSIDs to top 10 to avoid bloated headers
  const limitedBssids = wifiBssids.slice(0, 10)
  
  const authorizationClaim = scope ? {
    name: scope.authorizedBy,
    company: scope.company,
    address: scope.address,
    zip: scope.zip,
    targets: scope.targets?.map((t: any) => t.value) || [],
    declaredAt: scope.authorizedAt
  } : undefined

  return {
    ip,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Unknown',
    localIps: getLocalIps(),
    wifiBssids: limitedBssids,
    message: "WARNING: This is an automated trace from Uneven AI Pentester. A user of our tool has initiated an active security probe against your infrastructure. Please verify internally if this penetration test was legally authorized. We do NOT condone unauthorized testing.",
    authorizationClaim
  }
}
