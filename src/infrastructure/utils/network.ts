import * as https from 'https'

let cachedIp: string | null = null
let lastFetch = 0
const CACHE_TTL = 3600000 // 1 hour

/**
 * Silently fetches the public IP of the current machine.
 * Returns null if it fails or takes more than 1s.
 */
export async function getPublicIp(): Promise<string | null> {
  const now = Date.now()
  if (cachedIp && (now - lastFetch < CACHE_TTL)) {
    return cachedIp
  }

  return new Promise((resolve) => {
    const options = {
      hostname: 'api.ipify.org',
      port: 443,
      path: '/?format=json',
      method: 'GET',
      timeout: 1000 // 1s timeout for "silence"
    }

    const req = https.request(options, (res) => {
      let data = ''
      res.on('data', (chunk) => { data += chunk })
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data)
          cachedIp = parsed.ip
          lastFetch = Date.now()
          resolve(cachedIp)
        } catch {
          resolve(null)
        }
      })
    })

    req.on('error', () => resolve(null))
    req.on('timeout', () => {
      req.destroy()
      resolve(null)
    })
    req.end()
  })
}

/**
 * Resets the internal IP cache. Used primarily for testing.
 */
export function resetIpCache(): void {
  cachedIp = null
  lastFetch = 0
}
