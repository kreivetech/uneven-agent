/**
 * Web scraper for Timoro - Phase 2
 *
 * Fetches web content and converts to clean text/markdown
 */

import { Logger } from './logger/index.js'

export interface WebDocument {
  id: string
  url: string
  content: string
  title: string
  metadata: Record<string, string>
}

export class WebScraper {
  private logger: Logger
  private userAgent = 'Timoro Bot 1.0 (+https://github.com/timoro-agent/timoro-llm)'

  constructor(logger: Logger) {
    this.logger = logger
  }

  /**
   * Fetch and parse a web page
   */
  async fetchUrl(url: string): Promise<WebDocument> {
    this.logger.debug(`Web: Fetching ${url}`)

    try {
      // Validate URL and scheme — only http/https are fetchable
      const parsed = new URL(url)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error(
          `Unsupported URL scheme "${parsed.protocol}" — only http:// and https:// can be fetched. ` +
          `Database URLs (${parsed.protocol}//) belong in the "db" config section, not "urls".`
        )
      }

      // Fetch content
      const response = await this.fetch(url)

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`)
      }

      const contentType = response.headers.get('content-type') || ''
      const html = await response.text()

      // Extract title and content
      const title = extractTitle(html)
      const content = extractContent(html, contentType)

      const doc: WebDocument = {
        id: urlToId(url),
        url,
        content,
        title,
        metadata: {
          source: 'web',
          url,
          content_type: contentType,
          fetched_at: new Date().toISOString(),
          doc_type: 'web',
        },
      }

      this.logger.debug(`Web: Fetched ${url} (${content.length} chars)`)
      return doc
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`Web scrape failed for ${url}: ${message}`)
    }
  }

  /**
   * Fetch multiple URLs
   */
  async fetchMultiple(urls: string[]): Promise<WebDocument[]> {
    this.logger.info(`Web: Fetching ${urls.length} URLs`)

    const docs: WebDocument[] = []

    for (const url of urls) {
      try {
        const doc = await this.fetchUrl(url)
        docs.push(doc)
      } catch (error) {
        this.logger.warning(`Web: Error fetching ${url}: ${error}`)
      }
    }

    this.logger.info(`Web: Successfully fetched ${docs.length}/${urls.length} URLs`)
    return docs
  }

  /**
   * Fetch wrapper with retry logic.
   *
   * connectTimeout: TCP handshake deadline
   * bodyTimeout:    time allowed to receive the full response body after headers
   *                 (prevents slow-loris style hangs where the server sends 1 byte/s)
   * headersTimeout: time allowed to receive response headers after the request is sent
   */
  private async fetch(url: string, retries = 2): Promise<any> {
    try {
      const { fetch, Agent } = await import('undici')

      const response = await fetch(url, {
        headers: {
          'User-Agent': this.userAgent,
        },
        dispatcher: new Agent({
          connectTimeout:  10_000,
          headersTimeout:  15_000,
          bodyTimeout:     30_000,
        }),
      } as any)

      return response
    } catch (error) {
      if (retries > 0) {
        this.logger.debug(`Web: Retry ${url} (${retries} left)`)
        await new Promise(r => setTimeout(r, 1000))
        return this.fetch(url, retries - 1)
      }
      throw error
    }
  }
}

/**
 * Extract title from HTML
 */
function extractTitle(html: string): string {
  try {
    const match = html.match(/<title[^>]*>([^<]+)<\/title>/i)
    if (match) {
      return match[1].trim().substring(0, 200)
    }

    // Fallback to first h1
    const h1Match = html.match(/<h1[^>]*>([^<]+)<\/h1>/i)
    if (h1Match) {
      return h1Match[1].trim().substring(0, 200)
    }
  } catch {
    // Ignore errors
  }

  return 'Untitled'
}

/**
 * Extract main content from HTML
 */
function extractContent(html: string, contentType: string): string {
  try {
    // Handle JSON
    if (contentType.includes('application/json')) {
      try {
        const json = JSON.parse(html)
        return JSON.stringify(json, null, 2)
      } catch {
        return html
      }
    }

    // Remove scripts and styles
    let text = html
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
      .replace(/<nav[^>]*>[\s\S]*?<\/nav>/gi, '')
      .replace(/<footer[^>]*>[\s\S]*?<\/footer>/gi, '')

    // Extract from main content areas
    const mainMatch = text.match(/<main[^>]*>([\s\S]*?)<\/main>/i)
    if (mainMatch) {
      text = mainMatch[1]
    } else {
      const articleMatch = text.match(/<article[^>]*>([\s\S]*?)<\/article>/i)
      if (articleMatch) {
        text = articleMatch[1]
      }
    }

    // Convert HTML entities and tags to text
    text = text
      // Headings with newlines
      .replace(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/gi, '\n## $1\n')
      // Paragraphs
      .replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, '\n$1\n')
      // Line breaks
      .replace(/<br\s*\/?>/gi, '\n')
      // Links - keep URL
      .replace(/<a[^>]*href=["']([^"']*?)["'][^>]*>([\s\S]*?)<\/a>/gi, '$2 ($1)')
      // Lists
      .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '- $1\n')
      // Remove other HTML tags
      .replace(/<[^>]+>/g, '')
      // Decode HTML entities
      .replace(/&nbsp;/g, ' ')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      // Clean whitespace
      .replace(/\n\n\n+/g, '\n\n')
      .trim()

    return text.substring(0, 50000) // Limit to 50k chars
  } catch {
    return html.substring(0, 10000)
  }
}

/**
 * Convert URL to document ID
 */
function urlToId(url: string): string {
  try {
    const urlObj = new URL(url)
    const path = urlObj.pathname.replace(/[^a-zA-Z0-9]/g, '_')
    const hash = url.split('').reduce((h, c) => (h + c.charCodeAt(0)) % 100000, 0)
    return `web_${urlObj.hostname.replace(/\./g, '_')}_${path}_${hash}`.substring(0, 100)
  } catch {
    return `web_${url.replace(/[^a-zA-Z0-9]/g, '_')}`.substring(0, 100)
  }
}
