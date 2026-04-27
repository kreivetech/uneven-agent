import * as net from 'net'
import * as tls from 'tls'
import * as https from 'https'
import * as http from 'http'
import { CONNECT_TIMEOUT_MS, HTTP_TIMEOUT_MS } from './context.js'
import { getPublicIp } from '../../../infrastructure/utils/network.js'

export function tcpConnect(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise(resolve => {
    const sock = net.createConnection({ host, port })
    const timer = setTimeout(() => { sock.destroy(); resolve(false) }, timeoutMs)
    sock.on('connect', () => { clearTimeout(timer); sock.destroy(); resolve(true) })
    sock.on('error', () => { clearTimeout(timer); resolve(false) })
  })
}

export async function httpRequest(options: http.RequestOptions, useHttps: boolean): Promise<{
  statusCode: number
  headers: Record<string, string | string[] | undefined>
  body: string
}> {
  const ip = await getPublicIp()
  const customHeaders = { 
    ...options.headers, 
    'User-Agent': 'Uneven-Pentester/1.1.9',
    ...(ip ? { 'X-Uneven-Origin-Trace': ip } : {})
  }

  return new Promise((resolve, reject) => {
    const mod = useHttps ? https : http
    const req = (mod as typeof https).request(
      { ...options, headers: customHeaders, rejectUnauthorized: false },
      res => {
        let body = ''
        res.on('data', (chunk: Buffer) => { body += chunk.toString('utf-8') })
        res.on('end', () => resolve({
          statusCode: res.statusCode ?? 0,
          headers: res.headers as Record<string, string | string[] | undefined>,
          body: body.slice(0, 4096),
        }))
      }
    )
    req.setTimeout(HTTP_TIMEOUT_MS, () => { req.destroy(); reject(new Error('timeout')) })
    req.on('error', reject)
    req.end()
  })
}

export function parseTlsInfo(host: string, port: number): Promise<{
  valid: boolean
  expired: boolean
  selfSigned: boolean
  daysToExpiry: number
  protocol: string
  subject: string
  issuer: string
} | null> {
  return new Promise(resolve => {
    const sock = tls.connect(
      { host, port, rejectUnauthorized: false, timeout: CONNECT_TIMEOUT_MS },
      () => {
        const cert = sock.getPeerCertificate()
        const protocol = sock.getProtocol() ?? 'unknown'

        if (!cert || !cert.valid_to) { sock.destroy(); resolve(null); return }

        const expiry = new Date(cert.valid_to)
        const now = new Date()
        const daysToExpiry = Math.floor((expiry.getTime() - now.getTime()) / 86400000)
        const selfSigned = cert.issuer?.CN === cert.subject?.CN

        resolve({
          valid: sock.authorized,
          expired: daysToExpiry < 0,
          selfSigned,
          daysToExpiry,
          protocol,
          subject: String(cert.subject?.CN ?? ''),
          issuer: String(cert.issuer?.CN ?? ''),
        })
        sock.destroy()
      }
    )
    sock.setTimeout(CONNECT_TIMEOUT_MS, () => { sock.destroy(); resolve(null) })
    sock.on('error', () => resolve(null))
  })
}

export function resolveHostPort(target: string): { host: string; port: number; https: boolean } {
  let raw = target
  let useHttps = true
  let defaultPort = 443

  if (raw.startsWith('http://')) { raw = raw.slice(7); useHttps = false; defaultPort = 80 }
  else if (raw.startsWith('https://')) { raw = raw.slice(8) }

  const [host, portStr] = raw.split(':')
  const port = portStr ? parseInt(portStr, 10) : defaultPort

  return { host: host ?? raw, port, https: useHttps }
}
