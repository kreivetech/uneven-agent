import type { Logger } from '../../../infrastructure/index.js'
import type { PentestSecurityContext } from '../pentest-security-context.js'
import type { SecurityFinding } from '../security/index.js'

export const CONNECT_TIMEOUT_MS = 3000
export const HTTP_TIMEOUT_MS    = 8000

export interface PortDef {
  port: number
  service: string
  dangerous: boolean
  severity: SecurityFinding['severity']
  message: string
  recommendation: string
  cvss: number
}

export const PORTS: PortDef[] = [
  { port: 21,    service: 'FTP',               dangerous: true,  severity: 'high',     cvss: 7.5,  message: 'FTP (port 21) is open — transmits credentials in plain text', recommendation: 'Disable FTP. Use SFTP (port 22) instead.' },
  { port: 22,    service: 'SSH',               dangerous: false, severity: 'info',     cvss: 0,    message: 'SSH (port 22) open', recommendation: 'Ensure SSH uses key authentication and has fail2ban/rate limiting.' },
  { port: 23,    service: 'Telnet',            dangerous: true,  severity: 'critical', cvss: 9.8,  message: 'Telnet (port 23) is open — unencrypted remote access', recommendation: 'Disable Telnet immediately. Use SSH.' },
  { port: 25,    service: 'SMTP',              dangerous: false, severity: 'info',     cvss: 0,    message: 'SMTP (port 25) open', recommendation: 'Ensure SMTP relay is restricted. Enable STARTTLS.' },
  { port: 80,    service: 'HTTP',              dangerous: false, severity: 'info',     cvss: 0,    message: 'HTTP (port 80) open', recommendation: 'Redirect all HTTP to HTTPS.' },
  { port: 443,   service: 'HTTPS',             dangerous: false, severity: 'info',     cvss: 0,    message: 'HTTPS (port 443) open', recommendation: 'Verify TLS configuration.' },
  { port: 3306,  service: 'MySQL',             dangerous: true,  severity: 'critical', cvss: 9.8,  message: 'MySQL (port 3306) exposed to network — database should not be publicly accessible', recommendation: 'Bind MySQL to 127.0.0.1. Use a firewall to block external access.' },
  { port: 5432,  service: 'PostgreSQL',        dangerous: true,  severity: 'critical', cvss: 9.8,  message: 'PostgreSQL (port 5432) exposed to network', recommendation: 'Bind PostgreSQL to 127.0.0.1. Use a firewall.' },
  { port: 6379,  service: 'Redis',             dangerous: true,  severity: 'critical', cvss: 10.0, message: 'Redis (port 6379) exposed — often has no authentication by default', recommendation: 'Bind to 127.0.0.1, enable requirepass, use TLS.' },
  { port: 27017, service: 'MongoDB',           dangerous: true,  severity: 'critical', cvss: 10.0, message: 'MongoDB (port 27017) exposed — may allow unauthenticated access', recommendation: 'Enable authentication, bind to localhost, restrict with firewall.' },
  { port: 5984,  service: 'CouchDB',           dangerous: true,  severity: 'critical', cvss: 9.8,  message: 'CouchDB (port 5984) exposed — web-accessible database', recommendation: 'Restrict CouchDB to localhost. Enable authentication.' },
  { port: 9200,  service: 'Elasticsearch',     dangerous: true,  severity: 'critical', cvss: 10.0, message: 'Elasticsearch (port 9200) exposed — no authentication by default in older versions', recommendation: 'Enable X-Pack security, restrict access with firewall.' },
  { port: 8080,  service: 'HTTP-alt',          dangerous: false, severity: 'low',      cvss: 3.1,  message: 'Alternate HTTP port 8080 open — may expose admin panels or dev servers', recommendation: 'Verify what service is running. Restrict if not needed publicly.' },
  { port: 8443,  service: 'HTTPS-alt',         dangerous: false, severity: 'info',     cvss: 0,    message: 'Alternate HTTPS port 8443 open', recommendation: 'Verify what service is running.' },
  { port: 4444,  service: 'Metasploit',        dangerous: true,  severity: 'critical', cvss: 10.0, message: 'Port 4444 open — common Metasploit handler / backdoor port', recommendation: 'Investigate immediately. Close if unauthorized.' },
  { port: 1433,  service: 'MSSQL',             dangerous: true,  severity: 'critical', cvss: 9.8,  message: 'MSSQL (port 1433) exposed to network', recommendation: 'Restrict MSSQL to internal network only. Enable Windows Authentication.' },
  { port: 2375,  service: 'Docker',            dangerous: true,  severity: 'critical', cvss: 10.0, message: 'Docker API (port 2375) exposed without TLS — full container control possible', recommendation: 'Never expose Docker API without TLS. Use unix socket instead.' },
  { port: 9000,  service: 'Portainer/PHP-FPM', dangerous: true,  severity: 'high',     cvss: 8.6,  message: 'Port 9000 open — Portainer admin or PHP-FPM may be exposed', recommendation: 'Restrict to internal network. Enable authentication.' },
]

export interface RequiredHeader {
  header: string
  key: string
  severity: SecurityFinding['severity']
  cvss: number
  message: (host: string) => string
  recommendation: string
}

export const REQUIRED_HEADERS: RequiredHeader[] = [
  {
    header: 'Strict-Transport-Security', key: 'strict-transport-security',
    severity: 'high', cvss: 6.5,
    message: h => `Missing Strict-Transport-Security (HSTS) on ${h} — users can be downgraded to HTTP`,
    recommendation: "Add: Strict-Transport-Security: max-age=31536000; includeSubDomains; preload",
  },
  {
    header: 'Content-Security-Policy', key: 'content-security-policy',
    severity: 'high', cvss: 6.1,
    message: h => `Missing Content-Security-Policy on ${h} — XSS has no browser-level mitigation`,
    recommendation: "Define a CSP. Minimum: Content-Security-Policy: default-src 'self'",
  },
  {
    header: 'X-Content-Type-Options', key: 'x-content-type-options',
    severity: 'medium', cvss: 4.3,
    message: h => `Missing X-Content-Type-Options: nosniff on ${h}`,
    recommendation: "Add: X-Content-Type-Options: nosniff",
  },
  {
    header: 'X-Frame-Options', key: 'x-frame-options',
    severity: 'medium', cvss: 4.3,
    message: h => `Missing X-Frame-Options on ${h} — clickjacking possible`,
    recommendation: "Add: X-Frame-Options: SAMEORIGIN",
  },
  {
    header: 'Referrer-Policy', key: 'referrer-policy',
    severity: 'low', cvss: 3.1,
    message: h => `Missing Referrer-Policy on ${h} — referrer URL may leak sensitive paths`,
    recommendation: "Add: Referrer-Policy: strict-origin-when-cross-origin",
  },
  {
    header: 'Permissions-Policy', key: 'permissions-policy',
    severity: 'low', cvss: 2.6,
    message: h => `Missing Permissions-Policy on ${h} — browser features not explicitly restricted`,
    recommendation: "Add: Permissions-Policy: camera=(), microphone=(), geolocation=()",
  },
]

export interface ActiveCtx {
  logger: Logger
  ctx: PentestSecurityContext
  auditLog: string[]
  audit(msg: string): void
  flushAuditLog(): Promise<void>
}
