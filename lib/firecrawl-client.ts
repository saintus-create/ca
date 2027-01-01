// Minimal Firecrawl v1 read-only transport. Use the server's configured API
// endpoint and per-request credentials; no mutable SDK client cache.
export class FirecrawlClient {
  private readonly key: string
  private readonly base: string
  constructor(key: string, base = process.env.FIRECRAWL_BASE_URL || 'https://api.firecrawl.dev') {
    this.key = key
    this.base = base
  }

  private async post(endpoint: string, body: unknown): Promise<unknown> {
    const url = this.base.replace(/\/+$/, '').replace(/\/v1$/, '') + '/v1/' + endpoint
    const response = await fetch(url, {
      method: 'POST', redirect: 'error', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + this.key },
      body: JSON.stringify(body), signal: AbortSignal.timeout(35_000),
    })
    if (!response.ok) throw new Error('Firecrawl returned HTTP ' + response.status)
    const parsed: unknown = await response.json()
    return parsed
  }
  search(query: string, options: Record<string, unknown>) {
    return this.post('search', { ...options, query: String(query).slice(0, 8000) })
  }
  scrapeUrl(url: string, options: Record<string, unknown>) {
    const target = new URL(url)
    if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) throw new Error('Invalid source URL.')
    return this.post('scrape', { ...options, url: target.href })
  }
  async batchScrapeUrls(urls: string[], options: Record<string, unknown>) {
    const data = await Promise.all(urls.slice(0, 5).map(url => this.scrapeUrl(url, options)))
    return { success: true, data }
  }
}
