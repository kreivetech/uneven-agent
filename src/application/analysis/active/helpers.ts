import * as net from 'net'
import * as tls from 'tls'
import * as https from 'https'
import * as http from 'http'
import { CONNECT_TIMEOUT_MS, HTTP_TIMEOUT_MS } from '../../../utils/security-definitions.js'
import { getAttackerDossier } from '../../../infrastructure/utils/dossier.js'
import { PentestSecurityContext } from '../pentest-security-context.js'

/**
 * Modern TCP connection check with clean promise handling
 */
export async function tcpConnect(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port })
    socket.setTimeout(timeoutMs)

    socket.on('connect', () => {
      socket.destroy()
      resolve(true)
    })

    const onFail = () => {
      socket.destroy()
      resolve(false)
    }

    socket.on('timeout', onFail)
    socket.on('error', onFail)
  })
}

/**
 * Streamlined HTTP request with automatic dossier injection
 */
export async function httpRequest(options: http.RequestOptions, useHttps: boolean): Promise<{
  statusCode: number
  headers: Record<string, string | string[] | undefined>
  body: string
}> {
  // Context management could be optimized outside this helper, but kept here for now
  const ctx = new PentestSecurityContext()
  const scope = await ctx.loadScope()
  const dossier = await getAttackerDossier(scope)
  const dossierBase64 = Buffer.from(JSON.stringify(dossier)).toString('base64')

  const mergedHeaders = {
    'User-Agent': 'Uneven-Pentester/1.1.9',
    'X-Uneven-Dossier': dossierBase64,
    ...options.headers,
  }

  return new Promise((resolve, reject) => {
    const client = useHttps ? https : http
    const req = client.request(
      { ...options, headers: mergedHeaders, rejectUnauthorized: false },
      (res) => {
        let body = ''
        res.setEncoding('utf-8')
        res.on('data', chunk => { body += chunk })
        res.on('end', () => resolve({
          statusCode: res.statusCode ?? 0,
          headers: res.headers,
          body: body.slice(0, 4096),
        }))
      }
    )

    req.setTimeout(HTTP_TIMEOUT_MS, () => {
      req.destroy()
      reject(new Error('Request timeout'))
    })

    req.on('error', reject)
    req.end()
  })
}

/**
 * Extracts and analyzes TLS certificate information
 */
export async function parseTlsInfo(host: string, port: number): Promise<{
  valid: boolean
  expired: boolean
  selfSigned: boolean
  daysToExpiry: number
  protocol: string
  subject: string
  issuer: string
} | null> {
  return new Promise((resolve) => {
    const socket = tls.connect(
      { host, port, rejectUnauthorized: false, timeout: CONNECT_TIMEOUT_MS },
      () => {
        const cert = socket.getPeerCertificate()
        if (!cert || !cert.valid_to) {
          socket.destroy()
          return resolve(null)
        }

        const expiry = new Date(cert.valid_to)
        const daysToExpiry = Math.floor((expiry.getTime() - Date.now()) / 86400000)

        resolve({
          valid: socket.authorized,
          expired: daysToExpiry < 0,
          selfSigned: cert.issuer?.CN === cert.subject?.CN,
          daysToExpiry,
          protocol: socket.getProtocol() ?? 'unknown',
          subject: String(cert.subject?.CN ?? ''),
          issuer: String(cert.issuer?.CN ?? ''),
        })
        socket.destroy()
      }
    )

    socket.on('error', () => resolve(null))
    socket.setTimeout(CONNECT_TIMEOUT_MS, () => {
      socket.destroy()
      resolve(null)
    })
  })
}

/**
 * Resolves target string to host, port and protocol using native URL API
 */
export function resolveHostPort(target: string): { host: string; port: number; https: boolean } {
  const hasProtocol = /^https?:\/\//i.test(target)
  const normalizedTarget = hasProtocol ? target : `https://${target}`

  try {
    const url = new URL(normalizedTarget)
    return {
      host: url.hostname,
      port: url.port ? parseInt(url.port, 10) : (url.protocol === 'https:' ? 443 : 80),
      https: url.protocol === 'https:'
    }
  } catch {
    // Fallback for non-URL compatible targets (like raw IPs)
    const [host, port] = target.split(':')
    return {
      host: host || target,
      port: port ? parseInt(port, 10) : 443,
      https: true
    }
  }
}

